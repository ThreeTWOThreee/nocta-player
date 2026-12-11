import { create } from 'zustand'
import {
  isFeedbackPair,
  isVirtualCableOutput,
  pickRecommendedMic,
  pickRecommendedOutput,
  sortSoundpadOutputs,
  type AudioDeviceOption
} from '../../../shared/soundpad'
import { SoundpadEngine, type SoundpadLevels } from '../audio/soundpad'
import { MOBILE } from '../lib/platform'
import { engine } from './player'
import { useSettings } from './settings'
import { toast } from './ui'

interface SoundpadState {
  open: boolean
  active: boolean
  busy: boolean
  musicMuted: boolean
  outputs: AudioDeviceOption[]
  inputs: AudioDeviceOption[]
  hasVirtualCable: boolean
  feedbackWarning: boolean
  hotkeyRegistered: boolean
  error: string | null

  setOpen(open: boolean): void
  refreshDevices(requestLabels?: boolean): Promise<void>
  start(): Promise<void>
  stop(): void
  toggle(): Promise<void>
  toggleMusicMute(): void
  syncFromSettings(): void
  getLevels(): SoundpadLevels
}

let spEngine: SoundpadEngine | null = null
let initialized = false

function getEngine(): SoundpadEngine {
  spEngine ??= new SoundpadEngine(engine.ctx, engine.tap, (active) => engine.setExternalActive(active, 'soundpad'))
  return spEngine
}

function toOption(d: MediaDeviceInfo): AudioDeviceOption {
  return {
    deviceId: d.deviceId,
    label: d.label || (d.kind === 'audioinput' ? 'Микрофон' : 'Устройство вывода'),
    kind: d.kind as 'audioinput' | 'audiooutput'
  }
}

function computeFeedback(outputs: AudioDeviceOption[], inputs: AudioDeviceOption[]): boolean {
  const s = useSettings.getState().settings
  if (!s.soundpadMixMic) return false
  const out = outputs.find((d) => d.deviceId === s.soundpadOutput)
  const mic = inputs.find((d) => d.deviceId === s.soundpadMic)
  return Boolean(out && mic && isFeedbackPair(mic.label, out.label))
}

export const useSoundpad = create<SoundpadState>((set, get) => ({
  open: false,
  active: false,
  busy: false,
  musicMuted: false,
  outputs: [],
  inputs: [],
  hasVirtualCable: false,
  feedbackWarning: false,
  hotkeyRegistered: false,
  error: null,

  setOpen(open) {
    set({ open })
    if (open && !MOBILE) {
      void get().refreshDevices(true)
      void window.nocta
        .soundpadHotkeyStatus()
        .then((st) => set({ hotkeyRegistered: st.registered }))
        .catch(() => {})
    }
  },

  async refreshDevices(requestLabels = false) {
    if (MOBILE || !navigator.mediaDevices?.enumerateDevices) return
    try {
      let list = await navigator.mediaDevices.enumerateDevices()
      const missingLabels = list.some((d) => (d.kind === 'audiooutput' || d.kind === 'audioinput') && !d.label)
      if (requestLabels && missingLabels && navigator.mediaDevices.getUserMedia) {
        try {
          const probe = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
          probe.getTracks().forEach((t) => t.stop())
          list = await navigator.mediaDevices.enumerateDevices()
        } catch {
          // Если микрофона нет или доступ отклонён — показываем список как есть.
        }
      }
      const raw = list.filter((d) => d.kind === 'audiooutput' || d.kind === 'audioinput').map(toOption)
      const outputs = sortSoundpadOutputs(raw)
      const inputs = raw.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'communications')
      const recommendedOut = pickRecommendedOutput(outputs)
      const hasVirtualCable = Boolean(recommendedOut)

      // Автовыбор виртуального кабеля и безопасного реального микрофона, если ещё не выбраны или пропали.
      const s = useSettings.getState().settings
      const patch: Record<string, unknown> = {}
      const currentOutExists = Boolean(s.soundpadOutput && outputs.some((d) => d.deviceId === s.soundpadOutput))
      if (!currentOutExists && recommendedOut) patch.soundpadOutput = recommendedOut.deviceId
      const currentMicExists = s.soundpadMic === 'default' || inputs.some((d) => d.deviceId === s.soundpadMic)
      if (!currentMicExists || s.soundpadMic === 'default') {
        const recMic = pickRecommendedMic(inputs)
        if (recMic) patch.soundpadMic = recMic.deviceId
      }
      if (Object.keys(patch).length) await useSettings.getState().update(patch)

      set({
        outputs,
        inputs,
        hasVirtualCable,
        feedbackWarning: computeFeedback(outputs, inputs)
      })
    } catch {
      set({ outputs: [], inputs: [], hasVirtualCable: false })
    }
  },

  async start() {
    if (MOBILE || get().busy) return
    set({ busy: true, error: null })
    try {
      if (!get().outputs.length) await get().refreshDevices(true)
      const s = useSettings.getState().settings
      const { outputs, inputs } = get()
      let outputDeviceId = s.soundpadOutput
      if (!outputDeviceId || !outputs.some((d) => d.deviceId === outputDeviceId)) {
        const rec = pickRecommendedOutput(outputs)
        if (rec) {
          outputDeviceId = rec.deviceId
          await useSettings.getState().update({ soundpadOutput: rec.deviceId })
        }
      }
      if (!outputDeviceId) {
        const msg = 'Сначала установите VB-Cable или выберите виртуальный кабель в списке устройств.'
        set({ error: msg, open: true })
        toast(msg, 'error')
        return
      }
      const outDev = outputs.find((d) => d.deviceId === outputDeviceId)
      const micDev = inputs.find((d) => d.deviceId === s.soundpadMic)
      const feedback = Boolean(s.soundpadMixMic && outDev && micDev && isFeedbackPair(micDev.label, outDev.label))
      if (feedback) {
        const msg = 'Выбран виртуальный кабель как микрофон — будет сильное эхо. Выберите свой настоящий микрофон.'
        set({ error: msg, feedbackWarning: true, open: true })
        toast(msg, 'error')
        return
      }

      const res = await getEngine().start({
        outputDeviceId,
        micDeviceId: s.soundpadMic,
        mixMic: s.soundpadMixMic,
        musicVolume: s.soundpadVolume,
        micGain: s.soundpadMicGain,
        ducking: s.soundpadDucking,
        musicMuted: false
      })
      engine.setLocalMonitor(s.soundpadLocalMonitor)
      set({ active: true, musicMuted: false, error: null, feedbackWarning: false })
      if (res.micWarning) toast(res.micWarning, 'error')
      else toast(isVirtualCableOutput(outDev?.label ?? '') ? 'Эфир в микрофон включён' : `Звук направлен на ${outDev?.label ?? 'устройство'}`)
    } catch (e) {
      const msg = (e as Error).message
      set({ active: false, error: msg })
      toast(msg, 'error')
    } finally {
      set({ busy: false })
    }
  },

  stop() {
    getEngine().stop()
    engine.setLocalMonitor(true)
    set({ active: false, musicMuted: false, error: null })
  },

  async toggle() {
    if (get().active) {
      get().stop()
      toast('Эфир в микрофон выключен')
    } else {
      await get().start()
    }
  },

  toggleMusicMute() {
    if (!get().active) return
    const next = !get().musicMuted
    set({ musicMuted: next })
    void getEngine().update({ musicMuted: next })
  },

  syncFromSettings() {
    const s = useSettings.getState().settings
    const { active, musicMuted, outputs, inputs } = get()
    const feedback = computeFeedback(outputs, inputs)
    set({ feedbackWarning: feedback })
    if (!active) return
    engine.setLocalMonitor(s.soundpadLocalMonitor)
    if (feedback) {
      const msg = 'Выбран виртуальный кабель как микрофон — подмешивание голоса приостановлено, чтобы не было эха.'
      set({ error: msg })
      toast(msg, 'error')
    } else if (get().error) {
      set({ error: null })
    }
    void getEngine()
      .update({
        outputDeviceId: s.soundpadOutput,
        micDeviceId: s.soundpadMic,
        mixMic: feedback ? false : s.soundpadMixMic,
        musicVolume: s.soundpadVolume,
        micGain: s.soundpadMicGain,
        ducking: s.soundpadDucking,
        musicMuted
      })
      .then((res) => {
        if (res.micWarning) toast(res.micWarning, 'error')
      })
      .catch((e) => {
        const msg = (e as Error).message
        set({ error: msg })
        toast(msg, 'error')
      })
  },

  getLevels: () => (spEngine ? spEngine.getLevels() : { music: 0, mic: 0, out: 0, duckingNow: false })
}))

/** Подписки ПК-Soundpad: глобальная горячая клавиша, смена устройств и обновление настроек. */
export function initSoundpad(): void {
  if (MOBILE || initialized) return
  initialized = true

  useSettings.subscribe((state, prev) => {
    const a = state.settings
    const b = prev.settings
    if (
      a.soundpadOutput !== b.soundpadOutput ||
      a.soundpadMic !== b.soundpadMic ||
      a.soundpadMixMic !== b.soundpadMixMic ||
      a.soundpadVolume !== b.soundpadVolume ||
      a.soundpadMicGain !== b.soundpadMicGain ||
      a.soundpadDucking !== b.soundpadDucking ||
      a.soundpadLocalMonitor !== b.soundpadLocalMonitor
    ) {
      useSoundpad.getState().syncFromSettings()
    }
    if (a.soundpadHotkey !== b.soundpadHotkey) {
      window.setTimeout(() => {
        void window.nocta
          .soundpadHotkeyStatus()
          .then((st) => useSoundpad.setState({ hotkeyRegistered: st.registered }))
          .catch(() => {})
      }, 150)
    }
  })

  window.nocta.onSoundpadHotkey(() => {
    const sp = useSoundpad.getState()
    // Если эфир уже идёт и включён микшер голоса — горячая клавиша мгновенно глушит/включает музыку,
    // не обрывая ваш голос! Иначе включает/выключает сам эфир.
    if (sp.active && useSettings.getState().settings.soundpadMixMic) {
      sp.toggleMusicMute()
      toast(useSoundpad.getState().musicMuted ? 'Музыка в микрофоне приглушена' : 'Музыка в микрофоне снова в эфире')
    } else {
      void sp.toggle()
    }
  })

  navigator.mediaDevices?.addEventListener?.('devicechange', () => {
    void useSoundpad.getState().refreshDevices(false)
  })
}
