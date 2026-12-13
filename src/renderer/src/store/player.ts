import { servicePlayer } from '../../../shared/stations'
import { create } from 'zustand'
import { mediaSrc } from '../../../shared/media.ts'
import type { ResolvedStream, Track } from '../../../shared/types'
import { AudioEngine } from '../audio/engine'
import { dislikeFilter, mergeSimilar } from '../../../shared/recommend'
import { continuation, needsContinuation } from '../lib/continue'
import { restoredSession, unshuffledQueue } from '../lib/queue'
import { rememberSearch, useLibrary } from './library'
import { useSettings } from './settings'
import { toast } from './ui'

export type RepeatMode = 'off' | 'all' | 'one'

const MAX_CONSECUTIVE_FAILURES = 5
const RESTART_THRESHOLD_SEC = 3
const SESSION_SAVE_MS = 15000

/**
 * Совместное прослушивание: участник комнаты сам не переключает треки, это делает ведущий. Комната ставит здесь
 * проверку; свои действия (подстроиться под ведущего) она выполняет через asRoom, мимо проверки.
 * Для «в очередь» проверка может забрать треки себе и вернуть пустую строку: тогда молча.
 */
type Blocker = (action: 'play' | 'queue', tracks?: Track[]) => string | null
let blocker: Blocker | null = null
let roomBypass = false
export function setPlaybackBlocker(next: Blocker | null): void {
  blocker = next
}
export function asRoom<T>(fn: () => T): T {
  roomBypass = true
  try {
    return fn()
  } finally {
    roomBypass = false
  }
}
/** Участник комнаты: очередь ведёт ведущий, своя лента не продолжается и не переходит дальше сама. */
const followingRoom = () => Boolean(blocker && blocker('play') !== null)

function blocked(action: 'play' | 'queue', tracks?: Track[], quiet = false): boolean {
  if (roomBypass || !blocker) return false
  const why = blocker(action, tracks)
  if (why === null) return false
  if (why && !quiet) toast(why)
  return true
}

/** Позиция обновляется часто, поэтому живёт отдельно и не перерисовывает всё приложение. */
export const useTime = create<{ position: number; duration: number }>(() => ({ position: 0, duration: 0 }))

interface PlayerState {
  widget: ReturnType<typeof servicePlayer>
  queue: Track[]
  index: number
  playing: boolean
  loading: boolean
  stream: Pick<ResolvedStream, 'via' | 'quality' | 'versionId'> | null
  shuffle: boolean
  repeat: RepeatMode
  volume: number
  muted: boolean

  playTracks(tracks: Track[], startIndex?: number, fromSearch?: boolean): void
  playAt(index: number): void
  toggle(): void
  next(manual?: boolean): void
  prev(): void
  seek(seconds: number): void
  /** null возвращает автоматический выбор. */
  chooseSource(option: Track | null): void
  setVolume(volume: number): void
  toggleMute(): void
  toggleShuffle(): void
  cycleRepeat(): void
  playNext(tracks: Track[]): void
  addToQueue(tracks: Track[]): void
  removeFromQueue(index: number): void
  /** «Не нравится»: ставит или снимает; поставленный убирает песню из оставшейся очереди и переключает, если она звучит. */
  dislike(track: Track): void
  moveInQueue(from: number, to: number): void
  clearQueue(): void
  restoreSession(): void
}

function readVolume(): number {
  try {
    const v = Number(localStorage.getItem('nocta.volume'))
    return v > 0 && v <= 1 ? v : 0.8
  } catch {
    return 0.8
  }
}

function shuffled<T>(items: T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

let loadToken = 0
let failures = 0
let unshuffled: Track[] | null = null
let pendingStart: number | undefined
let loaded = false
let refreshedTrack: string | null = null
/** Трек, прослушивание которого сейчас идёт: нужен, чтобы учесть, дослушан он или пропущен. */
let listening: Track | null = null

function recordListen(fraction?: number): void {
  if (!listening) return
  const duration = engine.duration
  const value = fraction ?? (duration ? Math.min(1, engine.position / duration) : 0)
  useLibrary.getState().recordPlay(listening, value)
  listening = null
}

let lastSyncedDuration = 0
let crossfadePending = false
let playerInitialized = false

export const engine = new AudioEngine({
  onTime: (position, duration) => {
    useTime.setState({ position, duration })
    if (duration > 0 && Math.abs(duration - lastSyncedDuration) >= 1) {
      lastSyncedDuration = duration
      syncOutside()
    }
  },
  onPlaying(playing) {
    if (playing) {
      failures = 0
      refreshedTrack = null
    }
    usePlayer.setState(playing ? { playing, loading: false } : { playing })
    syncOutside()
  },
  onEnded() {
    // Следующий трек уже загружается для кроссфейда: не перепрыгиваем через него.
    if (crossfadePending) return
    const { repeat, next, seek } = usePlayer.getState()
    recordListen(1)
    if (repeat === 'one') {
      listening = usePlayer.getState().queue[usePlayer.getState().index] ?? null
      seek(0)
      engine.play().catch(() => {})
    } else {
      next(false)
    }
  },
  onError(message, expired) {
    const { index, queue } = usePlayer.getState()
    const track = queue[index]
    // Ссылка SoundCloud живёт недолго: после долгой паузы она протухает, и трек надо запросить заново.
    if (expired && track && track.id !== refreshedTrack) {
      refreshedTrack = track.id
      void startTrack(index, { startAt: engine.position })
      return
    }
    usePlayer.setState({ loading: false, playing: false })
    syncOutside()
    failAndSkip(message)
  },
  onNearEnd() {
    const state = usePlayer.getState()
    if (state.repeat === 'one' || followingRoom()) return
    const nextIndex = nextIndexFor(state, false)
    if (nextIndex !== null) void startTrack(nextIndex, { crossfade: true })
  }
})

function nextIndexFor(s: PlayerState, manual: boolean): number | null {
  if (!s.queue.length) return null
  if (s.index + 1 < s.queue.length) return s.index + 1
  return s.repeat === 'all' || manual ? 0 : null
}

function failAndSkip(message: string): void {
  failures++
  toast(message, 'error')
  if (failures >= MAX_CONSECUTIVE_FAILURES) {
    failures = 0
    toast('Несколько треков подряд не запустились, воспроизведение остановлено.', 'error')
    return
  }
  const state = usePlayer.getState()
  const nextIndex = nextIndexFor(state, false)
  if (nextIndex !== null && state.queue.length > 1) void startTrack(nextIndex)
}

function syncOutside(): void {
  const { queue, index, playing, loading } = usePlayer.getState()
  const track = queue[index]
  const speed = useSettings.getState().settings.speed || 1
  const durationSec = engine.duration || (track?.durationMs ?? 0) / 1000
  const positionSec = Math.max(0, Math.min(engine.position, durationSec || engine.position))
  const coverUrl = track?.cover ? mediaSrc(track.cover) : undefined
  window.nocta.setPlaybackState({
    playing,
    loading,
    track,
    title: track?.title,
    artist: track?.artist,
    album: track?.album,
    cover: coverUrl,
    link: track?.link,
    positionSec,
    durationSec,
    speed
  })
  if (!('mediaSession' in navigator)) return
  navigator.mediaSession.playbackState = track ? (playing ? 'playing' : 'paused') : 'none'
  const usableArt = coverUrl && (coverUrl.startsWith('https://') || coverUrl.startsWith('http://') || coverUrl.startsWith('data:'))
  navigator.mediaSession.metadata = track
    ? new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album ?? '',
        artwork: usableArt ? [{ src: coverUrl, sizes: '512x512' }] : []
      })
    : null
  if (typeof navigator.mediaSession.setPositionState === 'function') {
    try {
      if (track && Number.isFinite(durationSec) && durationSec > 0) {
        // Safari/WebKit на iOS бросает TypeError при playbackRate === 0; паузу передаёт playbackState = 'paused'.
        navigator.mediaSession.setPositionState({
          duration: durationSec,
          playbackRate: speed > 0 ? speed : 1,
          position: Math.max(0, Math.min(positionSec, durationSec))
        })
      } else {
        navigator.mediaSession.setPositionState()
      }
    } catch {
      // Некоторые WebView бросают ошибку на крайних значениях позиции.
    }
  }
}

function saveSession(): void {
  if (!useSettings.getState().settings.resumeSession) return
  const { queue, index } = usePlayer.getState()
  if (!queue.length) {
    useLibrary.getState().saveSession(undefined)
    return
  }
  useLibrary.getState().saveSession({ queue, index, positionSec: engine.position })
}

async function resolveChoice(track: Track, choice?: Track): Promise<ResolvedStream> {
  if (choice) {
    try {
      return await window.nocta.streamOf(choice)
    } catch (error) {
      if (servicePlayer(track)) throw error
      // Выбранная версия могла исчезнуть с сервиса: тогда звук ищется как обычно.
    }
  }
  return window.nocta.resolve(track)
}

async function startTrack(
  index: number,
  opts: { fromSearch?: boolean; crossfade?: boolean; autoplay?: boolean; startAt?: number; sameTrack?: boolean } = {}
): Promise<void> {
  const { queue } = usePlayer.getState()
  const track = queue[index]
  if (!track) return
  const choice = useLibrary.getState().sourceChoices[track.id]
  const widget = choice ? null : servicePlayer(track)
  if (widget || track.source === 'radio') opts = { ...opts, crossfade: false, startAt: 0 }
  const token = ++loadToken
  const autoplay = opts.autoplay ?? true
  // Смена версии того же трека не прослушивание и не пропуск: рекомендации не должны на неё реагировать.
  if (!opts.startAt && !opts.sameTrack) recordListen()
  // Поиск звука занимает пару секунд: прежний трек полностью останавливается и очищается,
  // чтобы при сбое или нажатии Play под новой обложкой не заиграл старый звук.
  lastSyncedDuration = 0
  crossfadePending = Boolean(opts.crossfade)
  if (!opts.crossfade) {
    loaded = false
    engine.stop()
  }
  usePlayer.setState({ index, widget: null, loading: true, playing: opts.crossfade ? usePlayer.getState().playing : false, stream: null })
  useTime.setState({ position: opts.startAt ?? 0, duration: (track.durationMs ?? 0) / 1000 })
  syncOutside()

  try {
    if (widget && (track.source === 'youtube' || track.source === 'yandex')) {
      if (!useSettings.getState().settings.sources[track.source]) throw new Error('Источник отключён')
      usePlayer.setState({ widget, loading: false })
      if (opts.fromSearch) rememberSearch(track)
      syncOutside()
      return
    }
    const resolved = await resolveChoice(track, choice)
    if (token !== loadToken) return
    if (resolved.match) mergeTrack(track.id, resolved.match)
    if (opts.crossfade && !engine.paused) await engine.crossfadeTo(resolved)
    else await engine.load(resolved, { autoplay, startAt: opts.startAt })
    if (token !== loadToken) return
    crossfadePending = false
    loaded = true
    usePlayer.setState({
      loading: false,
      stream: { via: resolved.via, quality: resolved.quality, versionId: resolved.versionId }
    })
    if (opts.fromSearch) rememberSearch(track)
    if (track.source === 'radio') {
      syncOutside()
      return
    }
    listening = usePlayer.getState().queue[index] ?? track
    useLibrary.getState().pushHistory(usePlayer.getState().queue[index] ?? track)
    syncOutside()
    saveSession()
    void continueQueue()
  } catch (e) {
    if (token !== loadToken) return
    crossfadePending = false
    usePlayer.setState({ loading: false, playing: false })
    syncOutside()
    if ((e as Error).name === 'AbortError') return
    const message = (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    if (choice && servicePlayer(track)) {
      useLibrary.getState().setSourceChoice(track.id, null)
      toast(message || 'Не удалось включить выбранную версию', 'error')
      void startTrack(index, { sameTrack: true })
      return
    }
    failAndSkip(message)
  }
}

const CONTINUE_BATCH = 10
let continuing = false

/** Бесконечная лента: очередь подходит к концу, и в неё дописываются похожие на звучащий трек. */
async function continueQueue(): Promise<void> {
  const { queue, index, repeat } = usePlayer.getState()
  const seed = queue[index]
  if (continuing || !seed || followingRoom() || !useSettings.getState().settings.autoContinue || !needsContinuation({ length: queue.length, index, repeat })) return
  continuing = true
  try {
    // Похожие от того, что играет, и от двух последних дослушанных: лента держится настроения, а не одного трека.
    const recent = queue
      .slice(Math.max(0, index - 6), index)
      .reverse()
      .filter((t) => t.id !== seed.id)
      .slice(0, 2)
    const lists = await Promise.all([seed, ...recent].map((t) => window.nocta.similar(t).catch(() => [] as Track[])))
    const similar = mergeSimilar(lists).filter(dislikeFilter(useLibrary.getState().disliked))
    const now = usePlayer.getState()
    const fresh = continuation(similar, now.queue, useLibrary.getState().history, CONTINUE_BATCH)
    if (fresh.length) usePlayer.setState({ queue: [...now.queue, ...fresh] })
  } catch {
    // Похожие не нашлись или сеть недоступна: лента просто кончится, как раньше.
  } finally {
    continuing = false
  }
}

/** Подставляет обложку и длительность найденной версии, но не трогает название из плейлиста. */
function mergeTrack(id: string, match: NonNullable<ResolvedStream['match']>): void {
  const patch: Partial<Track> = {}
  const { queue } = usePlayer.getState()
  const current = queue.find((t) => t.id === id)
  if (!current) return
  if (!current.cover && match.cover) patch.cover = match.cover
  if (!current.album && match.album) patch.album = match.album
  if (!current.durationMs && match.durationMs) patch.durationMs = match.durationMs
  if (!Object.keys(patch).length) return
  usePlayer.setState({ queue: queue.map((t) => (t.id === id ? { ...t, ...patch } : t)) })
  useLibrary.getState().patchTrack(id, patch)
}

export const usePlayer = create<PlayerState>((set, get) => ({
  queue: [],
  index: 0,
  widget: null,
  playing: false,
  loading: false,
  stream: null,
  shuffle: false,
  repeat: 'off',
  volume: readVolume(),
  muted: false,

  playTracks(tracks, startIndex = 0, fromSearch = false) {
    if (!tracks.length || blocked('play')) return
    unshuffled = null
    if (get().shuffle) {
      const first = tracks[startIndex]
      unshuffled = tracks
      set({ queue: [first, ...shuffled(tracks.filter((_, i) => i !== startIndex))] })
      void startTrack(0, { fromSearch })
    } else {
      set({ queue: tracks })
      void startTrack(startIndex, { fromSearch })
    }
  },
  playAt: (index) => {
    if (!blocked('play')) void startTrack(index)
  },
  toggle() {
    const { queue, index, playing, loading } = get()
    if (!queue.length || loading || blocked('play')) return
    if (get().widget) {
      set({ widget: null })
      return
    }
    if (!loaded) {
      void startTrack(index, { startAt: pendingStart })
      pendingStart = undefined
      return
    }
    if (playing) engine.pause()
    else engine.play().catch((e) => toast((e as Error).message, 'error'))
  },
  next(manual = true) {
    // Трек кончился у участника: следующий включит ведущий, сам участник не уходит вперёд.
    if (blocked('play', undefined, !manual)) return
    const state = get()
    const nextIndex = nextIndexFor(state, manual)
    if (nextIndex !== null) {
      void startTrack(nextIndex)
      return
    }
    set({ widget: null })
    engine.pause()
    engine.seek(0)
    useTime.setState({ position: 0 })
  },
  prev() {
    if (blocked('play')) return
    const { index, queue } = get()
    if ((queue[index]?.source !== 'radio' && engine.position > RESTART_THRESHOLD_SEC) || !queue.length) {
      get().seek(0)
      return
    }
    void startTrack(index > 0 ? index - 1 : get().repeat === 'all' ? queue.length - 1 : 0)
  },
  seek(seconds) {
    if (blocked('play')) return
    if (get().widget || get().queue[get().index]?.source === 'radio') return
    engine.seek(seconds)
    useTime.setState({ position: seconds })
    syncOutside()
  },
  chooseSource(option) {
    const { index, queue, playing } = get()
    const track = queue[index]
    if (!track) return
    useLibrary.getState().setSourceChoice(track.id, option)
    // Отрывок длится 30 секунд: продолжить с середины песни в нём нельзя.
    // Встроенный плеер не передаёт движку позицию и состояние воспроизведения.
    const fromWidget = !loaded && Boolean(servicePlayer(track))
    const startAt = fromWidget || option?.previewOnly ? undefined : engine.position
    void startTrack(index, { startAt, autoplay: playing || fromWidget, sameTrack: true })
  },
  setVolume(volume) {
    set({ volume, muted: false })
    engine.setVolume(volume, false)
    try {
      localStorage.setItem('nocta.volume', String(volume))
    } catch {
      // Сохранение громкости необязательно.
    }
  },
  toggleMute() {
    const muted = !get().muted
    set({ muted })
    engine.setVolume(get().volume, muted)
  },
  toggleShuffle() {
    const { shuffle, queue, index } = get()
    const current = queue[index]
    if (shuffle) {
      // Не просто исходный список: в очередь могли добавить треки или убрать их, пока она была перемешана.
      const original = unshuffled ? unshuffledQueue(unshuffled, queue) : queue
      unshuffled = null
      set({ shuffle: false, queue: original, index: current ? Math.max(0, original.indexOf(current)) : 0 })
    } else {
      unshuffled = queue
      const rest = shuffled(queue.filter((_, i) => i !== index))
      set({ shuffle: true, queue: current ? [current, ...rest] : rest, index: 0 })
    }
  },
  cycleRepeat() {
    const order: RepeatMode[] = ['off', 'all', 'one']
    set({ repeat: order[(order.indexOf(get().repeat) + 1) % order.length] })
  },
  playNext(tracks) {
    if (blocked('queue', tracks)) return
    const { queue, index } = get()
    if (!queue.length) return get().playTracks(tracks)
    set({ queue: [...queue.slice(0, index + 1), ...tracks, ...queue.slice(index + 1)] })
  },
  addToQueue(tracks) {
    if (blocked('queue', tracks)) return
    const { queue } = get()
    if (!queue.length) return get().playTracks(tracks)
    set({ queue: [...queue, ...tracks] })
  },
  removeFromQueue(i) {
    const { queue, index } = get()
    if (i === index) return
    set({ queue: queue.filter((_, n) => n !== i), index: i < index ? index - 1 : index })
  },
  dislike(track) {
    const library = useLibrary.getState()
    const undo = library.disliked.some((t) => t.id === track.id)
    library.toggleDislike(track)
    if (undo) return toast('Трек снова может попадаться в рекомендациях')
    // Дальше по очереди эта песня больше не встретится, а звучащая сразу сменяется следующей.
    const keep = dislikeFilter([track])
    const { queue, index } = get()
    set({ queue: [...queue.slice(0, index + 1), ...queue.slice(index + 1).filter(keep)] })
    if (queue[index] && !keep(queue[index])) get().next()
    toast('Больше не попадётся в рекомендациях. Найти можно только в поиске')
  },
  moveInQueue(from, to) {
    const { queue, index } = get()
    const list = [...queue]
    const [item] = list.splice(from, 1)
    list.splice(to, 0, item)
    const current = queue[index]
    set({ queue: list, index: list.indexOf(current) })
  },
  clearQueue() {
    const { queue, index } = get()
    const current = queue[index]
    set({ queue: current ? [current] : [], index: 0 })
    unshuffled = null
  },
  restoreSession() {
    const session = restoredSession(useLibrary.getState().session)
    if (!session || !useSettings.getState().settings.resumeSession) return
    const { queue, index, positionSec } = session
    pendingStart = positionSec || undefined
    set({ queue, index })
    useTime.setState({ position: positionSec, duration: (queue[index].durationMs ?? 0) / 1000 })
    syncOutside()
  }
}))

export function initPlayer(): void {
  if (playerInitialized) return
  playerInitialized = true
  const { volume, muted, toggle, next, prev, seek } = usePlayer.getState()
  engine.setVolume(volume, muted)

  const applySettings = () => {
    const s = useSettings.getState().settings
    engine.setEq(s.eqEnabled, s.eqGains)
    engine.setSpeed(s.speed, s.preservePitch)
    engine.setReverb(s.reverb)
    engine.setSpatial(s.spatial8d)
    engine.setNormalize(s.normalize)
    engine.setCrossfade(s.crossfadeSec)
  }
  applySettings()
  let output = useSettings.getState().settings.outputDevice
  if (output !== 'default') engine.setOutput(output).catch(() => {})
  useSettings.subscribe((state) => {
    applySettings()
    if (state.settings.outputDevice !== output) {
      output = state.settings.outputDevice
      engine.setOutput(output).catch(() => toast('Не удалось переключить устройство вывода.', 'error'))
    }
  })

  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession
    ms.setActionHandler('play', toggle)
    ms.setActionHandler('pause', toggle)
    ms.setActionHandler('nexttrack', () => next())
    ms.setActionHandler('previoustrack', prev)
    ms.setActionHandler('seekto', (d) => d.seekTime !== undefined && seek(d.seekTime))
  }

  window.nocta.onTrayCommand((cmd) => {
    const p = usePlayer.getState()
    if (cmd === 'toggle') p.toggle()
    else if (cmd === 'next') p.next()
    else if (cmd === 'prev') p.prev()
    else if (typeof cmd === 'string' && cmd.startsWith('seek:')) {
      const ms = Number(cmd.slice(5))
      if (Number.isFinite(ms) && ms >= 0) p.seek(ms / 1000)
    }
  })

  window.setInterval(() => {
    if (usePlayer.getState().playing) saveSession()
  }, SESSION_SAVE_MS)
  window.addEventListener('beforeunload', () => {
    saveSession()
    void useLibrary.getState().flush()
  })
}
