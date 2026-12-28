import { waapi } from 'animejs/waapi'
import { animate } from 'motion/mini'
import { useEffect } from 'react'
import { canAnimate } from '../lib/transitions'
import { usePlayer } from '../store/player'
import { useSettings } from '../store/settings'

const ease = 'cubic-bezier(.2,.82,.2,1)'

/** Scoped to the lifetime of the selected style. No observers over the catalogue. */
export function SwellMotion() {
  const motion = useSettings(s => s.settings.motion)
  useEffect(() => {
    const root = document.documentElement
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const fast = motion === 'fast'
    let marker: Animation | undefined
    let glyphNode: SVGSVGElement | null = null
    let glyph: ReturnType<typeof animate> | undefined
    let cascade: ReturnType<typeof waapi.animate> | undefined
    let frame = 0
    let followFrame = 0
    let disc: HTMLElement | null = null
    const release = () => {
      cancelAnimationFrame(followFrame)
      disc?.style.removeProperty('--sw-x')
      disc?.style.removeProperty('--sw-y')
      disc = null
    }
    // Place the play affordance near the pointer, keeping its edge inside the artwork.
    function follow(e: PointerEvent) {
      if (e.pointerType !== 'mouse' || !canAnimate()) return
      const cover = e.target instanceof Element ? e.target.closest('.card-button') : null
      if (!cover) {
        if (disc) release()
        return
      }
      const next = cover.querySelector<HTMLElement>('.card-play')
      if (disc !== next) release()
      disc = next
      cancelAnimationFrame(followFrame)
      followFrame = requestAnimationFrame(() => {
        const box = cover.getBoundingClientRect()
        const inset = 32
        const travel = (v: number, size: number) => Math.min(0, Math.max(2 * inset - size, v - size + inset))
        disc?.style.setProperty('--sw-x', travel(e.clientX - box.x, box.width) + 'px')
        disc?.style.setProperty('--sw-y', travel(e.clientY - box.y, box.height) + 'px')
      })
    }
    function dialogTab(e: KeyboardEvent) {
      if (e.key !== 'Tab' || e.defaultPrevented) return
      const dialogs = document.querySelectorAll<HTMLElement>('.modal[aria-modal=true],.more-pop,.more-sheet')
      const dialog = dialogs[dialogs.length - 1]
      if (!dialog) return
      const stops = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button,input,select,textarea,a[href],[tabindex]'
      )).filter(node => node.tabIndex >= 0 && !node.matches(':disabled') && node.getClientRects().length)
      const first = stops[0]
      const last = stops[stops.length - 1]
      if (first && (!dialog.contains(document.activeElement) || document.activeElement === (e.shiftKey ? first : last))) {
        e.preventDefault()
        const destination = e.shiftKey ? last : first
        destination.focus()
      }
    }
    const clear = () => {
      release()
      cancelAnimationFrame(frame)
      glyph?.cancel()
      glyphNode?.style.removeProperty('transform')
      glyphNode = null
      marker?.cancel()
      cascade?.revert()
      glyph = marker = cascade = undefined
    }
    const unsubscribe = usePlayer.subscribe((state, previous) => {
      if (state.queue[state.index]?.id === previous.queue[previous.index]?.id) return
      root.dataset.swellStep = state.index < previous.index ? 'back' : 'next'
    })
    // Capture the outgoing indicator before React replaces the active tab.
    function select(e: MouseEvent) {
      const button = e.target instanceof Element && e.target.closest<HTMLElement>(
        '.tabs > button, .settings-nav > button, .rail .rail-btn')
      if (!button || button.matches('.is-active,:disabled') || !canAnimate()) return
      const group = button.closest('.rail,.tabs,.settings-nav')
      const previous = group?.querySelector('.is-active')
      if (!group || !previous) return
      const before = previous.getBoundingClientRect()
      clear()
      frame = requestAnimationFrame(() => {
        if (!button.isConnected || !button.matches('.is-active') || !canAnimate()) return
        const after = button.getBoundingClientRect()
        const horizontal = group.matches('.tabs')
        if (horizontal && after.width && before.width) {
          const dx = before.x - after.x
          const ratio = before.width / after.width
          marker = button.animate([
            { transform: `translateX(${dx}px) scaleX(${ratio})` },
            { transform: `translateX(${dx * .26}px) scaleX(${1 + Math.min(.55, Math.abs(dx) / 400)})`, offset: .48 },
            { transform: 'none' }
          ], { duration: fast ? 160 : 360, easing: ease, pseudoElement: '::after' })
        }
        const icon = button.querySelector('svg')
        glyphNode = icon
        if (icon) glyph = animate(icon, {
          transform: ['rotate(-12deg) translateY(3px)', 'rotate(5deg) translateY(-2px)', 'none']
        }, { duration: fast ? .14 : .32, ease: [.2, .8, .26, 1] })
        if (group.matches('.rail')) return
        const items = document.querySelectorAll(horizontal
          ? '.page > .section:first-of-type .section-head,.page > .track-list > :nth-child(-n+5),.page > .empty'
          : '.settings-pane > :nth-child(-n+5)')
        if (items.length) cascade = waapi.animate(items, {
          transform: [`translateY(${fast ? 5 : 14}px)`, 'translateY(0px)'],
          delay: (_, i) => i * (fast ? 9 : 22), duration: fast ? 145 : 310, ease
        })
      })
    }
    const controller = new AbortController()
    const options = { signal: controller.signal }
    document.addEventListener('pointermove', follow, options)
    document.addEventListener('pointerleave', release, options)
    document.addEventListener('scroll', release, { capture: true, ...options })
    document.addEventListener('keydown', dialogTab, options)
    media.addEventListener('change', clear)
    document.addEventListener('click', select, true)
    return () => {
      clear()
      controller.abort()
      unsubscribe()
      media.removeEventListener('change', clear)
      document.removeEventListener('click', select, true)
      delete root.dataset.swellStep
    }
  }, [motion])
  return null
}
