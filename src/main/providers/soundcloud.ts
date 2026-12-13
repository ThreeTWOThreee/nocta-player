import { net } from 'electron'
import { artistKey, isRussianTrack, mixKey } from '../../shared/recommend'
import type { Album, Artist, ArtistPage, ParsedPlaylist, Release, SourceComment, SourceStats, TopPlaylist, Track } from '../../shared/types'
import { externalTrack } from '../importers/parsers'
import { SOURCE_TIMEOUT_MS, SourceError, unavailable, USER_AGENT } from '../net'
import { isDown, reportDown, reportUp } from '../outage'
import { parseScComments } from '../scComments'
import { JsonFile } from '../store'

export const LABEL = 'SoundCloud'
const API = 'https://api-v2.soundcloud.com'
const WEB = 'https://soundcloud.com'
const ID_TTL_MS = 12 * 3_600_000
const BATCH_SIZE = 50
const MAX_IMPORT = 1000
const DAY_MS = 86_400_000
const HITS_TTL_MS = 6 * 3_600_000
const HITS_LIMIT = 100
const PLAYLISTS_PER_QUERY = 2
const MIN_PLAYLIST_TRACKS = 15
/** Старые сборки хранят хиты прошлых лет: берём только те, что обновляли за последний год. */
const FRESH_PLAYLIST_DAYS = 365
const TOP_PLAYLISTS_LIMIT = 18

interface Transcoding {
  url: string
  preset?: string
  snipped?: boolean
  format: { protocol: string; mime_type: string }
}

interface ScTrack {
  id?: number
  title?: string
  duration?: number
  full_duration?: number
  permalink_url?: string
  artwork_url?: string | null
  genre?: string | null
  streamable?: boolean
  policy?: string
  playback_count?: number
  likes_count?: number
  reposts_count?: number
  track_authorization?: string
  publisher_metadata?: { artist?: string } | null
  created_at?: string
  media?: { transcodings?: Transcoding[] }
  user?: { id?: number; username?: string; avatar_url?: string | null }
}

interface ScUser {
  id: number
  kind?: string
  username: string
  avatar_url?: string | null
  followers_count?: number
}

interface ScPlaylist {
  kind?: string
  id: number
  title: string
  artwork_url?: string | null
  tracks?: ScTrack[]
  likes_count?: number
  track_count?: number
  last_modified?: string
  published_at?: string | null
  release_date?: string | null
  display_date?: string
  permalink_url?: string
  user?: { username?: string }
}

interface ScPage<T> {
  collection?: T[]
  next_href?: string | null
}

const idFile = new JsonFile<{ id: string; at: number }>('soundcloud.json')
const hitsFile = new JsonFile<{ at: number; tracks: Track[] }>('soundcloud-hits.json')
let loadingHits: Promise<Track[]> | null = null
let clientId: { id: string; at: number } | null = idFile.read()
let discovering: Promise<string> | null = null

async function text(url: string): Promise<string> {
  const res = await net.fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS) })
  if (!res.ok) throw new SourceError(`SoundCloud: страница ответила ошибкой ${res.status}.`)
  return res.text()
}

/** Сайт SoundCloud держит ключ веб-клиента в своих скриптах, и он время от времени меняется. */
async function discoverClientId(): Promise<string> {
  const html = await text(`${WEB}/`)
  const scripts = [...html.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map((m) => m[1])
  for (const src of scripts.reverse()) {
    // Обрыв связи перебирать незачем: иначе десяток скриптов задержал бы плеер на минуту.
    const js = await text(src).catch((e) => {
      if (e instanceof SourceError) return ''
      throw e
    })
    const match = js.match(/client_id[:=]"([a-zA-Z0-9]{32})"/)
    if (match) {
      clientId = { id: match[1], at: Date.now() }
      void idFile.write(clientId)
      return match[1]
    }
  }
  throw new SourceError('SoundCloud изменил сайт: не удалось подключиться. Нужно обновление Nocta.')
}

/** Сбросить кэш подключения SoundCloud после смены обхода/VPN или сети. */
export function resetConnection(): void {
  discovering = null
}

/** Лёгкая проверка доступности SoundCloud реальным сетевым запросом (без кэшированного ответа). */
export async function checkConnection(): Promise<boolean> {
  resetConnection()
  try {
    const id = await getClientId()
    const probe = async (cid: string) =>
      net.fetch(`${API}/search/tracks?q=a&limit=1&client_id=${encodeURIComponent(cid)}`, {
        headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
        signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS)
      })
    let res = await probe(id)
    if (res.status === 401 || res.status === 403) {
      res.body?.cancel().catch(() => {})
      clientId = null
      const fresh = await getClientId()
      res = await probe(fresh)
    }
    res.body?.cancel().catch(() => {})
    if (!res.ok) return false
    reportUp(LABEL)
    return true
  } catch {
    return false
  }
}

function getClientId(): Promise<string> {
  if (clientId && Date.now() - clientId.at < ID_TTL_MS) return Promise.resolve(clientId.id)
  discovering ??= discoverClientId()
    .catch(async (e) => {
      if (e instanceof SourceError) throw e
      // На мобильной сети или при переключении обхода первый сокет может оборваться — пробуем ещё раз.
      await new Promise((r) => setTimeout(r, 350))
      return discoverClientId()
    })
    .catch((e) => {
      if (e instanceof SourceError) throw e
      reportDown(LABEL)
      throw unavailable(LABEL, e)
    })
    .finally(() => {
      discovering = null
    })
  return discovering
}

async function api<T>(url: string, params: Record<string, string | number> = {}, retried = false, netRetried = false): Promise<T> {
  if (isDown(LABEL)) throw unavailable(LABEL)
  const id = await getClientId()
  const target = new URL(url.startsWith('http') ? url : `${API}${url}`)
  for (const [k, v] of Object.entries(params)) target.searchParams.set(k, String(v))
  target.searchParams.set('client_id', id)

  let res: Response
  try {
    res = await net.fetch(target.href, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
      signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS)
    })
  } catch (e) {
    // Разовый разрыв keep-alive / мобильного сокета не должен сразу отключать SoundCloud.
    if (!netRetried) {
      await new Promise((r) => setTimeout(r, 350))
      return api<T>(url, params, retried, true)
    }
    reportDown(LABEL)
    throw unavailable(LABEL, e)
  }
  reportUp(LABEL)
  if ((res.status === 401 || res.status === 403) && !retried) {
    clientId = null
    return api<T>(url, params, true)
  }
  if (res.status === 404) throw new SourceError('SoundCloud: по этой ссылке ничего не нашлось.')
  if (res.status === 429) throw new SourceError('SoundCloud: слишком много запросов, попробуйте через минуту.')
  if (!res.ok) throw new SourceError(`SoundCloud: сервер ответил ошибкой ${res.status}.`)
  return (await res.json()) as T
}

/**
 * Берём только открытые варианты: hls и progressive. Форматы *-encrypted-* защищены DRM,
 * их расшифровка не поддерживается намеренно, такие треки просто не показываются.
 */
function openStreams(t: ScTrack): Transcoding[] {
  return (t.media?.transcodings ?? []).filter(
    (x) => (x.format.protocol === 'hls' || x.format.protocol === 'progressive') && !x.preset?.startsWith('abr')
  )
}

function streamRank(x: Transcoding): number {
  let rank = x.snipped ? 100 : 0
  if (x.format.protocol !== 'progressive') rank += 1
  if (x.preset?.includes('96')) rank += 2
  return rank
}

function isFull(t: ScTrack): boolean {
  return openStreams(t).some((x) => !x.snipped)
}

function cover(url?: string | null): string | undefined {
  return url?.replace('-large.', '-t500x500.')
}

function toTrack(t: ScTrack): Track {
  const info = {
    album: t.genre || undefined,
    durationMs: t.full_duration ?? t.duration,
    cover: cover(t.artwork_url) ?? cover(t.user?.avatar_url),
    link: t.permalink_url
  }
  const title = t.title ?? ''
  const artist = t.publisher_metadata?.artist || t.user?.username || ''
  // Официальные загрузки часто под DRM: их звук недоступен, но сам трек можно найти в других источниках.
  if (!openStreams(t).length) return externalTrack(title, artist, info)
  return {
    id: `soundcloud:${t.id}`,
    source: 'soundcloud',
    sourceId: String(t.id),
    title,
    artist,
    ...info,
    previewOnly: isFull(t) ? undefined : true,
    plays: t.playback_count
  }
}

function usable(tracks: ScTrack[] | undefined): Track[] {
  return (tracks ?? []).filter((t) => t.id && t.title).map(toTrack)
}

export async function searchTracks(query: string, limit = 20): Promise<Track[]> {
  const page = await api<ScPage<ScTrack>>('/search/tracks', { q: query, limit })
  return usable(page.collection)
}

function toArtist(u: ScUser): Artist {
  return {
    id: `soundcloud:${u.id}`,
    source: 'soundcloud',
    sourceId: String(u.id),
    name: u.username,
    picture: cover(u.avatar_url),
    followers: u.followers_count
  }
}

export async function searchArtists(query: string, limit = 6): Promise<Artist[]> {
  const page = await api<ScPage<ScUser>>('/search/users', { q: query, limit })
  return (page.collection ?? []).map(toArtist)
}

export async function trending(limit = 12): Promise<Track[]> {
  const page = await api<ScPage<{ track: ScTrack }>>('/charts', {
    kind: 'trending',
    genre: 'soundcloud:genres:all-music',
    limit: limit * 2
  })
  return usable(page.collection?.map((c) => c.track)).slice(0, limit)
}

export async function relatedTracks(id: string, limit = 20, minPlays = 0): Promise<Track[]> {
  const page = await api<ScPage<ScTrack>>(`/tracks/${id}/related`, { limit })
  return usable(page.collection?.filter((t) => (t.playback_count ?? 0) >= minPlays))
}

export async function findArtist(name: string): Promise<Artist | null> {
  const found = await searchArtists(name, 10)
  const exact = found.filter((a) => artistKey(a.name) === artistKey(name))
  // Одинаковых имён на SoundCloud много: настоящий исполнитель почти всегда самый заметный.
  return exact.sort((a, b) => (b.followers ?? 0) - (a.followers ?? 0))[0] ?? null
}

export async function artistAlbums(id: string, artist: string): Promise<Album[]> {
  const page = await api<ScPage<ScPlaylist>>(`/users/${id}/albums`, { limit: 50 })
  return (page.collection ?? []).flatMap((p) =>
    p.permalink_url
      ? [
          {
            id: `soundcloud:${p.id}`,
            source: 'soundcloud' as const,
            title: p.title,
            artist,
            cover: cover(p.artwork_url),
            releaseDate: (p.release_date ?? p.published_at ?? p.display_date)?.slice(0, 10),
            trackCount: p.track_count,
            kind: 'album' as const,
            link: p.permalink_url
          }
        ]
      : []
  )
}

/** Свежие загрузки исполнителя: сервис отдаёт их от новых к старым. */
export async function recentReleases(id: string, artist: string, limit = 12): Promise<Release[]> {
  const page = await api<ScPage<ScTrack>>(`/users/${id}/tracks`, { limit })
  return (page.collection ?? []).flatMap((t) => {
    if (!t.id || !t.title || !t.created_at) return []
    const track = toTrack(t)
    return [
      {
        id: track.id,
        artist,
        title: t.title,
        cover: track.cover,
        date: t.created_at.slice(0, 10),
        kind: 'track' as const,
        source: 'soundcloud' as const,
        link: t.permalink_url,
        track
      }
    ]
  })
}

function hitQueries(): string[] {
  const year = new Date().getFullYear()
  return [`русские хиты ${year}`, `хиты ${year} русские`, 'русский рэп', 'русская поп музыка', `русские новинки ${year}`]
}

async function popularPlaylists(perQuery: number): Promise<ScPlaylist[]> {
  const freshAfter = Date.now() - FRESH_PLAYLIST_DAYS * DAY_MS
  const found = new Map<number, ScPlaylist>()
  for (const q of hitQueries()) {
    const page = await api<ScPage<ScPlaylist>>('/search/playlists', { q, limit: 20 })
    const fresh = (page.collection ?? [])
      .filter((p) => (p.track_count ?? 0) >= MIN_PLAYLIST_TRACKS && Date.parse(p.last_modified ?? '') >= freshAfter)
      .sort((a, b) => (b.likes_count ?? 0) - (a.likes_count ?? 0))
    for (const p of fresh.slice(0, perQuery)) found.set(p.id, p)
  }
  return [...found.values()]
}

/** Регионов на SoundCloud нет, а в трендах почти нет русского: русские хиты берём из популярных плейлистов. */
async function loadHits(): Promise<Track[]> {
  const raw = new Map<number, ScTrack>()
  for (const playlist of await popularPlaylists(PLAYLISTS_PER_QUERY)) {
    const full = await api<ScPlaylist>(`/playlists/${playlist.id}`)
    for (const t of await fillStubs(full.tracks ?? [])) if (t.id) raw.set(t.id, t)
  }
  const none = new Set<string>()
  const ranked = [...raw.values()]
    .filter((t) => t.title && isFull(t))
    .sort((a, b) => (b.playback_count ?? 0) - (a.playback_count ?? 0))
  const seen = new Set<string>()
  return usable(ranked)
    .filter((t) => isRussianTrack(t, none) && !seen.has(mixKey(t)) && Boolean(seen.add(mixKey(t))))
    .slice(0, HITS_LIMIT)
}

export function russianHits(): Promise<Track[]> {
  const saved = hitsFile.read()
  if (saved && Date.now() - saved.at < HITS_TTL_MS) return Promise.resolve(saved.tracks)
  loadingHits ??= loadHits()
    .then(async (tracks) => {
      if (tracks.length) await hitsFile.write({ at: Date.now(), tracks })
      return tracks.length ? tracks : (saved?.tracks ?? [])
    })
    .catch((e) => {
      if (saved?.tracks.length) return saved.tracks
      throw e
    })
    .finally(() => {
      loadingHits = null
    })
  return loadingHits
}

export async function topPlaylists(query?: string): Promise<TopPlaylist[]> {
  const playlists = query
    ? (await api<ScPage<ScPlaylist>>('/search/playlists', { q: query, limit: TOP_PLAYLISTS_LIMIT })).collection ?? []
    : await popularPlaylists(TOP_PLAYLISTS_LIMIT)
  return playlists
    .sort((a, b) => (b.likes_count ?? 0) - (a.likes_count ?? 0))
    .slice(0, TOP_PLAYLISTS_LIMIT)
    .flatMap((p) =>
      p.permalink_url
        ? [
            {
              id: `soundcloud:${p.id}`,
              source: 'soundcloud' as const,
              name: p.title,
              // Своей обложки у большинства сборок нет: показываем обложку первого трека.
              cover: cover(p.artwork_url ?? p.tracks?.find((t) => t.artwork_url)?.artwork_url),
              subtitle: p.user?.username,
              link: p.permalink_url
            }
          ]
        : []
    )
}

export async function artistPage(id: string): Promise<ArtistPage> {
  const [user, top] = await Promise.all([
    api<ScUser>(`/users/${id}`),
    api<ScPage<ScTrack>>(`/users/${id}/toptracks`, { limit: 50 })
  ])
  return { artist: toArtist(user), tracks: usable(top.collection) }
}

/** Ссылка живёт недолго, поэтому её получают заново при каждом запуске трека. */
export async function streamFor(id: string): Promise<{ url: string; hls: boolean; preview: boolean }> {
  const track = await api<ScTrack>(`/tracks/${id}`)
  const [best] = openStreams(track).sort((a, b) => streamRank(a) - streamRank(b))
  if (!best) throw new SourceError('Этот трек защищён на SoundCloud и недоступен для воспроизведения.')
  const params: Record<string, string> = {}
  if (track.track_authorization) params.track_authorization = track.track_authorization
  const { url } = await api<{ url: string }>(best.url, params)
  return { url, hls: best.format.protocol === 'hls', preview: Boolean(best.snipped) }
}

/** Последние комментарии, новые первыми. Ответы на комментарии идут общим списком. */
export async function trackComments(id: string, limit = 50): Promise<SourceComment[]> {
  return parseScComments(await api<unknown>(`/tracks/${id}/comments`, { threaded: 0, filter_replies: 0, limit }))
}

export async function trackStats(id: string): Promise<SourceStats> {
  const t = await api<ScTrack>(`/tracks/${id}`)
  return { plays: t.playback_count, likes: t.likes_count, reposts: t.reposts_count }
}

/** В плейлистах полные данные приходят только у первых треков, остальные дозапрашиваются пачками. */
async function fillStubs(tracks: ScTrack[]): Promise<ScTrack[]> {
  const missing = tracks.filter((t) => !t.title && t.id).map((t) => t.id!)
  const loaded = new Map<number, ScTrack>()
  for (let i = 0; i < missing.length; i += BATCH_SIZE) {
    const batch = await api<ScTrack[]>('/tracks', { ids: missing.slice(i, i + BATCH_SIZE).join(',') })
    for (const t of batch) if (t.id) loaded.set(t.id, t)
  }
  return tracks.map((t) => (t.title ? t : (loaded.get(t.id ?? 0) ?? t)))
}

async function collect<T>(path: string, limit: number): Promise<T[]> {
  const items: T[] = []
  let next: string | null | undefined = path
  while (next && items.length < MAX_IMPORT) {
    const page: ScPage<T> = await api<ScPage<T>>(next, next === path ? { limit } : {})
    items.push(...(page.collection ?? []))
    next = page.next_href
  }
  return items
}

export async function importByUrl(link: string): Promise<ParsedPlaylist> {
  const clean = link.split('?')[0].replace(/\/$/, '')
  const likes = clean.endsWith('/likes')
  const target = likes ? clean.slice(0, -'/likes'.length) : clean
  const entity = await api<ScPlaylist & ScUser & ScTrack>('/resolve', { url: target })

  if (entity.kind === 'playlist') {
    const tracks = usable(await fillStubs(entity.tracks ?? []))
    return { name: entity.title ?? 'SoundCloud', tracks, cover: cover(entity.artwork_url), origin: link }
  }
  if (entity.kind === 'track') {
    return { name: entity.title ?? 'SoundCloud', tracks: usable([entity]), origin: link }
  }
  if (entity.kind === 'user') {
    if (likes) {
      const items = await collect<{ track?: ScTrack }>(`/users/${entity.id}/track_likes`, 200)
      return {
        name: `${entity.username}: лайки`,
        tracks: usable(items.flatMap((i) => i.track ?? [])),
        cover: cover(entity.avatar_url),
        origin: link
      }
    }
    const tracks = await collect<ScTrack>(`/users/${entity.id}/tracks`, 200)
    return { name: entity.username, tracks: usable(tracks), cover: cover(entity.avatar_url), origin: link }
  }
  throw new SourceError('SoundCloud: это не плейлист, не профиль и не трек.')
}
