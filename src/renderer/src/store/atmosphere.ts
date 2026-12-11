import { create } from 'zustand'
import { AtmosphereEngine, type AtmosphereLayer } from '../audio/atmosphere'
import { engine, usePlayer } from './player'
import { toast } from './ui'

export interface AtmospherePreset {
  id: string
  name: string
  hint: string
  rain: number
  vinyl: number
  fire: number
  ocean: number
  muffle: number
}

export const ATMOSPHERE_PRESETS: AtmospherePreset[] = [
  { id: 'night-rain', name: 'Ночной дождь', hint: 'Дождь за окном и лёгкий винил', rain: 0.48, vinyl: 0.24, fire: 0, ocean: 0, muffle: 0.14 },
  { id: 'next-room', name: 'За стеной', hint: 'Эффект музыки из соседней комнаты', rain: 0, vinyl: 0, fire: 0, ocean: 0, muffle: 0.78 },
  { id: 'fireplace', name: 'У камина', hint: 'Тёплый треск огня и пластинка', rain: 0, vinyl: 0.28, fire: 0.5, ocean: 0, muffle: 0.08 },
  { id: 'night-sea', name: 'Ночной прибой', hint: 'Медленные волны и тихий дождь', rain: 0.18, vinyl: 0, fire: 0, ocean: 0.52, muffle: 0.1 }
]

interface AtmosphereState {
  open: boolean
  rain: number
  vinyl: number
  fire: number
  ocean: number
  muffle: number
  sleepMinutes: number | null
  sleepEndsAt: number | null
  sleepLeftSec: number

  setOpen(open: boolean): void
  setLayer(layer: AtmosphereLayer, value: number): void
  setMuffle(value: number): void
  applyPreset(preset: AtmospherePreset): void
  resetAll(): void
  setSleepTimer(minutes: number | null): void
}

let ambient: AtmosphereEngine | null = null
let sleepTick = 0
let sleepRestoreTimer = 0

function getAmbient(): AtmosphereEngine {
  ambient ??= new AtmosphereEngine(engine.ctx, engine.master, (active) => engine.setExternalActive(active, 'atmosphere'))
  return ambient
}

function stopSleepTicker(restoreGain = true): void {
  if (sleepTick) {
    window.clearInterval(sleepTick)
    sleepTick = 0
  }
  if (sleepRestoreTimer) {
    window.clearTimeout(sleepRestoreTimer)
    sleepRestoreTimer = 0
  }
  if (restoreGain) engine.setSleepGain(1)
}

export const useAtmosphere = create<AtmosphereState>((set, get) => ({
  open: false,
  rain: 0,
  vinyl: 0,
  fire: 0,
  ocean: 0,
  muffle: 0,
  sleepMinutes: null,
  sleepEndsAt: null,
  sleepLeftSec: 0,

  setOpen: (open) => set({ open }),

  setLayer(layer, value) {
    const v = Math.max(0, Math.min(1, value))
    getAmbient().setLayer(layer, v)
    set({ [layer]: v } as Partial<AtmosphereState>)
  },

  setMuffle(value) {
    const v = Math.max(0, Math.min(1, value))
    engine.setMuffle(v)
    set({ muffle: v })
  },

  applyPreset(preset) {
    const a = getAmbient()
    a.setLayer('rain', preset.rain)
    a.setLayer('vinyl', preset.vinyl)
    a.setLayer('fire', preset.fire)
    a.setLayer('ocean', preset.ocean)
    engine.setMuffle(preset.muffle)
    set({ rain: preset.rain, vinyl: preset.vinyl, fire: preset.fire, ocean: preset.ocean, muffle: preset.muffle })
  },

  resetAll() {
    const a = getAmbient()
    a.setLayer('rain', 0)
    a.setLayer('vinyl', 0)
    a.setLayer('fire', 0)
    a.setLayer('ocean', 0)
    engine.setMuffle(0)
    set({ rain: 0, vinyl: 0, fire: 0, ocean: 0, muffle: 0 })
  },

  setSleepTimer(minutes) {
    stopSleepTicker(true)
    if (!minutes || minutes <= 0) {
      set({ sleepMinutes: null, sleepEndsAt: null, sleepLeftSec: 0 })
      return
    }
    const endsAt = Date.now() + minutes * 60_000
    set({ sleepMinutes: minutes, sleepEndsAt: endsAt, sleepLeftSec: minutes * 60 })
    toast(`Таймер сна на ${minutes} мин (плавное затухание)`)

    sleepTick = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))
      if (left <= 15 && left > 0) engine.setSleepGain(left / 15)
      if (left <= 0) {
        // Сначала глушим музыку и фон, а громкость sleepGain возвращаем после затухания, чтобы не было скачка.
        stopSleepTicker(false)
        engine.setSleepGain(0)
        if (usePlayer.getState().playing) engine.pause()
        get().resetAll()
        sleepRestoreTimer = window.setTimeout(() => {
          sleepRestoreTimer = 0
          engine.setSleepGain(1)
        }, 550)
        set({ sleepMinutes: null, sleepEndsAt: null, sleepLeftSec: 0 })
        toast('Таймер сна остановил музыку. Спокойной ночи!')
        return
      }
      set({ sleepLeftSec: left })
    }, 1000)
  }
}))

export function isAtmosphereActive(s: Pick<AtmosphereState, 'rain' | 'vinyl' | 'fire' | 'ocean' | 'muffle' | 'sleepEndsAt'>): boolean {
  return s.rain > 0.01 || s.vinyl > 0.01 || s.fire > 0.01 || s.ocean > 0.01 || s.muffle > 0.01 || s.sleepEndsAt !== null
}
