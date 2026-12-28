import {
  AudioLines,
  Check,
  ChevronDown,
  Disc3,
  Heart,
  ListMusic,
  ListPlus,
  MessageCircle,
  Minimize2,
  MoreHorizontal,
  Play,
  Radio,
  Repeat2,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  X
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArtistLinks } from '../components/ArtistLinks'
import { AtmosphereButton } from '../components/AtmospherePanel'
import { SoundpadButton } from '../components/SoundpadPanel'
import { CommentsPanel } from '../components/Comments'
import { RoomBar } from '../components/RoomBar'
import { StagePlayer } from '../components/StagePlayer'
import { PlayingCover, useTrackSwipe } from '../components/NowPlaying'
import { useQueueMotion } from '../components/KineticPlayer'
import { VinylDeck } from '../components/Vinyl'
import { useCurrentTrack, DislikeButton, LikeButton, PlayButton, ProgressBar, Transport, Visualizer, VolumeControl } from '../components/Controls'
import { Cover, EmptyState, IconButton, PreviewChip } from '../components/ui'
import { PlayingSource } from '../components/SourceMark'
import { LYRICS_BUSY, SOURCE_META, type Lyrics, type SourceStats, type Track } from '../../../shared/types'
import { countLabel, formatCompact, formatDuration, LIKES, PLAYS, REPOSTS } from '../lib/format'
import { withoutDisliked } from '../lib/dislikes'
import { glide, GLIDE_MS, scrollTargetFor } from '../lib/glide'
import { animateChange, animateMorph, canAnimate } from '../lib/transitions'
import { MOBILE } from '../lib/platform'
import { useLibrary } from '../store/library'
import { usePlayer, useTime } from '../store/player'
import { useSettings } from '../store/settings'
import { toast, useUi } from '../store/ui'

type Panel = 'queue' | 'lyrics' | 'sources' | 'comments'

export function PlayerPage() {
  const track = useCurrentTrack()
  const stream = usePlayer((s) => s.stream)
  const openPicker = useUi((s) => s.openPicker)
  const setEqOpen = useUi((s) => s.setEqOpen)
  const eqOpen = useUi((s) => s.eqOpen)
  const navigate = useUi((s) => s.navigate)
  const speed = useSettings((s) => s.settings.speed)
  // «Больше кнопок» и «Меньше кнопок» меняют саму настройку: вид плеера помнится между страницами и запусками.
  const lean = useSettings((s) => s.settings.playerLayout === 'minimal')
  const swell = useSettings((s) => s.settings.uiStyle === 'swell')
  const kinetic = useSettings((s) => s.settings.uiStyle === 'kinetic')
  const split = useSettings((s) => s.settings.kineticSplit) && kinetic && !lean && !MOBILE
  const vinyl = useSettings((s) => s.settings.uiStyle === 'vinyl')
  const coverAction = usePlayer((s) => s.widget ? 'Остановить плеер сервиса' : s.playing ? 'Поставить на паузу' : 'Начать воспроизведение')
  const swipe = useTrackSwipe(() => usePlayer.getState().toggle())
  const testMode = useSettings((s) => s.settings.testPlayerMode)
  const updateSettings = useSettings((s) => s.update)
  const setLayout = (playerLayout: 'full' | 'minimal') => animateMorph('player-morph', () => updateSettings({ playerLayout }))
  // Плавный переход в/из Live-режима через общий View Transition (обложка np-cover перелетает мягко, без рывков).
  const toggleTestMode = () => animateChange(() => updateSettings({ testPlayerMode: !testMode }))
  const [panel, setPanel] = useState<Panel>('queue')
  // Страница очереди минимального вида: в полном виде очередь и так под плеером.
  const [queueOpen, setQueueOpen] = useState(false)

  if (!track) {
    return (
      <div className="page">
        <EmptyState
          icon={<Disc3 size={28} />}
          title="Пока ничего не играет"
          text="Найдите трек или откройте плейлист"
          action={
            <button type="button" className="btn btn-primary" onClick={() => navigate({ name: 'search' })}>
              Перейти к поиску
            </button>
          }
        />
      </div>
    )
  }

  // Тестовый режим плеера (Live Stage): обложка и виджеты слева, живой текст справа.
  if (testMode) return <StagePlayer track={track} onExit={toggleTestMode} />

  // Режим текста: только текст и большая обложка справа. Статистика, источник и всё остальное прячутся.
  if (panel === 'lyrics') return <LyricsMode track={track} onClose={() => animateMorph('player-morph', () => setPanel('queue'))} />
  if (lean && queueOpen) return <QueueMode track={track} onClose={() => animateMorph('player-morph', () => setQueueOpen(false))} />

  const textButtons = (
    <>
      <IconButton label="Текст песни" onClick={() => animateMorph('player-morph', () => setPanel('lyrics'))}>
        <Type size={19} />
      </IconButton>
      <IconButton label="Комментарии" active={panel === 'comments'} onClick={() => setPanel(panel === 'comments' ? 'queue' : 'comments')}>
        <MessageCircle size={19} />
      </IconButton>
    </>
  )

  return (
    <div className={split ? 'page player-page kinetic-split' : 'page player-page'}>
      <div className="player-top">
        <div className="player-art">
          {vinyl ? <VinylDeck track={track} /> : (
            <button type="button" className="cover-swipe" aria-label={coverAction} title={coverAction} {...swipe}>
              <PlayingCover track={track} className="player-cover" />
            </button>
          )}
          {!lean && (
            <div className="player-art-actions">
              <LikeButton overlay />
              <IconButton label="Добавить в плейлист" className="overlay-btn" onClick={() => openPicker([track])}>
                <ListPlus size={19} />
              </IconButton>
            </div>
          )}
        </div>

        <div className="player-main">
          <div className="player-heading">
            <h1 key={track.id} title={track.title} className="track-enter">{track.title}</h1>
            <p key={track.artist} className="player-artist track-enter">
              <ArtistLinks artist={track.artist} />
            </p>
            {lean ? (
              stream?.quality === 'preview' && (
                <div className="player-badges">
                  <PreviewChip />
                </div>
              )
            ) : (
              <div className="player-badges">
                <button
                  type="button"
                  className="source-switch"
                  aria-expanded={panel === 'sources'}
                  aria-label="Выбрать источник звука"
                  onClick={() => setPanel(panel === 'sources' ? 'queue' : 'sources')}
                >
                  <PlayingSource source={track.source} via={stream?.via} label />
                  <ChevronDown size={13} aria-hidden="true" />
                </button>
                {stream?.quality === 'preview' && <PreviewChip />}
                <SourceStatsLine />
              </div>
            )}
            <RoomBar />
          </div>

          <ProgressBar kinetic={kinetic} swell={swell} />

          {/* В полном виде на телефоне нет визуализатора (он каждый кадр читает звук) и громкости: её меняют кнопки телефона. */}
          {lean ? (
            <>
              <div className="player-lean">
                <Transport />
                <LikeButton />
                <DislikeButton />
                <IconButton label="Текст песни" onClick={() => animateMorph('player-morph', () => setPanel('lyrics'))}>
                  <Type size={19} />
                </IconButton>
                <IconButton label="Очередь" onClick={() => animateMorph('player-morph', () => setQueueOpen(true))}>
                  <ListMusic size={19} />
                </IconButton>
                <AtmosphereButton />
                <SoundpadButton />
                <IconButton label="Тестовый режим плеера" onClick={toggleTestMode}>
                  <Sparkles size={19} />
                </IconButton>
                <IconButton label="Больше кнопок" onClick={() => setLayout('full')}>
                  <MoreHorizontal size={19} />
                </IconButton>
              </div>
              {/* Тонкая громкость видна всегда, и на телефоне: в минимальном виде другой нет. */}
              <VolumeControl slim />
            </>
          ) : (
            <>
              <div className="transport-card">
                {!MOBILE && !kinetic && <Visualizer />}
                {!MOBILE && <span className="transport-side" />}
                <Transport />
                {!MOBILE && <span className="transport-side transport-end">{textButtons}</span>}
              </div>

              <div className="player-extras">
                {MOBILE ? textButtons : <VolumeControl wide />}
                {speed !== 1 && <span className="chip">{speed.toFixed(2)}×</span>}
                <DislikeButton />
                <AtmosphereButton />
                <SoundpadButton />
                <IconButton label="Звук и эквалайзер" active={eqOpen} onClick={() => setEqOpen(!eqOpen)}>
                  <SlidersHorizontal size={18} />
                </IconButton>
                {split || (kinetic && MOBILE) || swell ? (
                  <>
                    <IconButton label="Live-режим" onClick={toggleTestMode}><Sparkles size={18} /></IconButton>
                    <IconButton label="Меньше кнопок" onClick={() => setLayout('minimal')}><Minimize2 size={18} /></IconButton>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn stage-toggle-btn" onClick={toggleTestMode}>
                      <Sparkles size={15} />
                      Live-режим
                    </button>
                    <button type="button" className="btn" onClick={() => setLayout('minimal')}>
                      Меньше кнопок
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {!lean && panel === 'queue' && <QueuePanel track={track} />}
      {!lean && panel === 'sources' && <SourcesPanel track={track} />}
      {!lean && panel === 'comments' && <CommentsPanel />}
    </div>
  )
}

/** Прослушивания звучащей версии на её сервисе: если трек из Spotify играет с SoundCloud, цифры с SoundCloud. */
function SourceStatsLine() {
  const via = usePlayer((s) => s.stream?.via)
  const versionId = usePlayer((s) => s.stream?.versionId)
  const [stats, setStats] = useState<SourceStats | null>(null)

  useEffect(() => {
    setStats(null)
    if (!versionId || (via !== 'soundcloud' && via !== 'audius')) return
    let alive = true
    window.nocta
      .trackStats(via, versionId)
      .then((s) => alive && setStats(s))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [via, versionId])

  if (!via || !stats) return null
  const where = SOURCE_META[via].name
  const items = [
    { value: stats.plays, forms: PLAYS, icon: <Play size={11} fill="currentColor" strokeWidth={0} /> },
    { value: stats.likes, forms: LIKES, icon: <Heart size={11} fill="currentColor" strokeWidth={0} /> },
    { value: stats.reposts, forms: REPOSTS, icon: <Repeat2 size={13} /> }
  ].filter((item) => item.value)
  if (!items.length) return null
  return (
    <span className="source-stats" role="group" aria-label={`Статистика на ${where}`}>
      {items.map(({ value, forms, icon }) => (
        <span key={forms[0]} className="source-stat" title={`${countLabel(value!, forms)} на ${where}`}>
          {icon}
          {formatCompact(value!)}
        </span>
      ))}
    </span>
  )
}

function SourceRow({
  active,
  disabled,
  icon,
  title,
  text,
  children,
  onClick
}: {
  active: boolean
  disabled: boolean
  icon: ReactNode
  title: string
  text: string
  children?: ReactNode
  onClick(): void
}) {
  return (
    <button
      type="button"
      className={`source-option ${active ? 'is-active' : ''}`}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="source-option-icon">{icon}</span>
      <span className="source-option-text">
        <strong>{title}</strong>
        <small>{text}</small>
      </span>
      {children}
      <span className="source-option-check">{active && <Check size={16} />}</span>
    </button>
  )
}

function SourcesPanel({ track }: { track: Track }) {
  const loading = usePlayer((s) => s.loading)
  const chooseSource = usePlayer((s) => s.chooseSource)
  const chosen = useLibrary((s) => s.sourceChoices[track.id]?.id)
  const [options, setOptions] = useState<Track[] | null>(null)

  useEffect(() => {
    let alive = true
    setOptions(null)
    window.nocta
      .sources(track)
      .then((list) => alive && setOptions(list))
      .catch(() => alive && setOptions([]))
    return () => {
      alive = false
    }
  }, [track.id])

  return (
    <section className="panel" aria-label="Источник звука">
      <header className="panel-head">
        <h2>
          <Radio size={17} />
          Источник
        </h2>
        {!options && <small className="muted">Ищем версии…</small>}
      </header>
      <div className="queue-list">
        <SourceRow
          active={!chosen}
          disabled={loading}
          icon={<Sparkles size={16} />}
          title="Автоматически"
          text="Nocta сама находит лучшую версию"
          onClick={() => chosen && chooseSource(null)}
        />
        {options?.map((option) => (
          <SourceRow
            key={option.id}
            active={chosen === option.id}
            disabled={loading}
            icon={<Cover src={option.cover} />}
            title={SOURCE_META[option.source].name}
            text={`${option.artist} — ${option.title}`}
            onClick={() => chooseSource(option)}
          >
            {option.previewOnly && <PreviewChip />}
            <span className="track-duration">{formatDuration(option.durationMs)}</span>
          </SourceRow>
        ))}
        {options?.length === 0 && <p className="muted">Других версий не нашлось.</p>}
      </div>
    </section>
  )
}

function QueuePanel({ track }: { track: Track }) {
  const queue = usePlayer((s) => s.queue)
  const index = usePlayer((s) => s.index)
  const playAt = usePlayer((s) => s.playAt)
  const removeFromQueue = usePlayer((s) => s.removeFromQueue)
  const moveInQueue = usePlayer((s) => s.moveInQueue)
  const addToQueue = usePlayer((s) => s.addToQueue)
  const clearQueue = usePlayer((s) => s.clearQueue)
  const [loadingSimilar, setLoadingSimilar] = useState(false)
  const dragFrom = useRef<number | null>(null)

  const addSimilar = async () => {
    setLoadingSimilar(true)
    try {
      const tracks = withoutDisliked(await window.nocta.similar(track))
      const known = new Set(queue.map((t) => t.id))
      const fresh = tracks.filter((t) => !known.has(t.id))
      if (fresh.length) {
        addToQueue(fresh)
        toast(`В очередь добавлено похожих: ${fresh.length}`)
      } else {
        toast('Похожих треков не нашлось')
      }
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setLoadingSimilar(false)
    }
  }

  const queueList = useQueueMotion(queue, index)
  const upcoming = queue.slice(index + 1)
  return (
    <section className="panel" aria-label="Очередь">
      <header className="panel-head">
        <h2>
          <ListMusic size={17} />
          {upcoming.length ? `Далее: ${upcoming.length}` : 'Очередь пуста'}
        </h2>
        <span className="panel-actions">
          {upcoming.length > 0 && (
            <IconButton label="Очистить очередь" size="sm" onClick={clearQueue}>
              <Trash2 size={15} />
            </IconButton>
          )}
          <button type="button" className="btn btn-light" disabled={loadingSimilar} onClick={addSimilar}>
            <AudioLines size={15} />
            {loadingSimilar ? 'Подбираем…' : 'Похожие'}
          </button>
        </span>
      </header>
      {upcoming.length === 0 ? (
        <div className="panel-empty">
          <ListMusic size={24} />
          <span>
            <strong>Дальше ничего нет</strong>
            <small>Добавьте треки или нажмите «Похожие»</small>
          </span>
        </div>
      ) : (
        <div className="queue-list" ref={queueList}>
          {upcoming.map((t, i) => {
            const realIndex = index + 1 + i
            return (
              <div
                key={`${t.id}-${realIndex}`}
                className="queue-row"
                draggable
                onDragStart={() => (dragFrom.current = realIndex)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragFrom.current !== null && dragFrom.current !== realIndex) {
                    moveInQueue(dragFrom.current, realIndex)
                  }
                  dragFrom.current = null
                }}
              >
                <button type="button" className="queue-track" onClick={() => playAt(realIndex)}>
                  <Cover src={t.cover} />
                  <span>
                    <strong>{t.title}</strong>
                    <small>{t.artist}</small>
                  </span>
                </button>
                <span className="track-duration">{formatDuration(t.durationMs)}</span>
                <IconButton label="Убрать из очереди" size="sm" onClick={() => removeFromQueue(realIndex)}>
                  <X size={15} />
                </IconButton>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

/** Перегруженный LRCLIB обычно отвечает через несколько секунд: панель повторяет сама, не дожидаясь кнопки. */
const LYRICS_RETRY_MS = [4000, 8000, 15000]

/** Esc и «Назад» телефона закрывают вложенный экран плеера (текст, очередь), а не уводят со страницы. */
function useCloseKeys(onClose: () => void): void {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close.current()
    const onBack = (e: Event) => {
      e.preventDefault()
      e.stopImmediatePropagation()
      close.current()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('nocta-back', onBack, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('nocta-back', onBack, true)
    }
  }, [])
}

/** Страница очереди минимального плеера: сверху что играет, ниже всё, что будет дальше. */
function QueueMode({ track, onClose }: { track: Track; onClose(): void }) {
  const next = usePlayer((s) => s.next)
  useCloseKeys(onClose)
  return (
    <div className="page player-page queue-mode">
      <header className="queue-now" aria-label="Сейчас играет">
        <button type="button" className="queue-now-track" title="Вернуться к плееру" onClick={onClose}>
          <PlayingCover track={track} className="player-cover" />
          <span key={track.id} className="track-enter">
            <strong>{track.title}</strong>
            <small>{track.artist}</small>
          </span>
        </button>
        <PlayButton size="md" />
        <IconButton label="Следующий" onClick={() => next()}>
          <SkipForward size={19} />
        </IconButton>
        <IconButton label="Закрыть очередь" onClick={onClose}>
          <X size={18} />
        </IconButton>
      </header>
      <QueuePanel track={track} />
    </div>
  )
}

function LyricsMode({ track, onClose }: { track: Track; onClose(): void }) {
  useCloseKeys(onClose)
  return (
    <div className="page player-page lyrics-mode">
      <LyricsPanel track={track} />
      <aside className="lyrics-side" aria-label="Сейчас играет">
        <PlayingCover track={track} className="player-cover" />
        <div key={track.id} className="lyrics-side-title track-enter">
          <strong>{track.title}</strong>
          <span>
            <ArtistLinks artist={track.artist} />
          </span>
        </div>
        <ProgressBar />
        <Transport />
        <button type="button" className="btn lyrics-exit" onClick={onClose}>
          <X size={16} />
          Выйти из режима текста
        </button>
      </aside>
    </div>
  )
}

function LyricsPanel({ track }: { track: Track }) {
  const [lyrics, setLyrics] = useState<Lyrics | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [autoRetries, setAutoRetries] = useState(0)

  useEffect(() => setAutoRetries(0), [track.artist, track.title])

  const waiting = error === LYRICS_BUSY && autoRetries < LYRICS_RETRY_MS.length
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => {
      setAutoRetries((n) => n + 1)
      setAttempt((n) => n + 1)
    }, LYRICS_RETRY_MS[autoRetries])
    return () => clearTimeout(timer)
  }, [waiting, autoRetries])

  useEffect(() => {
    let alive = true
    setLyrics(null)
    setError('')
    window.nocta
      .lyrics(track)
      .then((l) => alive && setLyrics(l))
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [track.artist, track.title, attempt])

  let body
  if (error) {
    body = (
      <div className="lyrics-error">
        <p className="muted">{waiting ? 'Сервис текстов сейчас перегружен. Пробуем ещё раз…' : error}</p>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setAutoRetries(0)
            setAttempt((n) => n + 1)
          }}
        >
          Повторить
        </button>
      </div>
    )
  } else if (!lyrics) body = <p className="muted">Ищем текст…</p>
  else if (lyrics.instrumental) body = <p className="muted">Это инструментальный трек.</p>
  else if (lyrics.synced?.length) body = <SyncedLyrics lines={lyrics.synced} />
  else if (lyrics.plain) body = <pre className="lyrics-plain">{lyrics.plain}</pre>
  else body = <p className="muted">Текст этого трека не найден.</p>

  return (
    <section className="panel" aria-label="Текст песни">
      <header className="panel-head">
        <h2>
          <Type size={17} />
          Текст
        </h2>
        {lyrics?.source && (
          <small className="muted">
            Источник: {lyrics.source}
            {!lyrics.synced?.length && lyrics.plain ? ' · без привязки ко времени' : ''}
          </small>
        )}
      </header>
      <div className="lyrics">{body}</div>
    </section>
  )
}

/** После ручной прокрутки текст столько времени не тянется обратно к звучащей строке. */
const FOLLOW_PAUSE_MS = 3500
/** Звучащая строка держится чуть выше середины: так видно и её, и несколько следующих. */
const FOLLOW_ANCHOR = 0.38

function SyncedLyrics({ lines }: { lines: NonNullable<Lyrics['synced']> }) {
  const seek = usePlayer((s) => s.seek)
  const times = useMemo(() => lines.map((l) => l.timeSec), [lines])
  const active = useTime((s) => {
    let found = -1
    for (let i = 0; i < times.length && times[i] <= s.position; i++) found = i
    return found
  })
  const container = useRef<HTMLDivElement>(null)
  const scrolledByHand = useRef(0)
  const placed = useRef(false)
  const stopGlide = useRef<() => void>(() => {})

  useEffect(() => {
    placed.current = false
    scrolledByHand.current = 0
    stopGlide.current()
    if (container.current) container.current.scrollTop = 0
  }, [lines])

  useEffect(() => {
    const box = container.current
    if (!box || Date.now() - scrolledByHand.current < FOLLOW_PAUSE_MS) return
    const el = box.children[active] as HTMLElement | undefined
    const top = el ? scrollTargetFor(box, el, FOLLOW_ANCHOR) : 0
    stopGlide.current()
    // При открытии панели текст сразу встаёт на место, дальше едет плавно, вместе с увеличением строки.
    if (placed.current && canAnimate()) {
      stopGlide.current = glide(box, top, useSettings.getState().settings.motion === 'fast' ? GLIDE_MS / 2 : GLIDE_MS)
    } else box.scrollTop = top
    placed.current = true
  }, [active, lines])

  useEffect(() => () => stopGlide.current(), [])

  const byHand = () => {
    stopGlide.current()
    scrolledByHand.current = Date.now()
  }

  return (
    <div
      ref={container}
      className="lyrics-synced"
      onWheel={byHand}
      onTouchMove={byHand}
      onPointerDown={(e) => e.target === e.currentTarget && byHand()}
    >
      {lines.map((line, i) => (
        <button
          key={`${line.timeSec}-${i}`}
          type="button"
          className={i === active ? 'is-active' : i < active ? 'is-past' : ''}
          aria-current={i === active ? 'true' : undefined}
          title="Перейти к этой строке"
          onClick={() => {
            scrolledByHand.current = 0
            seek(line.timeSec)
          }}
        >
          {line.text || (
            <span className="lyrics-gap" aria-label="Проигрыш">
              <i />
              <i />
              <i />
            </span>
          )}
        </button>
      ))}
    </div>
  )
}
