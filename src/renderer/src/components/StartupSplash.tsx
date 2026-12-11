import { useEffect, useState } from 'react'
import { canAnimate } from '../lib/transitions'
import { useSettings } from '../store/settings'
import { Logo } from './Logo'

/** Короткая плавная анимация включения Nocta (~680 мс): не блокирует загрузку и уважает настройку анимаций. */
export function StartupSplash({ ready }: { ready: boolean }) {
  const motion = useSettings((s) => s.settings.motion)
  const [phase, setPhase] = useState<'in' | 'out' | 'done'>('in')

  useEffect(() => {
    if (!ready) return
    if (!canAnimate()) {
      setPhase('done')
      return
    }
    const hold = motion === 'fast' ? 160 : 380
    const fade = motion === 'fast' ? 180 : 340
    const t1 = window.setTimeout(() => setPhase('out'), hold)
    const t2 = window.setTimeout(() => setPhase('done'), hold + fade)
    return () => {
      window.clearTimeout(t1)
      window.clearTimeout(t2)
    }
  }, [ready, motion])

  if (phase === 'done') return null

  return (
    <div className={`startup-splash ${phase === 'out' ? 'is-leaving' : ''}`} aria-hidden="true">
      <div className="startup-glow" />
      <div className="startup-mark">
        <Logo size={54} />
        <span>NOCTA</span>
      </div>
    </div>
  )
}
