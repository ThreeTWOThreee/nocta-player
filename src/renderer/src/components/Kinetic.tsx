import { waapi } from 'animejs/waapi'
import { animate } from 'motion/mini'
import { ArrowLeft, ArrowRight, LayoutGrid, List, ListPlus, LoaderCircle, Pause, Play, RefreshCw, Square } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { Track } from '../../../shared/types'
import { MOBILE } from '../lib/platform'
import { useSettings } from '../store/settings'
import { animateChange, canAnimate } from '../lib/transitions'
import { usePlayer } from '../store/player'
import { Cover, IconButton } from './ui'

/** Направление смены трека и наклон карточки под указателем без перерисовки списков. */
export function KineticMotion() {
  useEffect(() => {
    const unsubscribe = usePlayer.subscribe((state, before) => {
      if (state.queue[state.index]?.id === before.queue[before.index]?.id) return
      document.documentElement.dataset.kineticDirection = state.index < before.index ? 'back' : 'forward'
    })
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
      const next = e.target.closest<HTMLElement>('.card-button, .playlist-card, .ui-style-card, .radio-shelf button, .cover-swipe')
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
      unsubscribe()
      delete document.documentElement.dataset.kineticDirection
      clear()
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerdown', clear)
      document.removeEventListener('pointerleave', clear)
      document.removeEventListener('scroll', clear, true)
    }
  }, [])
  return null
}

/** Подсветка следует за кнопкой, в том числе после загрузки шрифта или счётчиков. */
export function KineticTabMarker({ active }: { active: string | boolean }) {
  const marker = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const node = marker.current
    const tabs = node?.parentElement
    const button = tabs?.querySelector<HTMLElement>(':scope > .is-active')
    if (!node || !tabs || !button) return
    const vertical = tabs.classList.contains('settings-nav') && !MOBILE
    const align = () => {
      const transform = vertical ? `translateY(${button.offsetTop}px)` : `translateX(${button.offsetLeft}px)`
      const width = button.offsetWidth + 'px'
      const height = button.offsetHeight + 'px'
      if (node.style.width === width && node.style.height === height && node.style.transform === transform) return
      const from = node.getBoundingClientRect()
      node.getAnimations().forEach((animation) => animation.cancel())
      node.style.transform = transform
      node.style.width = width
      node.style.height = height
      if (!canAnimate() || !from.width || !button.offsetWidth) return
      const to = node.getBoundingClientRect()
      const start = vertical ? `translateY(${button.offsetTop + from.top - to.top}px)`
        : `translateX(${button.offsetLeft + from.left - to.left}px) scaleX(${from.width / button.offsetWidth})`
      animate(node, {
        transform: [start, transform]
      }, { duration: useSettings.getState().settings.motion === 'fast' ? .15 : .28, ease: [.22, 1, .36, 1] })
    }
    align()
    if (MOBILE && tabs.classList.contains('settings-nav')) {
      const edge = button.offsetLeft + button.offsetWidth - tabs.clientWidth
      const left = Math.min(button.offsetLeft, Math.max(tabs.scrollLeft, edge))
      if (left !== tabs.scrollLeft) tabs.scrollTo({ left, behavior: canAnimate() ? 'smooth' : 'auto' })
    }
    const observer = new ResizeObserver(align)
    observer.observe(tabs)
    for (const child of tabs.children) if (child !== node) observer.observe(child)
    return () => observer.disconnect()
  }, [active])
  return <span ref={marker} className="kinetic-tab-marker" aria-hidden="true" />
}

// При смене вида порядок в каталоге сохраняется. Связываем только обложки
// в области просмотра, чтобы большая медиатека не создавала тысячи снимков.
function linkCovers() {
  const page = document.querySelector('.content .page')
  if (!page) return
  const previous = page.querySelectorAll<HTMLElement>('[style*="--catalog-id"]')
  const visible: [HTMLElement, number][] = []
  const covers = page.querySelectorAll<HTMLElement>('.track-list .track-cover, .card-button .card-cover, .playlist-card .card-cover')
  for (let i = 0; i < covers.length && visible.length < 16; i++) {
    const cover = covers[i]
    const { top, bottom } = cover.getBoundingClientRect()
    if (top > window.innerHeight) break
    if (bottom < 0) continue
    visible.push([cover, i])
  }
  previous.forEach((cover) => cover.style.removeProperty('--catalog-id'))
  for (const [cover, i] of visible) cover.style.setProperty('--catalog-id', 'art-' + i)
}

/** Выбор вида общий для поиска и медиатеки. */
export function CatalogView() {
  const list = useSettings((s) => s.settings.kineticList)
  useLayoutEffect(() => {
    if (document.documentElement.classList.contains('catalog-morph')) linkCovers()
  }, [list])
  const select = (kineticList: boolean) => {
    if (kineticList === list) return
    if (canAnimate() && 'startViewTransition' in document) linkCovers()
    animateChange(() => useSettings.getState().update({ kineticList }), 'catalog-morph')
  }
  return (
    <div className="catalog-view" role="group" aria-label="Отображение">
      <IconButton label="Список" active={list} onClick={() => select(true)}>
        <List size={18} />
      </IconButton>
      <IconButton label="Обложки" active={!list} onClick={() => select(false)}>
        <LayoutGrid size={17} />
      </IconButton>
    </div>
  )
}

// Расстояние от центра и ширина видимой части в долях высоты обложки.
// В кадре три обложки на телефоне и пять на ПК. Крайние заранее загружены для свайпа.
const stops = MOBILE
  ? [[0, 1], [.64, .21], [.82, 0]]
  : [[0, 1], [.78, .5], [1.16, .2], [1.3, 0]]

function frameStyle(slot: number): CSSProperties {
  const distance = Math.min(Math.abs(slot), stops.length - 1)
  const [x, width] = stops[Math.floor(distance)]
  const [endX, endWidth] = stops[Math.ceil(distance)]
  const t = distance % 1
  const center = (x + (endX - x) * t) * Math.sign(slot)
  const crop = (1 - width - (endWidth - width) * t) * 50
  return {
    transform: `translateX(${center * 100 - 50}%)`,
    clipPath: `inset(0 ${crop}% round var(--frame-radius))`,
    opacity: 1 - Math.min(0.55, distance * .25)
  }
}

function CoverStrip({ tracks, selected, step }: { tracks: Track[]; selected: number; step(delta: number): void }) {
  const drag = useRef<{ id: number; start: number; span: number; slot: number } | null>(null)
  const swiped = useRef(false)
  const [pull, setPull] = useState(0)
  const size = Math.min(stops.length * 2 - 1, tracks.length)
  const reset = (button: HTMLButtonElement) => {
    button.parentElement?.style.removeProperty('--mix-pull')
    drag.current = null
    setPull(0)
  }
  return (
    <button type="button" className={`kinetic-ring${pull ? ' is-moving' : ''}`} disabled={size < 2}
      aria-label="Листать микс" title="Выберите обложку или листайте стрелками"
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return
        swiped.current = false
        const slot = (e.target as Element).closest<HTMLElement>('[data-slot]')?.dataset.slot
        drag.current = { id: e.pointerId, start: e.clientX, span: e.currentTarget.clientHeight * .64, slot: Number(slot || 0) }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d || d.id !== e.pointerId) return
        const dx = d.start - e.clientX
        if (Math.abs(dx) > 6) swiped.current = true
        if (!swiped.current || !canAnimate()) return
        const amount = Math.max(-1, Math.min(1, dx / d.span))
        e.currentTarget.parentElement?.style.setProperty('--mix-pull', -amount * 16 + 'px')
        setPull(amount)
      }}
      onPointerCancel={(e) => reset(e.currentTarget)}
      onLostPointerCapture={(e) => reset(e.currentTarget)}
      onPointerUp={(e) => {
        const d = drag.current
        if (!d || d.id !== e.pointerId) return
        const dx = d.start - e.clientX
        if (Math.abs(dx) >= Math.min(44, d.span * .25)) {
          swiped.current = true
          step(Math.sign(dx))
        } else if (!swiped.current && d.slot) {
          swiped.current = true
          step(d.slot)
        }
        reset(e.currentTarget)
      }}
      onClick={(e) => {
        if (!e.detail || !swiped.current) step(1)
      }}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.altKey || e.metaKey) return
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
        e.stopPropagation()
        e.preventDefault()
        step(e.key === 'ArrowRight' ? 1 : -1)
      }}
    >
      {Array.from({ length: size }, (_, i) => {
        const slot = i - Math.floor((size - 1) / 2)
        const item = tracks[(selected + slot + tracks.length) % tracks.length]
        return (
          <span key={item.id} className="kinetic-frame" data-slot={slot} style={frameStyle(slot - pull)}>
            <Cover src={item.cover} />
          </span>
        )
      })}
      {!size && <Cover className="kinetic-frame" />}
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
  const [pick, setPick] = useState<string>()
  const [reverse, setReverse] = useState(false)
  const count = tracks.length
  const selected = Math.max(0, tracks.findIndex((t) => t.id === (pick ?? current)))
  const track = tracks[selected]
  const selection = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!selection.current || !canAnimate()) return
    // В момент снимка страницы уже работает общий переход шапки.
    if (document.documentElement.matches('.page-forward,.page-back,.player-close')) return
    const fast = useSettings.getState().settings.motion === 'fast'
    const reveal = waapi.animate(selection.current.querySelectorAll('h1, p'), {
      opacity: [.15, 1],
      transform: [`translateX(${reverse ? -20 : 20}px)`, 'translateX(0px)'],
      delay: (_, i) => i * (fast ? 18 : 36),
      duration: fast ? 240 : 440,
      ease: 'cubic-bezier(.22,1,.36,1)'
    })
    return () => { reveal.revert() }
  }, [track?.id, reverse])
  const active = track && current === track.id
  const pending = active && loading
  const stop = active && external
  const pause = active && playing
  const Action = stop ? Square : pause ? Pause : Play
  const step = (delta: number) => {
    setReverse(delta < 0)
    if (count) setPick(tracks[((selected + delta) % count + count) % count].id)
  }
  const listen = () => {
    if (current === track.id) usePlayer.getState().toggle()
    else usePlayer.getState().playTracks(tracks, selected)
    setPick(undefined)
  }
  const label = stop ? 'Стоп' : pause ? 'Пауза' : 'Слушать'
  return (
    <section className="kinetic-mix" aria-label="Ваш микс">
      <div className="kinetic-label">
        Ваш микс
        <span className="kinetic-index">{count > 0 && <><span key={selected}>{selected + 1}</span> / {count}</>}</span>
        <IconButton label="Обновить микс" disabled={busy} onClick={refresh}><RefreshCw className={busy ? 'spin' : ''} size={18} /></IconButton>
        <IconButton label="Сохранить микс" disabled={!count} onClick={save}><ListPlus size={22} /></IconButton>
      </div>
      <CoverStrip tracks={tracks} selected={selected} step={step} />
      <div ref={selection} className="kinetic-selection" aria-live="polite" aria-atomic="true">
        <h1 title={track?.title}>
          {track?.title ?? (busy ? 'Подбираем треки…' : 'Микс пока пуст')}
        </h1>
        <p title={track?.artist}>{track?.artist}</p>
      </div>
      <div className="kinetic-actions">
        <button type="button" className="btn" disabled={!track} aria-label={label} aria-busy={!!pending} onClick={listen}>
          {pending ? <LoaderCircle size={22} className="spin" /> : <Action size={22} fill="currentColor" />}
          <span>{label}</span>
        </button>
        <IconButton label="Назад в миксе" disabled={count < 2} onClick={() => step(-1)}><ArrowLeft size={20} /></IconButton>
        <IconButton label="Дальше в миксе" disabled={count < 2} onClick={() => step(1)}><ArrowRight size={20} /></IconButton>
      </div>
    </section>
  )
}
