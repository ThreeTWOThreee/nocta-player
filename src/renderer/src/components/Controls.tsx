import {
  Heart,
  LoaderCircle,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Square,
  ThumbsDown,
  Volume1,
  Volume2,
  VolumeX
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { SwellSeek } from './Swell'
import { formatTime } from '../lib/format'
import { useLibrary } from '../store/library'
import { engine, usePlayer, useTime } from '../store/player'
import { useSettings } from '../store/settings'
import { IconButton, Slider } from './ui'

export function useCurrentTrack() {
  return usePlayer((s) => s.queue[s.index])
}

export function PlayButton({ size = 'lg' }: { size?: 'md' | 'lg' }) {
  const playing = usePlayer((s) => s.playing)
  const loading = usePlayer((s) => s.loading)
  const external = usePlayer((s) => !!s.widget)
  const toggle = usePlayer((s) => s.toggle)
  const label = external ? 'Остановить плеер сервиса' : playing ? 'Пауза' : 'Играть'
  const icon = size === 'lg' ? 24 : 18
  return (
    <button
      type="button"
      className={`play-btn play-btn-${size}`}
      aria-label={label}
      title={label}
      aria-busy={loading}
      onClick={toggle}
    >
      {loading ? (
        <LoaderCircle size={icon} className="spin" />
      ) : external ? (
        <Square size={icon - 3} fill="currentColor" strokeWidth={0} />
      ) : playing ? (
        <Pause size={icon} fill="currentColor" strokeWidth={0} />
      ) : (
        <Play size={icon} fill="currentColor" strokeWidth={0} />
      )}
    </button>
  )
}

export function RepeatButton({ iconSize = 19, className }: { iconSize?: number; className?: string }) {
  const repeat = usePlayer((s) => s.repeat)
  const cycleRepeat = usePlayer((s) => s.cycleRepeat)
  const label = { off: 'Повтор выключен', all: 'Повтор очереди', one: 'Повтор трека' }[repeat]
  return (
    <IconButton label={label} active={repeat !== 'off'} className={className} onClick={cycleRepeat}>
      {repeat === 'one' ? <Repeat1 size={iconSize} /> : <Repeat size={iconSize} />}
    </IconButton>
  )
}

export function ShuffleButton({ iconSize = 19, className }: { iconSize?: number; className?: string }) {
  const shuffle = usePlayer((s) => s.shuffle)
  const toggleShuffle = usePlayer((s) => s.toggleShuffle)
  return (
    <IconButton label={shuffle ? 'Перемешивание включено' : 'Перемешать'} active={shuffle} className={className} onClick={toggleShuffle}>
      <Shuffle size={iconSize} />
    </IconButton>
  )
}

export function Transport() {
  const prev = usePlayer((s) => s.prev)
  const next = usePlayer((s) => s.next)
  return (
    <div className="transport">
      <RepeatButton />
      <IconButton label="Предыдущий" onClick={prev}>
        <SkipBack size={22} />
      </IconButton>
      <PlayButton />
      <IconButton label="Следующий" onClick={() => next()}>
        <SkipForward size={22} />
      </IconButton>
      <ShuffleButton />
    </div>
  )
}

export function ProgressBar({ compact, kinetic = false, swell }: { compact?: boolean; kinetic?: boolean; swell?: boolean }) {
  const trackId = usePlayer((s) => s.queue[s.index]?.id)
  const position = useTime((s) => s.position)
  const duration = useTime((s) => s.duration)
  const seek = usePlayer((s) => s.seek)
  const [drag, setDrag] = useState<number | null>(null)
  const dragging = useRef(false)

  useEffect(() => {
    dragging.current = false
    setDrag(null)
  }, [trackId])

  const shown = drag ?? position
  const slider = (
    <Slider
      className="slider-progress"
      label="Позиция в треке"
      value={Math.min(shown, duration || 0)}
      max={duration || 1}
      step={0.1}
      onChange={(v) => {
        dragging.current = true
        setDrag(v)
      }}
      onCommit={(v) => {
        if (!dragging.current) return
        dragging.current = false
        seek(v)
        setDrag(null)
      }}
    />
  )
  if (compact) return slider
  return (
    <div className="progress">
      {swell ? (
        <SwellSeek value={shown} duration={duration} dragging={drag !== null}>{slider}</SwellSeek>
      ) : kinetic ? (
        <div className="k-seek">
          <Visualizer />
          {slider}
          {drag !== null && duration > 0 && (
            <span className="k-seek-time" aria-hidden="true" style={{ left: `clamp(32px, ${drag / duration * 100}%, 100% - 32px)` }}>
              {formatTime(shown)}
            </span>
          )}
        </div>
      ) : slider}
      <div className="progress-times">
        <span>{formatTime(shown)}</span>
        <span>{formatTime(duration)}</span>
      </div>
    </div>
  )
}

/** wide: во всю строку с числом (полный плеер). slim: тонкая полоса по центру (минимальный плеер). */
export function VolumeControl({ wide, slim }: { wide?: boolean; slim?: boolean }) {
  const volume = usePlayer((s) => s.volume)
  const muted = usePlayer((s) => s.muted)
  const setVolume = usePlayer((s) => s.setVolume)
  const toggleMute = usePlayer((s) => s.toggleMute)
  const shown = muted ? 0 : volume
  const Icon = shown === 0 ? VolumeX : shown < 0.5 ? Volume1 : Volume2
  return (
    <div className={`volume ${wide ? 'volume-wide' : ''} ${slim ? 'volume-slim' : ''}`}>
      <IconButton label={muted ? 'Включить звук' : 'Выключить звук'} size="sm" onClick={toggleMute}>
        <Icon size={18} />
      </IconButton>
      <Slider label="Громкость" value={shown} onChange={setVolume} />
      {wide && <span className="volume-value">{Math.round(shown * 100)}</span>}
    </div>
  )
}

export function LikeButton({ overlay }: { overlay?: boolean }) {
  const track = useCurrentTrack()
  const liked = useLibrary((s) => Boolean(track) && s.liked.some((t) => t.id === track.id))
  const toggleLike = useLibrary((s) => s.toggleLike)
  return (
    <IconButton
      label={liked ? 'Убрать из любимых' : 'В любимые'}
      active={liked}
      className={overlay ? 'overlay-btn' : ''}
      disabled={!track}
      onClick={() => track && toggleLike(track)}
    >
      <Heart size={19} fill={liked ? 'currentColor' : 'none'} />
    </IconButton>
  )
}

/** «Не нравится» у звучащего трека: убирает его из рекомендаций и сразу переключает дальше. */
export function DislikeButton({ className = '' }: { className?: string }) {
  const track = useCurrentTrack()
  const disliked = useLibrary((s) => Boolean(track) && s.disliked.some((t) => t.id === track!.id))
  const dislike = usePlayer((s) => s.dislike)
  return (
    <IconButton
      label={disliked ? 'Убрать «Не нравится»' : 'Не нравится'}
      active={disliked}
      className={className}
      disabled={!track}
      onClick={() => track && dislike(track)}
    >
      <ThumbsDown size={18} fill={disliked ? 'currentColor' : 'none'} />
    </IconButton>
  )
}

const BARS_PER_SIDE = 30

export function Visualizer() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const playing = usePlayer((s) => s.playing)
  const cover = usePlayer((s) => s.queue[s.index]?.cover)
  const visualizer = useSettings((s) => s.settings.visualizer)
  const motion = useSettings((s) => s.settings.motion)
  const theme = useSettings((s) => s.settings.theme)
  const accent = useSettings((s) => s.settings.accent)
  const uiStyle = useSettings((s) => s.settings.uiStyle)
  const external = usePlayer((s) => !!s.widget)
  const enabled = visualizer && motion !== 'off' && !external

  useEffect(() => {
    const el = canvas.current
    if (!el || !enabled || !playing) return
    const ctx = el.getContext('2d')!
    const bins = new Uint8Array(engine.analyser.frequencyBinCount)
    const seek = uiStyle === 'kinetic' ? el.parentElement?.querySelector('input') : null
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let color = getComputedStyle(el).color
    let frame = 0
    let raf = 0
    let last = 0

    const draw = (now: number) => {
      if (document.hidden || (motion === 'system' && reduced.matches)) {
        ctx.clearRect(0, 0, el.width, el.height)
        raf = 0
        return
      }
      raf = requestAnimationFrame(draw)
      if (now - last < 33) return
      last = now
      // Раз в ~1с перечитываем цвет (обложка или тема могли обновить --accent асинхронно).
      if (++frame % 30 === 0) color = getComputedStyle(el).color
      const dpr = window.devicePixelRatio || 1
      // Размер холста целый: при дробном масштабе сравнение никогда не сходилось бы и холст пересоздавался каждый кадр.
      const w = Math.round(el.clientWidth * dpr)
      const h = Math.round(el.clientHeight * dpr)
      if (el.width !== w || el.height !== h) {
        el.width = w
        el.height = h
      }
      engine.analyser.getByteFrequencyData(bins)
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = color
      // Живой спектр в полосе перемотки. Значение ползунка учитывает перетаскивание.
      if (seek) {
        const count = Math.min(110, Math.floor(w / (6 * dpr)))
        const played = seek.valueAsNumber / Number(seek.max)
        ctx.lineWidth = 3 * dpr
        ctx.lineCap = 'round'
        ctx.strokeStyle = color
        for (let i = 0; i < count; i++) {
          const x = (i + .5) / count
          const bin = Math.floor(x ** 1.65 * bins.length * .72)
          const size = (bins[bin] / 255) ** 1.6 * h * .44
          ctx.globalAlpha = x <= played ? 1 : .38
          ctx.beginPath()
          ctx.moveTo(x * w, h / 2 - size)
          ctx.lineTo(x * w, h / 2 + size)
          ctx.stroke()
        }
        return
      }
      const gap = 3 * dpr
      const center = w / 2
      const bar = center / BARS_PER_SIDE - gap
      for (let i = 0; i < BARS_PER_SIDE; i++) {
        // Частоты логарифмические: низким достаётся больше столбиков, как слышит ухо.
        const bin = Math.min(bins.length - 1, Math.floor(Math.pow(i / BARS_PER_SIDE, 1.7) * bins.length * 0.75))
        const height = Math.max(1.5 * dpr, (bins[bin] / 255) ** 1.6 * h)
        const offset = i * (bar + gap) + gap / 2
        ctx.fillRect(center + offset, h - height, bar, height)
        ctx.fillRect(center - offset - bar, h - height, bar, height)
      }
    }
    const start = () => {
      if (!document.hidden && !raf) raf = requestAnimationFrame(draw)
    }
    document.addEventListener('visibilitychange', start)
    reduced.addEventListener('change', start)
    start()
    return () => {
      document.removeEventListener('visibilitychange', start)
      reduced.removeEventListener('change', start)
      cancelAnimationFrame(raf)
      ctx.clearRect(0, 0, el.width, el.height)
    }
  }, [enabled, playing, motion, theme, accent, uiStyle, cover])

  return <canvas ref={canvas} className="visualizer" aria-hidden="true" />
}
