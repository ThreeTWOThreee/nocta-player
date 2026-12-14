import { useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import type { Track } from '../../../shared/types'
import { usePlayer, useTime } from '../store/player'
import { useSettings } from '../store/settings'
import { PlayingCover } from './NowPlaying'
import { Cover } from './ui'

/** Оборот пластинки при перемотке рукой: один полный круг сдвигает трек на столько секунд. */
const SECONDS_PER_TURN = 12
/** Тонарм: угол в покое (над стойкой), у края пластинки и у её середины, градусы. */
const ARM_REST = -3
const ARM_OUTER = 13
const ARM_INNER = 31

/** Сколько секунд длится оборот: 33⅓ или 45 оборотов в минуту из настроек. */
function useTurnSeconds(): number {
  const rpm = useSettings((s) => s.settings.vinylRpm)
  return rpm === '45' ? 60 / 45 : 60 / (100 / 3)
}

/**
 * Пластинка: чёрный диск с бороздками, в середине наклейка с обложкой. Крутится, пока играет музыка.
 * Блик лежит поверх и не крутится, как свет лампы над проигрывателем: так видно, что крутится именно диск.
 */
export function VinylRecord({ cover, spinning, className = '' }: { cover?: string; spinning: boolean; className?: string }) {
  const turn = useTurnSeconds()
  return (
    <span className={`vinyl-record ${spinning ? 'is-spinning' : ''} ${className}`} style={{ '--turn': `${turn}s` } as CSSProperties} aria-hidden="true">
      <span className="vinyl-disc">
        <span className="vinyl-label">
          <Cover src={cover} round />
        </span>
      </span>
      <span className="vinyl-sheen" />
    </span>
  )
}

/** Угол точки относительно центра элемента, в градусах. */
function angleOf(e: PointerEvent<HTMLElement>): number {
  const r = e.currentTarget.getBoundingClientRect()
  return (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI
}

/**
 * Проигрыватель на странице плеера: конверт с обложкой, из него выехала пластинка, над ней тонарм.
 * Тонарм ведёт иглу от края к середине по ходу трека и поднимается на паузе. Пластинку можно крутить
 * рукой: круг по часовой стрелке перематывает вперёд, против часовой назад.
 */
export function VinylDeck({ track }: { track: Track }) {
  const playing = usePlayer((s) => s.playing)
  const seek = usePlayer((s) => s.seek)
  const progress = useTime((s) => (s.duration ? Math.min(1, s.position / s.duration) : 0))
  const turnBox = useRef<HTMLSpanElement>(null)
  const drag = useRef<{ angle: number; start: number; turned: number } | null>(null)
  const [scratching, setScratching] = useState(false)

  const onDown = (e: PointerEvent<HTMLElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { angle: angleOf(e), start: useTime.getState().position, turned: 0 }
    setScratching(true)
  }
  const onMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    const angle = angleOf(e)
    // Переход через ±180° не должен давать скачок на целый круг.
    const delta = ((angle - d.angle + 540) % 360) - 180
    d.angle = angle
    d.turned += delta
    if (turnBox.current) turnBox.current.style.transform = `rotate(${d.turned}deg)`
  }
  const onUp = () => {
    const d = drag.current
    if (!d) return
    drag.current = null
    setScratching(false)
    if (turnBox.current) turnBox.current.style.transform = ''
    const { duration } = useTime.getState()
    if (Math.abs(d.turned) > 4) seek(Math.max(0, Math.min(duration || 0, d.start + (d.turned / 360) * SECONDS_PER_TURN)))
  }

  const arm = playing || scratching ? ARM_OUTER + (ARM_INNER - ARM_OUTER) * progress : ARM_REST
  return (
    <div className={`vinyl-deck ${playing ? 'is-playing' : ''} ${scratching ? 'is-scratching' : ''}`}>
      <PlayingCover track={track} className="player-cover vinyl-sleeve" />
      <span
        className="vinyl-platter"
        role="slider"
        aria-label="Крутите пластинку, чтобы перемотать"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        title="Крутите пластинку, чтобы перемотать"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <span ref={turnBox} className="vinyl-turn">
          <VinylRecord cover={track.cover} spinning={playing && !scratching} />
        </span>
      </span>
      <svg className="vinyl-arm" viewBox="0 0 100 220" style={{ transform: `rotate(${arm}deg)` }} aria-hidden="true">
        <circle cx="50" cy="26" r="20" className="vinyl-arm-base" />
        <circle cx="50" cy="26" r="9" className="vinyl-arm-pivot" />
        <path d="M50 26 L56 150 L44 196" className="vinyl-arm-rod" />
        <rect x="32" y="188" width="22" height="30" rx="4" transform="rotate(18 43 203)" className="vinyl-arm-head" />
      </svg>
    </div>
  )
}

/**
 * Ящик с пластинками на главной: конверты стоят наклонно, как в магазине пластинок. Наведённый
 * поднимается и выпрямляется, щелчок ставит микс с этого трека.
 */
export function VinylCrate({ tracks, onPick }: { tracks: Track[]; onPick(index: number): void }) {
  return (
    <div className="vinyl-crate">
      {tracks.map((t, i) => (
        <button
          key={t.id}
          type="button"
          className="vinyl-crate-item"
          style={{ '--i': i } as CSSProperties}
          title={`${t.artist} — ${t.title}`}
          aria-label={`Играть микс с трека ${t.title}`}
          onClick={() => onPick(i)}
        >
          <Cover src={t.cover} />
        </button>
      ))}
    </div>
  )
}
