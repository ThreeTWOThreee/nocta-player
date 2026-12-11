import { ListPlus, Pause, Play, RefreshCw } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { SOURCE_META, type Track } from '../../../shared/types'
import { formatDuration } from '../lib/format'
import { canAnimate } from '../lib/transitions'
import { engine, usePlayer } from '../store/player'
import { useSettings } from '../store/settings'
import { SourceIcon } from './SourceMark'
import { Cover } from './ui'

/**
 * Сдержанный фон Studio: архитектурная сетка и мягкий оттенок текущей обложки сверху слева.
 * Не перетягивает внимание и работает одинаково чисто в тёмной и светлой теме.
 */
export function StudioBackdrop() {
  const ambient = useSettings((s) => s.settings.ambient)
  const cover = usePlayer((s) => s.queue[s.index]?.cover)
  return (
    <div className="studio-bg" aria-hidden="true">
      <div className="studio-grid" />
      {ambient && cover && (
        <div className="studio-glow">
          <Cover src={cover} />
        </div>
      )}
    </div>
  )
}

interface StudioHeroProps {
  tracks: Track[]
  busy: boolean
  active: boolean
  basis: string
  onPlay(): void
  onRefresh(): void
  onSave(): void
  onPick(index: number): void
}

/**
 * Сплит-шапка главной в Studio: слева постер микса и кнопки управления,
 * справа интерактивная пронумерованная лента первых треков микса.
 */
export function StudioHero({ tracks, busy, active, basis, onPlay, onRefresh, onSave, onPick }: StudioHeroProps) {
  const currentId = usePlayer((s) => s.queue[s.index]?.id)
  const preview = tracks.slice(0, 5)
  const lead = tracks[0]

  return (
    <section className={`studio-hero ${active ? 'is-playing' : ''}`} aria-label="Ваш микс">
      <div className="studio-hero-main">
        <div className="studio-hero-head">
          <span className="studio-eyebrow">
            <i className={`studio-led ${active ? 'is-on' : ''}`} aria-hidden="true" />
            ПЕРСОНАЛЬНЫЙ МИКС · STUDIO
          </span>
          {tracks.length > 0 && <span className="studio-mono-tag">{String(tracks.length).padStart(2, '0')} TRK</span>}
        </div>

        <div className="studio-hero-body">
          {lead && <Cover src={lead.cover} alt="" className="studio-hero-thumb" />}
          <div className="studio-hero-copy">
            <h1>Ваш микс</h1>
            <p>{basis}</p>
          </div>
        </div>

        <div className="studio-hero-actions">
          <button type="button" className="btn btn-primary studio-play-btn" disabled={!tracks.length} onClick={onPlay}>
            {active ? <Pause size={16} fill="currentColor" strokeWidth={0} /> : <Play size={16} fill="currentColor" strokeWidth={0} />}
            {active ? 'Пауза' : 'Слушать микс'}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onRefresh}>
            <RefreshCw size={15} className={busy ? 'spin' : ''} />
            {busy ? 'Подбираем…' : 'Обновить'}
          </button>
          {tracks.length > 0 && (
            <button type="button" className="btn" onClick={onSave}>
              <ListPlus size={15} />
              В плейлист
            </button>
          )}
        </div>
      </div>

      {preview.length > 0 && (
        <div className="studio-hero-queue" aria-label="Первые треки микса">
          <div className="studio-queue-head">
            <span>ОЧЕРЕДЬ МИКСА</span>
            <span>DECK A</span>
          </div>
          <div className="studio-queue-rows">
            {preview.map((t, i) => {
              const isCurrent = t.id === currentId
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`studio-q-row ${isCurrent ? 'is-current' : ''}`}
                  onClick={() => onPick(i)}
                >
                  <span className="studio-q-idx">{String(i + 1).padStart(2, '0')}</span>
                  <Cover src={t.cover} className="studio-q-cover" />
                  <span className="studio-q-meta">
                    <strong>{t.title}</strong>
                    <small>{t.artist}</small>
                  </span>
                  <SourceIcon source={t.source} size={13} />
                  <span className="studio-q-dur">{formatDuration(t.durationMs)}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}

/**
 * Мастеринг-дека плеера Studio: обложка в строгой рамке и живой стерео VU-метр.
 * Полосы анимируются напрямую через transform: scaleX() на DOM-узлах без перерисовок React.
 */
export function StudioDeck({ track }: { track: Track }) {
  const playing = usePlayer((s) => s.playing)
  const via = usePlayer((s) => s.stream?.via)
  const speed = useSettings((s) => s.settings.speed)
  const visualizer = useSettings((s) => s.settings.visualizer)
  const leftBar = useRef<HTMLSpanElement>(null)
  const rightBar = useRef<HTMLSpanElement>(null)
  const dbRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const setLevels = (l: number, r: number, dbText: string) => {
      if (leftBar.current) leftBar.current.style.transform = `scaleX(${l.toFixed(3)})`
      if (rightBar.current) rightBar.current.style.transform = `scaleX(${r.toFixed(3)})`
      if (dbRef.current) dbRef.current.textContent = dbText
    }
    if (!playing || !visualizer || !canAnimate()) {
      setLevels(0.03, 0.03, 'IDLE')
      return
    }
    let raf = 0
    let last = 0
    let smoothL = 0.08
    let smoothR = 0.08
    const bins = new Uint8Array(64)

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (now - last < 33) return
      last = now
      const analyser = engine.analyser
      if (analyser) {
        analyser.getByteFrequencyData(bins)
        let low = 0
        let high = 0
        for (let i = 1; i < 16; i++) low += bins[i]
        for (let i = 16; i < 40; i++) high += bins[i]
        const targetL = Math.min(1, Math.max(0.05, (low / (15 * 220)) * 1.15))
        const targetR = Math.min(1, Math.max(0.05, ((low * 0.55 + high * 0.65) / (24 * 200)) * 1.25))
        smoothL = smoothL * 0.62 + targetL * 0.38
        smoothR = smoothR * 0.62 + targetR * 0.38
      } else {
        const pulse = 0.22 + Math.abs(Math.sin(now * 0.004)) * 0.35
        smoothL = pulse
        smoothR = pulse * 0.88
      }
      const peak = Math.max(smoothL, smoothR)
      const db = Math.max(-36, Math.min(0, Math.round(20 * Math.log10(Math.max(0.02, peak)))))
      setLevels(smoothL, smoothR, `${db > -10 ? ' ' : ''}${db} dB`)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, visualizer])

  const sourceName = SOURCE_META[via ?? track.source].name.toUpperCase()

  return (
    <div className="studio-deck">
      <div className="studio-deck-bar">
        <span className="studio-deck-tag">
          <i className={`studio-led ${playing ? 'is-on' : ''}`} aria-hidden="true" />
          DECK A
        </span>
        <span className="studio-deck-meta">
          {sourceName}
          {speed !== 1 ? ` · ${speed.toFixed(2)}×` : ''}
        </span>
      </div>

      <div className="studio-deck-frame">
        <Cover src={track.cover} alt={track.title} className="player-cover studio-deck-cover" />
      </div>

      <div className="studio-vu" aria-hidden="true">
        <div className="studio-vu-head">
          <span>VU METER · STEREO</span>
          <span ref={dbRef} className="studio-vu-db">
            IDLE
          </span>
        </div>
        <div className="studio-vu-row">
          <span>L</span>
          <div className="studio-vu-track">
            <span ref={leftBar} className="studio-vu-fill" style={{ transform: 'scaleX(0.03)' }} />
          </div>
        </div>
        <div className="studio-vu-row">
          <span>R</span>
          <div className="studio-vu-track">
            <span ref={rightBar} className="studio-vu-fill" style={{ transform: 'scaleX(0.03)' }} />
          </div>
        </div>
        <div className="studio-vu-scale">
          <span>-24</span>
          <span>-12</span>
          <span>-6</span>
          <span>0 dB</span>
        </div>
      </div>
    </div>
  )
}
