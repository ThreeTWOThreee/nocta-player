/**
 * Чистая логика функции «В микрофон» (Soundpad): распознавание виртуальных кабелей,
 * подбор реального микрофона без петли обратной связи и пресеты глобальных горячих клавиш.
 */

export interface AudioDeviceOption {
  deviceId: string
  label: string
  kind: 'audioinput' | 'audiooutput'
}

export const SOUNDPAD_HOTKEYS: { id: string; label: string }[] = [
  { id: '', label: 'Выкл' },
  { id: 'F8', label: 'F8' },
  { id: 'F9', label: 'F9' },
  { id: 'Alt+Shift+M', label: 'Alt+Shift+M' },
  { id: 'CommandOrControl+Shift+M', label: 'Ctrl+Shift+M' }
]

export const VB_CABLE_URL = 'https://vb-audio.com/Cable/'

/** Приоритетные виртуальные кабели для автоподбора (VB-Cable, VoiceMeeter, BlackHole). */
const PREFERRED_OUTPUT_PATTERNS = [/\bcable[\s-]*input\b/i, /\bvb-?audio\b/i, /\bvoicemeeter\b/i, /\bblackhole\b/i]

/** Типичные названия виртуальных аудиоустройств воспроизведения, которые связаны с виртуальным микрофоном. */
const VIRTUAL_OUTPUT_PATTERNS = [
  ...PREFERRED_OUTPUT_PATTERNS,
  /\bvirtual\s*(?:audio|cable|mic|microphone|sink|null)/i,
  /\bline\s*\d+\s*\(.*virtual/i,
  /\bsteelseries\s+sonar\b.*\bmic/i,
  /\bnull\s*sink\b/i,
  /\bloopback\b/i,
  /\bvac\b/i
]

/** Устройства вывода, которые называют себя «Virtual Audio», но не являются сквозным кабелем без запущенной программы. */
const EXCLUDED_OUTPUT_PATTERNS = [/\bhitpaw\b/i, /\bsteam\s+streaming\b/i]

/** Устройства ввода, которые сами являются виртуальным выходом кабеля или системным микшером (вызывают эхо-петлю). */
const LOOPBACK_INPUT_PATTERNS = [
  /\bcable[\s-]*output\b/i,
  /\bvb-?audio\b/i,
  /\bvoicemeeter\b/i,
  /\bstereo\s*mix\b/i,
  /стерео\s*микшер/i,
  /\bvirtual\s*(?:audio|cable)/i,
  /\bhitpaw\b/i,
  /\bsteam\s+streaming\b/i,
  /\bmonitor\s+of\b/i,
  /\bblackhole\b/i
]

export function isVirtualCableOutput(label: string): boolean {
  if (EXCLUDED_OUTPUT_PATTERNS.some((re) => re.test(label))) return false
  return VIRTUAL_OUTPUT_PATTERNS.some((re) => re.test(label))
}

function outputTier(label: string): number {
  if (EXCLUDED_OUTPUT_PATTERNS.some((re) => re.test(label))) return 2
  if (PREFERRED_OUTPUT_PATTERNS.some((re) => re.test(label))) return 0
  if (VIRTUAL_OUTPUT_PATTERNS.some((re) => re.test(label))) return 1
  return 2
}

export function isLoopbackInput(label: string): boolean {
  return LOOPBACK_INPUT_PATTERNS.some((re) => re.test(label))
}

/** Сортирует выходы так, чтобы виртуальные кабели (VB-Cable, VoiceMeeter и т.д.) стояли первыми. */
export function sortSoundpadOutputs(devices: AudioDeviceOption[]): AudioDeviceOption[] {
  const usable = devices.filter((d) => d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
  return [...usable].sort((a, b) => {
    const ta = outputTier(a.label)
    const tb = outputTier(b.label)
    if (ta !== tb) return ta - tb
    return a.label.localeCompare(b.label, 'ru')
  })
}

/** Возвращает лучший виртуальный выход для автовыбора, либо null, если виртуальный кабель не найден. */
export function pickRecommendedOutput(devices: AudioDeviceOption[]): AudioDeviceOption | null {
  const sorted = sortSoundpadOutputs(devices)
  return sorted.find((d) => isVirtualCableOutput(d.label)) ?? null
}

/** Подбирает реальный физический микрофон, избегая виртуальных кабелей (чтобы не было свиста и эха). */
export function pickRecommendedMic(devices: AudioDeviceOption[]): AudioDeviceOption | null {
  const inputs = devices.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'communications')
  const physical = inputs.filter((d) => d.deviceId !== 'default' && !isLoopbackInput(d.label))
  if (physical.length) return physical[0]
  const def = inputs.find((d) => d.deviceId === 'default' && !isLoopbackInput(d.label))
  return def ?? null
}

/** Проверяет, не замкнёт ли выбранная пара «микрофон → выход» звук саму на себя (бесконечное эхо/писк). */
export function isFeedbackPair(micLabel: string, outputLabel: string): boolean {
  if (!micLabel || !outputLabel) return false
  const m = micLabel.toLowerCase()
  const o = outputLabel.toLowerCase()
  if (m.includes('cable output') && o.includes('cable input')) return true
  if (m.includes('vb-audio') && o.includes('vb-audio')) return true
  if (m.includes('voicemeeter') && o.includes('voicemeeter')) return true
  if (m.includes('blackhole') && o.includes('blackhole')) return true
  if (isLoopbackInput(micLabel) && isVirtualCableOutput(outputLabel)) return true
  return false
}
