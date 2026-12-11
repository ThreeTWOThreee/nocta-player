import { artistKey } from '../../shared/recommend'
import type { Album, Artist, ArtistPage, ParsedPlaylist, Track } from '../../shared/types'
import { getJson, SourceError } from '../net'
import {
  parseYoutubeUrl,
  parseYtArtistItem,
  parseYtSongItem,
  parseYtTwoRowAlbum,
  stripTopic,
  ytUpscaleThumb,
  type YtListItem,
  type YtThumb,
  type YtTwoRowItem
} from './youtubeParse'

const API = 'https://music.youtube.com/youtubei/v1'
const LABEL = 'YouTube Music'
const SONG_PARAMS = 'EgWKAQIIAWoMEAMQBBAJEAoQBRAV'
const ARTIST_PARAMS = 'EgWKAQIgAWoMEAMQBBAJEAoQBRAV'
const HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  origin: 'https://music.youtube.com',
  referer: 'https://music.youtube.com/'
}

function clientContext() {
  return {
    client: {
      clientName: 'WEB_REMIX',
      clientVersion: '1.20250101.01.00',
      hl: 'ru',
      gl: 'RU'
    }
  }
}

async function innertube<T>(endpoint: 'search' | 'browse', payload: Record<string, unknown>): Promise<T | null> {
  return getJson<T>(`${API}/${endpoint}?prettyPrint=false`, LABEL, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ context: clientContext(), ...payload })
  })
}

interface ShelfContent {
  musicResponsiveListItemRenderer?: YtListItem
  musicTwoRowItemRenderer?: YtTwoRowItem
}

interface SectionItem {
  musicShelfRenderer?: { contents?: ShelfContent[] }
  musicPlaylistShelfRenderer?: { contents?: ShelfContent[] }
  musicCarouselShelfRenderer?: { contents?: ShelfContent[] }
  musicResponsiveHeaderRenderer?: {
    title?: { runs?: { text?: string }[] }
    thumbnail?: { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: YtThumb[] } } }
  }
}

interface YtSearchRes {
  contents?: {
    tabbedSearchResultsRenderer?: {
      tabs?: { tabRenderer?: { content?: { sectionListRenderer?: { contents?: SectionItem[] } } } }[]
    }
  }
}

interface YtBrowseRes {
  header?: {
    musicImmersiveHeaderRenderer?: {
      title?: { runs?: { text?: string }[] }
      thumbnail?: { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: YtThumb[] } } }
    }
    musicVisualHeaderRenderer?: {
      title?: { runs?: { text?: string }[] }
      foregroundThumbnail?: { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: YtThumb[] } } }
    }
    musicDetailHeaderRenderer?: {
      title?: { runs?: { text?: string }[] }
      thumbnail?: { croppedSquareThumbnailRenderer?: { thumbnail?: { thumbnails?: YtThumb[] } } }
    }
  }
  contents?: {
    singleColumnBrowseResultsRenderer?: {
      tabs?: { tabRenderer?: { content?: { sectionListRenderer?: { contents?: SectionItem[] } } } }[]
    }
    twoColumnBrowseResultsRenderer?: {
      tabs?: { tabRenderer?: { content?: { sectionListRenderer?: { contents?: SectionItem[] } } } }[]
      secondaryContents?: { sectionListRenderer?: { contents?: SectionItem[] } }
    }
  }
}

function searchShelfItems(res: YtSearchRes | null): YtListItem[] {
  const tabs = res?.contents?.tabbedSearchResultsRenderer?.tabs ?? []
  const sections = tabs[0]?.tabRenderer?.content?.sectionListRenderer?.contents ?? []
  const shelf = sections.find((s) => s.musicShelfRenderer)?.musicShelfRenderer
  return (shelf?.contents ?? []).flatMap((c) => (c.musicResponsiveListItemRenderer ? [c.musicResponsiveListItemRenderer] : []))
}

export async function searchTracks(query: string, limit = 20): Promise<Track[]> {
  const res = await innertube<YtSearchRes>('search', { query, params: SONG_PARAMS })
  return searchShelfItems(res)
    .map((item) => parseYtSongItem(item))
    .filter((t): t is Track => Boolean(t))
    .slice(0, limit)
}

export async function searchArtists(query: string, limit = 8): Promise<Artist[]> {
  const res = await innertube<YtSearchRes>('search', { query, params: ARTIST_PARAMS })
  return searchShelfItems(res)
    .map((item) => parseYtArtistItem(item))
    .filter((a): a is Artist => Boolean(a))
    .slice(0, limit)
}

export async function findArtist(name: string): Promise<Artist | null> {
  const found = await searchArtists(name, 8)
  const key = artistKey(name)
  return found.find((a) => artistKey(a.name) === key) ?? null
}

function browseSections(res: YtBrowseRes | null): SectionItem[] {
  const single = res?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents ?? []
  const twoPrimary = res?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents ?? []
  const twoSecondary = res?.contents?.twoColumnBrowseResultsRenderer?.secondaryContents?.sectionListRenderer?.contents ?? []
  return [...single, ...twoPrimary, ...twoSecondary]
}

export async function artistPage(id: string): Promise<ArtistPage> {
  const res = await innertube<YtBrowseRes>('browse', { browseId: id })
  const immersive = res?.header?.musicImmersiveHeaderRenderer
  const visual = res?.header?.musicVisualHeaderRenderer
  const name = immersive?.title?.runs?.[0]?.text ?? visual?.title?.runs?.[0]?.text
  if (!name) throw new SourceError('YouTube Music: исполнитель не найден.')
  const thumbs =
    immersive?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ??
    visual?.foregroundThumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails
  const picture = thumbs?.length ? ytUpscaleThumb(thumbs[thumbs.length - 1]?.url) : undefined

  const sections = browseSections(res)
  const songShelf = sections.find((s) => s.musicShelfRenderer)?.musicShelfRenderer
  const tracks = (songShelf?.contents ?? [])
    .map((c) => parseYtSongItem(c.musicResponsiveListItemRenderer, { artist: name }))
    .filter((t): t is Track => Boolean(t))

  return {
    artist: { id: `youtube:${id}`, source: 'youtube', sourceId: id, name, picture },
    tracks
  }
}

export async function artistAlbums(id: string, fallbackArtist = ''): Promise<Album[]> {
  const res = await innertube<YtBrowseRes>('browse', { browseId: id })
  const name =
    res?.header?.musicImmersiveHeaderRenderer?.title?.runs?.[0]?.text ??
    res?.header?.musicVisualHeaderRenderer?.title?.runs?.[0]?.text ??
    fallbackArtist
  const sections = browseSections(res)
  const albums: Album[] = []
  for (const s of sections) {
    for (const c of s.musicCarouselShelfRenderer?.contents ?? []) {
      const album = parseYtTwoRowAlbum(c.musicTwoRowItemRenderer, name)
      if (album) albums.push(album)
    }
  }
  return albums
}

async function importTrackById(id: string, origin: string): Promise<ParsedPlaylist> {
  const oembed = await getJson<{ title?: string; author_name?: string; thumbnail_url?: string }>(
    `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`,
    LABEL,
    { allow404: true }
  )
  if (!oembed?.title) throw new SourceError('YouTube Music: трек не найден или недоступен.')
  const artist = stripTopic(oembed.author_name ?? '')
  const cover = oembed.thumbnail_url ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
  const track: Track = {
    id: `youtube:${id}`,
    source: 'youtube',
    sourceId: id,
    title: oembed.title.trim(),
    artist,
    cover,
    link: `https://music.youtube.com/watch?v=${id}`
  }
  return { name: track.title, tracks: [track], cover, origin }
}

async function importBrowseCollection(browseId: string, origin: string): Promise<ParsedPlaylist> {
  const res = await innertube<YtBrowseRes>('browse', { browseId })
  const sections = browseSections(res)
  const responsiveHeader = sections.find((s) => s.musicResponsiveHeaderRenderer)?.musicResponsiveHeaderRenderer
  const detailHeader = res?.header?.musicDetailHeaderRenderer
  const name = responsiveHeader?.title?.runs?.[0]?.text ?? detailHeader?.title?.runs?.[0]?.text ?? 'YouTube Music'
  const thumbs =
    responsiveHeader?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ??
    detailHeader?.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails
  const cover = thumbs?.length ? ytUpscaleThumb(thumbs[thumbs.length - 1]?.url) : undefined

  const items: YtListItem[] = []
  for (const s of sections) {
    const list = s.musicPlaylistShelfRenderer?.contents ?? s.musicShelfRenderer?.contents ?? []
    for (const c of list) {
      if (c.musicResponsiveListItemRenderer) items.push(c.musicResponsiveListItemRenderer)
    }
  }
  const tracks = items
    .map((item) => parseYtSongItem(item, { album: browseId.startsWith('MPREb') ? name : undefined, cover }))
    .filter((t): t is Track => Boolean(t))

  if (!tracks.length) throw new SourceError('YouTube Music: плейлист или альбом пуст либо закрыт.')
  return { name, tracks, cover: cover ?? tracks[0]?.cover, origin }
}

export async function importByUrl(link: string): Promise<ParsedPlaylist> {
  const target = parseYoutubeUrl(link)
  if (!target) throw new SourceError('YouTube Music: нужна ссылка на трек, альбом или плейлист.')
  if (target.kind === 'track') return importTrackById(target.id, link)
  if (target.kind === 'album') return importBrowseCollection(target.browseId, link)
  const browseId = target.id.startsWith('VL') ? target.id : `VL${target.id}`
  return importBrowseCollection(browseId, link)
}
