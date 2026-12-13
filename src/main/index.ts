import fs from 'node:fs'
import v8 from 'node:v8'
import { runInNewContext } from 'node:vm'
import os from 'node:os'
import path from 'node:path'
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  session,
  shell,
  Tray
} from 'electron'
import { artistKey, type Candidate, type Seed } from '../shared/recommend'
import { resolveTheme, themeBackground } from '../shared/themes'
import type { ImageKind } from '../../server/protocol'
import type {
  AccountInfo,
  LocalProfile,
  ArtistRef,
  FollowedArtist,
  HomeFeed,
  ImportResult,
  LibraryData,
  ParsedPlaylist,
  PlaybackState,
  Playlist,
  SearchSection,
  SearchSourceId,
  Settings,
  SourceComment,
  SourceStats,
  Track
} from '../shared/types'
import { sourcesFor } from '../shared/types'
import { isProfileLink } from '../shared/friends'
import { RELEASES_API, updateFrom, type Release } from '../shared/update'
import { activityLog, activitySummary, clearActivity, initActivity, mergeActivity, stopActivity, syncActivity } from './activity'
import { artistProfile, artistTop, releases, searchSpotifyPublic, topPlaylists } from './artists'
import { DiscordPresence, pipePaths, toActivity } from './discord'
import { parsePlaylistFile, parseSpotifyTrackIds, parseTextList, toM3u } from './importers/parsers'
import { importFromUrl, SPOTIFY_LIST_NAME } from './importers/url'
import * as local from './local'
import {
  addFriend,
  addFriendByKey,
  answerRequest,
  channelMessage,
  chatHistory,
  enableFriends,
  friendsGoodbye,
  friendsPrivacyChanged,
  friendsProfile,
  friendsState,
  initFriends,
  readChat,
  removeFriend,
  retryChat,
  roomSend,
  saveProfile,
  saveProfileImage,
  saveShareImages,
  friendShelf,
  friendPlaylist,
  searchPeople,
  sendChat,
  sendSignal,
  setChannel,
  setRoom,
  updateFriendsPlayback,
  announceProfile,
  censusNames
} from './friends'
import { readCensus, sendCensus } from './friends/census'
import { announceRoom, approveDevice, cancelLogin, findDevice, findRoom, newRoomCode, startLogin } from './friends/account'
import { currentPubkey, deviceId, forgetIdentity, importSecret, parseRecoveryKey, recoveryKey, secretKey } from './friends/identity'
import {
  deliverPendingLibrary,
  forgetSync,
  friendsChanged,
  initSync,
  libraryChanged,
  profileChanged as syncProfileChanged,
  startSync,
  syncNow,
  syncStatus
} from './sync'
import { spotifyCancel, spotifyConnect, spotifyConnected, spotifyDisconnect, spotifySearch, spotifyStatus } from './spotifyAccount'
import { legacyAccessInstalled, removeLegacyAccess } from './legacyAccess'
import { findLyrics } from './lyrics'
import { isSameTrack, matchQuery } from './match'
import { getJson, onNetFailure, SourceError } from './net'
import { onOutage, resetOutage } from './outage'
import { registerProtocol, registerSchemes } from './protocol'
import * as apple from './providers/apple'
import * as audius from './providers/audius'
import * as deezer from './providers/deezer'
import * as soundcloud from './providers/soundcloud'
import * as spotify from './providers/spotify'
import * as yandex from './providers/yandex'
import * as youtube from './providers/youtube'
import { findCover, findSources, resolveTrack, streamOf } from './resolver'
import { BUILD_DISCORD_APP_ID } from '../shared/build'
import { detectSetupMode, startSetup } from './setup'
import { EMPTY_LIBRARY, isLibraryData, JsonFile, mergeSettings } from './store'

// В Windows значок окна берётся из .ico с несколькими размерами: из png панель задач рисовала мыло.
const ICON = path.join(__dirname, `../../resources/icon.${process.platform === 'win32' ? 'ico' : 'png'}`)
const MIX_SEED_CONCURRENCY = 3
/** Разные треки исполнителя дают разных соседей: иначе микс каждый раз собирался бы из одного материала. */
const MIX_ANCHORS = 2
/** Похожие на SoundCloud бывают случайными: совсем безвестные загрузки в микс не берём. Андеграунд редко набирает больше. */
const MIX_MIN_PLAYS = 2000
/** ID приложения Nocta в Discord подставляет сборка (.env или секреты GitHub). Переменная окружения нужна тестам. */
const DISCORD_APP_ID = process.env.NOCTA_DISCORD_APP_ID || BUILD_DISCORD_APP_ID

registerSchemes()
// Сборка мусора по запросу: когда окно засыпает, память отдаётся сразу, а не когда V8 решит сам.
app.commandLine.appendSwitch('js-flags', '--expose-gc')
v8.setFlagsFromString('--expose-gc')
const collectGarbage = runInNewContext('gc') as (() => void) | undefined

const setupMode = detectSetupMode()

// Установщик должен открываться и при запущенной программе, чтобы подсказать закрыть её.
// Вторая копия (Nocta уже в трее, а её открыли ярлыком) только будит первую: app.quit() не мгновенный,
// и без этой метки она успела бы запуститься целиком, писать в те же файлы и сказать друзьям «не в сети».
const primary = Boolean(setupMode) || app.requestSingleInstanceLock()
if (!primary) app.quit()

/**
 * Необработанная ошибка главного процесса уходит в errors.log, а не в окно Electron: это почти всегда сбой сети
 * в фоне (ретранслятор, источник), плеер после него работает, а окно на английском только пугает.
 * Журнал нужен, чтобы по рассказу «при запуске вылезла ошибка» найти причину.
 */
function logError(kind: string, e: unknown): void {
  try {
    const file = path.join(app.getPath('userData'), 'errors.log')
    const line = `${new Date().toISOString()} ${app.getVersion()} ${kind}: ${e instanceof Error ? e.stack : String(e)}\n`
    if (fs.existsSync(file) && fs.statSync(file).size > 200_000) fs.writeFileSync(file, line)
    else fs.appendFileSync(file, line)
  } catch {
    // Журнал не должен ронять программу сам.
  }
}
process.on('uncaughtException', (e) => logError('uncaught', e))
onNetFailure((text) => logError('net', text))
process.on('unhandledRejection', (e) => logError('rejection', e))
// Окно или служебный процесс Chromium упали: в журнал, иначе остаётся только рассказ «что-то вылезло».
app.on('render-process-gone', (_e, _w, d) => logError('render-gone', `${d.reason} ${d.exitCode}`))
app.on('child-process-gone', (_e, d) => d.reason !== 'clean-exit' && logError('child-gone', `${d.type} ${d.reason} ${d.exitCode} ${d.name ?? ''}`))

const settingsFile = new JsonFile<Settings>('settings.json')
const libraryFile = new JsonFile<LibraryData>('library.json')
const boundsFile = new JsonFile<Electron.Rectangle & { maximized?: boolean }>('window.json')

let settings = mergeSettings(settingsFile.read())
let win: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
let playback: PlaybackState = { playing: false }

const presence = setupMode ? null : new DiscordPresence(DISCORD_APP_ID, pipePaths())

if (!settings.hardwareAcceleration) app.disableHardwareAcceleration()

/** Цвет окна до первой отрисовки страницы: фон темы, чтобы запуск не мигал чужим цветом. */
function windowBackground(): string {
  return themeBackground(resolveTheme(settings.theme, nativeTheme.shouldUseDarkColors), settings.customTheme)
}

function sendWindowState(): void {
  win?.webContents.send('window-state', { maximized: win.isMaximized(), pinned: win.isAlwaysOnTop() })
}

function createWindow(): void {
  const saved = boundsFile.read()
  win = new BrowserWindow({
    width: saved?.width ?? 1240,
    height: saved?.height ?? 820,
    x: saved?.x,
    y: saved?.y,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: windowBackground(),
    titleBarStyle: 'hidden',
    icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // В собранной программе инструментов разработчика нет: только в разработке и тестах.
      devTools: !app.isPackaged,
      spellcheck: false,
      autoplayPolicy: 'no-user-gesture-required',
      // В активном окне анимации и таймеры идут без тормозов; при сворачивании в трей включаем throttling динамически.
      backgroundThrottling: false
    }
  })
  win.setAlwaysOnTop(settings.alwaysOnTop)
  if (saved?.maximized) win.maximize()

  win.once('ready-to-show', () => win?.show())
  win.on('maximize', sendWindowState)
  win.on('unmaximize', sendWindowState)
  // Свёрнутое или убранное в трей окно засыпает: интерфейс выгружает страницу и картинки, а через 5 с включается
  // backgroundThrottling (останавливается отрисовка кадров и композитинг GPU), музыка и WebRTC работают дальше.
  let throttleTimer: NodeJS.Timeout | null = null
  const visibility = (hidden: boolean) => () => {
    win?.webContents.send('window-visibility', hidden)
    if (throttleTimer) {
      clearTimeout(throttleTimer)
      throttleTimer = null
    }
    if (hidden) {
      throttleTimer = setTimeout(() => {
        if (win && (!win.isVisible() || win.isMinimized())) win.webContents.setBackgroundThrottling(true)
      }, 5000)
    } else {
      win?.webContents.setBackgroundThrottling(false)
    }
  }
  win.on('minimize', visibility(true))
  win.on('hide', visibility(true))
  win.on('restore', visibility(false))
  win.on('show', visibility(false))
  win.on('focus', () => syncActivity())
  win.on('blur', () => syncActivity())
  win.webContents.on('did-finish-load', sendWindowState)

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win?.webContents.getURL()) e.preventDefault()
  })

  win.on('close', (e) => {
    if (win) boundsFile.write({ ...win.getNormalBounds(), maximized: win.isMaximized() })
    if (settings.closeToTray && !quitting) {
      e.preventDefault()
      win?.hide()
    }
  })
  win.on('closed', () => {
    win = null
  })

  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(path.join(__dirname, '../renderer/index.html'))
}

/** Ссылка nocta://u/… из системы: при запуске лежит в аргументах, при запущенной программе приходит второй копией. */
const linkIn = (argv: string[]) => argv.find((a) => isProfileLink(a)) ?? null
let pendingLink = linkIn(process.argv)

function openProfileLink(argv: string[]): void {
  const link = linkIn(argv)
  if (!link) return
  pendingLink = link
  win?.webContents.send('profile-link', link)
}

/**
 * Отметка для списка пользователей у разработчика: устройство, ник, имя, версия. Зашифрована его ключом.
 * Не уходит из разработки и тестов, в приватном режиме и если человек выключил её в Приватности.
 */
function reportCensus(): void {
  if (!app.isPackaged || !settings.reportToDeveloper || settings.privateMode) return
  const names = censusNames()
  const sk = names ? secretKey() : null
  const note = { device: deviceId(), nick: names?.nick ?? '', name: names?.name ?? '', version: app.getVersion(), platform: process.platform, account: Boolean(sk), at: Date.now() }
  void sendCensus(note, sk).catch(() => {})
}

let censusTimer: NodeJS.Timeout | null = null
/** Аккаунт появился, сменились ник или имя: отметка уйдёт сразу, sendCensus сам решит, нужна ли она. */
function scheduleCensus(delayMs = 15_000): void {
  if (censusTimer) clearTimeout(censusTimer)
  censusTimer = setTimeout(reportCensus, delayMs)
}

const APP_ID = 'com.nocta.player'

/**
 * Ярлык «Electron» из разработки с нашим AppUserModelID (так было до 0.16.0): из-за него на панели задач
 * был значок Electron. Удаляется только ярлык, который ведёт на electron.exe и носит наше имя.
 */
function removeStrayShortcut(): void {
  if (process.platform !== 'win32' || !process.env.APPDATA) return
  const file = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Electron.lnk')
  try {
    if (!fs.existsSync(file)) return
    const link = shell.readShortcutLink(file)
    if (link.appUserModelId === APP_ID && path.basename(link.target).toLowerCase() === 'electron.exe') fs.rmSync(file)
  } catch {
    // Не прочитали или не удалили: значок останется прежним, программа работает.
  }
}

/** Только упакованная программа: иначе ссылки открывал бы голый Electron из разработки и тестов. */
function registerLinks(): void {
  // В сборке для телефона app заменён мостом без этой функции: падение здесь прервало бы весь запуск.
  if (!app.isPackaged || process.platform === 'android' || typeof app.setAsDefaultProtocolClient !== 'function') return
  // Проверка установщика: копия в песочнице не должна перенаправлять ссылки настоящей Nocta на временную папку.
  if (process.env.NOCTA_NO_LINKS === '1') return
  try {
    app.setAsDefaultProtocolClient('nocta')
  } catch {
    // Без регистрации ссылки просто не откроют программу: остальное работает.
  }
}

function showWindow(): void {
  if (!win) return createWindow()
  win.show()
  if (win.isMinimized()) win.restore()
  win.focus()
}

function updateTray(state: { playing: boolean; title?: string; artist?: string } = { playing: false }): void {
  if (!settings.closeToTray) {
    tray?.destroy()
    tray = null
    return
  }
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }))
    tray.on('click', showWindow)
  }
  const send = (cmd: string) => win?.webContents.send('tray-command', cmd)
  tray.setToolTip(state.title ? `${state.artist ? `${state.artist} — ` : ''}${state.title}` : 'Nocta')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: state.title ?? 'Nocta', enabled: false },
      { type: 'separator' },
      { label: state.playing ? 'Пауза' : 'Играть', click: () => send('toggle') },
      { label: 'Следующий', click: () => send('next') },
      { label: 'Предыдущий', click: () => send('prev') },
      { type: 'separator' },
      { label: 'Открыть Nocta', click: showWindow },
      {
        label: 'Выйти',
        click: () => {
          quitting = true
          app.quit()
        }
      }
    ])
  )
}

function syncPresence(): void {
  const hidden = !settings.discordPresence || settings.privateMode
  presence?.update(hidden ? null : toActivity(playback, Date.now()))
  updateFriendsPlayback(playback)
}

let registeredSoundpadHotkey = ''

function syncSoundpadHotkey(): { shortcut: string; registered: boolean } {
  if (typeof globalShortcut?.register !== 'function') return { shortcut: '', registered: false }
  if (registeredSoundpadHotkey) {
    try {
      globalShortcut.unregister(registeredSoundpadHotkey)
    } catch {
      // уже снято
    }
    registeredSoundpadHotkey = ''
  }
  const shortcut = (settings.soundpadHotkey || '').trim()
  if (!shortcut) return { shortcut: '', registered: false }
  try {
    const ok = globalShortcut.register(shortcut, () => {
      win?.webContents.send('soundpad-hotkey')
    })
    if (ok) registeredSoundpadHotkey = shortcut
    return { shortcut, registered: ok }
  } catch {
    return { shortcut, registered: false }
  }
}

async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const prev = settings
  settings = mergeSettings({ ...settings, ...patch })
  // Сначала действие, потом ожидание записи: если диск подведёт, приватный режим всё равно скроет человека.
  const saved = settingsFile.write(settings)
  if (prev.alwaysOnTop !== settings.alwaysOnTop) {
    win?.setAlwaysOnTop(settings.alwaysOnTop)
    sendWindowState()
  }
  if (prev.closeToTray !== settings.closeToTray) updateTray()
  if (prev.soundpadHotkey !== settings.soundpadHotkey) syncSoundpadHotkey()
  const friendsFields = ['privateMode', 'friendsShowOnline', 'friendsSearchable'] as const
  if (friendsFields.some((key) => prev[key] !== settings[key])) friendsPrivacyChanged()
  const shown = ['discordPresence', 'onlineShareListening', 'privateMode'] as const
  if (shown.some((key) => prev[key] !== settings[key])) syncPresence()
  if (prev.privateMode !== settings.privateMode || prev.activityTracking !== settings.activityTracking) syncActivity()
  if (prev.startOnBoot !== settings.startOnBoot && app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: settings.startOnBoot })
  }
  if (prev.theme !== settings.theme || prev.customTheme.bg !== settings.customTheme.bg) win?.setBackgroundColor(windowBackground())
  await saved
  return settings
}

async function search(query: string): Promise<SearchSection[]> {
  // Выключенный источник не получает запросов вовсе, а снятый в шторке поиска или оставленный только для ленты только поисковых.
  const skip = new Set(settings.searchExclude)
  const on = Object.fromEntries(Object.entries(sourcesFor(settings, 'search')).map(([id, value]) => [id, value && !skip.has(id as SearchSourceId)])) as Settings['sources']
  const q = query.trim().toLowerCase()
  const tasks: Promise<SearchSection>[] = []

  const run = async (
    source: SearchSection['source'],
    tracks: () => Promise<Track[]>,
    artists?: () => Promise<SearchSection['artists']>
  ): Promise<SearchSection> => {
    const [t, a] = await Promise.allSettled([tracks(), artists ? artists() : Promise.resolve([])])
    const failed = t.status === 'rejected' ? t.reason : undefined
    return {
      source,
      tracks: t.status === 'fulfilled' ? t.value : [],
      artists: a.status === 'fulfilled' ? a.value : [],
      error: failed ? (failed as Error).message : undefined
    }
  }

  if (on.local) {
    const words = q.split(/\s+/).filter(Boolean)
    tasks.push(
      run('local', async () =>
        local
          .allTracks()
          .filter((t) => {
            const text = `${t.artist} ${t.title} ${t.album ?? ''}`.toLowerCase()
            return words.every((w) => text.includes(w))
          })
          .slice(0, 20)
      )
    )
  }
  if (on.soundcloud) {
    tasks.push(run('soundcloud', () => soundcloud.searchTracks(query), () => soundcloud.searchArtists(query)))
  }
  if (on.yandex) {
    tasks.push(run('yandex', () => yandex.searchTracks(query), () => yandex.searchArtists(query)))
  }
  if (on.youtube) {
    tasks.push(run('youtube', () => youtube.searchTracks(query), () => youtube.searchArtists(query)))
  }
  // Spotify: с подключённым OAuth — официальный поиск Web API; без входа — публичный каталог (артисты и хиты) с воспроизведением через SoundCloud/Audius или превью.
  if (settings.spotifySearch) {
    tasks.push(run('spotify', () => (spotifyConnected() ? spotifySearch(query) : searchSpotifyPublic(query))))
  }
  if (on.audius) tasks.push(run('audius', () => audius.searchTracks(query), () => audius.searchArtists(query)))
  if (on.deezer) tasks.push(run('deezer', () => deezer.searchTracks(query), () => deezer.searchArtists(query)))
  if (on.apple) tasks.push(run('apple', () => apple.searchTracks(query)))
  return Promise.all(tasks)
}

/** Чарт России: сначала Яндекс Музыка (100 свежих русских треков), затем Apple Music, иначе SoundCloud. */
async function russianChart(): Promise<Pick<HomeFeed, 'chart' | 'chartSource'>> {
  const on = sourcesFor(settings, 'feed')
  if (on.yandex) {
    try {
      const chart = await yandex.russianChart()
      if (chart.length) return { chart, chartSource: 'yandex' }
    } catch (e) {
      if (!on.apple && !on.soundcloud) throw e
    }
  }
  if (on.apple) {
    try {
      const chart = await apple.russianChart()
      if (chart.length) return { chart, chartSource: 'apple' }
    } catch (e) {
      if (!on.soundcloud) throw e
    }
  }
  return on.soundcloud ? { chart: await soundcloud.russianHits(), chartSource: 'soundcloud' } : { chart: [] }
}

async function home(): Promise<HomeFeed> {
  const feed = sourcesFor(settings, 'feed')
  const [s, t, c] = await Promise.allSettled([
    feed.soundcloud ? soundcloud.trending() : Promise.resolve([]),
    feed.audius ? audius.trending() : Promise.resolve([]),
    russianChart()
  ])
  const value = (r: PromiseSettledResult<Track[]>) => (r.status === 'fulfilled' ? r.value : [])
  const errors = [s, t, c].flatMap((r) => (r.status === 'rejected' ? (r.reason as Error).message : []))
  const russian = c.status === 'fulfilled' ? c.value : { chart: [] }
  return { soundcloud: value(s), trending: value(t), ...russian, errors }
}

/** Трек на SoundCloud для поиска похожих: свой, если он оттуда, иначе та же песня, найденная поиском. */
const scAnchors = new Map<string, string | null>()
async function soundcloudAnchor(track: Track): Promise<string | null> {
  if (track.source === 'soundcloud') return track.sourceId
  if (scAnchors.has(track.id)) return scAnchors.get(track.id)!
  const found = await soundcloud.searchTracks(matchQuery(track), 8).catch(() => [])
  const anchor = found.find((t) => t.source === 'soundcloud' && isSameTrack(track, t, { anyLength: true }))?.sourceId ?? null
  scAnchors.set(track.id, anchor)
  return anchor
}

/**
 * Похожие для микса. Опорный трек (seed.key) даёт соседей именно этой песни на SoundCloud; опорный исполнитель
 * (старый вид) даёт соседей пары его случайных треков. Радио Deezer одно на исполнителя, сколько бы его треков ни было.
 */
async function mixCandidates(seeds: Seed[]): Promise<Candidate[]> {
  const out: Candidate[] = []
  const add = (tracks: Track[], seed: Seed, kind: Candidate['kind']) => {
    tracks.forEach((track, rank) => out.push({ track, seedArtist: seed.artist, ...(seed.key ? { seed: seed.key } : {}), rank, kind }))
  }
  const radioDone = new Set<string>()
  const feed = sourcesFor(settings, 'feed')
  const collect = async (seed: Seed) => {
    if (feed.soundcloud) {
      if (seed.key && seed.track) {
        const anchor = await soundcloudAnchor(seed.track)
        if (anchor) add(await soundcloud.relatedTracks(anchor, 25, MIX_MIN_PLAYS).catch(() => []), seed, 'related')
      } else {
        const found = await soundcloud.searchTracks(seed.artist, 12).catch(() => [])
        const own = found.filter((t) => t.source === 'soundcloud' && artistKey(t.artist) === artistKey(seed.artist))
        const anchors = seed.track?.source === 'soundcloud' ? [seed.track, ...own] : own
        const chosen = [...new Map(anchors.map((t) => [t.id, t])).values()].sort(() => Math.random() - 0.5).slice(0, MIX_ANCHORS)
        for (const anchor of chosen) add(await soundcloud.relatedTracks(anchor.sourceId, 20, MIX_MIN_PLAYS).catch(() => []), seed, 'related')
      }
    }
    const artist = artistKey(seed.artist)
    if (feed.deezer && !radioDone.has(artist)) {
      radioDone.add(artist)
      const { radio, top } = await deezer.artistCandidates(seed.artist).catch(() => ({ radio: [], top: [] }))
      add(radio, seed, 'radio')
      add(top, seed, 'top')
    }
  }
  const queue = [...seeds]
  await Promise.all(
    Array.from({ length: MIX_SEED_CONCURRENCY }, async () => {
      for (let seed = queue.shift(); seed; seed = queue.shift()) await collect(seed)
    })
  )
  return out
}

const IMPORT_EXTENSIONS = ['m3u', 'm3u8', 'pls', 'xspf', 'csv', 'tsv', 'json', 'xml', 'txt']
const MAX_IMPORT_BYTES = 256 * 1024 * 1024

async function importPaths(paths: string[]): Promise<ImportResult> {
  const playlists: ParsedPlaylist[] = []
  const audio: Track[] = []
  for (const file of paths) {
    if (local.AUDIO_EXTENSIONS.has(path.extname(file).toLowerCase())) {
      audio.push(await local.readTrack(file))
      continue
    }
    const { size } = await fs.promises.stat(file)
    if (size > MAX_IMPORT_BYTES) throw new SourceError(`Файл слишком большой: ${path.basename(file)}`)
    const content = await fs.promises.readFile(file, 'utf8')
    try {
      playlists.push(...parsePlaylistFile(path.basename(file), content, path.dirname(file)))
    } catch (e) {
      throw new SourceError(`${path.basename(file)}: ${(e as Error).message}`)
    }
  }
  if (audio.length) playlists.push({ name: 'Новые файлы', tracks: audio })
  return { playlists }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toPlainError(fn: (...args: any[]) => unknown) {
  return async (_e: Electron.IpcMainInvokeEvent, ...args: unknown[]) => {
    try {
      return { ok: true, value: await fn(...args) }
    } catch (e) {
      const known = e instanceof SourceError || e instanceof SyntaxError
      if (!known) logError('action', e)
      return { ok: false, error: known ? (e as Error).message : `Внутренняя ошибка: ${(e as Error).message}` }
    }
  }
}

const backupFilter = [{ name: 'Резервная копия Nocta', extensions: ['json'] }]

/** Сброс кэша прокси, DNS и застрявших сокетов (смена VPN/обхода без перезапуска Nocta). */
async function resetNetworkState(): Promise<void> {
  resetOutage()
  soundcloud.resetConnection()
  const ses = session?.defaultSession
  if (!ses) return
  await Promise.allSettled([
    ses.forceReloadProxyConfig?.(),
    ses.clearHostResolverCache?.(),
    ses.closeAllConnections?.()
  ])
}

const importProgress = (done: number, total: number) => win?.webContents.send('import-progress', { done, total })

const handlers = {
  search,
  home,
  artistProfile: (ref: ArtistRef) => artistProfile(ref, settings),
  artistTop: (name: string, links: string[]) => artistTop(name, links),
  releases: (artists: FollowedArtist[]) => releases(artists, settings),
  searchPlaylists: async (query: string) => {
    const on = sourcesFor(settings, 'search')
    const skip = new Set(settings.searchExclude)
    const q = query.trim()
    if (!q) return []
    const tasks = []
    if (on.soundcloud && !skip.has('soundcloud')) tasks.push(soundcloud.topPlaylists(q))
    if (on.deezer && !skip.has('deezer')) tasks.push(deezer.topPlaylists(20, q))
    const results = await Promise.allSettled(tasks)
    if (tasks.length && results.every(r => r.status === 'rejected')) throw new Error('Сервисы плейлистов недоступны')
    return results.flatMap(r => r.status === 'fulfilled' ? r.value : [])
  },
  topPlaylists: () => topPlaylists({ ...settings, sources: sourcesFor(settings, 'feed') }),
  similar: async (track: Track) => {
    const feed = sourcesFor(settings, 'feed')
    if (feed.soundcloud) {
      const found = track.source === 'soundcloud' ? [track] : await soundcloud.searchTracks(matchQuery(track), 8).catch(() => [])
      const anchor = found.find((t) => t.source === 'soundcloud' && isSameTrack(track, t, { anyLength: true }))
      if (anchor) return soundcloud.relatedTracks(anchor.sourceId)
    }
    if (!feed.deezer) throw new SourceError('Для этого трека похожих не нашлось.')
    return deezer.similarTracks(track.artist.split(/,|&/)[0], track.id)
  },
  resolve: (track: Track) => resolveTrack(track, settings),
  sources: (track: Track) => findSources(track, settings),
  trackStats: async (source: SearchSourceId, sourceId: string): Promise<SourceStats | null> => {
    // Номер может прийти из чужого плейлиста и попадает в адрес запроса. Выключенный сервис не получает запросов.
    if (!/^[\w-]+$/.test(sourceId) || !settings.sources[source]) return null
    if (source === 'soundcloud') return soundcloud.trackStats(sourceId)
    if (source === 'audius') return audius.trackStats(sourceId)
    return null
  },
  trackComments: async (source: SearchSourceId, sourceId: string): Promise<SourceComment[]> => {
    if (source !== 'soundcloud' || !/^[\w-]+$/.test(sourceId) || !settings.sources.soundcloud) return []
    return soundcloud.trackComments(sourceId)
  },
  streamOf: (track: Track) => streamOf(track, settings),
  findCover: (track: Track) => findCover(track, settings),
  mixCandidates,
  lyrics: findLyrics,
  reconnectSources: async (): Promise<{ soundcloud: boolean }> => {
    await resetNetworkState()
    const sc = settings.sources.soundcloud ? await soundcloud.checkConnection() : false
    return { soundcloud: sc }
  },

  friendsState: async () => friendsState(),
  friendsEnable: async () => {
    const state = enableFriends()
    startSync()
    scheduleCensus()
    return state
  },
  friendsAdd: addFriend,
  friendsAnswer: answerRequest,
  friendsRemove: removeFriend,
  friendsProfile,
  friendsUpdateProfile: async (patch: Partial<LocalProfile>) => {
    const profile = await saveProfile(patch)
    syncProfileChanged()
    scheduleCensus()
    return profile
  },
  friendsProfileImage: async (kind: ImageKind, bytes: Uint8Array | null) => {
    const profile = await saveProfileImage(kind, bytes)
    syncProfileChanged()
    return profile
  },
  friendsShareImages: saveShareImages,
  spotifyStatus: async () => spotifyStatus(),
  spotifyConnect: async (clientId: string) => {
    const status = await spotifyConnect(clientId)
    // После входа в браузере вернуть окно Nocta наверх. У окна на Android этих методов нет.
    if (typeof win?.show === 'function') {
      win.show()
      win.focus()
    }
    return status
  },
  spotifyCancel: async () => spotifyCancel(),
  spotifyDisconnect,
  friendsShelf: friendShelf,
  friendsPlaylist: friendPlaylist,
  friendsSearch: searchPeople,
  friendsAddKey: addFriendByKey,
  friendsChat: chatHistory,
  friendsSendChat: sendChat,
  friendsRetryChat: retryChat,
  friendsReadChat: readChat,
  friendsRoomSend: roomSend,
  roomCode: async () => newRoomCode(),
  roomAnnounce: async (code: string, room: string | null, name: string) => {
    if (typeof code !== 'string' || !/^[0-9A-Z]{10}$/.test(code)) return
    await announceRoom(secretKey(), code, typeof room === 'string' && /^[0-9a-f]{16,64}$/.test(room) ? room : null, String(name ?? '').slice(0, 40))
  },
  roomFind: (code: string) => findRoom(String(code ?? '')),

  accountInfo: async (): Promise<AccountInfo> => ({ pubkey: currentPubkey(), device: deviceName() }),
  accountLoginStart: async () => {
    if (currentPubkey()) throw new SourceError('Сначала выйдите из нынешнего аккаунта.')
    return startLogin(deviceName(), (event) => {
      if (event.state === 'done') afterLogin()
      win?.webContents.send('account-login', event)
    })
  },
  accountLoginCancel: async () => cancelLogin(),
  accountLoginKey: async (text: string) => {
    if (currentPubkey()) throw new SourceError('Сначала выйдите из нынешнего аккаунта.')
    const hex = parseRecoveryKey(text)
    if (!hex || !importSecret(hex)) throw new SourceError('Это не ключ восстановления. Он начинается с nsec1.')
    afterLogin()
    return friendsState()
  },
  accountFindDevice: (code: string) => findDevice(String(code ?? '')),
  accountApproveDevice: async (pubkey: string) => {
    const profile = await friendsProfile()
    await approveDevice(String(pubkey ?? ''), profile.name || profile.nick || '')
  },
  accountRecoveryKey: async () => recoveryKey(),
  accountLogout: async (wipe: boolean) => logout(wipe === true),
  syncStatus: async () => {
    deliverPendingLibrary()
    return syncStatus()
  },
  syncNow: async () => syncNow(),
  soundpadHotkeyStatus: async () => ({
    shortcut: settings.soundpadHotkey || '',
    registered: Boolean(registeredSoundpadHotkey && registeredSoundpadHotkey === settings.soundpadHotkey)
  }),


  activity: async () => activitySummary(),
  clearActivity: async () => {
    await clearActivity()
  },

  importUrl: (url: string) => importFromUrl(url, settings, importProgress),
  importText: async (text: string, name: string): Promise<ImportResult> => {
    const trackIds = parseSpotifyTrackIds(text)
    if (trackIds.length) {
      return { playlists: [await spotify.importTracks(trackIds, name.trim() || SPOTIFY_LIST_NAME, importProgress)] }
    }
    return { playlists: [{ name: name.trim() || 'Новый плейлист', tracks: parseTextList(text) }] }
  },
  importFiles: async (paths?: string[]): Promise<ImportResult> => {
    let targets = paths
    if (!targets) {
      const res = await dialog.showOpenDialog(win!, {
        title: 'Импорт плейлистов',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Плейлисты', extensions: IMPORT_EXTENSIONS }]
      })
      if (res.canceled) return { playlists: [] }
      targets = res.filePaths
    }
    return importPaths(targets)
  },
  exportPlaylist: async (playlist: Playlist) => {
    const res = await dialog.showSaveDialog(win!, {
      title: 'Экспорт плейлиста',
      defaultPath: `${playlist.name.replace(/[\\/:*?"<>|]/g, '_')}.m3u8`,
      filters: [{ name: 'Плейлист M3U8', extensions: ['m3u8'] }]
    })
    if (res.canceled || !res.filePath) return null
    await fs.promises.writeFile(res.filePath, `﻿${toM3u(playlist)}`, 'utf8')
    return res.filePath
  },

  loadLibrary: async () => libraryFile.read() ?? EMPTY_LIBRARY,
  saveLibrary: async (data: LibraryData) => {
    // Выход со стиранием уже идёт: запоздалое сохранение окна не должно вернуть медиатеку.
    if (loggingOut) return
    await libraryFile.write(data)
    libraryChanged()
  },
  exportBackup: async () => {
    const res = await dialog.showSaveDialog(win!, {
      title: 'Резервная копия',
      defaultPath: 'nocta-backup.json',
      filters: backupFilter
    })
    if (res.canceled || !res.filePath) return null
    // Восстановление из копии не должно незаметно включать или снимать приватный режим.
    const { privateMode: _private, ...safeSettings } = settings
    const data = { app: 'nocta', library: libraryFile.read() ?? EMPTY_LIBRARY, settings: safeSettings, activity: activityLog() }
    await fs.promises.writeFile(res.filePath, JSON.stringify(data, null, 2), 'utf8')
    return res.filePath
  },
  exportFullBackup: async () => {
    const res = await dialog.showSaveDialog(win!, {
      title: 'Полная резервная копия (с ключом аккаунта)',
      defaultPath: 'nocta-full-backup.json',
      filters: backupFilter
    })
    if (res.canceled || !res.filePath) return null
    const { privateMode: _private, ...safeSettings } = settings
    const data = {
      app: 'nocta',
      version: 2,
      recoveryKey: currentPubkey() ? recoveryKey() : undefined,
      library: libraryFile.read() ?? EMPTY_LIBRARY,
      settings: safeSettings,
      activity: activityLog()
    }
    await fs.promises.writeFile(res.filePath, JSON.stringify(data, null, 2), 'utf8')
    return res.filePath
  },
  importBackup: async () => {
    const res = await dialog.showOpenDialog(win!, {
      title: 'Восстановить из копии',
      properties: ['openFile'],
      filters: backupFilter
    })
    if (res.canceled || !res.filePaths[0]) return false
    const data = JSON.parse(await fs.promises.readFile(res.filePaths[0], 'utf8'))
    if (data?.app !== 'nocta' || !isLibraryData(data.library)) {
      throw new SourceError('Это не резервная копия Nocta.')
    }
    await libraryFile.write(data.library)
    await updateSettings(data.settings ?? {})
    if (data.activity) await mergeActivity(data.activity)
    // Если это полный бэкап с ключом и на этом устройстве аккаунта ещё нет — сразу восстанавливаем аккаунт.
    if (typeof data.recoveryKey === 'string' && !currentPubkey()) {
      const hex = parseRecoveryKey(data.recoveryKey)
      if (hex && importSecret(hex)) afterLogin()
    }
    return true
  },

  getSettings: async () => settings,
  setSettings: updateSettings,

  localTracks: async () => local.allTracks(),
  addFolder: async () => {
    const res = await dialog.showOpenDialog(win!, { title: 'Папка с музыкой', properties: ['openDirectory'] })
    if (res.canceled || !res.filePaths[0]) return settings
    return updateSettings({ folders: [...new Set([...settings.folders, res.filePaths[0]])] })
  },
  removeFolder: (folder: string) => updateSettings({ folders: settings.folders.filter((f) => f !== folder) }),
  rescan: () => local.scanFolders(settings.folders, (p) => win?.webContents.send('scan-progress', p)),

  relaunch: async () => {
    quitting = true
    app.relaunch()
    app.quit()
  },
  /** Ссылка, с которой запустили программу: окно забирает её один раз, когда готово. */
  takeProfileLink: async () => {
    const link = pendingLink
    pendingLink = null
    return link
  },
  /** Список пользователей: расшифровать отметки может только ключ разработчика, остальным ошибка. */
  developerUsers: async () => {
    if (!currentPubkey()) throw new Error('Список доступен только разработчику.')
    return readCensus(secretKey())
  },
  checkUpdate: async () => {
    const release = await getJson<Release>(RELEASES_API, 'GitHub', { allow404: true, timeoutMs: 8000, headers: { accept: 'application/vnd.github+json' } }).catch(() => null)
    const mobile = (process.platform as string) === 'ios' ? 'ios' : process.platform === 'android' ? 'android' : null
    const platform = mobile ?? (process.platform === 'linux' ? 'linux' : 'windows')
    return updateFrom(release, app.getVersion(), platform, process.arch)
  },
  appInfo: async () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    userData: app.getPath('userData')
  }),
  systemIsDark: async () => nativeTheme.shouldUseDarkColors,
  /** Служба автонастройки доступа из версий до 0.17.0: её можно только найти и удалить. */
  legacyAccess: () => legacyAccessInstalled(),
  legacyAccessRemove: () => removeLegacyAccess()
}

function registerIpc(): void {
  for (const [name, fn] of Object.entries(handlers)) {
    ipcMain.handle(`nocta:${name}`, toPlainError(fn))
  }
  ipcMain.on('window-action', (_e, action: 'minimize' | 'maximize' | 'close') => {
    if (action === 'minimize') win?.minimize()
    else if (action === 'close') win?.close()
    else if (win?.isMaximized()) win.unmaximize()
    else win?.maximize()
  })
  ipcMain.on('playback-state', (_e, state: PlaybackState) => {
    playback = state
    updateTray(state)
    syncPresence()
    syncActivity(state)
  })
  ipcMain.on('friends-signal', (_e, to: string, kind: 'offer' | 'answer', sdp: string, dev?: string) => {
    if (typeof to === 'string' && (kind === 'offer' || kind === 'answer') && typeof sdp === 'string') sendSignal(to, kind, sdp, dev)
  })
  ipcMain.on('friends-set-room', (_e, room: unknown, peers: unknown, announce: unknown) => setRoom(room, peers, announce !== false))
  ipcMain.on('friends-channel', (_e, pubkey: string, open: boolean, dev?: string) => {
    if (typeof pubkey === 'string') setChannel(pubkey, open === true, dev)
  })
  ipcMain.on('friends-channel-message', (_e, pubkey: string, data: string) => {
    if (typeof pubkey === 'string' && typeof data === 'string') channelMessage(pubkey, data)
  })
  ipcMain.on('open-external', (_e, url: string) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url)
  })
  ipcMain.on('window-asleep', () => collectGarbage?.())
  ipcMain.on('show-in-folder', (_e, p: unknown) => {
    if (typeof p === 'string' && path.isAbsolute(p)) shell.showItemInFolder(p)
  })
}

async function startApp(): Promise<void> {
  // «Настроение» удалено 18.11.2026: его зашифрованный ключ Claude больше не нужен и не должен лежать на диске.
  fs.rm(path.join(app.getPath('userData'), 'claude-key.json'), { force: true }, () => {})
  local.loadIndex()
  registerProtocol()
  // Доступ к микрофону и выбору аудиовыхода для функции «В микрофон» (Soundpad) на ПК.
  const ses = session?.defaultSession
  // У file:// нет HTTP Referer. YouTube требует идентификатор приложения для встроенного плеера.
  ses?.webRequest?.onBeforeSendHeaders({ urls: ['https://www.youtube.com/embed/*'] }, (details, done) => {
    details.requestHeaders.Referer = 'https://com.nocta.player/'
    done({ requestHeaders: details.requestHeaders })
  })
  if (ses && typeof ses.setPermissionRequestHandler === 'function') {
    ses.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === 'media' || permission === 'speaker-selection')
    })
  }
  if (ses && typeof ses.setPermissionCheckHandler === 'function') {
    ses.setPermissionCheckHandler((_wc, permission) => permission === 'media' || permission === 'speaker-selection')
  }
  registerIpc()
  syncSoundpadHotkey()
  registerLinks()
  nativeTheme.on('updated', () => win?.webContents.send('system-theme', nativeTheme.shouldUseDarkColors))
  onOutage((label) => win?.webContents.send('source-down', label))
  initActivity({
    focused: () => Boolean(win?.isFocused()),
    enabled: () => settings.activityTracking && !settings.privateMode
  })
  createWindow()
  updateTray()
  // Через минуту после запуска: не мешает загрузке, а короткий запуск ради одной песни тоже считается.
  scheduleCensus(60_000)
  initFriends({
    notify: (state) => win?.webContents.send('friends-changed', state),
    toWindow: (channel, payload) => win?.webContents.send(channel, payload),
    acceptRequests: () => settings.friendRequests,
    hidden: () => settings.privateMode || !settings.friendsShowOnline,
    shareListening: () => settings.onlineShareListening,
    searchable: () => settings.friendsSearchable,
    incoming: (pubkey, name, text) => {
      if (settings.privateMode || !settings.chatNotifications || win?.isFocused()) return
      win?.flashFrame(true)
      if (!Notification.isSupported()) return
      const note = new Notification({ title: name, body: text.slice(0, 200), icon: ICON })
      note.on('click', () => {
        showWindow()
        win?.webContents.send('open-chat', pubkey)
      })
      note.show()
    },
    changed: () => friendsChanged(),
    // Приватный режим скрывает и «любимое»: человек просил, чтобы его не видели.
    shelf: () => {
      if (settings.privateMode) return { likes: null, playlists: null }
      const library = libraryFile.read() ?? EMPTY_LIBRARY
      return {
        likes: settings.friendsShareLikes ? library.liked : null,
        playlists: settings.friendsSharePlaylists ? library.playlists.filter((p) => !p.hiddenFromFriends) : null
      }
    }
  })
  initSync({
    library: () => libraryFile.read(),
    sendLibrary: (patch) => win?.webContents.send('sync-library', patch),
    status: (status) => win?.webContents.send('sync-status', status),
    profileReplaced: () => {
      announceProfile()
      scheduleCensus()
    }
  })
  if (currentPubkey()) startSync()
  // Без сохранённой очереди плеер ничего не присылает, а статус нужен и без трека.
  syncPresence()
}

/** Имя этого устройства для экрана подтверждения входа на другом устройстве. */
function deviceName(): string {
  if ((process.platform as string) === 'ios') return 'iPhone'
  return process.platform === 'android' ? 'Телефон Android' : `Компьютер ${os.hostname()}`.slice(0, 60)
}

/** Ключ получен (по коду или ключом восстановления): включить друзей и сразу забрать своё с ретрансляторов. */
function afterLogin(): void {
  enableFriends()
  scheduleCensus()
  win?.webContents.send('friends-changed', friendsState())
  startSync()
  syncNow()
}

let loggingOut = false
/** Файлы аккаунта: без них устройство снова «без аккаунта». device.json остаётся: это номер устройства, а не аккаунта. */
const ACCOUNT_FILES = ['friends.json', 'friends-chat.json', 'friends-inbox.json']
const PERSONAL_FILES = ['library.json', 'friends-profile.json', 'friends-share.json', 'online-draft.json', 'activity.json']

/** Выход: друзьям «не в сети», ключ и данные аккаунта стираются, программа перезапускается чистой. */
async function logout(wipe: boolean): Promise<void> {
  if (!currentPubkey()) return
  loggingOut = wipe
  friendsGoodbye()
  cancelLogin()
  // «Не в сети» должно успеть уйти на ретрансляторы.
  await new Promise((resolve) => setTimeout(resolve, 800))
  await forgetSync()
  await forgetIdentity()
  const dir = app.getPath('userData')
  for (const name of [...ACCOUNT_FILES, ...(wipe ? PERSONAL_FILES : [])]) {
    await fs.promises.rm(path.join(dir, name), { force: true }).catch(() => {})
  }
  await handlers.relaunch()
}

app.on('second-instance', (_e, argv) => {
  showWindow()
  openProfileLink(argv)
})
app.on('before-quit', () => {
  quitting = true
  if (!primary) return
  if (typeof globalShortcut?.unregisterAll === 'function') globalShortcut.unregisterAll()
  friendsGoodbye()
  stopActivity()
})
app.on('window-all-closed', () => app.quit())

app.whenReady().then(async () => {
  if (!primary) return
  // Своё имя у запусков из разработки: Electron при первом уведомлении создаёт ярлык «Electron» в «Пуске»
  // с этим именем, и панель задач брала его значок для установленной Nocta.
  app.setAppUserModelId(app.isPackaged ? APP_ID : `${APP_ID}.dev`)
  if (app.isPackaged) removeStrayShortcut()
  Menu.setApplicationMenu(null)
  if (setupMode) startSetup(setupMode)
  else await startApp()
})
