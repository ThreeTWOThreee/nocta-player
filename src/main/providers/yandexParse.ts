import type { Album, Artist, Track } from '../../shared/types.ts'

export interface YmArtistRaw {
  id?: number | string
  name?: string
  cover?: { uri?: string }
  likesCount?: number
}

export interface YmAlbumRaw {
  id?: number | string
  title?: string
  coverUri?: string
  year?: number
  releaseDate?: string
  trackCount?: number
  type?: string
  artists?: YmArtistRaw[]
}

export interface YmTrackRaw {
  id?: number | string
  title?: string
  version?: string
  artists?: YmArtistRaw[]
  albums?: YmAlbumRaw[]
  durationMs?: number
  coverUri?: string
}

export type YandexUrlTarget =
  | { kind: 'track'; id: string }
  | { kind: 'album'; id: string }
  | { kind: 'playlist'; owner: string; kindId: string }
  | { kind: 'playlistUuid'; uuid: string }

export function ymCover(uri?: string, size = '400x400'): string | undefined {
  if (!uri) return undefined
  const clean = uri.replace(/^https?:\/\//i, '').replace(/%%/g, size)
  return `https://${clean}`
}

export function ymTrack(raw?: YmTrackRaw | null): Track | null {
  if (!raw?.id || !raw.title) return null
  const id = String(raw.id)
  const title = raw.version && !raw.title.toLowerCase().includes(raw.version.toLowerCase()) ? `${raw.title} (${raw.version})` : raw.title
  const artist = (raw.artists ?? []).map((a) => a.name).filter(Boolean).join(', ')
  const albumObj = raw.albums?.[0]
  const cover = ymCover(raw.coverUri ?? albumObj?.coverUri)
  const link = albumObj?.id ? `https://music.yandex.ru/album/${albumObj.id}/track/${id}` : `https://music.yandex.ru/track/${id}`
  return {
    id: `yandex:${id}`,
    source: 'yandex',
    sourceId: id,
    title: title.trim(),
    artist: artist.trim(),
    album: albumObj?.title,
    durationMs: typeof raw.durationMs === 'number' && raw.durationMs > 0 ? raw.durationMs : undefined,
    cover,
    link
  }
}

export function ymArtist(raw?: YmArtistRaw | null): Artist | null {
  if (!raw?.id || !raw.name) return null
  const id = String(raw.id)
  return {
    id: `yandex:${id}`,
    source: 'yandex',
    sourceId: id,
    name: raw.name.trim(),
    picture: ymCover(raw.cover?.uri),
    followers: typeof raw.likesCount === 'number' && raw.likesCount > 0 ? raw.likesCount : undefined
  }
}

export function ymAlbum(raw?: YmAlbumRaw | null, fallbackArtist = ''): Album | null {
  if (!raw?.id || !raw.title) return null
  const id = String(raw.id)
  const artist = (raw.artists ?? []).map((a) => a.name).filter(Boolean).join(', ') || fallbackArtist
  const releaseDate = raw.releaseDate?.slice(0, 10) ?? (raw.year ? `${raw.year}-01-01` : undefined)
  const kind = raw.type === 'single' || (typeof raw.trackCount === 'number' && raw.trackCount <= 3) ? 'single' : 'album'
  return {
    id: `yandex:${id}`,
    source: 'yandex',
    title: raw.title.trim(),
    artist,
    cover: ymCover(raw.coverUri),
    releaseDate,
    trackCount: raw.trackCount,
    kind,
    link: `https://music.yandex.ru/album/${id}`
  }
}

export function parseYandexUrl(link: string): YandexUrlTarget | null {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  const p = url.pathname
  const trackMatch = p.match(/\/(?:album\/\d+\/)?track\/(\d+)/)
  if (trackMatch) return { kind: 'track', id: trackMatch[1] }
  const albumMatch = p.match(/\/album\/(\d+)/)
  if (albumMatch) return { kind: 'album', id: albumMatch[1] }
  const userPl = p.match(/\/users\/([^/]+)\/playlists\/(\d+)/)
  if (userPl) return { kind: 'playlist', owner: decodeURIComponent(userPl[1]), kindId: userPl[2] }
  const uuidPl = p.match(/\/playlists\/([A-Za-z0-9._-]+)/)
  if (uuidPl) return { kind: 'playlistUuid', uuid: uuidPl[1] }
  return null
}
