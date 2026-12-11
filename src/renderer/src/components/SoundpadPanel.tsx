import {
  AlertTriangle,
  ExternalLink,
  Headphones,
  Keyboard,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { isLoopbackInput, isVirtualCableOutput, SOUNDPAD_HOTKEYS, VB_CABLE_URL } from '../../../shared/soundpad'
import { MOBILE } from '../lib/platform'
import { usePresence } from '../lib/transitions'
import { useSettings } from '../store/settings'
import { useSoundpad } from '../store/soundpad'
import { IconButton, Slider, Toggle } from './ui'

/** Кнопка открытия Soundpad («В микрофон») — только на ПК. Светится красным индикатором, когда эфир активен. */
export function SoundpadButton({ className = '' }: { className?: string }) {
  const open = useSoundpad((s) => s.open)
  const active = useSoundpad((s) => s.active)
  const musicMuted = useSoundpad((s) => s.musicMuted)
  const setOpen = useSoundpad((s) => s.setOpen)

  if (MOBILE) return null
  const onAir = active && !musicMuted
  return (
    <IconButton
      label={onAir ? 'В эфире в микрофон (Soundpad)' : active ? 'Эфир на паузе (Soundpad)' : 'В микрофон (Soundpad)'}
      active={open || active}
      className={`sp-trigger ${className} ${onAir ? 'is-on-air' : active ? 'is-sp-paused' : ''}`}
      onClick={() => setOpen(!open)}
    >
      <Radio size={18} />
      {active && <span className="sp-dot" aria-hidden="true" />}
    </IconButton>
  )
}

/** Живой двушкальный индикатор сигнала (музыка + голос) на GPU transform: scaleX — 0 перерисовок React. */
function LevelMeters() {
  const active = useSoundpad((s) => s.active)
  const mixMic = useSettings((s) => s.settings.soundpadMixMic)
  const musicBar = useRef<HTMLSpanElement>(null)
  const micBar = useRef<HTMLSpanElement>(null)
  const duckBadge = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!active) return
    let raf = 0
    let last = 0
    const tick = (now: number) => {
      if (document.hidden) {
        raf = 0
        return
      }
      raf = requestAnimationFrame(tick)
      if (now - last < 33) return
      last = now
      const { music, mic, duckingNow } = useSoundpad.getState().getLevels()
      if (musicBar.current) musicBar.current.style.transform = `scaleX(${Math.max(0.02, Math.min(1, music))})`
      if (micBar.current) micBar.current.style.transform = `scaleX(${Math.max(0.02, Math.min(1, mic))})`
      if (duckBadge.current) duckBadge.current.dataset.active = duckingNow ? '1' : '0'
    }
    const onVis = () => {
      if (!document.hidden && !raf) raf = requestAnimationFrame(tick)
    }
    document.addEventListener('visibilitychange', onVis)
    raf = requestAnimationFrame(tick)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      cancelAnimationFrame(raf)
    }
  }, [active])

  if (!active) return null
  return (
    <div className="sp-meters" aria-hidden="true">
      <div className="sp-meter-row">
        <span>Музыка</span>
        <div className="sp-meter-track">
          <span ref={musicBar} className="sp-meter-fill is-music" />
        </div>
        <span ref={duckBadge} className="sp-duck-tag" data-active="0">
          тише
        </span>
      </div>
      {mixMic && (
        <div className="sp-meter-row">
          <span>Голос</span>
          <div className="sp-meter-track">
            <span ref={micBar} className="sp-meter-fill is-mic" />
          </div>
          <span className="sp-duck-tag" data-active="0" />
        </div>
      )}
    </div>
  )
}

/**
 * Панель «В микрофон» (Soundpad для ПК):
 * отправляет музыку из Nocta в виртуальный аудиокабель (VB-Cable / VoiceMeeter / Sonar),
 * подмешивает реальный микрофон без эха в наушниках, автоматически приглушает музыку при речи
 * и поддерживает глобальную горячую клавишу поверх игр и Discord.
 */
export function SoundpadPanel() {
  const open = useSoundpad((s) => s.open)
  const active = useSoundpad((s) => s.active)
  const busy = useSoundpad((s) => s.busy)
  const musicMuted = useSoundpad((s) => s.musicMuted)
  const outputs = useSoundpad((s) => s.outputs)
  const inputs = useSoundpad((s) => s.inputs)
  const hasVirtualCable = useSoundpad((s) => s.hasVirtualCable)
  const feedbackWarning = useSoundpad((s) => s.feedbackWarning)
  const hotkeyRegistered = useSoundpad((s) => s.hotkeyRegistered)
  const error = useSoundpad((s) => s.error)

  const setOpen = useSoundpad((s) => s.setOpen)
  const refreshDevices = useSoundpad((s) => s.refreshDevices)
  const toggle = useSoundpad((s) => s.toggle)
  const toggleMusicMute = useSoundpad((s) => s.toggleMusicMute)

  const s = useSettings((st) => st.settings)
  const update = useSettings((st) => st.update)

  const { mounted, closing } = usePresence(open)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  if (MOBILE || !mounted) return null

  const statusLabel = active ? (musicMuted ? 'Музыка на паузе' : 'В эфире') : 'Выключено'

  return createPortal(
    <div className={`atmo-backdrop sp-backdrop ${closing ? 'is-closing' : ''}`} onMouseDown={() => setOpen(false)}>
      <aside
        role="dialog"
        aria-label="В микрофон (Soundpad)"
        className={`atmo-panel sp-panel ${closing ? 'is-closing' : ''}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="atmo-head">
          <div>
            <div className="sp-title-row">
              <h3>В микрофон</h3>
              <span className={`sp-status ${active ? (musicMuted ? 'is-paused' : 'is-live') : ''}`}>{statusLabel}</span>
            </div>
            <small>Режим Soundpad для Discord, игр и звонков</small>
          </div>
          <div className="atmo-head-btns">
            <IconButton label="Обновить устройства" size="sm" onClick={() => void refreshDevices(true)}>
              <RefreshCw size={15} />
            </IconButton>
            <IconButton label="Закрыть" size="sm" onClick={() => setOpen(false)}>
              <X size={16} />
            </IconButton>
          </div>
        </header>

        <div className="sp-hero-actions">
          <button
            type="button"
            className={`sp-power-btn ${active ? 'is-live' : ''}`}
            disabled={busy}
            onClick={() => void toggle()}
          >
            <Radio size={17} />
            <span>{busy ? 'Подключаю…' : active ? 'Остановить эфир' : 'Включить в микрофон'}</span>
          </button>
          {active && (
            <button
              type="button"
              className={`sp-mute-btn ${musicMuted ? 'is-muted' : ''}`}
              title={musicMuted ? 'Вернуть музыку в микрофон' : 'Заглушить музыку в микрофоне (голос останется)'}
              onClick={toggleMusicMute}
            >
              {musicMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
              <span>{musicMuted ? 'Вернуть трек' : 'Тише трек'}</span>
            </button>
          )}
        </div>

        <LevelMeters />

        {!hasVirtualCable && (
          <div className="sp-setup-card">
            <div className="sp-setup-head">
              <AlertTriangle size={16} />
              <strong>Нужен виртуальный микрофон (1 минута)</strong>
            </div>
            <ol className="sp-setup-steps">
              <li>Установите бесплатный драйвер VB-Cable (перезагрузите Discord/игру).</li>
              <li>В Discord или игре выберите микрофон <b>CABLE Output</b>.</li>
              <li>Нажмите «Обновить» выше и «Включить в микрофон» — все услышат трек и ваш голос.</li>
            </ol>
            <div className="sp-setup-btns">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => window.nocta.openExternal(VB_CABLE_URL)}
              >
                <ExternalLink size={14} />
                Скачать VB-Cable
              </button>
              <button type="button" className="btn" onClick={() => void refreshDevices(true)}>
                <RefreshCw size={14} />
                Обновить
              </button>
            </div>
          </div>
        )}

        {(error || feedbackWarning) && (
          <div className="sp-alert" role="alert">
            <AlertTriangle size={15} />
            <span>
              {error ?? 'Выбран виртуальный кабель как микрофон — будет сильное эхо. Выберите свой реальный микрофон.'}
            </span>
          </div>
        )}

        <div className="atmo-group sp-group">
          <label className="sp-field">
            <span className="sp-field-label">Виртуальный кабель (куда идёт звук)</span>
            <select
              value={s.soundpadOutput}
              aria-label="Виртуальный кабель вывода"
              onChange={(e) => void update({ soundpadOutput: e.target.value })}
            >
              <option value="">{hasVirtualCable ? 'Авто (виртуальный кабель)' : 'Выберите устройство…'}</option>
              {outputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {isVirtualCableOutput(d.label) ? `[Кабель] ${d.label}` : d.label}
                </option>
              ))}
            </select>
            {hasVirtualCable && (
              <small className="sp-hotkey-note">
                В Discord, игре или Windows выберите микрофон <b>CABLE Output</b> (выход вашего кабеля).
              </small>
            )}
          </label>

          <div className={`atmo-row ${s.soundpadVolume > 0.01 ? 'is-on' : ''}`}>
            <div className="atmo-row-top">
              <span>
                <Volume2 size={15} />
                Громкость музыки в микрофоне
              </span>
              <em>{Math.round(s.soundpadVolume * 100)}%</em>
            </div>
            <Slider
              label="Громкость музыки в микрофоне"
              value={s.soundpadVolume}
              min={0}
              max={1.5}
              step={0.05}
              onChange={(soundpadVolume) => void update({ soundpadVolume })}
            />
          </div>

          <div className="sp-toggle-row">
            <span>
              <Headphones size={15} />
              <span>
                Слышать музыку самому
                <small>Выкл — трек играет только в микрофон</small>
              </span>
            </span>
            <Toggle
              label="Слышать музыку самому"
              checked={s.soundpadLocalMonitor}
              onChange={(soundpadLocalMonitor) => void update({ soundpadLocalMonitor })}
            />
          </div>
        </div>

        <div className="atmo-group sp-group">
          <div className="sp-toggle-row">
            <span>
              {s.soundpadMixMic ? <Mic size={15} /> : <MicOff size={15} />}
              <span>
                Подмешивать мой голос
                <small>Слышно и вас, и музыку через CABLE Output (без эха у вас)</small>
              </span>
            </span>
            <Toggle
              label="Подмешивать мой голос"
              checked={s.soundpadMixMic}
              onChange={(soundpadMixMic) => void update({ soundpadMixMic })}
            />
          </div>

          {s.soundpadMixMic && (
            <>
              <label className="sp-field">
                <span className="sp-field-label">Ваш реальный микрофон</span>
                <select
                  value={s.soundpadMic}
                  aria-label="Реальный микрофон"
                  onChange={(e) => void update({ soundpadMic: e.target.value })}
                >
                  <option value="default">По умолчанию в системе</option>
                  {inputs
                    .filter((d) => d.deviceId !== 'default')
                    .map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {isLoopbackInput(d.label) ? `[Осторожно: петля] ${d.label}` : d.label}
                      </option>
                    ))}
                </select>
              </label>

              <div className="atmo-row is-on">
                <div className="atmo-row-top">
                  <span>
                    <Mic size={15} />
                    Усиление голоса
                  </span>
                  <em>{Math.round(s.soundpadMicGain * 100)}%</em>
                </div>
                <Slider
                  label="Усиление голоса"
                  value={s.soundpadMicGain}
                  min={0}
                  max={2}
                  step={0.05}
                  onChange={(soundpadMicGain) => void update({ soundpadMicGain })}
                />
              </div>

              <div className="sp-toggle-row">
                <span>
                  <Mic size={15} />
                  <span>
                    Приглушать музыку при речи
                    <small>Авто-дакинг: когда вы говорите, трек становится тише</small>
                  </span>
                </span>
                <Toggle
                  label="Приглушать музыку при речи"
                  checked={s.soundpadDucking}
                  onChange={(soundpadDucking) => void update({ soundpadDucking })}
                />
              </div>
            </>
          )}
        </div>

        <div className="atmo-sleep sp-hotkey">
          <div className="atmo-sleep-head">
            <span>
              <Keyboard size={15} />
              Горячая клавиша (поверх игр)
            </span>
            {s.soundpadHotkey && (
              <em>{hotkeyRegistered ? 'активна' : 'занята'}</em>
            )}
          </div>
          <div className="sp-hotkey-pills">
            {SOUNDPAD_HOTKEYS.map((hk) => (
              <button
                key={hk.id || 'off'}
                type="button"
                className={s.soundpadHotkey === hk.id ? 'is-on' : ''}
                onClick={async () => {
                  await update({ soundpadHotkey: hk.id })
                  const st = await window.nocta.soundpadHotkeyStatus().catch(() => null)
                  if (st) useSoundpad.setState({ hotkeyRegistered: st.registered })
                }}
              >
                {hk.label}
              </button>
            ))}
          </div>
          <small className="sp-hotkey-hint">
            В эфире с голосом глушит и возвращает музыку, иначе включает и выключает эфир.
          </small>
        </div>
      </aside>
    </div>,
    document.body
  )
}
