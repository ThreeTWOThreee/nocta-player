import { isThemeId, parseCustomTheme } from './themes.ts'
import { DEFAULT_SETTINGS, type Settings } from './types.ts'

const RANGES: Partial<Record<keyof Settings, [number, number]>> = {
  uiScale: [80, 130],
  wallpaperOpacity: [5, 65],
  islandScale: [80, 150],
  auraDockScale: [80, 150],
  crossfadeSec: [0, 12],
  speed: [0.5, 2],
  reverb: [0, 1],
  soundpadVolume: [0, 1.5],
  soundpadMicGain: [0, 2]
}

const CHOICES: Partial<Record<keyof Settings, readonly string[]>> = {
  motion: ['smooth', 'fast', 'off', 'system'],
  playerLayout: ['full', 'minimal'],
  uiStyle: ['original', 'nebula', 'aura', 'liquid', 'vinyl', 'eclipse', 'kinetic', 'swell'],
  liquidTint: ['clear', 'tinted'],
  vinylRpm: ['33', '45'],
  activityAudience: ['nobody', 'friends'],
  playlistInvites: ['allow', 'ask', 'deny']
}

const EQ_RANGE_DB = 12
const MAX_TEXT = 1000
const MAX_FOLDERS = 200
const HEX = /^#[0-9a-f]{6}$/i

const clamp = (value: number, [min, max]: [number, number]) => Math.min(max, Math.max(min, value))

/**
 * Настройки из файла, из резервной копии и из окна программы. В результат попадают только известные
 * настройки и только своего типа: испорченный файл или чужая копия не должны ронять окно при каждом запуске.
 * Настройки убранных функций (ключ YouTube, прокси, автонастройка доступа) отбрасываются этим же правилом.
 */
export function mergeSettings(saved: unknown): Settings {
  const raw = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>
  const out = { ...DEFAULT_SETTINGS } as Record<string, unknown>

  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS) as [keyof Settings, unknown][]) {
    const value = Object.hasOwn(raw, key) ? raw[key] : undefined
    if (typeof fallback === 'boolean' && typeof value === 'boolean') out[key] = value
    else if (typeof fallback === 'number' && typeof value === 'number' && Number.isFinite(value)) {
      const range = RANGES[key]
      out[key] = range ? clamp(value, range) : value
    } else if (typeof fallback === 'string' && typeof value === 'string' && value.length <= MAX_TEXT) {
      const choices = CHOICES[key]
      if (!choices || choices.includes(value)) out[key] = value
    }
  }

  // До 0.2.0 анимации выключались галочкой «меньше анимаций».
  if (raw.reduceMotion === true && !CHOICES.motion!.includes(raw.motion as string)) out.motion = 'off'
  // Verse заменён обратно на Vinyl; старые экспериментальные темы переводим в Bloom.
  if (raw.uiStyle === 'verse') out.uiStyle = 'vinyl'
  if (raw.uiStyle === 'kino' || raw.uiStyle === 'prism' || raw.uiStyle === 'monolith' || raw.uiStyle === 'studio' || raw.uiStyle === 'bloom') out.uiStyle = 'eclipse'
  if (!isThemeId(out.theme)) out.theme = DEFAULT_SETTINGS.theme
  if (!HEX.test(out.accent as string)) out.accent = DEFAULT_SETTINGS.accent
  out.customTheme = parseCustomTheme(raw.customTheme)

  const known = Object.keys(DEFAULT_SETTINGS.sources)
  const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
  const sources = record(raw.sources)
  out.sources = Object.fromEntries(
    Object.entries(DEFAULT_SETTINGS.sources).map(([id, on]) => [id, typeof sources[id] === 'boolean' ? sources[id] : on])
  )
  out.sourceScope = Object.fromEntries(
    Object.entries(record(raw.sourceScope)).filter(([id, v]) => known.includes(id) && (v === 'feed' || v === 'search'))
  )
  out.searchExclude = Array.isArray(raw.searchExclude) ? [...new Set(raw.searchExclude.filter((id) => known.includes(id as string)))] : []

  out.folders = Array.isArray(raw.folders)
    ? [...new Set(raw.folders.filter((f): f is string => typeof f === 'string' && f.length > 0 && f.length <= MAX_TEXT))].slice(0, MAX_FOLDERS)
    : []

  const gains = raw.eqGains
  out.eqGains =
    Array.isArray(gains) && gains.length === DEFAULT_SETTINGS.eqGains.length && gains.every((g) => typeof g === 'number' && Number.isFinite(g))
      ? gains.map((g: number) => clamp(g, [-EQ_RANGE_DB, EQ_RANGE_DB]))
      : DEFAULT_SETTINGS.eqGains

  return out as unknown as Settings
}
