// Контракт между сервером и плеером. Значимый код здесь работает и там, и там:
// плеер убирает лишнее до отправки, а сервер проверяет ещё раз и никому не верит на слово.
import type { Track } from '../src/shared/types.ts'

export const NICK_RULE = /^[a-zA-Z0-9_]{3,24}$/
export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 128
export const NAME_MAX = 40
export const BIO_MAX = 200
export const PLAYLIST_NAME_MAX = 80
export const MAX_PLAYLIST_TRACKS = 5000
export const MAX_PLAYLIST_MEMBERS = 50
export const MAX_OWN_PLAYLISTS = 100
export const IMAGE_LIMITS = { avatar: 2 * 1024 * 1024, banner: 5 * 1024 * 1024 }
/** Без обновления дольше этого человек считается вышедшим: плеер мог закрыться без прощания. */
export const ONLINE_WINDOW_MS = 90_000
export const SHARED_TRACKS = 20
export const COMMENT_MAX = 500
export const COMMENTS_PER_MINUTE = 10
export const COMMENTS_SHOWN = 100
export const PEOPLE_PAGE = 30
export const TOP_LIMIT = 50
/** Запрос до мегабайта: больше лайков плеер отправляет частями. */
export const LIKES_PER_REQUEST = 500
const ACTIVITY_DAYS = 7
const MAX_DAY_SEC = 86_400
const MAX_WEEK_SEC = ACTIVITY_DAYS * MAX_DAY_SEC
const MAX_TRACK_COUNT = 1_000_000
const DATE_RULE = /^\d{4}-\d{2}-\d{2}$/

export type ImageKind = keyof typeof IMAGE_LIMITS

export type SharedTrack = Pick<Track, 'id' | 'source' | 'sourceId' | 'title' | 'artist'> &
  Partial<Pick<Track, 'album' | 'durationMs' | 'cover' | 'link' | 'previewOnly' | 'isrc'>>

export interface PublicUser {
  id: string
  nick: string
  name: string
  bio: string
  accent: string
  avatar: string | null
  banner: string | null
}

export interface Listening {
  track: SharedTrack | null
  playing: boolean
}

export interface Friend extends PublicUser {
  online: boolean
  listening: Listening | null
  lastSeen: number | null
}

export type Audience = 'nobody' | 'friends' | 'everyone'
export type InviteMode = 'allow' | 'ask' | 'deny'

export interface Privacy {
  online: boolean
  lastSeen: Audience
  activity: Audience
  activityScreen: boolean
  activityTracks: boolean
  searchable: boolean
  friendRequests: boolean
  playlistInvites: InviteMode
}

export const DEFAULT_PRIVACY: Privacy = {
  online: true,
  lastSeen: 'friends',
  activity: 'nobody',
  activityScreen: true,
  activityTracks: true,
  searchable: true,
  friendRequests: true,
  playlistInvites: 'allow'
}

export interface ActivitySnapshot {
  days: { date: string; listenSec: number; screenSec?: number }[]
  trackCount?: number
  tracks?: { track: SharedTrack; sec: number }[]
}

export interface FriendsView {
  friends: Friend[]
  incoming: PublicUser[]
  outgoing: PublicUser[]
}

export type Relation = 'self' | 'friend' | 'incoming' | 'outgoing' | 'none'

export interface UserProfile extends PublicUser {
  relation: Relation
  online: boolean
  listening: Listening | null
  lastSeen: number | null
  activity: ActivitySnapshot | null
  acceptsRequests: boolean
}

export interface AuthResult {
  token: string
  user: PublicUser
}

export interface SharedPlaylistInfo {
  id: string
  name: string
  ownerId: string
  members: PublicUser[]
  trackCount: number
  covers: string[]
  updatedAt: number
  /** Опубликован для всех пользователей сервера. */
  public?: boolean
}

export interface TrackComment {
  id: string
  user: PublicUser
  text: string
  createdAt: number
  mine: boolean
}

/** Кто поставил лайк, не показывается: лайк это личное, наружу уходит только число. */
export interface TrackSocial {
  likes: number
  liked: boolean
  comments: TrackComment[]
}

export interface TopTrack {
  track: SharedTrack
  likes: number
}

export interface PublicPlaylistInfo {
  id: string
  name: string
  owner: PublicUser
  trackCount: number
  covers: string[]
  likes: number
  liked: boolean
  publishedAt: number
}

export interface PublicPlaylist extends PublicPlaylistInfo {
  tracks: SharedTrack[]
}

export interface PeoplePage {
  users: PublicUser[]
  total: number
}

export interface SharedPlaylist extends SharedPlaylistInfo {
  tracks: (SharedTrack & { addedBy: string | null })[]
}

export interface PlaylistInvite {
  playlist: Pick<SharedPlaylistInfo, 'id' | 'name' | 'trackCount' | 'covers'>
  from: PublicUser
  createdAt: number
}

const EDITION = /\s+[-–—]\s+(?:\d{4}\s+)?(?:digital\s+)?(?:remaster(?:ed)?|album version|radio edit|single version)(?:\s+\d{4})?\s*$/i

function keyPart(text: string): string {
  return text
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Одна песня на разных сервисах это один ключ: лайк на SoundCloud и лайк на Deezer считаются вместе. */
export function socialKey(track: { title: string; artist: string }): string {
  const artist = track.artist.split(/,|&|;|\sfeat\.?\s|\sft\.?\s/i)[0] ?? ''
  return `${keyPart(artist)}|${keyPart(track.title.replace(EDITION, ''))}`
}

const SHAREABLE = new Set<string>(['soundcloud', 'yandex', 'youtube', 'audius', 'deezer', 'apple', 'spotify', 'external'])
/** У этих источников идентификатор это «исполнитель|название», а не номер в сервисе. */
const NAMED_BY_TEXT = new Set<string>(['spotify', 'external'])

function text(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length <= max ? value : undefined
}

function httpsUrl(value: unknown): string | undefined {
  const url = text(value, 500)
  return url?.startsWith('https://') ? url : undefined
}

/**
 * Только перечисленные поля уходят другим людям. Путь к файлу не проходит:
 * по нему видны имя пользователя Windows и папки. Свой файл превращается в «название и исполнитель».
 */
export function publicTrack(raw: unknown): SharedTrack | null {
  const t = (raw ?? {}) as Partial<Track>
  const title = text(t.title, 300)?.trim()
  if (!title) return null
  const artist = text(t.artist, 300)?.trim() ?? ''
  const local = t.source === 'local'
  if (!local && !SHAREABLE.has(String(t.source))) return null

  const key = `${artist}|${title}`.toLowerCase()
  const id = local ? `external:${key}` : text(t.id, 700)
  const sourceId = local ? key : text(t.sourceId, 600)
  if (!id || !sourceId) return null
  // Этот идентификатор попадает в адреса запросов к сервисам, а приходит от другого человека.
  if (!local && !NAMED_BY_TEXT.has(String(t.source)) && !/^[\w-]+$/.test(sourceId)) return null

  const shared: SharedTrack = { id, source: local ? 'external' : t.source!, sourceId, title, artist }
  const album = text(t.album, 300)
  const cover = httpsUrl(t.cover)
  const link = httpsUrl(t.link)
  const isrc = text(t.isrc, 20)
  if (album) shared.album = album
  if (cover) shared.cover = cover
  if (link) shared.link = link
  if (isrc) shared.isrc = isrc
  if (typeof t.durationMs === 'number' && Number.isFinite(t.durationMs) && t.durationMs > 0) shared.durationMs = t.durationMs
  if (t.previewOnly === true) shared.previewOnly = true
  return shared
}

/** Черновик профиля проверяется заранее: ошибка не должна всплыть, когда появится сервер. */
export function draftProblem(nick: string, password: string): string | null {
  if (!NICK_RULE.test(nick)) return 'Никнейм: от 3 до 24 символов, латиница, цифры и подчёркивание.'
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    return `Пароль: от ${PASSWORD_MIN} до ${PASSWORD_MAX} символов.`
  }
  return null
}

/** Профиль на компьютере подчиняется тем же правилам: иначе он не перенёсся бы на сервер. */
export function profileProblem(profile: { nick?: string; name?: string; bio?: string; accent?: string }): string | null {
  const { nick, name, bio, accent } = profile
  if (nick !== undefined && !NICK_RULE.test(nick)) return 'Никнейм: от 3 до 24 символов, латиница, цифры и подчёркивание.'
  if (name !== undefined && [...name].length > NAME_MAX) return `Имя: не больше ${NAME_MAX} символов.`
  if (bio !== undefined && [...bio].length > BIO_MAX) return `О себе: не больше ${BIO_MAX} символов.`
  if (accent && !/^#[0-9a-f]{6}$/i.test(accent)) return 'Цвет профиля указан неверно.'
  return null
}

function whole(value: unknown, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max
}

/** Снимок приходит от другого человека: дальше проходят только эти поля и только в этих пределах. */
export function parseSnapshot(raw: unknown): ActivitySnapshot | null {
  const s = (raw ?? {}) as Partial<ActivitySnapshot>
  if (!Array.isArray(s.days) || s.days.length > ACTIVITY_DAYS) return null

  const days: ActivitySnapshot['days'] = []
  for (const day of s.days) {
    if (!DATE_RULE.test(String(day?.date)) || !whole(day?.listenSec, MAX_DAY_SEC)) return null
    if (day.screenSec !== undefined && !whole(day.screenSec, MAX_DAY_SEC)) return null
    const { date, listenSec, screenSec } = day
    days.push(screenSec === undefined ? { date, listenSec } : { date, listenSec, screenSec })
  }

  const snapshot: ActivitySnapshot = { days }
  if (s.trackCount !== undefined) {
    if (!whole(s.trackCount, MAX_TRACK_COUNT)) return null
    snapshot.trackCount = s.trackCount
  }
  if (s.tracks !== undefined) {
    if (!Array.isArray(s.tracks) || s.tracks.length > SHARED_TRACKS) return null
    snapshot.tracks = s.tracks.flatMap((item) => {
      const track = publicTrack(item?.track)
      return track && whole(item.sec, MAX_WEEK_SEC) ? [{ track, sec: item.sec }] : []
    })
  }
  return snapshot
}

/** Пароль нельзя отправлять открытым текстом: простой http разрешён только на своём компьютере. */
export function serverOrigin(input: string): string | null {
  try {
    const url = new URL(input.trim())
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null
    return url.origin
  } catch {
    return null
  }
}
