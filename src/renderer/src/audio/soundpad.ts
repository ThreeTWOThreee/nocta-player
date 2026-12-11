/**
 * Звуковой движок «В микрофон» (Soundpad для ПК).
 * Берёт чистый сигнал музыки из AudioEngine (до локальной громкости, но после EQ/эффектов),
 * при желании подмешивает реальный микрофон пользователя (без вывода голоса в его наушники — 0 эха!),
 * прогоняет через мягкий лимитер и отправляет через MediaStreamAudioDestinationNode -> HTMLAudioElement.setSinkId()
 * в виртуальный аудиокабель (VB-Cable, VoiceMeeter и т.д.).
 */

export interface SoundpadConfig {
  outputDeviceId: string
  micDeviceId: string
  mixMic: boolean
  musicVolume: number
  micGain: number
  ducking: boolean
  musicMuted: boolean
}

export interface SoundpadLevels {
  music: number
  mic: number
  out: number
  duckingNow: boolean
}

type SinkAudioElement = HTMLAudioElement & {
  setSinkId?(id: string): Promise<void>
}

function rmsLevel(analyser: AnalyserNode, buf: Uint8Array<ArrayBuffer>): number {
  analyser.getByteTimeDomainData(buf)
  let sum = 0
  for (let i = 0; i < buf.length; i++) {
    const v = (buf[i] - 128) / 128
    sum += v * v
  }
  const rms = Math.sqrt(sum / buf.length)
  return Math.min(1, rms * 3.2)
}

export class SoundpadEngine {
  private active = false
  private startSeq = 0
  private config: SoundpadConfig | null = null

  private musicGain: GainNode | null = null
  private duckGain: GainNode | null = null
  private musicAnalyser: AnalyserNode | null = null

  private micStream: MediaStream | null = null
  private micSource: MediaStreamAudioSourceNode | null = null
  private micGain: GainNode | null = null
  private micAnalyser: AnalyserNode | null = null

  private mixBus: GainNode | null = null
  private limiter: DynamicsCompressorNode | null = null
  private outAnalyser: AnalyserNode | null = null
  private sinkEl: SinkAudioElement | null = null

  private duckTimer = 0
  private duckHoldUntil = 0
  private duckingNow = false
  private readonly musicBuf = new Uint8Array(new ArrayBuffer(256))
  private readonly micBuf = new Uint8Array(new ArrayBuffer(256))
  private readonly outBuf = new Uint8Array(new ArrayBuffer(256))

  constructor(
    private readonly ctx: AudioContext,
    private readonly musicTap: AudioNode,
    private readonly onActive: (active: boolean) => void
  ) {}

  get isActive(): boolean {
    return this.active
  }

  async start(cfg: SoundpadConfig): Promise<{ micWarning?: string }> {
    this.stop()
    const seq = ++this.startSeq
    if (!cfg.outputDeviceId) throw new Error('Выберите виртуальное устройство вывода (например, CABLE Input).')

    const sinkEl = document.createElement('audio') as SinkAudioElement
    if (typeof sinkEl.setSinkId !== 'function') {
      throw new Error('Выбор второго устройства вывода не поддерживается в этой системе.')
    }

    if (this.ctx.state === 'suspended') await this.ctx.resume()
    if (seq !== this.startSeq) return {}

    const musicGain = this.ctx.createGain()
    const duckGain = this.ctx.createGain()
    const musicAnalyser = this.ctx.createAnalyser()
    musicAnalyser.fftSize = 256

    const mixBus = this.ctx.createGain()
    const limiter = this.ctx.createDynamicsCompressor()
    limiter.threshold.value = -3
    limiter.knee.value = 6
    limiter.ratio.value = 12
    limiter.attack.value = 0.002
    limiter.release.value = 0.08

    const outAnalyser = this.ctx.createAnalyser()
    outAnalyser.fftSize = 256

    const dest = this.ctx.createMediaStreamDestination()

    duckGain.gain.value = 1
    musicGain.gain.value = cfg.musicMuted ? 0 : Math.max(0, Math.min(1.5, cfg.musicVolume))

    this.musicTap.connect(musicGain)
    musicGain.connect(musicAnalyser)
    musicGain.connect(duckGain)
    duckGain.connect(mixBus)
    mixBus.connect(limiter)
    limiter.connect(outAnalyser)
    limiter.connect(dest)

    sinkEl.srcObject = dest.stream
    sinkEl.autoplay = true
    sinkEl.muted = false
    sinkEl.volume = 1

    const cleanupLocal = () => {
      try {
        sinkEl.pause()
        sinkEl.srcObject = null
        this.musicTap.disconnect(musicGain)
        musicGain.disconnect()
        duckGain.disconnect()
        mixBus.disconnect()
        limiter.disconnect()
      } catch {
        // уже отключён
      }
    }

    try {
      await sinkEl.setSinkId(cfg.outputDeviceId)
      if (seq !== this.startSeq) {
        cleanupLocal()
        return {}
      }
      await sinkEl.play()
    } catch (e) {
      cleanupLocal()
      throw new Error(`Не удалось открыть устройство вывода: ${(e as Error).message}`)
    }

    if (seq !== this.startSeq) {
      cleanupLocal()
      return {}
    }

    this.musicGain = musicGain
    this.duckGain = duckGain
    this.musicAnalyser = musicAnalyser
    this.mixBus = mixBus
    this.limiter = limiter
    this.outAnalyser = outAnalyser
    this.sinkEl = sinkEl
    this.config = { ...cfg }
    this.active = true
    this.onActive(true)

    let micWarning: string | undefined
    if (cfg.mixMic) {
      try {
        await this.attachMic(cfg.micDeviceId, cfg.micGain)
      } catch (e) {
        micWarning = `Микрофон не подключился (${(e as Error).message}), в эфир идёт только музыка.`
      }
    }

    this.startDuckLoop()
    return { micWarning }
  }

  private async attachMic(deviceId: string, gainValue: number): Promise<void> {
    this.detachMic()
    if (!this.mixBus) return
    const audioConstraint: MediaTrackConstraints = {
      echoCancellation: false,
      noiseSuppression: true,
      autoGainControl: false,
      ...(deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : {})
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false })
    if (!this.active || !this.mixBus) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    const source = this.ctx.createMediaStreamSource(stream)
    const gain = this.ctx.createGain()
    const analyser = this.ctx.createAnalyser()
    analyser.fftSize = 256
    gain.gain.value = Math.max(0, Math.min(2, gainValue))

    // Голос уходит ТОЛЬКО в mixBus -> виртуальный кабель, но не в ctx.destination (нет эха в наушниках).
    source.connect(gain)
    gain.connect(analyser)
    gain.connect(this.mixBus)

    this.micStream = stream
    this.micSource = source
    this.micGain = gain
    this.micAnalyser = analyser
  }

  private detachMic(): void {
    try {
      this.micSource?.disconnect()
      this.micGain?.disconnect()
    } catch {
      // уже отключён
    }
    this.micStream?.getTracks().forEach((t) => t.stop())
    this.micStream = null
    this.micSource = null
    this.micGain = null
    this.micAnalyser = null
    this.duckingNow = false
    if (this.duckGain) {
      this.duckGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.08)
    }
  }

  private startDuckLoop(): void {
    window.clearInterval(this.duckTimer)
    this.duckTimer = window.setInterval(() => {
      if (!this.active || !this.duckGain || !this.config) return
      if (!this.config.ducking || !this.micAnalyser) {
        if (this.duckingNow) {
          this.duckingNow = false
          this.duckGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.08)
        }
        return
      }
      const level = rmsLevel(this.micAnalyser, this.micBuf)
      const now = performance.now()
      if (level > 0.085) {
        this.duckHoldUntil = now + 450
        if (!this.duckingNow) {
          this.duckingNow = true
          this.duckGain.gain.setTargetAtTime(0.3, this.ctx.currentTime, 0.04)
        }
      } else if (this.duckingNow && now > this.duckHoldUntil) {
        this.duckingNow = false
        this.duckGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.14)
      }
    }, 45)
  }

  async update(patch: Partial<SoundpadConfig>): Promise<{ micWarning?: string }> {
    if (!this.active || !this.config) return {}
    const prev = this.config
    const next: SoundpadConfig = { ...prev, ...patch }
    this.config = next

    if (patch.outputDeviceId !== undefined && patch.outputDeviceId !== prev.outputDeviceId && this.sinkEl?.setSinkId) {
      await this.sinkEl.setSinkId(patch.outputDeviceId)
    }

    if (this.musicGain && (patch.musicVolume !== undefined || patch.musicMuted !== undefined)) {
      const target = next.musicMuted ? 0 : Math.max(0, Math.min(1.5, next.musicVolume))
      this.musicGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.02)
    }

    if (this.micGain && patch.micGain !== undefined) {
      this.micGain.gain.setTargetAtTime(Math.max(0, Math.min(2, next.micGain)), this.ctx.currentTime, 0.02)
    }

    if (patch.mixMic !== undefined || patch.micDeviceId !== undefined) {
      if (!next.mixMic) {
        this.detachMic()
      } else if ((!prev.mixMic && next.mixMic) || (patch.micDeviceId !== undefined && patch.micDeviceId !== prev.micDeviceId)) {
        try {
          await this.attachMic(next.micDeviceId, next.micGain)
        } catch (e) {
          return { micWarning: `Не удалось подключить микрофон: ${(e as Error).message}` }
        }
      }
    }
    return {}
  }

  getLevels(): SoundpadLevels {
    if (!this.active) return { music: 0, mic: 0, out: 0, duckingNow: false }
    return {
      music: this.musicAnalyser ? rmsLevel(this.musicAnalyser, this.musicBuf) : 0,
      mic: this.micAnalyser ? rmsLevel(this.micAnalyser, this.micBuf) : 0,
      out: this.outAnalyser ? rmsLevel(this.outAnalyser, this.outBuf) : 0,
      duckingNow: this.duckingNow
    }
  }

  stop(): void {
    this.startSeq++
    window.clearInterval(this.duckTimer)
    this.duckTimer = 0
    this.duckingNow = false
    this.detachMic()

    if (this.sinkEl) {
      try {
        this.sinkEl.pause()
        this.sinkEl.srcObject = null
      } catch {
        // уже остановлен
      }
      this.sinkEl = null
    }
    if (this.musicGain) {
      try {
        this.musicTap.disconnect(this.musicGain)
        this.musicGain.disconnect()
      } catch {
        // уже отключён
      }
    }
    try {
      this.duckGain?.disconnect()
      this.mixBus?.disconnect()
      this.limiter?.disconnect()
    } catch {
      // уже отключён
    }
    this.musicGain = null
    this.duckGain = null
    this.musicAnalyser = null
    this.mixBus = null
    this.limiter = null
    this.outAnalyser = null
    this.config = null

    if (this.active) {
      this.active = false
      this.onActive(false)
    }
  }
}
