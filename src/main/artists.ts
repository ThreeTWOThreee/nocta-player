import { net } from 'electron'
import { artistKey, mixKey } from '../shared/recommend'
import type {
  Album,
  ArtistIds,
  ArtistPage,
  ArtistProfile,
  ArtistRef,
  ArtistTop,
  FollowedArtist,
  Release,
  SearchSourceId,
  Settings,
  TopPlaylist,
  Track
} from '../shared/types'
import { spotifyArtistFromRelations } from './importers/parsers'
import { SourceError, USER_AGENT } from './net'
import * as apple from './providers/apple'
import * as audius from './providers/audius'
import * as deezer from './providers/deezer'
import * as soundcloud from './providers/soundcloud'
import * as spotify from './providers/spotify'
import * as yandex from './providers/yandex'
import * as youtube from './providers/youtube'
import { JsonFile } from './store'

const DAY_MS = 86_400_000
const FOUND_TTL_MS = 30 * DAY_MS
/** Страница могла появиться недавно: ненайденного проверяем заново через неделю. */
const MISSING_TTL_MS = 7 * DAY_MS
const RELEASES_TTL_MS = 6 * 3_600_000
const RELEASE_DAYS = 90
const RELEASE_WORKERS = 3
const MAX_TRACKS = 40
const SEARCH_TRACKS = 30
const MAX_LINKS_CHECKED = 3
/** MusicBrainz требует не чаще одного запроса в секунду. */
const MUSICBRAINZ_GAP_MS = 1100
const MUSICBRAINZ = 'https://musicbrainz.org/ws/2/artist'
const WIKIDATA = 'https://www.wikidata.org/w/api.php'
const SPOTIFY_TRACK_LINK = /open\.spotify\.com\/track\/([A-Za-z0-9]{22})/

const spotifyIds = new JsonFile<Record<string, { id: string | null; at: number }>>('artists.json')
const releasesFile = new JsonFile<{ at: number; key: string; items: Release[] }>('releases.json')

let musicBrainzSlot = 0

const settled = async <T>(task: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await task()
  } catch {
    return fallback
  }
}

async function publicJson<T>(url: string): Promise<T | null> {
  try {
    const res = await net.fetch(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
      signal: AbortSignal.timeout(10000)
    })
    return res.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

async function throttledMusicBrainz<T>(url: string): Promise<T | null> {
  const now = Date.now()
  const at = Math.max(now, musicBrainzSlot)
  musicBrainzSlot = at + MUSICBRAINZ_GAP_MS
  if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now))
  return publicJson<T>(url)
}

interface MusicBrainzArtist {
  id: string
  name: string
  aliases?: { name: string }[]
}

async function viaMusicBrainz(name: string): Promise<string | null> {
  const query = encodeURIComponent(`artist:"${name.replace(/"/g, '')}"`)
  const search = await throttledMusicBrainz<{ artists?: MusicBrainzArtist[] }>(`${MUSICBRAINZ}/?query=${query}&fmt=json&limit=3`)
  const key = artistKey(name)
  const hit = search?.artists?.find((a) => artistKey(a.name) === key || a.aliases?.some((x) => artistKey(x.name) === key))
  if (!hit) return null
  const details = await throttledMusicBrainz<{ relations?: { url?: { resource?: string } }[] }>(
    `${MUSICBRAINZ}/${hit.id}?inc=url-rels&fmt=json`
  )
  return spotifyArtistFromRelations(details?.relations)
}

async function viaWikidata(name: string): Promise<string | null> {
  const search = await publicJson<{ search?: { id: string; label?: string }[] }>(
    `${WIKIDATA}?action=wbsearchentities&search=${encodeURIComponent(name)}&language=ru&format=json&limit=5&type=item`
  )
  const key = artistKey(name)
  for (const item of (search?.search ?? []).filter((e) => artistKey(e.label ?? '') === key).slice(0, 2)) {
    const claims = await publicJson<{
      claims?: { P1902?: { mainsnak?: { datavalue?: { value?: string } } }[] }
    }>(`${WIKIDATA}?action=wbgetclaims&entity=${item.id}&property=P1902&format=json`)
    const id = claims?.claims?.P1902?.[0]?.mainsnak?.datavalue?.value
    if (id) return id
  }
  return null
}

async function viaLibrary(name: string, links: string[]): Promise<string | null> {
  const key = artistKey(name)
  for (const link of links.slice(0, MAX_LINKS_CHECKED)) {
    const trackId = link.match(SPOTIFY_TRACK_LINK)?.[1]
    if (!trackId) continue
    const artists = await settled(() => spotify.trackArtists(trackId), [])
    const hit = artists.find((a) => artistKey(a.name) === key)
    if (hit) return hit.id
  }
  return null
}

/** Поиска по Spotify нет: сначала свои треки, затем открытые базы, где у исполнителей записаны ссылки на сервисы. */
async function spotifyArtistId(name: string, links: string[]): Promise<string | null> {
  const key = artistKey(name)
  const saved = spotifyIds.read() ?? {}
  const entry = Object.hasOwn(saved, key) ? saved[key] : undefined
  const fresh = entry && Date.now() - entry.at < (entry.id ? FOUND_TTL_MS : MISSING_TTL_MS)
  if (fresh && entry.id) return entry.id
  // Свои треки проверяем и после неудачи: их могли импортировать позже.
  const own = await viaLibrary(name, links)
  if (fresh && !own) return null
  const id = own ?? (await viaMusicBrainz(name)) ?? (await viaWikidata(name))
  await spotifyIds.write({ ...(spotifyIds.read() ?? {}), [key]: { id, at: Date.now() } })
  return id
}

export async function artistTop(name: string, links: string[]): Promise<ArtistTop | null> {
  if (!artistKey(name)) return null
  const id = await spotifyArtistId(name, links)
  if (!id) return null
  const top = await spotify.artistTop(id).catch(() => null)
  return top?.tracks.length ? top : null
}

/**
 * Публичный поиск по каталогу Spotify без входа и без Premium-приложения:
 * ищет топ-треки исполнителя через открытую страницу встраивания (MusicBrainz/Wikidata → Embed)
 * и совпадения в мировых подборках Spotify. Звук воспроизводится через SoundCloud/Audius или превью.
 */
export async function searchSpotifyPublic(query: string): Promise<Track[]> {
  const clean = query.trim()
  if (!clean) return []
  const words = clean
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2)

  // Кандидаты на имя исполнителя: весь запрос, часть до тире или первые 1-2 слова («artist track»).
  const candidates: string[] = [clean]
  const dash = clean.split(/\s+[-—–]\s+/)
  if (dash.length >= 2 && dash[0].trim().length >= 2) candidates.push(dash[0].trim())
  const parts = clean.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) candidates.push(parts.slice(0, 2).join(' '))
  if (parts.length >= 2 && parts[0].length >= 3) candidates.push(parts[0])
  const uniqueNames = [...new Set(candidates.map((s) => s.trim()).filter((s) => artistKey(s)))]

  const [editorial, artistTracks] = await Promise.all([
    spotify.searchEditorial(clean).catch(() => [] as Track[]),
    (async () => {
      for (const candidate of uniqueNames.slice(0, 3)) {
        const top = await artistTop(candidate, []).catch(() => null)
        if (top?.tracks.length) return top.tracks
      }
      return [] as Track[]
    })()
  ])

  const byId = new Map<string, Track>()
  for (const t of [...editorial, ...artistTracks]) {
    if (!byId.has(t.id)) byId.set(t.id, t)
  }

  const score = (t: Track): number => {
    const hay = `${t.artist} ${t.title}`.toLowerCase()
    return words.reduce((acc, w) => acc + (hay.includes(w) ? 1 : 0), 0)
  }
  return [...byId.values()].sort((a, b) => score(b) - score(a)).slice(0, 16)
}

interface SourceProfile {
  /** Пусто, если страницы исполнителя нет и известны только его треки. */
  id?: string
  name?: string
  picture?: string
  followers?: number
  tracks: Track[]
  albums: Album[]
}

type Loaders = Partial<Record<SearchSourceId, (name: string, known?: string) => Promise<SourceProfile | null>>>

function fromPage(id: string, page: ArtistPage, albums: Album[]): SourceProfile {
  const { name, picture, followers } = page.artist
  return { id, name, picture, followers, tracks: page.tracks, albums }
}

const LOADERS: Loaders = {
  soundcloud: async (name, known) => {
    const id = known ?? (await soundcloud.findArtist(name))?.sourceId
    if (!id) {
      // На SoundCloud исполнитель часто указан в треке, а загрузил его другой аккаунт: страницы нет, но песни есть.
      const found = await soundcloud.searchTracks(name, SEARCH_TRACKS)
      const tracks = found.filter((t) => artistKey(t.artist) === artistKey(name))
      return tracks.length ? { tracks, albums: [], picture: tracks[0].cover } : null
    }
    const [page, albums] = await Promise.all([soundcloud.artistPage(id), settled(() => soundcloud.artistAlbums(id, name), [])])
    return fromPage(id, page, albums)
  },
  audius: async (name, known) => {
    const id = known ?? (await audius.findArtist(name))?.sourceId
    if (!id) return null
    const [page, albums] = await Promise.all([audius.artistPage(id), settled(() => audius.artistAlbums(id, name), [])])
    return fromPage(id, page, albums)
  },
  deezer: async (name, known) => {
    const id = known ?? (await deezer.findArtist(name))?.sourceId
    if (!id) return null
    const [page, albums] = await Promise.all([deezer.artistPage(id), settled(() => deezer.artistAlbums(id, name), [])])
    return fromPage(id, page, albums)
  },
  apple: async (name, known) => {
    const id = known ?? (await apple.findArtist(name))?.id
    if (!id) return null
    const [tracks, albums] = await Promise.all([settled(() => apple.artistSongs(id), []), settled(() => apple.artistAlbums(id), [])])
    return { id, tracks, albums, picture: albums[0]?.cover }
  },
  yandex: async (name, known) => {
    const id = known ?? (await yandex.findArtist(name))?.sourceId
    if (!id) return null
    const [page, albums] = await Promise.all([yandex.artistPage(id), settled(() => yandex.artistAlbums(id, name), [])])
    return fromPage(id, page, albums)
  },
  youtube: async (name, known) => {
    const id = known ?? (await youtube.findArtist(name))?.sourceId
    if (!id) return null
    const [page, albums] = await Promise.all([youtube.artistPage(id), settled(() => youtube.artistAlbums(id, name), [])])
    return fromPage(id, page, albums)
  }
}

/** Полные версии выше превью: тот же трек с разных сервисов остаётся один раз. */
function mergeTracks(lists: Track[][]): Track[] {
  const merged = new Map<string, Track>()
  for (const track of lists.flat()) {
    const key = mixKey(track)
    const existing = merged.get(key)
    if (!existing || (existing.previewOnly && !track.previewOnly)) merged.set(key, track)
  }
  return [...merged.values()]
    .sort((a, b) => Number(Boolean(a.previewOnly)) - Number(Boolean(b.previewOnly)))
    .slice(0, MAX_TRACKS)
}

function mergeAlbums(lists: Album[][]): Album[] {
  const merged = new Map<string, Album>()
  for (const album of lists.flat()) {
    const key = album.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    const existing = merged.get(key)
    if (!existing || (!existing.cover && album.cover)) merged.set(key, album)
  }
  return [...merged.values()].sort((a, b) => (b.releaseDate ?? '').localeCompare(a.releaseDate ?? ''))
}

export async function artistProfile(ref: ArtistRef, settings: Settings): Promise<ArtistProfile> {
  const sources = (Object.keys(LOADERS) as SearchSourceId[]).filter((s) => settings.sources[s])
  const results = await Promise.all(
    sources.map(async (source) => {
      const known = ref.source === source ? ref.id : undefined
      return [source, await settled(() => LOADERS[source]!(ref.name, known), null)] as const
    })
  )
  const found = results.filter((r): r is [SearchSourceId, SourceProfile] => Boolean(r[1]))
  if (!found.length) {
    return { key: artistKey(ref.name), name: ref.name, ids: {}, tracks: [], albums: [] }
  }
  const ids: ArtistIds = {}
  for (const [source, profile] of found) if (profile.id) ids[source] = profile.id
  const profiles = found.map(([, p]) => p)
  const followers = profiles.flatMap((p) => p.followers ?? [])
  return {
    key: artistKey(ref.name),
    name: profiles.find((p) => p.name)?.name ?? ref.name,
    picture: profiles.find((p) => p.picture)?.picture,
    followers: followers.length ? Math.max(...followers) : undefined,
    ids,
    tracks: mergeTracks(profiles.map((p) => p.tracks)),
    albums: mergeAlbums(profiles.map((p) => p.albums))
  }
}

function toRelease(album: Album): Release[] {
  if (!album.releaseDate) return []
  const { id, artist, title, cover, kind, source, link } = album
  return [{ id, artist, title, cover, date: album.releaseDate, kind, source, link }]
}

async function artistReleases(artist: FollowedArtist, settings: Settings): Promise<Release[]> {
  const on = settings.sources
  const tasks: Promise<Release[]>[] = []
  const { name, ids } = artist
  if (on.soundcloud) {
    tasks.push(
      settled(async () => {
        const id = ids.soundcloud ?? (await soundcloud.findArtist(name))?.sourceId
        if (!id) return []
        const [tracks, albums] = await Promise.all([soundcloud.recentReleases(id, name), soundcloud.artistAlbums(id, name)])
        return [...tracks, ...albums.flatMap(toRelease)]
      }, [])
    )
  }
  if (on.deezer) {
    tasks.push(
      settled(async () => {
        const id = ids.deezer ?? (await deezer.findArtist(name))?.sourceId
        return id ? (await deezer.artistAlbums(id, name)).flatMap(toRelease) : []
      }, [])
    )
  }
  if (on.apple) {
    tasks.push(
      settled(async () => {
        const id = ids.apple ?? (await apple.findArtist(name))?.id
        return id ? (await apple.artistAlbums(id)).flatMap(toRelease) : []
      }, [])
    )
  }
  if (on.audius) {
    tasks.push(
      settled(async () => {
        const id = ids.audius ?? (await audius.findArtist(name))?.sourceId
        return id ? (await audius.artistAlbums(id, name)).flatMap(toRelease) : []
      }, [])
    )
  }
  if (on.yandex) {
    tasks.push(
      settled(async () => {
        const id = ids.yandex ?? (await yandex.findArtist(name))?.sourceId
        return id ? (await yandex.artistAlbums(id, name)).flatMap(toRelease) : []
      }, [])
    )
  }
  return (await Promise.all(tasks)).flat()
}

/** Один релиз выходит на разных сервисах: полная версия с датой остаётся один раз. */
function freshReleases(found: Release[], now: number): Release[] {
  const since = new Date(now - RELEASE_DAYS * DAY_MS).toISOString().slice(0, 10)
  const seen = new Map<string, Release>()
  for (const release of found) {
    if (release.date < since) continue
    const key = `${artistKey(release.artist)}|${release.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`
    const existing = seen.get(key)
    if (!existing || (!existing.track && release.track)) seen.set(key, release)
  }
  return [...seen.values()].sort((a, b) => b.date.localeCompare(a.date))
}

export async function releases(artists: FollowedArtist[], settings: Settings): Promise<Release[]> {
  if (!artists.length) return []
  const key = `${artists.map((a) => a.key).sort().join(',')}|${JSON.stringify(settings.sources)}`
  const saved = releasesFile.read()
  if (saved?.key === key && Date.now() - saved.at < RELEASES_TTL_MS) return saved.items

  const queue = [...artists]
  const found: Release[] = []
  await Promise.all(
    Array.from({ length: RELEASE_WORKERS }, async () => {
      for (let artist = queue.shift(); artist; artist = queue.shift()) found.push(...(await artistReleases(artist, settings)))
    })
  )
  const items = freshReleases(found, Date.now())
  await releasesFile.write({ at: Date.now(), key, items })
  return items
}

export async function topPlaylists(settings: Settings): Promise<TopPlaylist[]> {
  const on = settings.sources
  const lists = await Promise.all([
    on.apple ? settled(() => apple.topPlaylists(), []) : [],
    on.soundcloud ? settled(() => soundcloud.topPlaylists(), []) : [],
    settled(() => spotify.topPlaylists(), []),
    on.deezer ? settled(() => deezer.topPlaylists(), []) : []
  ])
  const items = lists.flat()
  if (!items.length) throw new SourceError('Топ плейлистов сейчас не загрузился. Проверьте соединение.')
  return items
}
