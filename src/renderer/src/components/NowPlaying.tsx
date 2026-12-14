import { AudioLines, Radio } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react'
import { mediaSrc } from '../../../shared/media'
import type { Track } from '../../../shared/types'
import { canAnimate } from '../lib/transitions'
import { usePlayer } from '../store/player'

/** Старое изображение остаётся до загрузки нового. При перелистывании снятый img уже не может поменять кадр. */
export function PlayingCover({ track, className = '' }: { track: Track; className?: string }) {
  const src = track.cover && mediaSrc(track.cover)
  const [failed, setFailed] = useState<string>()
  useEffect(() => setFailed(undefined), [src])
  const image = src && src !== failed ? src : undefined
  const Icon = track.source === 'radio' ? Radio : AudioLines
  return (
    <div className={`cover playing-cover ${className}`}>
      {image ? (
        <PlayingImage src={image} title={track.title} onFail={() => setFailed(image)} />
      ) : (
        <div key={track.id} className="playing-placeholder"
          style={{ '--hue': Array.from(track.id).reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 0) } as CSSProperties}>
          <Icon aria-hidden="true" strokeWidth={1.5} />
        </div>
      )}
    </div>
  )
}

function PlayingImage({ src, title, onFail }: { src: string; title: string; onFail(): void }) {
  const [loaded, setLoaded] = useState(src)
  const [previous, setPrevious] = useState<string>()
  const under = src === loaded ? previous : loaded
  return (
    <>
      {under && <img src={under} alt="" draggable={false} />}
      <img
        key={src}
        className={src !== loaded ? 'is-loading' : previous ? 'is-ready' : ''}
        src={src}
        alt={title}
        draggable={false}
        decoding="async"
        onLoad={() => {
          if (src === loaded) return
          setPrevious(canAnimate() ? loaded : undefined)
          setLoaded(src)
        }}
        onAnimationEnd={() => setPrevious(undefined)}
        onError={onFail}
      />
    </>
  )
}

/** Свайп дополняет кнопки. Вертикальный жест на большой обложке оставляем прокрутке. */
export function useTrackSwipe(onTap: () => void, mini = false) {
  const drag = useRef<{ x: number; y: number; id: number; motion: boolean } | null>(null)
  const swiped = useRef(false)
  const reset = (e: PointerEvent<HTMLButtonElement>) => {
    drag.current = null
    e.currentTarget.style.removeProperty('--swipe')
    e.currentTarget.style.removeProperty('--pull')
    e.currentTarget.classList.remove('is-dragging')
  }
  return {
    onPointerDown(e: PointerEvent<HTMLButtonElement>) {
      if (!e.isPrimary || e.button !== 0) return
      swiped.current = false
      drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, motion: canAnimate() }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove(e: PointerEvent<HTMLButtonElement>) {
      const start = drag.current
      if (!start || start.id !== e.pointerId || !start.motion) return
      const delta = Math.max(-36, Math.min(36, (e.clientX - start.x) * .32))
      if (mini) e.currentTarget.style.setProperty('--pull', Math.max(-28, Math.min(0, (e.clientY - start.y) * .36)) + 'px')
      e.currentTarget.classList.add('is-dragging')
      e.currentTarget.style.setProperty('--swipe', String(delta))
    },
    onPointerUp(e: PointerEvent<HTMLButtonElement>) {
      const start = drag.current
      if (!start || start.id !== e.pointerId) return
      reset(e)
      const dx = e.clientX - start.x
      const dy = e.clientY - start.y
      swiped.current = Math.hypot(dx, dy) > 12
      if (Math.abs(dx) > Math.max(44, Math.abs(dy))) {
        const player = usePlayer.getState()
        if (dx < 0) player.next()
        else player.prev()
      } else if (mini && -dy > Math.max(34, Math.abs(dx))) onTap()
    },
    onPointerCancel: reset,
    onClick(e: MouseEvent<HTMLButtonElement>) {
      if (!e.detail || !swiped.current) onTap()
      swiped.current = false
    }
  }
}
