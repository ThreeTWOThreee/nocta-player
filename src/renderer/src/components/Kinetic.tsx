import { ArrowLeft, ArrowRight, AudioLines, ListPlus, LoaderCircle, MoveHorizontal, Pause, Play, RefreshCw, Square } from 'lucide-react'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { Track } from '../../../shared/types'
import { canAnimate } from '../lib/transitions'
import { usePlayer } from '../store/player'
import { useSettings } from '../store/settings'
import { IconButton } from './ui'

/** Один обработчик на весь список. Координаты обновляем только на карточке под указателем. */
export function KineticTilt() {
  useEffect(() => {
    let card: HTMLElement | null = null
    let frame = 0
    function clear() {
      cancelAnimationFrame(frame)
      card?.style.removeProperty('--pitch')
      card?.style.removeProperty('--yaw')
      card = null
    }
    function move(e: globalThis.PointerEvent) {
      if (e.pointerType !== 'mouse' || !(e.target instanceof Element)) return
      const next = e.target.closest<HTMLElement>('.card-button, .ui-style-card, .radio-shelf button, .cover-swipe')
      if (card !== next) clear()
      if (!next || e.buttons || !canAnimate()) return
      card = next
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const box = next.getBoundingClientRect()
        next.style.setProperty('--pitch', (5 - 10 * (e.clientY - box.top) / box.height) + 'deg')
        next.style.setProperty('--yaw', (10 * (e.clientX - box.left) / box.width - 5) + 'deg')
      })
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerdown', clear)
    document.addEventListener('pointerleave', clear)
    document.addEventListener('scroll', clear, true)
    return () => {
      clear()
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerdown', clear)
      document.removeEventListener('pointerleave', clear)
      document.removeEventListener('scroll', clear, true)
    }
  }, [])
  return null
}

/** Сечения изогнутой трубки. Наклон каждого диска следует касательной, дальние рисуются первыми. */
function drawRing(ctx: CanvasRenderingContext2D, phase: number) {
  const { width, height } = ctx.canvas
  ctx.clearRect(0, 0, width, height)
  ctx.save()
  ctx.translate(width / 2, height / 2)
  ctx.rotate(-.28)
  const scale = width / 3.34
  ctx.scale(scale, scale)
  const count = Math.min(100, Math.max(44, Math.round(width / 7)))
  const ribs = Array.from({ length: count }, (_, i) => {
    const a = i * 2 * Math.PI / count
    const wave = 2 * a + phase
    const x = Math.cos(a)
    const y = Math.sin(a) * .68
    const z = .46 * Math.sin(wave) - .35 * Math.sin(a)
    const dx = -Math.sin(a)
    const dy = .68 * Math.cos(a)
    const dz = .92 * Math.cos(wave) - .35 * Math.cos(a)
    const tilt = Math.abs(dz) / Math.hypot(dx, dy, dz)
    const radius = .4 + .095 * Math.sin(3 * a + phase) + .035 * z
    return { x, y, z, radius, tilt, angle: Math.atan2(dy, dx), a }
  }).sort((a, b) => a.z - b.z)

  ctx.lineWidth = Math.max(.0105, 1.8 / scale)
  for (const { x, y, z, radius, tilt, angle, a } of ribs) {
    const glow = (1 + Math.cos(2 * a + phase - 1)) * .5
    const tint = (1 + Math.sin(a + phase * .5)) * .5
    const shade = ctx.createLinearGradient(x - radius, y - radius, x + radius * .5, y + radius)
    shade.addColorStop(0, '#f2f2ff')
    shade.addColorStop(.28, `hsl(${247 + tint * 30},100%,${72 + 15 * glow}%)`)
    shade.addColorStop(.68, `hsl(${244 + tint * 23},95%,${51 + 28 * glow}%)`)
    shade.addColorStop(1, '#bcb1ff')
    ctx.beginPath()
    ctx.ellipse(x, y, Math.max(.035, tilt) * radius, radius, angle, 0, Math.PI * 2)
    ctx.fillStyle = `hsl(252,65%,${11 + 13 * glow + 7 * z}%)`
    ctx.fill()
    ctx.strokeStyle = shade
    ctx.stroke()
  }
  ctx.restore()
}

interface RingDrag {
  id: number
  x: number
  y: number
  cx: number
  cy: number
  radius: number
  angle: number
  arc: number
  circular: boolean
  offset: number
}

function Ring({ turn, step }: { turn: number; step(delta: number): void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const target = useRef(0)
  const drag = useRef<RingDrag | null>(null)
  const swiped = useRef(false)
  const motion = useSettings((s) => s.settings.motion)
  useEffect(() => { target.current = turn * .85 }, [turn])

  useEffect(() => {
    const el = canvas.current!
    const ctx = el.getContext('2d')
    if (!ctx) return
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0
    let visible = false
    let last = 0
    let phase = target.current
    let idle = 0
    const tick = (now: number) => {
      const elapsed = Math.min(64, now - last)
      const goal = target.current + (drag.current?.offset ?? 0)
      const moving = Math.abs(goal - phase) > .001
      if (moving || elapsed >= 40) {
        last = now
        phase += (goal - phase) * (1 - Math.exp(-elapsed / (motion === 'fast' || drag.current ? 38 : 90)))
        idle += elapsed * .00024
        drawRing(ctx, phase + idle)
      }
      frame = requestAnimationFrame(tick)
    }
    const resume = () => {
      cancelAnimationFrame(frame)
      if (visible && !document.hidden && canAnimate()) frame = requestAnimationFrame(tick)
    }
    // У маленького кольца меньше сечений и пикселей. Размер буфера ограничен даже на экранах с высоким DPI.
    const resize = () => {
      const width = Math.round(Math.min(800, el.clientWidth * 2, el.clientHeight * 2 * 800 / 620))
      if (!width) return
      el.width = width
      el.height = Math.round(width * 620 / 800)
      drawRing(ctx, phase + idle)
    }
    const sizes = new ResizeObserver(resize)
    sizes.observe(el)
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      resume()
    })
    observer.observe(el)
    document.addEventListener('visibilitychange', resume)
    media.addEventListener('change', resume)
    return () => {
      observer.disconnect()
      sizes.disconnect()
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', resume)
      media.removeEventListener('change', resume)
    }
  }, [motion])

  const startDrag = (e: PointerEvent<HTMLButtonElement>) => {
    if (!e.isPrimary || e.button !== 0) return
    swiped.current = false
    const box = e.currentTarget.getBoundingClientRect()
    const cx = box.left + box.width / 2
    const cy = box.top + box.height / 2
    const x = e.clientX
    const y = e.clientY
    drag.current = {
      x, y, cx, cy, id: e.pointerId, offset: 0, arc: 0, circular: false,
      radius: Math.hypot(x - cx, y - cy),
      angle: Math.atan2(y - cy, x - cx)
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const x = e.clientX - d.cx
    const y = e.clientY - d.cy
    const angle = Math.atan2(y, x)
    // При проходе через центр это обычный свайп. На ободе накапливаем дугу, в том числе через ±π.
    d.radius = Math.min(d.radius, Math.hypot(x, y))
    const diff = angle - d.angle
    d.arc += Math.atan2(Math.sin(diff), Math.cos(diff))
    d.angle = angle
    if (Math.abs(e.clientY - d.y) > 22 && d.radius > 25) d.circular = true
    d.offset = d.circular ? d.arc : (d.x - e.clientX) / 85
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) swiped.current = true
  }
  return (
    <button type="button" className="kinetic-ring" aria-label="Следующий трек микса"
      title="Вращайте кольцо, потяните в сторону или нажмите, чтобы выбрать трек"
      onPointerDown={startDrag}
      onPointerMove={move}
      onPointerCancel={() => { drag.current = null }}
      onPointerUp={(e) => {
        const d = drag.current
        if (!d || d.id !== e.pointerId) return
        move(e)
        if (Math.abs(d.offset) > .33) step(Math.sign(d.offset) * Math.max(1, Math.round(Math.abs(d.offset) / .85)))
        drag.current = null
      }}
      onClick={(e) => { if (!e.detail || !swiped.current) step(1) }}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.altKey || e.metaKey) return
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
        e.stopPropagation()
        e.preventDefault()
        step(e.key === 'ArrowRight' ? 1 : -1)
      }}
    >
      <canvas ref={canvas} aria-hidden="true" />
      <MoveHorizontal size={24} aria-hidden="true" />
    </button>
  )
}

interface MixProps {
  tracks: Track[]
  busy: boolean
  refresh(): void
  save(): void
}

export function KineticMix({ tracks, busy, refresh, save }: MixProps) {
  const current = usePlayer((s) => s.queue[s.index]?.id)
  const playing = usePlayer((s) => s.playing)
  const external = usePlayer((s) => !!s.widget)
  const loading = usePlayer((s) => s.loading)
  const [turn, setTurn] = useState(0)
  const [pick, setPick] = useState<string>()
  const count = tracks.length
  const selected = Math.max(0, tracks.findIndex((t) => t.id === (pick ?? current)))
  const track = tracks[selected]
  const active = track && current === track.id
  const pending = active && loading
  const stop = active && external
  const pause = active && playing
  const Action = stop ? Square : pause ? Pause : Play
  const step = (delta: number) => {
    setTurn((t) => t + delta)
    if (count) setPick(tracks[((selected + delta) % count + count) % count].id)
  }
  const listen = () => {
    if (current === track.id) usePlayer.getState().toggle()
    else usePlayer.getState().playTracks(tracks, selected)
    setPick(undefined)
  }
  return (
    <section className="kinetic-mix" aria-label="Ваш микс">
      <div className="kinetic-label"><AudioLines size={19} /> Kinetic</div>
      <h1>Ваш микс<span>.</span></h1>
      <Ring turn={turn} step={step} />
      <div className="kinetic-selection">
        <IconButton label="Назад в миксе" onClick={() => step(-1)}><ArrowLeft size={17} /></IconButton>
        <div aria-live="polite" aria-atomic="true">
          {track ? (
            <div key={track.id} className="track-enter">
              <strong title={track.title}>{track.title}</strong>
              <small>{track.artist}</small>
            </div>
          ) : <small>{busy ? 'Подбираем треки…' : 'Микс пока пуст'}</small>}
        </div>
        <IconButton label="Дальше в миксе" onClick={() => step(1)}><ArrowRight size={17} /></IconButton>
      </div>
      <div className="kinetic-actions">
        <button type="button" className="btn" disabled={!track} aria-busy={!!pending} onClick={listen}>
          {pending ? <LoaderCircle size={17} className="spin" /> : <Action size={17} fill="currentColor" />}
          {stop ? 'Стоп' : pause ? 'Пауза' : 'Слушать'}
        </button>
        <IconButton label="Обновить микс" disabled={busy} onClick={refresh}><RefreshCw className={busy ? 'spin' : ''} size={17} /></IconButton>
        <IconButton label="Сохранить микс" disabled={!count} onClick={save}><ListPlus size={20} /></IconButton>
      </div>
      <span className="kinetic-index" aria-hidden="true">
        {count ? `${String(selected + 1).padStart(2, '0')} / ${count}` : '— / —'}
      </span>
    </section>
  )
}
