import { flushSync } from 'react-dom'
import { useEffect, useRef, useState } from 'react'
import { useSettings } from '../store/settings'

export function canAnimate(): boolean {
  const { motion } = useSettings.getState().settings
  if (motion === 'system') return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  return motion !== 'off'
}

type Transition = 'page-forward' | 'page-back' | 'player-open' | 'player-close' | 'player-morph' | 'theme-reveal'

let clearTransition: (() => void) | undefined

/** Только текущий переход владеет классом на корне. finished предыдущего может прийти позже. */
export function animateChange(update: () => void, mode: Transition = 'page-forward'): void {
  clearTransition?.()
  const root = document.documentElement
  if (!canAnimate()) {
    update()
    return
  }
  if (!document.startViewTransition) {
    if (mode === 'theme-reveal') {
      root.classList.add('theme-blend')
      const timer = window.setTimeout(() => clear(), 340)
      const clear = () => {
        window.clearTimeout(timer)
        root.classList.remove('theme-blend')
        clearTransition = undefined
      }
      clearTransition = clear
    }
    update()
    return
  }

  root.classList.add(mode)
  const transition = document.startViewTransition(() => flushSync(update))
  const clear = () => {
    if (clearTransition !== clear) return
    root.classList.remove(mode)
    clearTransition = undefined
  }
  clearTransition = clear
  // При повторном нажатии браузер прерывает предыдущий переход.
  transition.ready.catch(() => {})
  transition.finished.then(clear, clear)
}

export function animateThemeChange(update: () => void): void {
  animateChange(update, 'theme-reveal')
}

/**
 * Плавное закрытие: элемент получает класс is-closing, а убирается, когда доиграет анимация ухода (var(--fast)).
 * Без анимаций закрывается сразу.
 */
export function useExit(): [closing: boolean, exit: (done: () => void) => void] {
  const [closing, setClosing] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(() => () => void (timer.current && window.clearTimeout(timer.current)), [])
  const exit = (done: () => void) => {
    if (!canAnimate()) return done()
    if (timer.current) return
    setClosing(true)
    timer.current = window.setTimeout(() => {
      timer.current = null
      setClosing(false)
      done()
    }, useSettings.getState().settings.motion === 'fast' ? 90 : 180)
  }
  return [closing, exit]
}

/**
 * Смена вида одного экрана (полный и минимальный плеер): помеченные блоки плавно переезжают на новые места.
 * Класс на корне включает имена блоков только на время перехода, чтобы не мешать обычной смене страниц.
 */
export function animateMorph(className: 'player-morph', update: () => void): void {
  animateChange(update, className)
}

/**
 * Для блоков, которые открывает и закрывает кто угодно (кнопка в плеере, крестик, Esc): пока open стал false,
 * блок ещё живёт с классом is-closing и доигрывает уход.
 */
export function usePresence(open: boolean): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open)
  const [closing, setClosing] = useState(false)
  useEffect(() => {
    if (open) {
      setMounted(true)
      setClosing(false)
      return
    }
    if (!canAnimate()) {
      setMounted(false)
      return
    }
    setClosing(true)
    const timer = window.setTimeout(() => {
      setMounted(false)
      setClosing(false)
    }, useSettings.getState().settings.motion === 'fast' ? 90 : 180)
    return () => window.clearTimeout(timer)
  }, [open])
  return { mounted: open || mounted, closing: !open && closing }
}
