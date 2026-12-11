import { artistKey } from '../../shared/recommend'
import type { Album, Artist, ArtistPage, ParsedPlaylist, Track } from '../../shared/types'
import { getJson, SourceError } from '../net'
import { JsonFile } from '../store'
import {
  parseYandexUrl,
  ymAlbum,
  ymArtist,
  ymCover,
  ymTrack,
  type YmAlbumRaw,
  type YmArtistRaw,
  type YmTrackRaw
} from './yandexParse'

const BASE = 'https://api.music.yandex.net'
const LABEL = 'Яндекс Музыка'
const HEADERS = {
  'accept-language': 'ru',
  'x-yandex-music-client': 'YandexMusicAndroid/24023621'
}
const CHART_TTL_MS = 6 * 3_600_000

const chartFile = new JsonFile<{ at: number; tracks: Track[] }>('yandex-chart.json')
let loadingChart: Promise<Track[]> | null = null

interface YmSearchRes {
  result?: {
    tracks?: { results?: YmTrackRaw[] }
    artists?: { results?: YmArtistRaw[] }
  }
}

interface YmBriefRes {
  result?: {
    artist?: YmArtistRaw
    popularTracks?: YmTrackRaw[]
    albums?: YmAlbumRaw[]
  }
}

interface YmChartRes {
  result?: {
    chart?: {
      tracks?: { track?: YmTrackRaw }[]
    }
  }
}

interface YmAlbumWithTracksRes {
  result?: YmAlbumRaw & { volumes?: YmTrackRaw[][] }
}

interface YmPlaylistRes {
  result?: {
    title?: string
    cover?: { uri?: string }
    ogImage?: string
    tracks?: { track?: YmTrackRaw }[]
  }
}

export async function searchTracks(query: string, limit = 20): Promise<Track[]> {
  const res = await getJson<YmSearchRes>(
    `${BASE}/search?text=${encodeURIComponent(query)}&type=track&page=0`,
    LABEL,
    { headers: HEADERS }
  )
  return (res?.result?.tracks?.results ?? [])
    .map(ymTrack)
    .filter((t): t is Track => Boolean(t))
    .slice(0, limit)
}

export async function searchArtists(query: string, limit = 8): Promise<Artist[]> {
  const res = await getJson<YmSearchRes>(
    `${BASE}/search?text=${encodeURIComponent(query)}&type=artist&page=0`,
    LABEL,
    { headers: HEADERS }
  )
  return (res?.result?.artists?.results ?? [])
    .map(ymArtist)
    .filter((a): a is Artist => Boolean(a))
    .slice(0, limit)
}

export async function findArtist(name: string): Promise<Artist | null> {
  const found = await searchArtists(name, 8)
  const key = artistKey(name)
  return found.find((a) => artistKey(a.name) === key) ?? null
}

async function briefInfo(id: string): Promise<YmBriefRes['result'] | null> {
  const res = await getJson<YmBriefRes>(`${BASE}/artists/${encodeURIComponent(id)}/brief-info`, LABEL, {
    headers: HEADERS,
    allow404: true
  })
  return res?.result ?? null
}

export async function artistPage(id: string): Promise<ArtistPage> {
  const brief = await briefInfo(id)
  const artist = ymArtist(brief?.artist)
  if (!artist) throw new SourceError('Яндекс Музыка: исполнитель не найден.')
  const tracks = (brief?.popularTracks ?? []).map(ymTrack).filter((t): t is Track => Boolean(t))
  return { artist, tracks }
}

export async function artistAlbums(id: string, fallbackArtist = ''): Promise<Album[]> {
  const brief = await briefInfo(id)
  const name = brief?.artist?.name ?? fallbackArtist
  return (brief?.albums ?? []).map((a) => ymAlbum(a, name)).filter((a): a is Album => Boolean(a))
}

async function loadChart(): Promise<Track[]> {
  const res = await getJson<YmChartRes>(`${BASE}/landing3/chart`, LABEL, { headers: HEADERS })
  return (res?.result?.chart?.tracks ?? [])
    .map((entry) => ymTrack(entry.track))
    .filter((t): t is Track => Boolean(t))
}

async function refreshChart(saved: { tracks: Track[] } | null): Promise<Track[]> {
  try {
    const tracks = await loadChart()
    if (tracks.length) await chartFile.write({ at: Date.now(), tracks })
    return tracks.length ? tracks : (saved?.tracks ?? [])
  } catch (e) {
    if (saved?.tracks.length) return saved.tracks
    throw e
  }
}

export function russianChart(): Promise<Track[]> {
  const saved = chartFile.read()
  if (saved && Date.now() - saved.at < CHART_TTL_MS) return Promise.resolve(saved.tracks)
  loadingChart ??= refreshChart(saved).finally(() => {
    loadingChart = null
  })
  return loadingChart
}

export async function importByUrl(link: string): Promise<ParsedPlaylist> {
  const target = parseYandexUrl(link)
  if (!target) throw new SourceError('Яндекс Музыка: нужна ссылка на трек, альбом или плейлист.')

  if (target.kind === 'track') {
    const res = await getJson<{ result?: YmTrackRaw[] }>(`${BASE}/tracks/${encodeURIComponent(target.id)}`, LABEL, {
      headers: HEADERS
    })
    const track = ymTrack(res?.result?.[0])
    if (!track) throw new SourceError('Яндекс Музыка: трек не найден.')
    return { name: track.title, tracks: [track], cover: track.cover, origin: link }
  }

  if (target.kind === 'album') {
    const res = await getJson<YmAlbumWithTracksRes>(
      `${BASE}/albums/${encodeURIComponent(target.id)}/with-tracks`,
      LABEL,
      { headers: HEADERS }
    )
    const album = res?.result
    const cover = ymCover(album?.coverUri)
    const tracks = (album?.volumes ?? [])
      .flat()
      .map((raw) => ymTrack({ ...raw, coverUri: raw.coverUri ?? album?.coverUri }))
      .filter((t): t is Track => Boolean(t))
    if (!tracks.length) throw new SourceError('Яндекс Музыка: альбом пуст или недоступен.')
    return { name: album?.title ?? 'Альбом Яндекс Музыки', tracks, cover, origin: link }
  }

  const endpoint =
    target.kind === 'playlist'
      ? `${BASE}/users/${encodeURIComponent(target.owner)}/playlists/${encodeURIComponent(target.kindId)}`
      : `${BASE}/playlist/${encodeURIComponent(target.uuid)}`

  const res = await getJson<YmPlaylistRes>(endpoint, LABEL, { headers: HEADERS, allow404: true })
  const pl = res?.result
  const tracks = (pl?.tracks ?? []).map((entry) => ymTrack(entry.track)).filter((t): t is Track => Boolean(t))
  if (!tracks.length) {
    throw new SourceError('Яндекс Музыка: плейлист закрыт, пуст или не найден.')
  }
  return {
    name: pl?.title ?? 'Плейлист Яндекс Музыки',
    tracks,
    cover: ymCover(pl?.cover?.uri ?? pl?.ogImage),
    origin: link
  }
}
