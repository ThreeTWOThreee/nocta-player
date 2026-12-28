import type { ImageKind, Listening, PublicUser, SharedTrack } from '../../server/protocol.ts'
import type { ActivitySummary } from './activity.ts'
import type { FriendCard, FriendMessage, ProfileLayout, ShareImages, SharedPlaylistInfo } from './friends.ts'
import type { Candidate, PlayEvent, Seed } from './recommend.ts'
import type { ListPatch } from './sync.ts'
import { DEFAULT_CUSTOM_THEME, type CustomTheme, type ThemeId } from './themes.ts'

export type { CustomTheme, ThemeId }

export type SourceId = 'local' | 'soundcloud' | 'yandex' | 'youtube' | 'audius' | 'deezer' | 'apple' | 'spotify' | 'external' | 'radio'
export type SearchSourceId = Exclude<SourceId, 'external' | 'spotify' | 'radio'>

/** Где источник даёт треки: в ленте рекомендаций, в поиске или везде. Звук для игры он ищет всегда, пока включён. */
export type SourceScope = 'all' | 'feed' | 'search'

export interface Track {
  id: string
  source: SourceId
  sourceId: string
  title: string
  artist: string
  album?: string
  durationMs?: number
  cover?: string
  link?: string
  isrc?: string
  filePath?: string
  /** Источник отдаёт только 30-секундный отрывок. */
  previewOnly?: boolean
  /** Прослушивания на самом сервисе в момент поиска. Без ключей их отдают только SoundCloud и Audius. */
  plays?: number
}

/** Комментарий к треку на его сервисе. Только для чтения: писать туда можно лишь из личного аккаунта. */
export interface SourceComment {
  id: string
  text: string
  author: string
  avatar?: string
  /** Момент трека, к которому оставлен комментарий. */
  atSec?: number
  createdAt: number
}

/** Свежая статистика трека на его сервисе. */
export interface SourceStats {
  plays?: number
  likes?: number
  reposts?: number
}

export interface Artist {
  id: string
  source: SourceId
  sourceId: string
  name: string
  picture?: string
  followers?: number
}

export interface Playlist {
  id: string
  name: string
  description?: string
  cover?: string
  tracks: Track[]
  origin?: string
  /** Не показывать друзьям в «любимом». */
  hiddenFromFriends?: boolean
  createdAt: number
  updatedAt: number
}

export interface MixCache {
  tracks: Track[]
  generatedAt: number
  /** Сколько прослушиваний было учтено: по разнице видно, что подборка устарела. */
  basedOnPlays: number
  cold: boolean
  /** Ключи треков из последних подборок: новая собирается в первую очередь из другого. */
  seen?: string[]
  /** Подборка из прошлой версии алгоритма собирается заново, не дожидаясь срока. */
  version?: number
}

export interface LibraryData {
  playlists: Playlist[]
  liked: Track[]
  /** «Не нравится»: не попадают в рекомендации, на главную, в похожие и в чужие подборки; поиск и свои плейлисты их показывают. */
  disliked?: Track[]
  history: Track[]
  plays?: PlayEvent[]
  mix?: MixCache
  session?: PlayerSession
  /** Версия, которую человек выбрал сам: id трека и выбранный вариант. */
  sourceChoices?: Record<string, Track>
  followed?: FollowedArtist[]
  /** Номер последней правки синхронизации, которую окно применило: пока он меньше, медиатека не сверяется. */
  syncRev?: number
}

/** Правка медиатеки, пришедшая с другого устройства. Окно применяет её поверх своего состояния. */
export interface LibraryPatch {
  rev: number
  liked: ListPatch<Track>
  playlists: ListPatch<Playlist>
  followed: ListPatch<FollowedArtist>
  disliked: ListPatch<Track>
  history?: ListPatch<Track>
}

export interface SyncStatus {
  /** Аккаунт есть, синхронизация работает. */
  on: boolean
  state: 'idle' | 'busy' | 'error'
  /** Когда последний раз всё сошлось. */
  at?: number
  error?: string
}

/** Аккаунт на этом устройстве. */
export interface AccountInfo {
  /** Открытый ключ, null: не вошли. */
  pubkey: string | null
  device: string
}

export interface PlayerSession {
  queue: Track[]
  index: number
  positionSec: number
}

export interface SearchSection {
  source: SearchSourceId | 'spotify'
  tracks: Track[]
  artists: Artist[]
  error?: string
}

export interface ArtistPage {
  artist: Artist
  tracks: Track[]
}

export type AlbumKind = 'album' | 'single'

export interface Album {
  id: string
  source: SearchSourceId
  title: string
  artist: string
  cover?: string
  /** ГГГГ-ММ-ДД */
  releaseDate?: string
  trackCount?: number
  kind: AlbumKind
  /** Страница коллекции читает треки по этой ссылке. */
  link: string
}

/** Идентификаторы одного исполнителя в разных сервисах: имя у него общее, а номера свои. */
export type ArtistIds = Partial<Record<SearchSourceId, string>>

export interface ArtistRef {
  name: string
  source?: SourceId
  id?: string
}

export interface ArtistProfile {
  key: string
  name: string
  picture?: string
  followers?: number
  ids: ArtistIds
  tracks: Track[]
  albums: Album[]
}

export interface ArtistTop {
  tracks: Track[]
  url: string
}

export interface FollowedArtist {
  key: string
  name: string
  picture?: string
  ids: ArtistIds
  followedAt: number
}

export interface Release {
  id: string
  artist: string
  title: string
  cover?: string
  /** ГГГГ-ММ-ДД */
  date: string
  kind: AlbumKind | 'track'
  source: SearchSourceId
  link?: string
  track?: Track
}

export interface TopPlaylist {
  id: string
  source: 'apple' | 'soundcloud' | 'spotify' | 'deezer'
  name: string
  cover?: string
  subtitle?: string
  link: string
}

export interface HomeFeed {
  soundcloud: Track[]
  trending: Track[]
  chart: Track[]
  /** Откуда взята русская подборка: Яндекс Музыка, Apple Music либо SoundCloud. */
  chartSource?: 'yandex' | 'apple' | 'soundcloud'
  errors: string[]
}

export interface ResolvedStream {
  url: string
  via: SearchSourceId | 'spotify' | 'radio'
  quality: 'full' | 'preview'
  /** Поток HLS: играется через hls.js, а не напрямую в элементе audio. */
  hls?: boolean
  /** Метаданные найденной версии: обложка и точная длительность, если у импортированного трека их не было. */
  match?: Partial<Pick<Track, 'cover' | 'album' | 'durationMs' | 'link'>>
  /** Номер звучащей версии на сервисе via: по нему плеер показывает её прослушивания. */
  versionId?: string
}

/** Сервис текстов не ответил: панель по этому тексту понимает, что стоит повторить самой. */
export const LYRICS_BUSY = 'Сервис текстов сейчас перегружен. Попробуйте через минуту.'

export interface LyricLine {
  timeSec: number
  text: string
}

export interface Lyrics {
  synced?: LyricLine[]
  plain?: string
  instrumental?: boolean
  /** Откуда взят текст: показывается под панелью. */
  source?: string
}

export interface ParsedPlaylist {
  name: string
  tracks: Track[]
  origin?: string
  cover?: string
  /** Подсказка, если часть файла не удалось разобрать. */
  warning?: string
}

export interface ImportResult {
  playlists: ParsedPlaylist[]
}

/** Свой профиль в режиме друзей. Картинки лежат прямо в нём ссылками data:. */
export type LocalProfile = Pick<PublicUser, 'nick' | 'name' | 'bio' | 'accent' | 'avatar' | 'banner'> & {
  /** Строка под именем. */
  status?: string
  /** Закреплённые треки, до 5. */
  pinned?: SharedTrack[]
  layout?: ProfileLayout
}

/** «Любимое» друга. Только в памяти: после перезапуска его нужно спросить заново. */
export interface FriendShelf {
  /** null: друг скрыл. */
  likes: SharedTrack[] | null
  playlists: SharedPlaylistInfo[] | null
  at: number
}

/** Человек в режиме друзей узнаётся по открытому ключу, карточка приходит от него самого. */
export interface FriendEntry {
  pubkey: string
  card: FriendCard
  since: number
  /** Когда друг был в сети в последний раз: запоминается на своём компьютере. */
  lastSeen?: number
  /** Полный профиль, если друг его присылал: «о себе», большой аватар и баннер. */
  profile?: { bio?: string; avatar?: string; banner?: string; status?: string; pinned?: SharedTrack[]; layout?: ProfileLayout }
}

/** Друг для интерфейса: к сохранённому добавлено то, что известно только сейчас. */
export interface FriendView extends FriendEntry {
  online: boolean
  listening: Listening | null
  /** Каким путём пришла последняя весть: напрямую или через ретранслятор. */
  via?: 'direct' | 'relay'
  /** Друг ведёт совместное прослушивание: к нему можно присоединиться. */
  room?: string
}

export interface FriendRequestEntry {
  pubkey: string
  card: FriendCard
  at: number
}

export type ChatStatus = 'sending' | 'sent' | 'delivered' | 'failed'

export interface ChatMessage {
  id: string
  mine: boolean
  /** Время отправителя: показывается в переписке. */
  at: number
  /** Когда сообщение появилось у нас: по нему считаются непрочитанные, часы друга могут врать. */
  got: number
  text?: string
  track?: SharedTrack
  /** Только у своих сообщений. */
  status?: ChatStatus
}

/** Переписка с другом для списка: непрочитанные, последнее сообщение и метка изменения. */
export interface ChatSummary {
  unread: number
  /** Растёт при каждом изменении: открытая переписка по ней понимает, что пора перечитать. */
  stamp: number
  last?: { mine: boolean; at: number; text: string }
}

/** Человек из поиска по нику и кто он нам. */
export interface PeopleResult {
  pubkey: string
  card: FriendCard
  relation: 'friend' | 'outgoing' | 'incoming' | null
}

export interface FriendsState {
  enabled: boolean
  /** Свой открытый ключ: окно по нему решает, кто звонит, чтобы оба не начали соединение разом. */
  me: string | null
  /** false: прямые каналы выключены (проверка запасного пути), всё идёт через ретрансляторы. */
  direct: boolean
  /** С кем сейчас открыт прямой канал. */
  connected: string[]
  /** false: шифрование Windows недоступно, ключ пропадёт после закрытия программы. */
  persistent: boolean
  code: string | null
  /** Ссылка на свой профиль nocta://u/…: открывает Nocta у друга и предлагает добавить. */
  link: string | null
  chats: Record<string, ChatSummary>
  /** Отпечаток картинок своего профиля: окно пересчитывает копии для друзей, когда он меняется. */
  imagesKey: string
  friends: FriendView[]
  incoming: FriendRequestEntry[]
  outgoing: FriendRequestEntry[]
  relays: { online: number; total: number }
}

/** Сообщение комнаты от окна: без конверта, id и время ставит отправка. */
export type RoomBody = Omit<Extract<FriendMessage, { t: 'room' }>, 'id' | 'at' | 't'>

export interface PlaybackState {
  playing: boolean
  /** Ищется звук следующего трека: плеер стоит, но это не пауза. */
  loading?: boolean
  track?: Track
  title?: string
  artist?: string
  album?: string
  cover?: string
  link?: string
  positionSec?: number
  durationSec?: number
  speed?: number
}

export interface ImportProgress {
  done: number
  total: number
}

export interface ScanProgress {
  phase: 'idle' | 'scanning' | 'done'
  done: number
  total: number
  current?: string
}

export type MotionMode = 'smooth' | 'fast' | 'off' | 'system'

/**
 * Интерфейс целиком. Original: узкая панель значков и плавающий плеер. Nebula: широкая панель, свечение, крупные заголовки.
 * Aura: стекло над живым небом из цветов обложки, разделы капсулой сверху, плеер островом снизу.
 * Liquid: жидкое стекло как на айфоне, вкладки капсулой снизу, плеер капсулой над ними.
 * Vinyl: проигрыватель пластинок, обложка крутится пластинкой, на главной ящик с пластинками.
 * Eclipse: затмение и медный акцент. Kinetic: лента обложек, каталог и очередь сбоку.
 */
export type UiStyle = 'original' | 'nebula' | 'aura' | 'liquid' | 'vinyl' | 'eclipse' | 'kinetic' | 'swell'

export const islandStyle = (style: UiStyle): boolean =>
  style === 'aura' || style === 'liquid' || style === 'eclipse'

export interface Settings {
  theme: ThemeId
  /** Цвета своей темы: действуют, когда theme равно custom. */
  customTheme: CustomTheme
  accentFromCover: boolean
  accent: string
  ambient: boolean
  wallpaperOpacity: number
  visualizer: boolean
  /** Минимальный: обложка, название, полоса времени и три кнопки, остальное по «Ещё». */
  playerLayout: 'full' | 'minimal'
  uiStyle: UiStyle
  kineticList: boolean
  kineticSplit: boolean
  /** Плеер внизу островком по центру, как в Aura, в любом интерфейсе. В Aura и Liquid он такой всегда. */
  miniIsland: boolean
  /** Размер плеера-островка, %: правый щелчок по нему или Настройки → Оформление. Только компьютер. */
  islandScale: number
  /** Aura: размер капсулы разделов, %. */
  auraDockScale: number
  /** Aura: небо пульсирует на ударах баса. */
  auraPulse: boolean
  /** Liquid: стекло прозрачное (видно, что под ним) или тонированное (читается лучше), как в iOS. */
  liquidTint: 'clear' | 'tinted'
  /** Vinyl: скорость пластинки, оборотов в минуту. */
  vinylRpm: '33' | '45'
  /** Тестовый режим плеера (Live Stage: обложка + виджеты слева, живой текст справа). */
  testPlayerMode: boolean
  motion: MotionMode
  uiScale: number

  crossfadeSec: number
  normalize: boolean
  preservePitch: boolean
  outputDevice: string
  eqEnabled: boolean
  eqPreset: string
  eqGains: number[]
  speed: number
  reverb: number
  spatial8d: boolean

  /** В микрофон (Soundpad, только ПК): устройство виртуального кабеля, микшер голоса, громкости и глобальная клавиша. */
  soundpadOutput: string
  soundpadMic: string
  soundpadMixMic: boolean
  soundpadVolume: number
  soundpadMicGain: number
  soundpadDucking: boolean
  soundpadLocalMonitor: boolean
  soundpadHotkey: string

  sources: Record<SearchSourceId, boolean>
  /** Нет записи: источник везде. */
  sourceScope: Partial<Record<SearchSourceId, SourceScope>>
  /** Источники, снятые в шторке поиска: остальное они делают как обычно. */
  searchExclude: SearchSourceId[]
  /** Искать и в Spotify, если он подключён своим Client ID. */
  spotifySearch: boolean
  findFullVersion: boolean
  folders: string[]
  /** Русская музыка в приоритете в миксе. */
  russianFirst: boolean

  closeToTray: boolean
  startOnBoot: boolean
  alwaysOnTop: boolean
  discordPresence: boolean
  onlineShareListening: boolean
  hardwareAcceleration: boolean
  resumeSession: boolean
  /** Очередь кончается: дописывать похожие треки, лента не обрывается. */
  autoContinue: boolean
  keepHistory: boolean
  activityTracking: boolean
  /** Скрывает человека ото всех и останавливает запись статистики и истории. */
  privateMode: boolean
  /** Друзья видят, что я в сети. Выключено: ни «я в сети», ни статуса никому не уходит. */
  friendsShowOnline: boolean
  /** Принимать заявки в друзья от тех, у кого есть код или кто нашёл по нику. */
  friendRequests: boolean
  /** Публиковать запись каталога, чтобы находили по нику. */
  friendsSearchable: boolean
  /** Раз в сутки отправлять разработчику зашифрованную отметку: устройство, ник, имя, версия. */
  reportToDeveloper: boolean
  /** Друзья видят последние лайки. */
  friendsShareLikes: boolean
  /** Друзья видят плейлисты, кроме скрытых по одному. */
  friendsSharePlaylists: boolean
  /** Уведомление Windows о новом сообщении, когда окно не в фокусе. */
  chatNotifications: boolean
  /** Кому видна недельная активность. */
  activityAudience: 'nobody' | 'friends'
  activityScreen: boolean
  activityTracks: boolean
  /** Приглашения в общие плейлисты: сразу, с согласием или никак. */
  playlistInvites: 'allow' | 'ask' | 'deny'
}

export const EQ_BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const

export const EQ_PRESETS: Record<string, number[]> = {
  'Ровно': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Бас': [7, 6, 4, 2, 0, 0, 0, 0, 0, 0],
  'Рок': [5, 3, 1, -1, -2, -1, 1, 3, 4, 5],
  'Поп': [-1, 0, 2, 4, 4, 2, 0, -1, -1, -1],
  'Электроника': [5, 4, 1, 0, -2, 1, 0, 2, 4, 5],
  'Хип-хоп': [6, 5, 2, 3, -1, -1, 1, 0, 2, 3],
  'Акустика': [3, 2, 1, 1, 2, 2, 3, 3, 2, 1],
  'Голос': [-3, -2, -1, 1, 3, 4, 4, 2, 0, -1],
  'Ночной': [3, 2, 1, 0, -1, -2, -2, -3, -4, -5]
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  customTheme: DEFAULT_CUSTOM_THEME,
  accentFromCover: true,
  accent: '#ffffff',
  ambient: true,
  wallpaperOpacity: 32,
  visualizer: true,
  playerLayout: 'full',
  uiStyle: 'original',
  kineticList: true,
  kineticSplit: true,
  miniIsland: false,
  islandScale: 100,
  auraDockScale: 100,
  auraPulse: true,
  liquidTint: 'clear',
  vinylRpm: '33',
  testPlayerMode: false,
  motion: 'smooth',
  uiScale: 100,

  crossfadeSec: 0,
  normalize: true,
  preservePitch: true,
  outputDevice: 'default',
  eqEnabled: false,
  eqPreset: 'Ровно',
  eqGains: EQ_PRESETS['Ровно'],
  speed: 1,
  reverb: 0,
  spatial8d: false,

  soundpadOutput: '',
  soundpadMic: 'default',
  soundpadMixMic: true,
  soundpadVolume: 0.75,
  soundpadMicGain: 1,
  soundpadDucking: true,
  soundpadLocalMonitor: true,
  soundpadHotkey: '',

  sources: { local: true, soundcloud: true, yandex: true, youtube: true, audius: true, deezer: true, apple: true },
  sourceScope: {},
  searchExclude: [],
  spotifySearch: true,
  findFullVersion: true,
  folders: [],
  russianFirst: true,

  closeToTray: false,
  startOnBoot: false,
  alwaysOnTop: false,
  discordPresence: true,
  onlineShareListening: true,
  hardwareAcceleration: true,
  resumeSession: true,
  autoContinue: true,
  keepHistory: true,
  activityTracking: true,
  privateMode: false,
  friendsShowOnline: true,
  friendRequests: true,
  friendsSearchable: true,
  reportToDeveloper: true,
  friendsShareLikes: true,
  friendsSharePlaylists: true,
  chatNotifications: true,
  activityAudience: 'nobody',
  activityScreen: true,
  activityTracks: true,
  playlistInvites: 'allow'
}

export const SOURCE_META: Record<SourceId, { name: string; color: string; note: string }> = {
  local: { name: 'Мои файлы', color: '#a1a1aa', note: 'Файлы на компьютере' },
  soundcloud: { name: 'SoundCloud', color: '#ff5500', note: 'Полные треки' },
  yandex: { name: 'Яндекс Музыка', color: '#ffcc00', note: 'Каталог, чарт России и плеер Яндекс Музыки' },
  youtube: { name: 'YouTube Music', color: '#ff0033', note: 'Встроенный плеер YouTube' },
  audius: { name: 'Audius', color: '#a855f7', note: 'Полные треки' },
  deezer: { name: 'Deezer', color: '#a238ff', note: 'Каталог и превью 30 сек' },
  apple: { name: 'Apple Music', color: '#fb5c74', note: 'Каталог и превью 30 сек' },
  spotify: { name: 'Spotify', color: '#1ed760', note: 'Каталог, звук ищется в других источниках' },
  radio: { name: 'Радио', color: '#ee8056', note: 'Прямой эфир' },
  external: { name: 'Импорт', color: '#9ca3af', note: 'Ищется при запуске' }
}

/** Свой вход в Spotify. Токены в окно не передаются. */
export interface SpotifyStatus {
  connected: boolean
  clientId: string
  name?: string
}

export interface NoctaApi {
  search(query: string): Promise<SearchSection[]>
  home(): Promise<HomeFeed>
  artistProfile(ref: ArtistRef): Promise<ArtistProfile>
  artistTop(name: string, spotifyLinks: string[]): Promise<ArtistTop | null>
  releases(artists: FollowedArtist[]): Promise<Release[]>
  searchPlaylists(query: string): Promise<TopPlaylist[]>
  topPlaylists(): Promise<TopPlaylist[]>
  similar(track: Track): Promise<Track[]>
  resolve(track: Track): Promise<ResolvedStream>
  sources(track: Track): Promise<Track[]>
  trackStats(source: SearchSourceId, sourceId: string): Promise<SourceStats | null>
  trackComments(source: SearchSourceId, sourceId: string): Promise<SourceComment[]>
  streamOf(track: Track): Promise<ResolvedStream>
  findCover(track: Track): Promise<Partial<Track> | null>
  mixCandidates(seeds: Seed[]): Promise<Candidate[]>
  lyrics(track: Track): Promise<Lyrics>

  friendsState(): Promise<FriendsState>
  friendsEnable(): Promise<FriendsState>
  friendsAdd(code: string): Promise<FriendsState>
  friendsAnswer(pubkey: string, accept: boolean): Promise<FriendsState>
  friendsRemove(pubkey: string): Promise<FriendsState>
  onFriendsChanged(cb: (state: FriendsState) => void): () => void
  /** dev: устройство друга, которому ответ (у ответа на звонок). */
  friendsSignal(to: string, kind: 'offer' | 'answer', sdp: string, dev?: string): void
  /** dev: к какому устройству друга открыт канал. */
  friendsChannel(pubkey: string, open: boolean, dev?: string): void
  friendsChannelMessage(pubkey: string, data: string): void
  onFriendsSignal(cb: (signal: { from: string; kind: 'offer' | 'answer'; sdp: string; dev?: string }) => void): () => void
  onFriendsHello(cb: (from: string) => void): () => void
  onFriendsSend(cb: (payload: { to: string; data: string }) => void): () => void
  friendsProfile(): Promise<LocalProfile>
  friendsUpdateProfile(patch: Partial<LocalProfile>): Promise<LocalProfile>
  friendsProfileImage(kind: ImageKind, bytes: Uint8Array | null): Promise<LocalProfile>
  friendsShareImages(images: ShareImages): Promise<void>
  /** ask: false только читает сохранённое, без новой просьбы другу. */
  friendsShelf(pubkey: string, ask?: boolean): Promise<FriendShelf | null>
  friendsPlaylist(pubkey: string, pid: string): Promise<{ name: string; tracks: SharedTrack[] | null }>
  onFriendsShelf(cb: (pubkey: string) => void): () => void
  /** Щелчок по уведомлению о сообщении: открыть переписку. */
  onOpenChat(cb: (pubkey: string) => void): () => void
  spotifyStatus(): Promise<SpotifyStatus>
  /** Открывает вход Spotify в браузере и ждёт его до 5 минут. */
  spotifyConnect(clientId: string): Promise<SpotifyStatus>
  spotifyCancel(): Promise<void>
  spotifyDisconnect(): Promise<SpotifyStatus>
  friendsSearch(query: string): Promise<PeopleResult[]>
  friendsAddKey(pubkey: string, name: string): Promise<FriendsState>
  friendsChat(pubkey: string): Promise<ChatMessage[]>
  friendsSendChat(pubkey: string, text: string | undefined, track: Track | undefined): Promise<void>
  friendsRetryChat(pubkey: string, id: string): Promise<void>
  friendsReadChat(pubkey: string): Promise<void>
  friendsRoomSend(to: string, body: RoomBody): Promise<boolean>
  /** Своя комната: id, участники (им можно писать, даже если они не друзья) и видна ли она друзьям в статусе. */
  friendsSetRoom(room: string | null, peers: string[], announce: boolean): void
  /** Новый код комнаты. */
  roomCode(): Promise<string>
  /** Объявление комнаты по коду на ретрансляторах, room: null снимает его. */
  roomAnnounce(code: string, room: string | null, name: string): Promise<void>
  roomFind(code: string): Promise<{ host: string; room: string; name: string }>
  onFriendsProfile(cb: (profile: LocalProfile) => void): () => void

  accountInfo(): Promise<AccountInfo>
  /** Новое устройство: код для входа, действует до expires. */
  accountLoginStart(): Promise<{ code: string; expires: number }>
  accountLoginCancel(): Promise<void>
  onAccountLogin(cb: (event: { state: 'done'; name: string } | { state: 'expired' }) => void): () => void
  accountLoginKey(text: string): Promise<FriendsState>
  /** Устройство с аккаунтом: найти новое устройство по коду с его экрана. */
  accountFindDevice(code: string): Promise<{ pubkey: string; device: string }>
  accountApproveDevice(pubkey: string): Promise<void>
  accountRecoveryKey(): Promise<string | null>
  /** wipe: стереть и медиатеку с профилем. Программа перезапускается. */
  accountLogout(wipe: boolean): Promise<void>
  syncStatus(): Promise<SyncStatus>
  syncNow(): Promise<void>
  onSyncStatus(cb: (status: SyncStatus) => void): () => void
  onSyncLibrary(cb: (patch: LibraryPatch) => void): () => void
  /** Окно свернули или убрали в трей (true) и вернули (false). */
  onWindowVisibility(cb: (hidden: boolean) => void): () => void
  /** Сбросить кэш картинок окна: оно спит, память нужнее. */
  freeMemory(): void
  onFriendsRoom(cb: (event: { from: string; via: 'direct' | 'relay'; message: Extract<FriendMessage, { t: 'room' }> }) => void): () => void

  activity(): Promise<ActivitySummary>
  clearActivity(): Promise<void>

  importUrl(url: string): Promise<ImportResult>
  importText(text: string, name: string): Promise<ImportResult>
  importFiles(paths?: string[]): Promise<ImportResult>
  onImportProgress(cb: (p: ImportProgress) => void): () => void
  exportPlaylist(playlist: Playlist): Promise<string | null>

  loadLibrary(): Promise<LibraryData>
  saveLibrary(data: LibraryData): Promise<void>
  exportBackup(): Promise<string | null>
  /** Полный бэкап: ключ восстановления (если есть аккаунт), плейлисты, лайки, статистика и настройки. */
  exportFullBackup(): Promise<string | null>
  importBackup(): Promise<boolean>

  getSettings(): Promise<Settings>
  setSettings(patch: Partial<Settings>): Promise<Settings>

  localTracks(): Promise<Track[]>
  addFolder(): Promise<Settings>
  removeFolder(folder: string): Promise<Settings>
  rescan(): Promise<Track[]>
  onScanProgress(cb: (p: ScanProgress) => void): () => void

  windowAction(action: 'minimize' | 'maximize' | 'close'): void
  setZoom(factor: number): void
  systemIsDark(): Promise<boolean>
  onSystemTheme(cb: (dark: boolean) => void): () => void
  onSourceDown(cb: (label: string) => void): () => void
  /** Сбросить кэш соединений/прокси и проверить доступность источников без перезапуска. */
  reconnectSources(): Promise<{ soundcloud: boolean }>
  onWindowState(cb: (state: { maximized: boolean; pinned: boolean }) => void): () => void
  onTrayCommand(cb: (cmd: 'toggle' | 'next' | 'prev' | `seek:${number}`) => void): () => void
  onSoundpadHotkey(cb: () => void): () => void
  soundpadHotkeyStatus(): Promise<{ shortcut: string; registered: boolean }>
  setPlaybackState(state: PlaybackState): void
  openExternal(url: string): void
  showInFolder(path: string): void
  pathForFile(file: File): string
  relaunch(): Promise<void>
  /** Где запущена программа: от этого зависят окно, трей и раскладка. */
  platform: 'windows' | 'linux' | 'android' | 'ios'
  /** Ссылка nocta://u/…, с которой запустили программу; null, если её нет или её уже забрали. */
  takeProfileLink(): Promise<string | null>
  onProfileLink(cb: (link: string) => void): () => void
  /** Новая версия на GitHub или null: нет связи, репозиторий закрыт или версия последняя. */
  checkUpdate(): Promise<import('./update').UpdateInfo | null>
  /** Только с ключом разработчика. */
  developerUsers(): Promise<import('./census').CensusUser[]>
  appInfo(): Promise<{ version: string; electron: string; chrome: string; userData: string }>
  /** Осталась ли служба автонастройки доступа из версий до 0.17.0. Не в Windows всегда false. */
  legacyAccess(): Promise<boolean>
  /** Удалить эту службу: Windows спросит разрешение администратора. */
  legacyAccessRemove(): Promise<{ ok: boolean; message: string }>
}

declare global {
  interface Window {
    nocta: NoctaApi
  }
}

const VERSION_SUFFIX =
  /\s+[-–—]\s+(?:(?:\d{4}\s*[-–—]?\s*)?(?:digital(?:ly)?\s+)?remaster(?:ed)?(?:\s+version)?(?:\s+\d{4})?|(?:original\s+)?(?:album|single|radio|mono|stereo)\s+(?:version|edit|mix)|mono|stereo|original mix)\s*$/i

/** Spotify пишет издание в названии: «Dreams - 2004 Remaster». Для поиска это та же песня. */
export function baseTitle(title: string): string {
  return title.replace(VERSION_SUFFIX, '').trim()
}

/** NFC: загрузки с Mac пишут «й» двумя символами, а знак краткой иначе выпадает вместе с пунктуацией. */
export function normalizeForMatch(s: string): string {
  return baseTitle(s.normalize('NFC'))
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\b(feat|ft|featuring)\b.*$/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}

/** Включённые источники для ленты рекомендаций или для поиска, с учётом выбранной области. */
export function sourcesFor(settings: Pick<Settings, 'sources' | 'sourceScope'>, where: 'feed' | 'search'): Settings['sources'] {
  const out = { ...settings.sources }
  for (const id of Object.keys(out) as SearchSourceId[]) {
    const scope = settings.sourceScope?.[id] ?? 'all'
    out[id] = out[id] && (scope === 'all' || scope === where)
  }
  return out
}
