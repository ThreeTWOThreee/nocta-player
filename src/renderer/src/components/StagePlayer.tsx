import { Activity, ArrowLeft, Disc3, ListMusic, ListPlus, Pause, Play, Radio, SkipBack, SkipForward, Timer, Users, Volume2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { mediaSrc } from '../../../shared/media.ts'
import type { ActivitySummary } from '../../../shared/activity'
import type { Lyrics, Track } from '../../../shared/types'
import { formatDuration } from '../lib/format'
import { glide, GLIDE_MS, scrollTargetFor } from '../lib/glide'
import { canAnimate } from '../lib/transitions'
import { cardName, useFriends } from '../store/friends'
import { engine, usePlayer, useTime } from '../store/player'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { ArtistLinks } from './ArtistLinks'
import { AtmosphereButton } from './AtmospherePanel'
import { SoundpadButton } from './SoundpadPanel'
import { DislikeButton, LikeButton, ProgressBar, useCurrentTrack } from './Controls'
import { PlayingCover } from './NowPlaying'
import { Cover, IconButton } from './ui'

type WidgetKind = 'audio' | 'queue' | 'activity' | 'friends' | 'timer'

const LEFT_CYCLE: WidgetKind[] = ['audio', 'activity', 'timer']
const RIGHT_CYCLE: WidgetKind[] = ['queue', 'friends', 'audio', 'activity']

/** Фон Live-режима вынесен на уровень .app (не внутри .content), чтобы View Transition не дёргал и не обрезал фон. */
export function StageBackdrop() {
  const cover = useCurrentTrack()?.cover
  return (
    <div className="stage-bg" aria-hidden="true">
      {cover && <img src={mediaSrc(cover)} alt="" />}
    </div>
  )
}

const AUDIO_BAR_COUNT = 14

/** Живой виджет громкости и частотных столбиков: обновляется на GPU через scaleY без перерисовок React. */
function AudioWidget() {
  const playing = usePlayer((s) => s.playing)
  const motion = useSettings((s) => s.settings.motion)
  const dbRef = useRef<HTMLElement>(null)
  const barRefs = useRef<(HTMLElement | null)[]>([])

  useEffect(() => {
    const reset = () => {
      if (dbRef.current) dbRef.current.textContent = '—'
      for (let i = 0; i < AUDIO_BAR_COUNT; i++) {
        const el = barRefs.current[i]
        if (el) el.style.transform = 'scaleY(0.1)'
      }
    }
    if (!playing || !canAnimate()) {
      reset()
      return
    }
    const bins = new Uint8Array(engine.analyser.frequencyBinCount)
    let raf = 0
    let last = 0
    const tick = (now: number) => {
      if (document.hidden) {
        raf = 0
        return
      }
      raf = requestAnimationFrame(tick)
      if (now - last < 50) return
      last = now
      engine.analyser.getByteFrequencyData(bins)
      let sum = 0
      const step = Math.max(1, Math.floor(bins.length / 2 / AUDIO_BAR_COUNT))
      for (let i = 0; i < AUDIO_BAR_COUNT; i++) {
        const v = bins[i * step] ?? 0
        sum += v
        const scale = Math.max(0.1, Math.min(1, v / 255))
        const el = barRefs.current[i]
        if (el) el.style.transform = `scaleY(${scale.toFixed(3)})`
      }
      const avg = sum / AUDIO_BAR_COUNT
      if (dbRef.current) {
        dbRef.current.textContent = avg > 2 ? String(Math.min(99, Math.round(38 + (avg / 255) * 56))) : '—'
      }
    }
    const start = () => {
      if (!document.hidden && !raf) raf = requestAnimationFrame(tick)
    }
    document.addEventListener('visibilitychange', start)
    start()
    return () => {
      document.removeEventListener('visibilitychange', start)
      cancelAnimationFrame(raf)
    }
  }, [playing, motion])

  return (
    <div className="stage-widget-inner">
      <div className="stage-w-head">
        <Volume2 size={13} />
        <span>Звук</span>
      </div>
      <div className="stage-w-big">
        <strong ref={dbRef}>—</strong>
        <small>децибел</small>
      </div>
      <div className="stage-w-bars" aria-hidden="true">
        {Array.from({ length: AUDIO_BAR_COUNT }, (_, i) => (
          <i
            key={i}
            ref={(el) => {
              barRefs.current[i] = el
            }}
            style={{ transform: 'scaleY(0.1)' }}
          />
        ))}
      </div>
    </div>
  )
}

/** Виджет ближайших треков очереди: клик по треку запускает его сразу. */
function QueueWidget() {
  const queue = usePlayer((s) => s.queue)
  const index = usePlayer((s) => s.index)
  const playAt = usePlayer((s) => s.playAt)
  const upcoming = queue.slice(index + 1, index + 4)
  return (
    <div className="stage-widget-inner">
      <div className="stage-w-head">
        <ListMusic size={13} />
        <span>Далее · {Math.max(0, queue.length - index - 1)}</span>
      </div>
      {upcoming.length ? (
        <div className="stage-w-list">
          {upcoming.map((t, i) => (
            <button
              key={`${t.id}-${i}`}
              type="button"
              className="stage-w-track"
              onClick={(e) => {
                e.stopPropagation()
                playAt(index + 1 + i)
              }}
            >
              <Cover src={t.cover} />
              <span>
                <b>{t.title}</b>
                <small>{t.artist}</small>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="stage-w-empty">Очередь пуста</div>
      )}
    </div>
  )
}

/** Виджет активности: прослушивания за 7 дней с кольцевым прогрессом. */
function ActivityWidget() {
  const [summary, setSummary] = useState<ActivitySummary | null>(null)
  useEffect(() => {
    let alive = true
    window.nocta
      .activity()
      .then((a) => alive && setSummary(a))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  const mins = Math.round((summary?.listenSec ?? 0) / 60)
  const tracks = summary?.trackCount ?? 0
  const pct = Math.min(100, Math.round((mins / 60) * 100))
  return (
    <div className="stage-widget-inner">
      <div className="stage-w-head">
        <Activity size={13} />
        <span>Активность</span>
      </div>
      <div className="stage-w-ring-row">
        <div className="stage-w-ring" style={{ ['--pct' as string]: `${pct}%` }}>
          <span>{mins}м</span>
        </div>
        <div className="stage-w-ring-meta">
          <strong>{tracks}</strong>
          <small>треков / 7д</small>
        </div>
      </div>
    </div>
  )
}

/** Виджет друзей рядом (в стиле «Рядом» из примера). */
function FriendsWidget() {
  const friends = useFriends((s) => s.friends)
  const online = friends.filter((f) => f.online)
  return (
    <div className="stage-widget-inner">
      <div className="stage-w-head">
        <Users size={13} />
        <span>Рядом</span>
      </div>
      <div className="stage-w-radar">
        <span className="stage-w-me">Я</span>
        {online.slice(0, 6).map((f, i) => (
          <i
            key={f.pubkey}
            className="stage-w-dot"
            title={cardName(f.card)}
            style={{ ['--a' as string]: `${(i / Math.max(1, Math.min(6, online.length))) * 360}deg` }}
          />
        ))}
        <strong className="stage-w-count">{online.length}</strong>
      </div>
      <small className="stage-w-sub">{online.length ? 'сейчас в сети' : 'никого в сети'}</small>
    </div>
  )
}

/** Живой секундомер текущего трека с сотыми (в стиле примера). */
function TimerWidget() {
  const position = useTime((s) => s.position)
  const duration = useTime((s) => s.duration)
  const mins = Math.floor(position / 60)
  const secs = Math.floor(position % 60)
  const centi = Math.floor((position % 1) * 100)
  const pct = duration > 0 ? Math.min(100, (position / duration) * 100) : 0
  return (
    <div className="stage-widget-inner">
      <div className="stage-w-head">
        <Timer size={13} />
        <span>Таймер</span>
      </div>
      <div className="stage-w-clock">
        {mins}:{String(secs).padStart(2, '0')}.<em>{String(centi).padStart(2, '0')}</em>
      </div>
      <div className="stage-w-meter">
        <i style={{ transform: `scaleX(${(pct / 100).toFixed(4)})` }} />
      </div>
      <small className="stage-w-sub">из {formatDuration(duration * 1000)}</small>
    </div>
  )
}

function renderWidget(kind: WidgetKind) {
  switch (kind) {
    case 'audio':
      return <AudioWidget />
    case 'queue':
      return <QueueWidget />
    case 'activity':
      return <ActivityWidget />
    case 'friends':
      return <FriendsWidget />
    case 'timer':
      return <TimerWidget />
  }
}

/**
 * Активная строка с пословным 60fps-зажиганием (как в видео из «пример/»):
 * длительность строки распределяется по словам пропорционально их длине.
 */
function KineticActiveLine({ text, startSec, endSec }: { text: string; startSec: number; endSec: number }) {
  const words = useMemo(() => {
    const parts = text.trim().split(/\s+/).filter(Boolean)
    const weights = parts.map((w) => Math.max(2, w.length + 1))
    const total = weights.reduce((a, b) => a + b, 0) || 1
    let acc = 0
    return parts.map((word, idx) => {
      const from = acc / total
      acc += weights[idx]
      const to = acc / total
      return { word, from, to }
    })
  }, [text])

  const playing = usePlayer((s) => s.playing)
  const [wordIdx, setWordIdx] = useState(-1)

  useEffect(() => {
    const span = Math.max(0.45, endSec - startSec)
    const calcIndex = () => {
      const p = Math.max(0, Math.min(1, (engine.position - startSec) / span))
      if (p >= 1) return words.length
      for (let i = words.length - 1; i >= 0; i--) {
        if (p >= words[i].from) return i
      }
      return -1
    }
    let last = calcIndex()
    setWordIdx(last)
    if (!playing || !words.length) return
    let raf = 0
    const tick = () => {
      if (document.hidden) {
        raf = 0
        return
      }
      const next = calcIndex()
      if (next !== last) {
        last = next
        setWordIdx(next)
      }
      raf = requestAnimationFrame(tick)
    }
    const start = () => {
      if (!document.hidden && !raf) raf = requestAnimationFrame(tick)
    }
    document.addEventListener('visibilitychange', start)
    start()
    return () => {
      document.removeEventListener('visibilitychange', start)
      cancelAnimationFrame(raf)
    }
  }, [startSec, endSec, playing, words])

  if (!words.length) {
    return (
      <span className="stage-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
    )
  }

  return (
    <span className="stage-kinetic-words">
      {words.map((w, idx) => {
        const state = wordIdx > idx ? 'is-sung' : wordIdx === idx ? 'is-now' : 'is-wait'
        return (
          <span key={idx} className={`stage-word ${state}`}>
            {w.word}
            {idx < words.length - 1 ? ' ' : ''}
          </span>
        )
      })}
    </span>
  )
}

function StageSyncedLyrics({ lines, durationSec }: { lines: NonNullable<Lyrics['synced']>; durationSec: number }) {
  const seek = usePlayer((s) => s.seek)
  const times = useMemo(() => lines.map((l) => l.timeSec), [lines])
  const active = useTime((s) => {
    let found = -1
    for (let i = 0; i < times.length && times[i] <= s.position + 0.08; i++) found = i
    return found
  })
  const container = useRef<HTMLDivElement>(null)
  const manualAt = useRef(0)
  const placed = useRef(false)
  const stopGlide = useRef<() => void>(() => {})

  useEffect(() => {
    placed.current = false
    manualAt.current = 0
    stopGlide.current()
    if (container.current) container.current.scrollTop = 0
  }, [lines])

  useEffect(() => {
    const box = container.current
    if (!box || Date.now() - manualAt.current < 3500) return
    const idx = Math.max(0, active)
    const el = box.children[idx] as HTMLElement | undefined
    const top = el ? scrollTargetFor(box, el, 0.36) : 0
    stopGlide.current()
    if (placed.current && canAnimate()) {
      stopGlide.current = glide(box, top, useSettings.getState().settings.motion === 'fast' ? GLIDE_MS / 2 : GLIDE_MS)
    } else box.scrollTop = top
    placed.current = true
  }, [active, lines])

  useEffect(() => () => stopGlide.current(), [])

  const onHand = () => {
    stopGlide.current()
    manualAt.current = Date.now()
  }

  return (
    <div ref={container} className="stage-lyrics-scroll" onWheel={onHand} onTouchMove={onHand}>
      {lines.map((line, i) => {
        const dist = active < 0 ? Math.min(3, i) : Math.abs(i - active)
        const depth = dist === 0 ? 'is-active' : dist === 1 ? 'is-near' : dist === 2 ? 'is-mid' : 'is-far'
        const past = active >= 0 && i < active ? 'is-past' : ''
        const nextTime = lines[i + 1]?.timeSec ?? Math.max(line.timeSec + 3.5, durationSec || line.timeSec + 4)
        return (
          <button
            key={`${i}-${line.timeSec}`}
            type="button"
            className={`stage-lyric-line ${depth} ${past}`}
            onClick={() => {
              manualAt.current = 0
              seek(line.timeSec)
            }}
          >
            {i === active ? (
              <KineticActiveLine text={line.text} startSec={line.timeSec} endSec={nextTime} />
            ) : line.text ? (
              line.text
            ) : (
              <span className="stage-dots is-idle" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Тестовый режим плеера (Live Stage по видео из папки «пример»):
 * панель вкладок скрыта, слева карточка обложки + стеклянный плеер + 2 переключаемых live-виджета,
 * справа крупный живой пословный текст с размытием глубины.
 */
export function StagePlayer({ track, onExit }: { track: Track; onExit(): void }) {
  const playing = usePlayer((s) => s.playing)
  const toggle = usePlayer((s) => s.toggle)
  const prev = usePlayer((s) => s.prev)
  const next = usePlayer((s) => s.next)
  const position = useTime((s) => s.position)
  const duration = useTime((s) => s.duration)
  const openPicker = useUi((s) => s.openPicker)
  const back = useUi((s) => s.back)
  const navigate = useUi((s) => s.navigate)
  const hasHistory = useUi((s) => s.history.length > 0)

  const [leftIdx, setLeftIdx] = useState(0)
  const [rightIdx, setRightIdx] = useState(0)
  const [lyrics, setLyrics] = useState<Lyrics | null>(null)
  const [lyricsError, setLyricsError] = useState('')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onExit()
    }
    const onBack = (e: Event) => {
      e.preventDefault()
      e.stopImmediatePropagation()
      onExit()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('nocta-back', onBack, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('nocta-back', onBack, true)
    }
  }, [onExit])

  useEffect(() => {
    let alive = true
    setLyrics(null)
    setLyricsError('')
    window.nocta
      .lyrics(track)
      .then((l) => alive && setLyrics(l))
      .catch((e: Error) => alive && setLyricsError(e.message))
    return () => {
      alive = false
    }
  }, [track.artist, track.title])

  const totalSec = duration || (track.durationMs ?? 0) / 1000
  const remaining = Math.max(0, totalSec - position)
  const leftKind = LEFT_CYCLE[leftIdx % LEFT_CYCLE.length]
  const rightKind = RIGHT_CYCLE[rightIdx % RIGHT_CYCLE.length]

  return (
    <div className="stage-mode">
      <div className="stage-mobile-top">
        <button
          type="button"
          className="stage-exit-btn"
          title="Вернуться назад"
          onClick={() => (hasHistory ? back() : navigate({ name: 'home' }))}
        >
          <ArrowLeft size={15} />
          Назад
        </button>
        <button type="button" className="stage-exit-btn is-primary" onClick={onExit}>
          <X size={15} />
          Обычный вид
        </button>
      </div>
      <div className="stage-grid">
        <div className="stage-left">
          <div className="stage-cover-card">
            <PlayingCover track={track} className="stage-cover-img player-cover" />
            <span className={`stage-now-pill ${playing ? 'is-live' : ''}`}>
              <i />
              Сейчас играет
            </span>
          </div>

          <div className="stage-bar">
            <div className="stage-bar-top">
              <div key={track.id} className="stage-bar-title track-enter">
                <strong>{track.title}</strong>
                <span>
                  <ArtistLinks artist={track.artist} />
                </span>
              </div>
              <div className="stage-bar-btns">
                <button type="button" className="stage-round" aria-label="Предыдущий" onClick={prev}>
                  <SkipBack size={16} fill="currentColor" strokeWidth={0} />
                </button>
                <button type="button" className="stage-round is-main" aria-label={playing ? 'Пауза' : 'Играть'} onClick={toggle}>
                  {playing ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} />}
                </button>
                <button type="button" className="stage-round" aria-label="Следующий" onClick={() => next()}>
                  <SkipForward size={16} fill="currentColor" strokeWidth={0} />
                </button>
              </div>
            </div>
            <div className="stage-bar-prog">
              <ProgressBar compact />
              <small>-{formatDuration(remaining * 1000)}</small>
            </div>
          </div>

          <div className="stage-widgets">
            <div
              role="button"
              tabIndex={0}
              className="stage-widget"
              title="Нажмите, чтобы переключить виджет"
              onClick={() => setLeftIdx((n) => n + 1)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setLeftIdx((n) => n + 1)}
            >
              {renderWidget(leftKind)}
              <span className="stage-w-swap" aria-hidden="true">•••</span>
            </div>
            <div
              role="button"
              tabIndex={0}
              className="stage-widget"
              title="Нажмите, чтобы переключить виджет"
              onClick={() => setRightIdx((n) => n + 1)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setRightIdx((n) => n + 1)}
            >
              {renderWidget(rightKind)}
              <span className="stage-w-swap" aria-hidden="true">•••</span>
            </div>
          </div>
        </div>

        <div className="stage-right">
          <div className="stage-right-head">
            <div className="stage-live-badge">
              <em>LIVE</em>
              <span>ТЕКСТ ПЕСНИ</span>
              {lyrics?.source && <small className="stage-source-tag">{lyrics.source}</small>}
            </div>
            <div className="stage-right-actions">
              <LikeButton />
              <DislikeButton />
              <AtmosphereButton />
              <SoundpadButton />
              <IconButton label="Добавить в плейлист" onClick={() => openPicker([track])}>
                <ListPlus size={18} />
              </IconButton>
              <button
                type="button"
                className="stage-exit-btn stage-desktop-only"
                title="Вернуться назад"
                onClick={() => (hasHistory ? back() : navigate({ name: 'home' }))}
              >
                <ArrowLeft size={15} />
                Назад
              </button>
              <button type="button" className="stage-exit-btn stage-desktop-only" onClick={onExit}>
                <X size={15} />
                Обычный вид
              </button>
            </div>
          </div>

          <div className="stage-lyrics-box">
            {lyricsError ? (
              <div className="stage-lyrics-empty">
                <Radio size={26} />
                <p>{lyricsError}</p>
              </div>
            ) : !lyrics ? (
              <div className="stage-lyrics-empty">
                <Disc3 size={26} className="spin" />
                <p>Загружаем текст песни…</p>
              </div>
            ) : lyrics.instrumental ? (
              <div className="stage-lyrics-empty">
                <Disc3 size={26} />
                <p>Инструментальная композиция</p>
              </div>
            ) : lyrics.synced?.length ? (
              <StageSyncedLyrics lines={lyrics.synced} durationSec={totalSec} />
            ) : lyrics.plain ? (
              <div className="stage-lyrics-plain">{lyrics.plain}</div>
            ) : (
              <div className="stage-lyrics-empty">
                <Disc3 size={26} />
                <p>Текст для этого трека не найден</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
