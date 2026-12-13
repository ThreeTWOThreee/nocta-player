import type { Track } from './types.ts'

export const stations = [
  ['retro', 'Ретро FM', 'retroserver.streamr.ru:8043/retro256.mp3'],
  ['europa', 'Европа Плюс', 'ep256.hostingradio.ru:8052/europaplus256.mp3'],
  ['road', 'Дорожное радио', 'dorognoe.hostingradio.ru/dorognoe'],
  ['nashe', 'Наше радио', 'nashe1.hostingradio.ru/nashe-128.mp3'],
  ['auto', 'Авторадио', 'pub0101.101.ru/stream/air/aac/64/100']
] as const

export const radioQueue: Track[] = stations.map(([sourceId, title]) => ({
  id: 'radio:' + sourceId, source: 'radio', sourceId, title, artist: 'Прямой эфир'
}))

export function servicePlayer(track: Track) {
  const id = track.sourceId
  if (track.source === 'youtube' && /^[\w-]{11}$/.test(id)) {
    return { embed: 'https://www.youtube.com/embed/' + id + '?autoplay=1', link: 'https://music.youtube.com/watch?v=' + id }
  }
  if (track.source === 'yandex' && /^\d+$/.test(id)) {
    const album = track.link?.match(/\/album\/(\d+)\//)?.[1]
    return {
      embed: 'https://music.yandex.ru/iframe/' + (album ? 'album/' + album + '/' : '') + 'track/' + id,
      link: 'https://music.yandex.ru/' + (album ? 'album/' + album + '/' : '') + 'track/' + id
    }
  }
  return null
}
