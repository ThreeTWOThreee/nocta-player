import { artistKey } from '../../shared/recommend'
import type { Album, Artist, ArtistPage, ParsedPlaylist, TopPlaylist, Track } from '../../shared/types'
import { getJson, SourceError } from '../net'

const BASE = 'https://api.deezer.com'
const LABEL = 'Deezer'
const MAX_IMPORT = 2000

interface DeezerTrack {
  id: number
  title: string
  duration?: number
  preview?: string
  readable?: boolean
  link?: string
  isrc?: string
  artist?: { id?: number; name?: string }
  album?: { title?: string; cover_medium?: string; cover_big?: string }
}

interface DeezerArtist {
  id: number
  name: string
  picture_big?: string
  picture_medium?: string
  nb_fan?: number
}

interface DeezerAlbum {
  id: number
  title: string
  cover_big?: string
  cover_medium?: string
  release_date?: string
  record_type?: string
  nb_tracks?: number
  link?: string
}

interface DeezerPlaylist {
  id: number
  title: string
  picture_big?: string
  nb_tracks?: number
  link?: string
  user?: { name?: string }
}

interface DeezerList<T> {
  data?: T[]
  next?: string
  error?: { message?: string; code?: number }
}

async function get<T extends { error?: { message?: string } }>(pathOrUrl: string): Promise<T> {
  const target = pathOrUrl.startsWith('http') ? pathOrUrl : `${BASE}${pathOrUrl}`
  const res = await getJson<T>(target, LABEL)
  if (res?.error) throw new SourceError(`Deezer: ${res.error.message ?? 'ошибка запроса'}.`)
  return res as T
}

function toTrack(t: DeezerTrack, album?: DeezerTrack['album']): Track {
  const a = t.album ?? album
  return {
    id: `deezer:${t.id}`,
    source: 'deezer',
    sourceId: String(t.id),
    title: t.title,
    artist: t.artist?.name ?? '',
    album: a?.title,
    durationMs: t.duration ? t.duration * 1000 : undefined,
    cover: a?.cover_big ?? a?.cover_medium,
    link: t.link,
    isrc: t.isrc,
    previewOnly: true
  }
}

function hasAudio(t: DeezerTrack): boolean {
  return t.readable !== false && Boolean(t.preview)
}

export async function searchTracks(query: string, limit = 20): Promise<Track[]> {
  const res = await get<DeezerList<DeezerTrack>>(`/search?q=${encodeURIComponent(query)}&limit=${limit}`)
  return (res.data ?? []).filter(hasAudio).map((t) => toTrack(t))
}

export async function searchArtists(query: string, limit = 6): Promise<Artist[]> {
  const res = await get<DeezerList<DeezerArtist>>(`/search/artist?q=${encodeURIComponent(query)}&limit=${limit}`)
  return (res.data ?? []).map(toArtist)
}

function toArtist(a: DeezerArtist): Artist {
  return {
    id: `deezer:${a.id}`,
    source: 'deezer',
    sourceId: String(a.id),
    name: a.name,
    picture: a.picture_big ?? a.picture_medium,
    followers: a.nb_fan
  }
}

/** Поиск возвращает похожие имена, поэтому годится только точное совпадение. */
export async function findArtist(name: string): Promise<Artist | null> {
  const found = await searchArtists(name, 8)
  return found.find((a) => artistKey(a.name) === artistKey(name)) ?? null
}

export async function artistAlbums(id: string, artist: string): Promise<Album[]> {
  const res = await get<DeezerList<DeezerAlbum>>(`/artist/${id}/albums?limit=50`)
  return (res.data ?? []).map((a) => ({
    id: `deezer:${a.id}`,
    source: 'deezer',
    title: a.title,
    artist,
    cover: a.cover_big ?? a.cover_medium,
    releaseDate: a.release_date,
    trackCount: a.nb_tracks,
    kind: a.record_type === 'single' ? 'single' : 'album',
    link: a.link ?? `https://www.deezer.com/album/${a.id}`
  }))
}

export async function topPlaylists(limit = 12, query?: string): Promise<TopPlaylist[]> {
  const res = await get<DeezerList<DeezerPlaylist>>(query ? `/search/playlist?q=${encodeURIComponent(query)}&limit=${limit}` : `/chart/0/playlists?limit=${limit}`)
  return (res.data ?? []).map((p) => ({
    id: `deezer:${p.id}`,
    source: 'deezer',
    name: p.title,
    cover: p.picture_big,
    subtitle: p.nb_tracks ? `${p.nb_tracks} треков` : undefined,
    link: p.link ?? `https://www.deezer.com/playlist/${p.id}`
  }))
}

export async function artistPage(id: string): Promise<ArtistPage> {
  const [artist, top] = await Promise.all([
    get<DeezerArtist & { error?: { message?: string } }>(`/artist/${id}`),
    get<DeezerList<DeezerTrack>>(`/artist/${id}/top?limit=50`)
  ])
  return { artist: toArtist(artist), tracks: (top.data ?? []).filter(hasAudio).map((t) => toTrack(t)) }
}

/** Свежая ссылка на превью: в ней есть подпись со сроком действия, сохранять её нельзя. */
export async function previewUrl(id: string): Promise<string | null> {
  const t = await get<DeezerTrack & { error?: { message?: string } }>(`/track/${id}`)
  return hasAudio(t) ? t.preview! : null
}

export async function similarTracks(artistName: string, excludeId?: string): Promise<Track[]> {
  const [artist] = await searchArtists(artistName, 1)
  if (!artist) return []
  const res = await get<DeezerList<DeezerTrack>>(`/artist/${artist.sourceId}/radio?limit=25`)
  return (res.data ?? [])
    .filter(hasAudio)
    .map((t) => toTrack(t))
    .filter((t) => t.id !== excludeId)
}

/** Материал для подборки: «радио» похожей музыки и лучшие треки исполнителя. */
export async function artistCandidates(artistName: string): Promise<{ radio: Track[]; top: Track[] }> {
  const [artist] = await searchArtists(artistName, 1)
  if (!artist) return { radio: [], top: [] }
  const [radio, top] = await Promise.all([
    get<DeezerList<DeezerTrack>>(`/artist/${artist.sourceId}/radio?limit=25`),
    get<DeezerList<DeezerTrack>>(`/artist/${artist.sourceId}/top?limit=10`)
  ])
  const clean = (list: DeezerList<DeezerTrack>) => (list.data ?? []).filter(hasAudio).map((t) => toTrack(t))
  return { radio: clean(radio), top: clean(top) }
}

interface DeezerContainer {
  title: string
  picture_big?: string
  cover_big?: string
  cover_medium?: string
  tracks?: DeezerList<DeezerTrack>
  error?: { message?: string }
}

export async function importByUrl(kind: 'playlist' | 'album', id: string, link: string): Promise<ParsedPlaylist> {
  const head = await get<DeezerContainer>(`/${kind}/${id}`)
  if (!head.title) throw new SourceError('Deezer: по этой ссылке ничего не нашлось.')
  const album = kind === 'album' ? { title: head.title, cover_big: head.cover_big } : undefined
  const raw = [...(head.tracks?.data ?? [])]
  let next = head.tracks?.next
  while (next && raw.length < MAX_IMPORT) {
    const page = await get<DeezerList<DeezerTrack>>(next)
    raw.push(...(page.data ?? []))
    next = page.next
  }
  return {
    name: head.title,
    tracks: raw.filter((t) => t.readable !== false).map((t) => toTrack(t, album)),
    cover: head.picture_big ?? head.cover_big ?? head.cover_medium,
    origin: link
  }
}
