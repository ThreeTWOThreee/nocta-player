import { CloudRain, Disc3, DoorClosed, Flame, Moon, RotateCcw, Waves, X } from 'lucide-react'
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import type { AtmosphereLayer } from '../audio/atmosphere'
import { usePresence } from '../lib/transitions'
import { ATMOSPHERE_PRESETS, isAtmosphereActive, useAtmosphere } from '../store/atmosphere'
import { IconButton, Slider } from './ui'

const LAYERS: { id: AtmosphereLayer; label: string; icon: typeof CloudRain }[] = [
  { id: 'rain', label: 'Дождь за окном', icon: CloudRain },
  { id: 'vinyl', label: 'Хруст винила', icon: Disc3 },
  { id: 'fire', label: 'Камин и искры', icon: Flame },
  { id: 'ocean', label: 'Ночной прибой', icon: Waves }
]

const SLEEP_OPTIONS = [null, 15, 30, 45, 60] as const

function formatLeft(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/** Кнопка открытия «Атмосферы» (подсвечивается, когда включён фон, эффект комнаты или таймер сна). */
export function AtmosphereButton({ className = '' }: { className?: string }) {
  const open = useAtmosphere((s) => s.open)
  const setOpen = useAtmosphere((s) => s.setOpen)
  const active = useAtmosphere((s) => isAtmosphereActive(s))
  return (
    <IconButton
      label="Атмосфера и таймер сна"
      active={open || active}
      className={`${className} ${active ? 'is-atmo-on' : ''}`}
      onClick={() => setOpen(!open)}
    >
      <CloudRain size={18} />
    </IconButton>
  )
}

/**
 * Студия «Атмосфера»: процедурные звуки (дождь, винил, камин, прибой) поверх любого трека,
 * акустический фильтр «За стеной» и таймер сна с мягким затуханием.
 */
export function AtmospherePanel() {
  const open = useAtmosphere((s) => s.open)
  const setOpen = useAtmosphere((s) => s.setOpen)
  const rain = useAtmosphere((s) => s.rain)
  const vinyl = useAtmosphere((s) => s.vinyl)
  const fire = useAtmosphere((s) => s.fire)
  const ocean = useAtmosphere((s) => s.ocean)
  const muffle = useAtmosphere((s) => s.muffle)
  const sleepMinutes = useAtmosphere((s) => s.sleepMinutes)
  const sleepEndsAt = useAtmosphere((s) => s.sleepEndsAt)
  const sleepLeftSec = useAtmosphere((s) => s.sleepLeftSec)
  const setLayer = useAtmosphere((s) => s.setLayer)
  const setMuffle = useAtmosphere((s) => s.setMuffle)
  const applyPreset = useAtmosphere((s) => s.applyPreset)
  const resetAll = useAtmosphere((s) => s.resetAll)
  const setSleepTimer = useAtmosphere((s) => s.setSleepTimer)

  const { mounted, closing } = usePresence(open)
  const values: Record<AtmosphereLayer, number> = { rain, vinyl, fire, ocean }
  const active = isAtmosphereActive({ rain, vinyl, fire, ocean, muffle, sleepEndsAt })

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    const onBack = (e: Event) => {
      e.preventDefault()
      e.stopImmediatePropagation()
      setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('nocta-back', onBack, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('nocta-back', onBack, true)
    }
  }, [open, setOpen])

  if (!mounted) return null

  return createPortal(
    <div className={`atmo-backdrop ${closing ? 'is-closing' : ''}`} onMouseDown={() => setOpen(false)}>
      <aside
        role="dialog"
        aria-label="Атмосфера и таймер сна"
        className={`atmo-panel ${closing ? 'is-closing' : ''}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="atmo-head">
          <div>
            <h3>Атмосфера</h3>
            <small>Фоновые звуки и акустика поверх музыки</small>
          </div>
          <div className="atmo-head-btns">
            {active && (
              <IconButton label="Выключить всё" size="sm" onClick={resetAll}>
                <RotateCcw size={15} />
              </IconButton>
            )}
            <IconButton label="Закрыть" size="sm" onClick={() => setOpen(false)}>
              <X size={16} />
            </IconButton>
          </div>
        </header>

        <div className="atmo-presets">
          {ATMOSPHERE_PRESETS.map((p) => {
            const on =
              Math.abs(rain - p.rain) < 0.02 &&
              Math.abs(vinyl - p.vinyl) < 0.02 &&
              Math.abs(fire - p.fire) < 0.02 &&
              Math.abs(ocean - p.ocean) < 0.02 &&
              Math.abs(muffle - p.muffle) < 0.02
            return (
              <button
                key={p.id}
                type="button"
                className={`atmo-preset ${on ? 'is-on' : ''}`}
                title={p.hint}
                onClick={() => (on ? resetAll() : applyPreset(p))}
              >
                <strong>{p.name}</strong>
                <span>{p.hint}</span>
              </button>
            )
          })}
        </div>

        <div className="atmo-group">
          {LAYERS.map(({ id, label, icon: Icon }) => {
            const v = values[id]
            return (
              <div key={id} className={`atmo-row ${v > 0.01 ? 'is-on' : ''}`}>
                <div className="atmo-row-top">
                  <span>
                    <Icon size={15} />
                    {label}
                  </span>
                  <em>{Math.round(v * 100)}%</em>
                </div>
                <Slider label={label} value={v} min={0} max={1} step={0.01} onChange={(next) => setLayer(id, next)} />
              </div>
            )
          })}

          <div className={`atmo-row is-room ${muffle > 0.01 ? 'is-on' : ''}`}>
            <div className="atmo-row-top">
              <span>
                <DoorClosed size={15} />
                Эффект «За стеной»
              </span>
              <em>{Math.round(muffle * 100)}%</em>
            </div>
            <Slider label="Эффект За стеной" value={muffle} min={0} max={1} step={0.01} onChange={setMuffle} />
          </div>
        </div>

        <div className="atmo-sleep">
          <div className="atmo-sleep-head">
            <span>
              <Moon size={15} />
              Таймер сна
            </span>
            {sleepEndsAt && <em>{formatLeft(sleepLeftSec)}</em>}
          </div>
          <div className="atmo-sleep-pills">
            {SLEEP_OPTIONS.map((mins) => {
              const selected = mins === null ? sleepEndsAt === null : sleepMinutes === mins && sleepEndsAt !== null
              return (
                <button
                  key={String(mins)}
                  type="button"
                  className={selected ? 'is-on' : ''}
                  onClick={() => setSleepTimer(mins)}
                >
                  {mins === null ? 'Выкл' : `${mins} м`}
                </button>
              )
            })}
          </div>
        </div>
      </aside>
    </div>,
    document.body
  )
}
