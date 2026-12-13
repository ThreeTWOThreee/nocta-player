import { stations } from '../shared/stations'
import fs from 'node:fs'
import type { ResolvedStream, SearchSourceId, Settings, Track } from '../shared/types'
import { mediaUrl } from '../shared/media.ts'
import { findLocal } from './local'
import { isSameTrack, matchQuery, pickOptions } from './match'
import { SourceError } from './net'
import { isDown } from './outage'
import * as apple from './providers/apple'
import * as audius from './providers/audius'
import * as deezer from './providers/deezer'
import * as soundcloud from './providers/soundcloud'
import * as spotify from './providers/spotify'
import * as yandex from './providers/yandex'

export function remoteUrl(url: string): string {
  return mediaUrl('remote', `/stream?u=${encodeURIComponent(url)}`)
}

export function fileUrl(path: string): string {
  return mediaUrl('file', `/stream?p=${encodeURIComponent(path)}`)
}

function coverInfo(t: Track): ResolvedStream['match'] {
  return { cover: t.cover, album: t.album, durationMs: t.durationMs, link: t.link }
}

function localStream(t: Track): ResolvedStream {
  return { url: fileUrl(t.filePath!), via: 'local', quality: 'full', match: coverInfo(t) }
}

function audiusStream(id: string): ResolvedStream {
  return { url: remoteUrl(audius.streamUrl(id)), via: 'audius', quality: 'full', versionId: id }
}

async function soundcloudStream(track: Track): Promise<ResolvedStream> {
  const stream = await soundcloud.streamFor(track.sourceId)
  return {
    url: stream.hls ? stream.url : remoteUrl(stream.url),
    hls: stream.hls,
    via: 'soundcloud',
    quality: stream.preview ? 'preview' : 'full',
    match: coverInfo(track),
    versionId: track.sourceId
  }
}

async function findOnSoundcloud(track: Track): Promise<ResolvedStream | null> {
  const found = await soundcloud.searchTracks(matchQuery(track), 12)
  const hit = found.find((c) => c.source === 'soundcloud' && !c.previewOnly && isSameTrack(track, c))
  return hit ? soundcloudStream(hit) : null
}

async function findOnAudius(track: Track): Promise<ResolvedStream | null> {
  const found = await audius.searchTracks(matchQuery(track), 10)
  const hit = found.find((c) => isSameTrack(track, c))
  if (!hit) return null
  return { ...audiusStream(hit.sourceId), match: coverInfo(hit) }
}

/** Источники опрашиваются вместе: быстрее, и Audius с его постоянными ссылками в приоритете. */
async function findFull(track: Track, settings: Settings): Promise<ResolvedStream | null> {
  const [onAudius, onSoundcloud] = await Promise.all([
    settings.sources.audius ? attempt(() => findOnAudius(track)) : null,
    settings.sources.soundcloud ? attempt(() => findOnSoundcloud(track)) : null
  ])
  return onAudius ?? onSoundcloud
}

async function findPreview(track: Track, settings: Settings): Promise<ResolvedStream | null> {
  const query = matchQuery(track)
  // Для отрывка длительность не важна: 30 секунд той же песни в другом издании лучше, чем «не найдено».
  const sameSong = (c: Track) => isSameTrack(track, c, { anyLength: true })
  // Каждый источник в своей попытке: недоступный Deezer не должен лишать превью Apple.
  const onDeezer = settings.sources.deezer
    ? await attempt(async (): Promise<ResolvedStream | null> => {
        const found = await deezer.searchTracks(query, 10)
        const hit = found.find(sameSong)
        const url = hit && (await deezer.previewUrl(hit.sourceId))
        return url ? { url: remoteUrl(url), via: 'deezer', quality: 'preview', match: coverInfo(hit) } : null
      })
    : null
  if (onDeezer) return onDeezer
  const onApple = settings.sources.apple
    ? await attempt(async (): Promise<ResolvedStream | null> => {
        const found = await apple.searchTracks(query, 10)
        const hit = found.find(sameSong)
        const url = hit && (await apple.previewUrl(hit.sourceId))
        return url ? { url: remoteUrl(url), via: 'apple', quality: 'preview', match: coverInfo(hit) } : null
      })
    : null
  if (onApple) return onApple
  const spotifyId = spotify.trackIdFromLink(track.link)
  if (!spotifyId) return null
  return attempt(async (): Promise<ResolvedStream | null> => {
    const url = await spotify.previewUrl(spotifyId)
    return url ? { url: remoteUrl(url), via: 'spotify', quality: 'preview' } : null
  })
}

/** Обложка и альбом для импортированного трека: только метаданные, без поиска звука. */
export async function findCover(track: Track, settings: Settings): Promise<Partial<Track> | null> {
  const query = matchQuery(track)
  const lookups: [boolean, () => Promise<Track[]>][] = [
    [settings.sources.yandex, () => yandex.searchTracks(query, 5)],
    [settings.sources.deezer, () => deezer.searchTracks(query, 5)],
    [settings.sources.apple, () => apple.searchTracks(query, 5)]
  ]
  for (const [enabled, search] of lookups) {
    if (!enabled) continue
    const found = await attempt(search)
    const hit = found?.find((c) => isSameTrack(track, c, { anyLength: true }))
    if (hit?.cover) return { cover: hit.cover, album: track.album ?? hit.album, durationMs: track.durationMs ?? hit.durationMs }
  }
  return null
}

/** Ошибка одного источника не должна мешать проверить следующий. */
async function attempt<T>(fn: () => Promise<T | null>): Promise<T | null> {
  try {
    return await fn()
  } catch {
    return null
  }
}

/** Версии трека на всех включённых источниках: для ручного выбора в плеере. Полные идут первыми. */
export async function findSources(track: Track, settings: Settings): Promise<Track[]> {
  const query = matchQuery(track)
  const lookups: [SearchSourceId, () => Promise<Track[]>][] = [
    ['soundcloud', () => soundcloud.searchTracks(query, 12)],
    ['audius', () => audius.searchTracks(query, 10)],
    ['deezer', () => deezer.searchTracks(query, 10)],
    ['apple', () => apple.searchTracks(query, 10)]
  ]
  const found = await Promise.all(
    lookups
      .filter(([source]) => settings.sources[source])
      .map(async ([source, search]) => {
        const list = (await attempt(search)) ?? []
        return pickOptions(track, list.filter((c) => c.source === source))
      })
  )
  const catalogOnly = track.source === 'external' || track.source === 'spotify' || track.source === 'yandex' || track.source === 'youtube'
  const own = catalogOnly ? findLocal(track) : track
  const all = new Map([...(own ? [own] : []), ...found.flat()].map((t) => [t.id, t]))
  return [...all.values()].sort((a, b) => Number(Boolean(a.previewOnly)) - Number(Boolean(b.previewOnly)))
}

/** Поток именно этой версии, без поиска замены: человек выбрал её сам. */
export async function streamOf(track: Track, settings: Settings): Promise<ResolvedStream> {
  if (track.source === 'local' && track.filePath && fs.existsSync(track.filePath)) return localStream(track)
  // Выбранная раньше версия с выключенного сервиса: плеер уйдёт на обычный поиск звука.
  if (track.source !== 'local' && !settings.sources[track.source as SearchSourceId]) {
    throw new SourceError('Этот источник выключен в настройках.')
  }
  if (track.source === 'audius') {
    return audiusStream(track.sourceId)
  }
  if (track.source === 'soundcloud') return soundcloudStream(track)
  const url =
    track.source === 'deezer'
      ? await deezer.previewUrl(track.sourceId)
      : track.source === 'apple'
        ? await apple.previewUrl(track.sourceId)
        : null
  if (!url) throw new SourceError(`«${track.title}» больше недоступен в этом источнике.`)
  return { url: remoteUrl(url), via: track.source as SearchSourceId, quality: 'preview' }
}

/**
 * Порядок поиска звука: свой файл, полный трек на Audius или SoundCloud, официальное превью.
 * Всё найденное проверяется строго: другой трек хуже, чем честное «не найдено».
 */
export async function resolveTrack(track: Track, settings: Settings): Promise<ResolvedStream> {
  if (track.source === 'radio') {
    const station = stations.find(([id]) => id === track.sourceId)
    if (!station) throw new SourceError('Неизвестная радиостанция')
    return { url: remoteUrl('https://' + station[2]), via: 'radio', quality: 'full' }
  }
  if (track.source === 'youtube' || track.source === 'yandex') {
    throw new SourceError('Этот трек доступен в плеере сервиса')
  }
  if (track.source === 'local') {
    if (!track.filePath || !fs.existsSync(track.filePath)) {
      throw new SourceError(`Файл не найден: ${track.filePath ?? track.title}`)
    }
    return localStream(track)
  }
  const on = settings.sources
  if (track.source === 'audius' && on.audius) {
    return audiusStream(track.sourceId)
  }
  // Плейлист с заблокированного сервиса должен играть хотя бы отрывками из другого источника.
  const previewIfDown = (label: string) => (isDown(label) ? attempt(() => findPreview(track, settings)) : null)
  if (track.source === 'soundcloud' && on.soundcloud) {
    try {
      return await soundcloudStream(track)
    } catch (e) {
      const preview = await previewIfDown(soundcloud.LABEL)
      if (preview) return preview
      throw e
    }
  }

  const own = findLocal(track)
  if (own?.filePath && fs.existsSync(own.filePath)) return localStream(own)

  // Каталог даёт своё превью, только если сервис включён. Выключенный не получает ни одного запроса.
  const ownPreview = (track.source === 'deezer' && on.deezer) || (track.source === 'apple' && on.apple)
  // Остальным трекам больше негде взять звук, поэтому их ищем всегда.
  if (settings.findFullVersion || !ownPreview) {
    const full = await findFull(track, settings)
    if (full) return full
  }

  if (track.source === 'deezer' && on.deezer) {
    try {
      const url = await deezer.previewUrl(track.sourceId)
      if (url) return { url: remoteUrl(url), via: 'deezer', quality: 'preview' }
    } catch (e) {
      const preview = await previewIfDown('Deezer')
      if (preview) return preview
      throw e
    }
  } else if (track.source === 'apple' && on.apple) {
    const url = await apple.previewUrl(track.sourceId)
    if (url) return { url: remoteUrl(url), via: 'apple', quality: 'preview' }
  } else {
    const preview = await attempt(() => findPreview(track, settings))
    if (preview) return preview
  }
  throw new SourceError(`«${track.title}» не найден в доступных источниках.`)
}
