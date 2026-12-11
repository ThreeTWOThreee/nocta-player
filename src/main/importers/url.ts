import type { ImportResult, Settings } from '../../shared/types'
import { followRedirects, SourceError } from '../net'
import * as apple from '../providers/apple'
import * as audius from '../providers/audius'
import * as deezer from '../providers/deezer'
import * as soundcloud from '../providers/soundcloud'
import * as spotify from '../providers/spotify'
import * as yandex from '../providers/yandex'
import * as youtube from '../providers/youtube'
import { hostIs, parseSpotifyTrackIds } from './parsers'

const FILE_HINT = 'Подойдёт файл CSV/TXT или список «Исполнитель - Название» на вкладке «Текст».'
const SOURCE_OFF = (name: string) => new SourceError(`${name} выключен в настройках, раздел «Источники».`)
const SHORT_HOSTS = new Set(['link.deezer.com', 'deezer.page.link', 'on.soundcloud.com', 'spotify.link', 'spotify.app.link'])

export const SPOTIFY_LIST_NAME = 'Плейлист Spotify'

export async function importFromUrl(
  raw: string,
  settings: Settings,
  onProgress: (done: number, total: number) => void
): Promise<ImportResult> {
  const text = raw.trim()
  const trackIds = parseSpotifyTrackIds(text)
  if (trackIds.length > 1) return { playlists: [await spotify.importTracks(trackIds, SPOTIFY_LIST_NAME, onProgress)] }
  const spotifyUri = text.match(/^spotify:(track|album|playlist):([A-Za-z0-9]{22})$/i)
  if (spotifyUri) {
    return { playlists: [await spotify.importByUrl(`https://open.spotify.com/${spotifyUri[1].toLowerCase()}/${spotifyUri[2]}`)] }
  }

  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    throw new SourceError('Это не похоже на ссылку.')
  }
  let host = url.hostname.replace(/^www\./, '')

  if (SHORT_HOSTS.has(host)) {
    url = new URL(await followRedirects(url.href))
    host = url.hostname.replace(/^www\./, '')
  }

  const on = settings.sources
  if (hostIs(host, 'soundcloud.com')) {
    if (!on.soundcloud) throw SOURCE_OFF('SoundCloud')
    return { playlists: [await soundcloud.importByUrl(url.href)] }
  }
  if (hostIs(host, 'spotify.com')) return { playlists: [await spotify.importByUrl(url.href)] }
  if (hostIs(host, 'deezer.com')) {
    if (!on.deezer) throw SOURCE_OFF('Deezer')
    const m = url.pathname.match(/\/(playlist|album)\/(\d+)/)
    if (!m) throw new SourceError('Deezer: нужна ссылка на плейлист или альбом.')
    return { playlists: [await deezer.importByUrl(m[1] as 'playlist' | 'album', m[2], url.href)] }
  }
  if (host === 'audius.co') {
    if (!on.audius) throw SOURCE_OFF('Audius')
    return { playlists: [await audius.importByUrl(url.href)] }
  }
  if (host === 'music.apple.com' || host === 'itunes.apple.com') {
    if (!on.apple) throw SOURCE_OFF('Apple Music')
    return { playlists: [await apple.importByUrl(url.href)] }
  }
  if (['music.yandex.ru', 'music.yandex.com', 'music.yandex.by', 'music.yandex.kz', 'music.yandex.uz'].some((d) => hostIs(host, d))) {
    if (!on.yandex) throw SOURCE_OFF('Яндекс Музыка')
    return { playlists: [await yandex.importByUrl(url.href)] }
  }
  if (host === 'youtu.be' || hostIs(host, 'youtube.com')) {
    if (!on.youtube) throw SOURCE_OFF('YouTube Music')
    return { playlists: [await youtube.importByUrl(url.href)] }
  }
  if (host === 'vk.com' || host === 'vk.ru') {
    throw new SourceError(`VK Музыка пока не подключена. ${FILE_HINT}`)
  }
  throw new SourceError(`Этот сайт не поддерживается. ${FILE_HINT}`)
}
