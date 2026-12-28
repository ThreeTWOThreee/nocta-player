import { useLayoutEffect, useRef, type PointerEvent } from 'react'
import type { Track } from '../../../shared/types'
import { canAnimate } from '../lib/transitions'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'

/** Сохраняем порядок по id: при удалении строки её прежний индекс переходит к следующей. */
export function useQueueMotion(queue: Track[], index: number) {
  const enabled = useSettings(s => s.settings.uiStyle === 'kinetic')
  const list = useRef<HTMLDivElement>(null)
  const previous = useRef<{ queue: Track[]; index: number } | null>(null)
  useLayoutEffect(() => {
    const el = list.current
    const before = previous.current
    previous.current = enabled && el ? { queue, index } : null
    if (!enabled || !el || !before || !canAnimate() || !el.childElementCount) return
    const rowHeight = el.children[0].getBoundingClientRect().height
    if (!rowHeight) return
    // Ограничиваем расчёт видимой частью, даже для длинного плейлиста.
    const top = el.getBoundingClientRect().top
    const start = Math.max(0, Math.floor((el.scrollTop - Math.min(0, top)) / rowHeight))
    const end = Math.min(el.childElementCount, start + Math.ceil(innerHeight / rowHeight) + 2)
    const oldPositions = new Map<string, number>()
    for (let i = Math.max(0, start - 3); i < end + 3; i++) {
      const item = before.queue[before.index + 1 + i]
      if (item && !oldPositions.has(item.id)) oldPositions.set(item.id, i)
    }
    const fast = useSettings.getState().settings.motion === 'fast'
    for (let i = start; i < end; i++) {
      const node = el.children[i]
      const old = oldPositions.get(queue[index + 1 + i]?.id)
      if (old === i) continue
      const dy = old === undefined ? 14 : Math.min(2, Math.max(-2, old - i)) * rowHeight
      node.animate([
        { transform: `translateY(${dy}px)`, opacity: old === undefined ? 0 : .8 },
        { transform: 'translateY(0)', opacity: 1 }
      ], { duration: fast ? 145 : 290, easing: 'cubic-bezier(.22,1,.36,1)' })
    }
  }, [queue, index, enabled])
  return list
}

/** Обратный жест для раскрытия мини-плеера. Область обложки остаётся доступной для прокрутки. */
export function PlayerGrip() {
  const drag = useRef<{ id: number; y: number; page: HTMLElement } | null>(null)
  const moved = useRef(false)
  const back = useUi(s => s.back)
  const reset = () => {
    const page = drag.current?.page
    page?.style.removeProperty('--pull-y')
    page?.style.removeProperty('--pull-scale')
    page?.classList.remove('is-pulling')
    drag.current = null
  }
  const finish = (e: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current
    if (!start || start.id !== e.pointerId) return
    const dy = e.clientY - start.y
    moved.current = Math.abs(dy) > 6
    if (dy > 60) back()
    reset()
  }
  return (
    <button className="k-grip" type="button" aria-label="Свернуть плеер"
      onPointerDown={(e) => {
        const page = document.querySelector<HTMLElement>('.content .player-page')
        if (!page || !e.isPrimary || e.button !== 0) return
        moved.current = false
        drag.current = { id: e.pointerId, y: e.clientY, page }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const start = drag.current
        if (!start || start.id !== e.pointerId || !canAnimate()) return
        const dy = Math.max(0, e.clientY - start.y)
        start.page.classList.add('is-pulling')
        start.page.style.setProperty('--pull-y', Math.min(180, dy * .78) + 'px')
        start.page.style.setProperty('--pull-scale', String(1 - Math.min(.12, dy / 1600)))
      }}
      onPointerUp={finish} onPointerCancel={reset} onLostPointerCapture={reset}
      onClick={e => { if (!e.detail || !moved.current) back() }}
    />
  )
}
