import { useLayoutEffect, useRef } from 'react'
import { canAnimate } from '../lib/transitions'
import { useSettings } from '../store/settings'

// The driver sleeps at equilibrium. Only the ridge follows the spring, never the range value.
const spring = { stiffness: 235, damping: 23, rest: .001 }
const clamp = (n: number) => Math.min(1, Math.max(0, n))
const bell = (d: number) => Math.exp(-d * d * 42)

function draw(ctx: CanvasRenderingContext2D, w: number, h: number, ridge: number, lift: number, phase: number) {
  ctx.clearRect(0, 0, w, h)
  const count = w < 420 ? 52 : 76
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1)
    const swell = bell(t - ridge)
    const wave = Math.sin(Math.PI * t) ** .7
    const turn = 5.7 * t + .8 - ridge * 1.35
    const angle = -.64 * Math.cos(turn) + lift * .42 * swell
    const rise = 1 - clamp((1 - phase) * 1.45 - (1 - t) * .45)
    const volume = .2 + .44 * wave * (1 + .32 * Math.cos(10 * t - 2 - ridge * 2)) + (.14 + lift * .1) * swell
    const ry = h * .48 * volume * (.22 + .78 * rise)
    const rx = h * (.027 + volume * .078)
    const x = w * (.061 + t * .878)
    const y = h * (.5 + .102 * Math.cos(8 * t + .5 - ridge * 2) - .052 * lift * swell)
    const hue = 42 - t * 39
    const light = 78 - 29 * t + 6 * Math.sin(turn) + lift * 6 * swell
    const color = (adjust: number) => 'hsl(' + hue + ', 96%, ' + (light + adjust) + '%)'
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle)
    const silk = ctx.createLinearGradient(0, -ry, rx * .75, ry)
    silk.addColorStop(0, color(12))
    silk.addColorStop(.27, color(2))
    silk.addColorStop(.68, color(-13))
    silk.addColorStop(1, color(-31))
    ctx.beginPath()
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2)
    ctx.fillStyle = silk
    ctx.fill()
    ctx.lineWidth = w < 420 ? .8 : 1.15
    ctx.strokeStyle = 'rgba(48,14,5,.76)'
    ctx.stroke()
    ctx.beginPath()
    ctx.ellipse(0, 0, rx * .94, ry * .99, 0, Math.PI * .82, Math.PI * 1.54)
    ctx.strokeStyle = 'rgba(255,238,183,.55)'
    ctx.stroke()
    ctx.restore()
  }
}

function drawPreview(node: HTMLCanvasElement | null) {
  const ctx = node?.getContext('2d')
  if (ctx) draw(ctx, ctx.canvas.width, ctx.canvas.height, .22, 0, 1)
}

export function SwellPreview() {
  return <span className="ui-preview is-swell" aria-hidden="true">
    <canvas ref={drawPreview} width={448} height={196} />
  </span>
}

export function SwellWave({ position }: { position: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const aim = useRef<(value: number) => void>(null)
  const motion = useSettings(s => s.settings.motion)
  const initial = useRef(position)
  useLayoutEffect(() => {
    const el = canvas.current!
    const bar = el.parentElement!
    const ctx = el.getContext('2d')
    if (!ctx) return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    let x = initial.current, target = x, speed = 0, lift = 0, press = 0
    let frame = 0, last = 0, elapsed = 0, w = 0, h = 0, visible = true
    const fast = motion === 'fast'
    const enter = fast ? .21 : .54
    const tick = (time: number) => {
      frame = 0
      if (!visible || document.hidden || !w || !h) return
      const dt = Math.min(.032, (time - last) / 1000) * (fast ? 1.35 : 1)
      last = time
      elapsed += dt
      speed += ((target - x) * spring.stiffness - speed * spring.damping) * dt
      x += speed * dt
      lift += (press - lift) * Math.min(1, dt * 15)
      if (!canAnimate()) {
        speed = lift = press = 0
        x = target
        elapsed = enter
      }
      const moving = elapsed < enter || Math.abs(speed) + Math.abs(x - target) + Math.abs(lift - press) > spring.rest
      draw(ctx, w, h, x, lift, 1 - (1 - clamp(elapsed / enter)) ** 3)
      if (moving) frame = requestAnimationFrame(tick)
    }
    function wake() {
      if (!frame) {
        last = performance.now()
        frame = requestAnimationFrame(tick)
      }
    }
    aim.current = value => { initial.current = target = value; wake() }
    const input = bar.querySelector('input')
    const move = (e: PointerEvent) => {
      if (input?.disabled || !canAnimate()) return
      if (!e.buttons && e.pointerType === 'mouse') target = clamp(e.offsetX / w)
      press = e.buttons ? 1 : .54
      wake()
    }
    const reset = () => { press = 0; target = initial.current; wake() }
    const resize = new ResizeObserver(([entry]) => {
      w = entry.contentRect.width
      h = entry.contentRect.height
      const scale = Math.min(2, window.devicePixelRatio)
      el.width = Math.round(w * scale)
      el.height = Math.round(h * scale)
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      wake()
    })
    const sight = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible) wake()
    })
    resize.observe(el)
    sight.observe(el)
    const events = new AbortController()
    const options = { signal: events.signal }
    bar.addEventListener('pointermove', move, options)
    bar.addEventListener('pointerdown', move, options)
    for (const name of ['pointerleave', 'pointerup', 'pointercancel']) bar.addEventListener(name, reset, options)
    document.addEventListener('visibilitychange', reset, options)
    media.addEventListener('change', reset, options)
    return () => {
      events.abort()
      resize.disconnect()
      sight.disconnect()
      cancelAnimationFrame(frame)
      aim.current = null
    }
  }, [motion])
  useLayoutEffect(() => { aim.current?.(position) }, [position])
  return <canvas ref={canvas} aria-hidden="true" />
}
