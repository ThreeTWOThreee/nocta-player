import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { mediaSrc } from '../../../shared/media.ts'
import type { Track } from '../../../shared/types'
import { auraPalette } from '../lib/auraPalette'
import { coverPalette, type Rgb } from '../lib/color'
import { useLightKind } from './Aura'
import { useCurrentTrack } from './Controls'
import { Cover } from './ui'

const toRgb = (c: Rgb) => `${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}`

/** Живой шёлковый mesh-фон Bloom: мягкие световые волны из палитры текущей обложки. */
export function BloomCanvas() {
  const cover = useCurrentTrack()?.cover
  const light = useLightKind()

  useEffect(() => {
    const root = document.documentElement
    let alive = true
    const apply = (colors: Rgb[]) => {
      if (colors[0]) root.style.setProperty('--bloom-1', toRgb(colors[0]))
      if (colors[1]) root.style.setProperty('--bloom-2', toRgb(colors[1]))
      if (colors[2]) root.style.setProperty('--bloom-3', toRgb(colors[2]))
    }
    if (!cover) apply(auraPalette([], light))
    else {
      coverPalette(cover)
        .then((raw) => alive && apply(auraPalette(raw, light)))
        .catch(() => alive && apply(auraPalette([], light)))
    }
    return () => {
      alive = false
      root.style.removeProperty('--bloom-1')
      root.style.removeProperty('--bloom-2')
      root.style.removeProperty('--bloom-3')
    }
  }, [cover, light])

  return (
    <div className="bloom-canvas" aria-hidden="true">
      <span className="bloom-orb is-1" />
      <span className="bloom-orb is-2" />
      <span className="bloom-orb is-3" />
      <span className="bloom-silk" />
    </div>
  )
}

/**
 * 3D Spatial CoverFlow карусель для шапки «Ваш микс» в Bloom:
 * центральная обложка парит над собственным световым отражением, боковые плавно уходят в 3D-перспективу.
 */
export function BloomCoverFlow({
  tracks,
  currentId,
  onPick
}: {
  tracks: Track[]
  currentId?: string
  onPick(index: number): void
}) {
  const [focus, setFocus] = useState(0)
  const count = tracks.length

  useEffect(() => {
    if (!currentId) return
    const idx = tracks.findIndex((t) => t.id === currentId)
    if (idx >= 0) setFocus(idx)
  }, [currentId, tracks])

  if (!count) return null
  const safeFocus = Math.min(focus, count - 1)
  const lead = tracks[safeFocus]

  const step = (delta: number) => setFocus((prev) => (prev + delta + count) % count)

  // Показываем до 5 карточек вокруг центральной (-2, -1, 0, +1, +2)
  const slots = [-2, -1, 0, 1, 2]
    .map((offset) => {
      if (count < 3 && Math.abs(offset) > 0) return null
      if (count < 5 && Math.abs(offset) === 2) return null
      const idx = (safeFocus + offset + count) % count
      return { offset, idx, track: tracks[idx] }
    })
    .filter((s): s is { offset: number; idx: number; track: Track } => s !== null)

  return (
    <div className="bloom-flow">
      {lead?.cover && (
        <div className="bloom-flow-glow" aria-hidden="true">
          <img src={mediaSrc(lead.cover)} alt="" />
        </div>
      )}
      {count > 1 && (
        <button type="button" className="bloom-arrow is-prev" aria-label="Предыдущий в миксе" onClick={() => step(-1)}>
          <ChevronLeft size={20} />
        </button>
      )}
      <div className="bloom-stage">
        {slots.map(({ offset, idx, track }) => (
          <button
            key={`${idx}-${track.id}`}
            type="button"
            className={`bloom-card is-pos-${offset < 0 ? `m${-offset}` : offset}`}
            aria-label={`${track.title} — ${track.artist}`}
            onClick={() => {
              if (offset === 0) onPick(idx)
              else setFocus(idx)
            }}
          >
            <Cover src={track.cover} alt={track.title} />
          </button>
        ))}
      </div>
      {count > 1 && (
        <button type="button" className="bloom-arrow is-next" aria-label="Следующий в миксе" onClick={() => step(1)}>
          <ChevronRight size={20} />
        </button>
      )}
      {lead && (
        <div className="bloom-caption">
          <strong>{lead.title}</strong>
          <span>{lead.artist}</span>
        </div>
      )}
    </div>
  )
}
