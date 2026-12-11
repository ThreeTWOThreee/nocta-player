import type { Album, Artist, Track } from '../../shared/types.ts'

export interface YtRun {
  text?: string
  navigationEndpoint?: {
    browseEndpoint?: { browseId?: string }
    watchEndpoint?: { videoId?: string }
  }
}

export interface YtThumb {
  url?: string
  width?: number
  height?: number
}

export interface YtListItem {
  playlistItemData?: { videoId?: string }
  navigationEndpoint?: { browseEndpoint?: { browseId?: string } }
  overlay?: {
    musicItemThumbnailOverlayRenderer?: {
      content?: {
        musicPlayButtonRenderer?: {
          playNavigationEndpoint?: { watchEndpoint?: { videoId?: string } }
        }
      }
    }
  }
  thumbnail?: { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: YtThumb[] } } }
  flexColumns?: { musicResponsiveListItemFlexColumnRenderer?: { text?: { runs?: YtRun[] } } }[]
  fixedColumns?: { musicResponsiveListItemFixedColumnRenderer?: { text?: { runs?: YtRun[] } } }[]
}

export interface YtTwoRowItem {
  title?: { runs?: YtRun[] }
  subtitle?: { runs?: YtRun[] }
  navigationEndpoint?: { browseEndpoint?: { browseId?: string } }
  thumbnailRenderer?: { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: YtThumb[] } } }
}

export type YoutubeUrlTarget =
  | { kind: 'track'; id: string }
  | { kind: 'playlist'; id: string }
  | { kind: 'album'; browseId: string }

const DURATION_RE = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/
const IGNORED_LABELS = new Set(['песня', 'видео', 'трек', 'song', 'video', 'track', 'альбом', 'сингл', 'album', 'single', 'ep'])
const VIEWS_RE = /\b(прослушиван|просмотр|play|view|слушател|подписчик|subscriber)/i

export function ytUpscaleThumb(url?: string): string | undefined {
  if (!url) return undefined
  if (/=w\d+-h\d+/.test(url)) return url.replace(/=w\d+-h\d+[^&]*/g, '=w544-h544-l90-rj')
  if (/=s\d+/.test(url)) return url.replace(/=s\d+[^&]*/g, '=s544-c-k-c0x00ffffff-no-rj')
  return url
}

export function parseDurationMs(text?: string): number | undefined {
  const m = text?.trim().match(DURATION_RE)
  if (!m) return undefined
  const hours = m[1] ? Number(m[1]) : 0
  const mins = Number(m[2])
  const secs = Number(m[3])
  const total = (hours * 3600 + mins * 60 + secs) * 1000
  return total > 0 ? total : undefined
}

function bestThumb(thumbs?: YtThumb[]): string | undefined {
  if (!thumbs?.length) return undefined
  const best = [...thumbs].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]
  return ytUpscaleThumb(best?.url)
}

function runsText(runs?: YtRun[]): string {
  return (runs ?? []).map((r) => r.text ?? '').join('').trim()
}

export function parseYtSongItem(
  item?: YtListItem | null,
  fallback?: { artist?: string; album?: string; cover?: string }
): Track | null {
  if (!item) return null
  const col0Runs = item.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? []
  const col1Runs = item.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? []
  const col2Runs = item.flexColumns?.[2]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? []
  const fixedRuns = item.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs ?? []

  const videoId =
    item.playlistItemData?.videoId ??
    item.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ??
    col0Runs.find((r) => r.navigationEndpoint?.watchEndpoint?.videoId)?.navigationEndpoint?.watchEndpoint?.videoId

  const title = runsText(col0Runs)
  if (!videoId || !title) return null

  const artistNames: string[] = []
  const plainParts: string[] = []
  let album = fallback?.album
  let durationMs = parseDurationMs(runsText(fixedRuns))

  for (const run of [...col1Runs, ...col2Runs]) {
    const text = (run.text ?? '').trim()
    if (!text || text === '•' || text === ',' || text === '&') continue
    const dur = parseDurationMs(text)
    if (dur && !durationMs) {
      durationMs = dur
      continue
    }
    const browseId = run.navigationEndpoint?.browseEndpoint?.browseId
    if (browseId?.startsWith('UC')) {
      artistNames.push(text)
      continue
    }
    if (browseId?.startsWith('MPREb')) {
      album = text
      continue
    }
    const low = text.toLowerCase()
    if (IGNORED_LABELS.has(low) || VIEWS_RE.test(text) || /^\d{4}$/.test(text)) continue
    plainParts.push(text)
  }

  const artist = (artistNames.length ? artistNames.join(', ') : plainParts[0] ?? fallback?.artist ?? '').trim()
  const cover = bestThumb(item.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails) ?? fallback?.cover

  return {
    id: `youtube:${videoId}`,
    source: 'youtube',
    sourceId: videoId,
    title,
    artist,
    album,
    durationMs,
    cover,
    link: `https://music.youtube.com/watch?v=${videoId}`
  }
}

export function parseYtArtistItem(item?: YtListItem | null): Artist | null {
  if (!item) return null
  const id = item.navigationEndpoint?.browseEndpoint?.browseId
  const name = runsText(item.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs)
  if (!id || !name || !id.startsWith('UC')) return null
  return {
    id: `youtube:${id}`,
    source: 'youtube',
    sourceId: id,
    name,
    picture: bestThumb(item.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails)
  }
}

export function parseYtTwoRowAlbum(item?: YtTwoRowItem | null, fallbackArtist = ''): Album | null {
  if (!item) return null
  const browseId = item.navigationEndpoint?.browseEndpoint?.browseId
  const title = runsText(item.title?.runs)
  if (!browseId || !title || !browseId.startsWith('MPREb')) return null
  const subtitle = runsText(item.subtitle?.runs)
  const year = subtitle.match(/\b(19|20)\d{2}\b/)?.[0]
  const isSingle = /(?:^|[^\p{L}])(сингл|single|ep)(?:$|[^\p{L}])/iu.test(subtitle)
  return {
    id: `youtube:${browseId}`,
    source: 'youtube',
    title,
    artist: fallbackArtist,
    cover: bestThumb(item.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails),
    releaseDate: year ? `${year}-01-01` : undefined,
    kind: isSingle ? 'single' : 'album',
    link: `https://music.youtube.com/browse/${browseId}`
  }
}

export function stripTopic(author: string): string {
  return author.replace(/\s*[-–—]\s*Topic$/i, '').trim()
}

export function parseYoutubeUrl(link: string): YoutubeUrlTarget | null {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  const host = url.hostname.replace(/^(www|m)\./, '').toLowerCase()
  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0]
    return id && /^[\w-]{11}$/.test(id) ? { kind: 'track', id } : null
  }
  if (host !== 'youtube.com' && host !== 'music.youtube.com') return null

  const browse = url.pathname.match(/\/browse\/(MPREb[\w-]+)/)
  if (browse) return { kind: 'album', browseId: browse[1] }

  const list = url.searchParams.get('list')
  if (url.pathname.startsWith('/playlist') && list && /^[\w-]+$/.test(list)) {
    return { kind: 'playlist', id: list }
  }

  const v = url.searchParams.get('v')
  if (v && /^[\w-]{11}$/.test(v)) return { kind: 'track', id: v }

  const shorts = url.pathname.match(/\/shorts\/([\w-]{11})/)
  if (shorts) return { kind: 'track', id: shorts[1] }

  if (list && /^[\w-]+$/.test(list)) return { kind: 'playlist', id: list }
  return null
}
