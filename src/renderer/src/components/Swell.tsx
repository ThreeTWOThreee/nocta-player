import { ArrowDown, ArrowLeft, ArrowRight, ListPlus, LoaderCircle, Pause, Play, RefreshCw, Square } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import type { Track } from '../../../shared/types'
import { canAnimate } from '../lib/transitions'
import { formatTime } from '../lib/format'
import { usePlayer } from '../store/player'
import { Cover, IconButton } from './ui'
import { SwellWave } from './SwellWave'

interface MixProps {
  tracks: Track[]
  busy: boolean
  basis: string
  refresh(): void
  save(): void
}

const digits = (n: number) => String(n).padStart(2, '0')

function TrackRange({ label, tracks, index, onPick, onEnter }: {
  label: string
  tracks: Track[]
  index: number
  onPick(index: number): void
  onEnter(): void
}) {
  const touch = useRef<{ start: number; left: number; width: number; before: number } | null>(null)
  const n = tracks.length
  const track = tracks[index]
  const touchPick = (clientX: number) => {
    const area = touch.current
    if (!area || !n) return
    const x = Math.max(0, Math.min(1, (clientX - area.left) / area.width))
    onPick(Math.round(x * (n - 1)))
  }
  return (
    <input type="range" aria-label={label} min={1} max={Math.max(1, n)} step={1}
      disabled={n < 2} value={index + 1}
      aria-valuetext={track ? `${index + 1} из ${n}, ${track.title}, ${track.artist}` : 'Нет треков'}
      onPointerDown={e => {
        if (e.pointerType !== 'touch' || !e.isPrimary) return
        // Native range jumps on touchstart, even when the user is just scrolling past.
        const box = e.currentTarget.getBoundingClientRect()
        touch.current = { start: e.clientX, left: box.left + 7, width: box.width - 14, before: index }
      }}
      onPointerMove={e => {
        if (touch.current && e.isPrimary && Math.abs(e.clientX - touch.current.start) > 6) touchPick(e.clientX)
      }}
      onPointerUp={e => {
        if (!e.isPrimary) return
        touchPick(e.clientX)
        touch.current = null
      }}
      onPointerCancel={() => {
        if (touch.current) onPick(touch.current.before)
        touch.current = null
      }}
      onChange={e => { if (!touch.current) onPick(e.currentTarget.valueAsNumber - 1) }}
      onKeyDown={e => { if (e.key === 'Enter' && !e.repeat) onEnter() }} />
  )
}

export function SwellMix({ tracks, busy, basis, refresh, save }: MixProps) {
  const current = usePlayer(s => s.queue[s.index]?.id)
  const playing = usePlayer(s => s.playing)
  const loading = usePlayer(s => s.loading)
  const external = usePlayer(s => !!s.widget)
  const [pick, select] = useState<string>()
  const n = tracks.length
  const locate = (id?: string) => Math.max(0, tracks.findIndex(t => t.id === (id ?? current)))
  const index = locate(pick)
  const step = (amount: number) => select(id => tracks[(locate(id) + amount + n) % n]?.id)
  const track = tracks[index]
  const active = !!track && current === track.id
  const label = active && external ? 'Стоп' : active && playing ? 'Пауза' : 'Слушать'
  const ActionIcon = label === 'Стоп' ? Square : label === 'Пауза' ? Pause : Play
  const ratio = index / Math.max(1, n - 1)
  const listen = () => {
    if (!track) return
    if (active) usePlayer.getState().toggle()
    else usePlayer.getState().playTracks(tracks, index)
    select(undefined)
  }
  return (
    <section className="sw-mix" aria-label="Ваш микс">
      <h1>Ваш микс</h1>
      <div className="sw-instrument">
        <div className="sw-wave">
          <SwellWave position={ratio} />
          <span className="sw-ruler" aria-hidden="true"><i style={{ left: ratio * 100 + '%' }} /></span>
          <TrackRange label="Трек в миксе" tracks={tracks} index={index}
            onPick={i => select(tracks[i]?.id)} onEnter={listen} />
        </div>
        <div className="sw-steps">
          <span title={basis}><b key={index}>{digits(n ? index + 1 : 0)}</b> / {digits(n)}</span>
          <IconButton label="Назад в миксе" disabled={n < 2} onClick={() => step(-1)}><ArrowLeft size={20} /></IconButton>
          <IconButton label="Дальше в миксе" disabled={n < 2} onClick={() => step(1)}><ArrowRight size={20} /></IconButton>
        </div>
      </div>
      <div className="sw-pick" aria-live="polite" aria-atomic="true">
        <Cover key={track?.id} src={track?.cover} />
        <div key={index}>
          <strong title={track?.title}>{track?.title ?? (busy ? 'Подбираем треки…' : 'Микс пока пуст')}</strong>
          <span title={track?.artist}>{track?.artist ?? (busy ? '' : 'Попробуйте обновить подборку')}</span>
        </div>
      </div>
      <div className="sw-actions">
        <button className="sw-play" type="button" disabled={!n} aria-busy={active && loading} onClick={listen}>
          {active && loading ? <LoaderCircle className="spin" size={18} /> : <ActionIcon key={label} size={18} fill="currentColor" />}
          {label}
        </button>
        <IconButton label="Обновить микс" disabled={busy} onClick={refresh}><RefreshCw className={busy ? 'spin' : ''} size={20} /></IconButton>
        <IconButton label="Сохранить микс" disabled={!n} onClick={save}><ListPlus size={23} /></IconButton>
      </div>
    </section>
  )
}

/** Map long playlists to at most 80 marks. The slider still visits every track. */
export function SwellIndex({ tracks }: { tracks: Track[] }) {
  const root = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState(0)
  if (tracks.length < 8) return null
  const index = Math.min(position, tracks.length - 1)
  const track = tracks[index]
  const count = Math.min(80, tracks.length)
  const selected = Math.round(index * (count - 1) / (tracks.length - 1))
  const jump = () => {
    const row = root.current?.nextElementSibling?.children[index] as HTMLElement | undefined
    if (!row) return
    row.focus({ preventScroll: true })
    row.scrollIntoView({ block: 'center', behavior: canAnimate() ? 'smooth' : 'auto' })
  }
  return (
    <div className="sw-index" ref={root}>
      <div className="sw-wave">
        <div className="sw-lengths" aria-hidden="true">
          {Array.from({ length: count }, (_, i) => {
            const sample = tracks[Math.round(i * (tracks.length - 1) / (count - 1))]
            const height = Math.min(30, 6 + (sample.durationMs ?? 0) / 12000)
            return <i key={i} className={i === selected ? 'is-current' : ''}
              style={{ transform: `scaleY(${(height + 12 * Math.exp(-((i - selected) ** 2) / 3)) / 44})` }} />
          })}
        </div>
        <TrackRange tracks={tracks} index={index} label="Номер трека" onPick={setPosition} onEnter={jump} />
      </div>
      <div className="sw-steps">
        <b>{digits(index + 1)}</b>
        <strong title={track.title}>{track.title}</strong>
        <button className="btn" type="button" onClick={jump}>К треку <ArrowDown size={16} /></button>
      </div>
    </div>
  )
}

// A calibrated time ruler, not an invented amplitude waveform.
const ticks = Array.from({ length: 81 }, (_, i) => i / 80)
export function SwellSeek({ children, value, duration, dragging }: {
  children: ReactNode; value: number; duration: number; dragging: boolean
}) {
  const [hover, setHover] = useState<number>()
  const ratio = Math.max(0, Math.min(1, value / (duration || 1)))
  const cursor = dragging || hover === undefined ? ratio : hover
  return (
    <div className="sw-seek" onPointerLeave={() => setHover(undefined)}
      onPointerMove={e => {
        if (e.pointerType === 'mouse' && !e.buttons) setHover(Math.max(0, Math.min(1, e.nativeEvent.offsetX / e.currentTarget.clientWidth)))
      }} onPointerDown={() => setHover(undefined)}>
      <div className="sw-ticks" aria-hidden="true">
        {ticks.map((t, i) => {
          const focus = Math.exp(-((t - cursor) ** 2) * 490)
          return <i key={i} style={{ background: t <= ratio ? 'var(--accent)' : undefined,
            transform: `scaleY(${(i % 5 ? .23 : .4) + .59 * focus})` }} />
        })}
      </div>
      {children}
      {(dragging || hover !== undefined) && duration > 0 && (
        <span aria-hidden="true" style={{ left: `clamp(32px, ${cursor * 100}%, 100% - 32px)` }}>{formatTime(cursor * duration)}</span>
      )}
    </div>
  )
}
