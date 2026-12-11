import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicTrack } from '../server/protocol.ts'
import { parseYandexUrl, ymAlbum, ymArtist, ymCover, ymTrack } from '../src/main/providers/yandexParse.ts'
import {
  parseDurationMs,
  parseYoutubeUrl,
  parseYtArtistItem,
  parseYtSongItem,
  parseYtTwoRowAlbum,
  stripTopic,
  ytUpscaleThumb
} from '../src/main/providers/youtubeParse.ts'

test('yandex: обложка заменяет %% на 400x400 и добавляет https://', () => {
  assert.equal(
    ymCover('music-avatars.music.yandex.net/get-music-content/1/abc/%%'),
    'https://music-avatars.music.yandex.net/get-music-content/1/abc/400x400'
  )
  assert.equal(ymCover(undefined), undefined)
})

test('yandex: ymTrack и ymArtist разбирают трек, версию, обложку и ссылку', () => {
  const track = ymTrack({
    id: 102686190,
    title: 'Miyagi',
    version: 'Acoustic',
    artists: [{ id: 1, name: '3YN' }, { id: 2, name: 'Guest' }],
    albums: [{ id: 21831757, title: 'Album X' }],
    durationMs: 195000,
    coverUri: 'music-avatars.music.yandex.net/get-music-content/5503671/a/%%'
  })
  assert.ok(track)
  assert.equal(track.id, 'yandex:102686190')
  assert.equal(track.source, 'yandex')
  assert.equal(track.sourceId, '102686190')
  assert.equal(track.title, 'Miyagi (Acoustic)')
  assert.equal(track.artist, '3YN, Guest')
  assert.equal(track.album, 'Album X')
  assert.equal(track.link, 'https://music.yandex.ru/album/21831757/track/102686190')
  // Трек проходит санитайзер протокола друзей и чатов.
  assert.equal(publicTrack(track)?.source, 'yandex')

  const artist = ymArtist({
    id: 4465783,
    name: 'Miyagi',
    cover: { uri: 'music-avatars.music.yandex.net/p/%%' },
    likesCount: 99000
  })
  assert.equal(artist?.id, 'yandex:4465783')
  assert.equal(artist?.picture, 'https://music-avatars.music.yandex.net/p/400x400')
  assert.equal(artist?.followers, 99000)

  const album = ymAlbum({ id: 45413680, title: 'SUSPENSE', year: 2026, trackCount: 16 }, 'Miyagi')
  assert.equal(album?.kind, 'album')
  assert.equal(album?.releaseDate, '2026-01-01')
})

test('yandex: parseYandexUrl распознаёт трек, альбом и плейлисты', () => {
  assert.deepEqual(parseYandexUrl('https://music.yandex.ru/album/21831757/track/102686190'), { kind: 'track', id: '102686190' })
  assert.deepEqual(parseYandexUrl('https://music.yandex.com/track/555'), { kind: 'track', id: '555' })
  assert.deepEqual(parseYandexUrl('https://music.yandex.ru/album/45413680'), { kind: 'album', id: '45413680' })
  assert.deepEqual(parseYandexUrl('https://music.yandex.ru/users/yamusic-bestsongs/playlists/1000'), {
    kind: 'playlist',
    owner: 'yamusic-bestsongs',
    kindId: '1000'
  })
  assert.deepEqual(parseYandexUrl('https://music.yandex.ru/playlists/lk.abc-123'), { kind: 'playlistUuid', uuid: 'lk.abc-123' })
  assert.equal(parseYandexUrl('https://music.yandex.ru/home'), null)
})

test('youtube: длительность, апскейл превью и очистка Topic', () => {
  assert.equal(parseDurationMs('4:37'), 277000)
  assert.equal(parseDurationMs('1:02:03'), 3723000)
  assert.equal(parseDurationMs('abc'), undefined)
  assert.equal(
    ytUpscaleThumb('https://lh3.googleusercontent.com/x=w120-h120-l90-rj'),
    'https://lh3.googleusercontent.com/x=w544-h544-l90-rj'
  )
  assert.equal(stripTopic('Miyagi - Topic'), 'Miyagi')
})

test('youtube: parseYtSongItem и parseYtArtistItem разбирают выдачу WEB_REMIX', () => {
  const track = parseYtSongItem({
    playlistItemData: { videoId: 'YkY4X_OaF6o' },
    flexColumns: [
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'I Got Love' }] } } },
      {
        musicResponsiveListItemFlexColumnRenderer: {
          text: {
            runs: [
              { text: 'Miyagi & Эндшпиль', navigationEndpoint: { browseEndpoint: { browseId: 'UCtIvhFHy2F8WW4AFqaGQW5A' } } },
              { text: ' • ' },
              { text: 'Hajime', navigationEndpoint: { browseEndpoint: { browseId: 'MPREb_Py4MH6DgJj0' } } },
              { text: ' • ' },
              { text: '4:37' }
            ]
          }
        }
      }
    ],
    thumbnail: {
      musicThumbnailRenderer: {
        thumbnail: { thumbnails: [{ url: 'https://yt3.googleusercontent.com/x=w120-h120-l90-rj', width: 120, height: 120 }] }
      }
    }
  })
  assert.ok(track)
  assert.equal(track.id, 'youtube:YkY4X_OaF6o')
  assert.equal(track.source, 'youtube')
  assert.equal(track.artist, 'Miyagi & Эндшпиль')
  assert.equal(track.album, 'Hajime')
  assert.equal(track.durationMs, 277000)
  assert.equal(track.cover, 'https://yt3.googleusercontent.com/x=w544-h544-l90-rj')
  assert.equal(publicTrack(track)?.source, 'youtube')

  const artist = parseYtArtistItem({
    navigationEndpoint: { browseEndpoint: { browseId: 'UCD5cWgbUDzkPcbUJ-QvCtbg' } },
    flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'MiyaGi' }] } } }],
    thumbnail: {
      musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://yt3.googleusercontent.com/a=w60-h60-l90-rj', width: 60 }] } }
    }
  })
  assert.equal(artist?.id, 'youtube:UCD5cWgbUDzkPcbUJ-QvCtbg')
  assert.equal(artist?.name, 'MiyaGi')

  const album = parseYtTwoRowAlbum(
    {
      navigationEndpoint: { browseEndpoint: { browseId: 'MPREb_Py4MH6DgJj0' } },
      title: { runs: [{ text: 'I Got Love' }] },
      subtitle: { runs: [{ text: 'Сингл • 2016' }] }
    },
    'Miyagi'
  )
  assert.equal(album?.kind, 'single')
  assert.equal(album?.releaseDate, '2016-01-01')
})

test('youtube: parseYoutubeUrl распознаёт треки, youtu.be, плейлисты и альбомы', () => {
  assert.deepEqual(parseYoutubeUrl('https://music.youtube.com/watch?v=YkY4X_OaF6o'), { kind: 'track', id: 'YkY4X_OaF6o' })
  assert.deepEqual(parseYoutubeUrl('https://youtu.be/YkY4X_OaF6o?si=123'), { kind: 'track', id: 'YkY4X_OaF6o' })
  assert.deepEqual(parseYoutubeUrl('https://music.youtube.com/playlist?list=PL12345_abc'), { kind: 'playlist', id: 'PL12345_abc' })
  assert.deepEqual(parseYoutubeUrl('https://music.youtube.com/browse/MPREb_Py4MH6DgJj0'), {
    kind: 'album',
    browseId: 'MPREb_Py4MH6DgJj0'
  })
  assert.equal(parseYoutubeUrl('https://example.com/watch?v=YkY4X_OaF6o'), null)
})
