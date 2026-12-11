import Hls from 'hls.js'
import { isMediaUrl, mediaSrc } from '../../../shared/media.ts'
import { EQ_BANDS } from '../../../shared/types'
import { proxied } from '../lib/format'
import { MOBILE } from '../lib/platform'

interface Deck {
  el: HTMLAudioElement
  source: MediaElementAudioSourceNode
  gain: GainNode
  hls: Hls | null
}

export interface EngineEvents {
  onTime(position: number, duration: number): void
  onPlaying(playing: boolean): void
  onEnded(): void
  /** expired: ссылка потока протухла, поможет получить её заново. */
  onError(message: string, expired: boolean): void
  onNearEnd(): void
}

export interface StreamSource {
  url: string
  hls?: boolean
}

function impulseResponse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds)
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel)
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay)
    }
  }
  return buffer
}

/** Две деки на одном графе Web Audio: вторая нужна только для кроссфейда. */
export class AudioEngine {
  /**
   * На телефоне буфер побольше: с маленьким («interactive») звуковой поток не успевает
   * обсчитываться и звук трещит и обрывается. Задержка для музыки не важна.
   */
  readonly ctx = new AudioContext(MOBILE ? { latencyHint: 'playback' } : undefined)
  readonly analyser = this.ctx.createAnalyser()

  private readonly input = this.ctx.createGain()
  private readonly eq: BiquadFilterNode[] = []
  private readonly dry = this.ctx.createGain()
  private readonly wet = this.ctx.createGain()
  private readonly mix = this.ctx.createGain()
  private readonly panner = this.ctx.createStereoPanner()
  private readonly lfo = this.ctx.createOscillator()
  private readonly lfoDepth = this.ctx.createGain()
  private readonly compressor = this.ctx.createDynamicsCompressor()
  private readonly makeup = this.ctx.createGain()
  private readonly output = this.ctx.createGain()
  /** Выход после EQ/эффектов и компрессора, до локальной громкости: нужен для Soundpad («В микрофон»). */
  readonly tap: AudioNode = this.output
  private readonly muffle = this.ctx.createBiquadFilter()
  readonly master = this.ctx.createGain()
  private readonly sleepGain = this.ctx.createGain()
  private readonly monitorGain = this.ctx.createGain()
  private readonly reverb = this.ctx.createConvolver()
  /** Последний узел эквалайзера: от него идут сухой сигнал и ревербератор. */
  private eqTail: AudioNode = this.input
  private reverbLinked = false
  private reverbUnlink = 0

  private readonly decks: [Deck, Deck]
  private active = 0
  private nearEndFired = false
  private crossfadeSec = 0
  private fading = false
  private fadeTimer = 0
  private idleSuspendTimer = 0
  private externalActive = false
  private loadSeq = 0
  private speed = 1
  private normalized: boolean | null = null

  constructor(private readonly events: EngineEvents) {
    this.analyser.fftSize = 256
    this.analyser.smoothingTimeConstant = 0.82
    this.decks = [this.createDeck(), this.createDeck()]

    let tail: AudioNode = this.input
    for (const freq of EQ_BANDS) {
      const f = this.ctx.createBiquadFilter()
      f.type = freq === EQ_BANDS[0] ? 'lowshelf' : freq === EQ_BANDS[EQ_BANDS.length - 1] ? 'highshelf' : 'peaking'
      f.frequency.value = freq
      f.Q.value = 1.1
      tail.connect(f)
      tail = f
      this.eq.push(f)
    }

    // Свёртка с хвостом 2,4 с дорогая и считается даже при нулевой громкости, поэтому
    // ревербератор подключается к графу только при включённой реверберации.
    this.eqTail = tail
    this.reverb.buffer = impulseResponse(this.ctx, 2.4, 2.8)
    this.wet.gain.value = 0
    tail.connect(this.dry).connect(this.mix)
    this.reverb.connect(this.wet).connect(this.mix)

    this.compressor.threshold.value = -20
    this.compressor.knee.value = 24
    this.compressor.ratio.value = 3.5
    this.compressor.attack.value = 0.006
    this.compressor.release.value = 0.22
    this.makeup.gain.value = 1.35

    // Анализатор стоит до громкости: визуализатор не гаснет на тихом звуке.
    this.muffle.type = 'lowpass'
    this.muffle.frequency.value = 20000
    this.muffle.Q.value = 0.7
    this.sleepGain.gain.value = 1
    this.monitorGain.gain.value = 1
    this.mix.connect(this.panner)
    this.compressor.connect(this.makeup).connect(this.output)
    this.output.connect(this.analyser)
    this.output.connect(this.muffle).connect(this.master).connect(this.sleepGain).connect(this.monitorGain).connect(this.ctx.destination)

    this.lfo.type = 'sine'
    this.lfo.frequency.value = 0.13
    this.lfoDepth.gain.value = 0
    this.lfo.connect(this.lfoDepth).connect(this.panner.pan)
    this.lfo.start()

    this.setNormalize(true)
    // Пока ничего не играет, усыпляем AudioContext, чтобы Web Audio не крутил пустой граф в фоне.
    this.scheduleIdleSuspend()
  }

  /** Внешние узлы (например, «Атмосфера» или «Soundpad») сообщают, нужен ли им активный AudioContext. */
  private externalSources = new Set<string>()
  setExternalActive(active: boolean, source = 'default'): void {
    if (active) this.externalSources.add(source)
    else this.externalSources.delete(source)
    this.externalActive = this.externalSources.size > 0
    if (this.externalActive) {
      window.clearTimeout(this.idleSuspendTimer)
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {})
    } else if (this.paused) {
      this.scheduleIdleSuspend()
    }
  }

  /** Включает или выключает локальное прослушивание в наушниках (не влияет на вывод в Soundpad). */
  setLocalMonitor(enabled: boolean): void {
    this.monitorGain.gain.setTargetAtTime(enabled ? 1 : 0, this.ctx.currentTime, 0.02)
  }

  private scheduleIdleSuspend(): void {
    window.clearTimeout(this.idleSuspendTimer)
    if (this.externalActive) return
    this.idleSuspendTimer = window.setTimeout(() => {
      if (!this.externalActive && this.paused && !this.fading && this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {})
      }
    }, 4000)
  }

  private createDeck(): Deck {
    const el = new Audio()
    el.crossOrigin = 'anonymous'
    el.preload = 'auto'
    const source = this.ctx.createMediaElementSource(el)
    const gain = this.ctx.createGain()
    gain.gain.value = 0
    source.connect(gain).connect(this.input)
    const deck: Deck = { el, source, gain, hls: null }

    const isCurrent = () => deck === this.decks[this.active]
    el.addEventListener('timeupdate', () => {
      if (!isCurrent()) return
      const duration = Number.isFinite(el.duration) ? el.duration : 0
      this.events.onTime(el.currentTime, duration)
      const remaining = (duration - el.currentTime) / this.speed
      if (
        !this.nearEndFired &&
        !this.fading &&
        this.crossfadeSec > 0 &&
        duration > this.crossfadeSec * 2 &&
        remaining <= this.crossfadeSec
      ) {
        this.nearEndFired = true
        this.events.onNearEnd()
      }
    })
    el.addEventListener('durationchange', () => {
      if (isCurrent() && Number.isFinite(el.duration)) this.events.onTime(el.currentTime, el.duration)
    })
    el.addEventListener('loadedmetadata', () => {
      if (isCurrent() && Number.isFinite(el.duration) && el.duration > 0) this.events.onTime(el.currentTime, el.duration)
    })
    el.addEventListener('playing', () => {
      if (!isCurrent()) return
      window.clearTimeout(this.idleSuspendTimer)
      this.events.onPlaying(true)
    })
    el.addEventListener('pause', () => {
      if (isCurrent() && !this.fading) {
        this.events.onPlaying(false)
        this.scheduleIdleSuspend()
      }
    })
    el.addEventListener('ended', () => {
      if (isCurrent() && !this.fading) this.events.onEnded()
    })
    el.addEventListener('error', () => {
      if (!isCurrent() || !el.getAttribute('src')) return
      const unsupported = el.error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
      this.events.onError(
        unsupported ? 'Формат не поддерживается или поток недоступен.' : 'Не удалось воспроизвести поток.',
        false
      )
    })
    return deck
  }

  /** Полностью очищает деку: отвязывает HLS и сбрасывает src, чтобы старый трек не мог заиграть вместо нового. */
  private clearDeck(deck: Deck): void {
    deck.el.pause()
    if (deck.hls) {
      deck.hls.detachMedia()
      deck.hls.destroy()
      deck.hls = null
    }
    if (deck.el.getAttribute('src')) {
      deck.el.removeAttribute('src')
      deck.el.load()
    }
  }

  /** hls.js собирает поток в MSE, поэтому эквалайзер и эффекты работают как обычно. */
  private attach(deck: Deck, stream: StreamSource, seq: number): Promise<void> {
    this.clearDeck(deck)
    const url = mediaSrc(stream.url)
    if (!stream.hls) {
      deck.el.src = url
      return Promise.resolve()
    }
    // Без MSE (iPhone до iOS 17.1) hls.js молча ничего не делает: лучше сказать, чем «играть» тишину.
    if (!Hls.isSupported()) {
      queueMicrotask(() => deck === this.deck && seq === this.loadSeq && this.events.onError('Эта версия системы не умеет играть такой поток.', false))
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        resolve()
      }
      const hls = new Hls({
        enableWorker: false,
        maxBufferLength: 30,
        xhrSetup: (xhr, url) => {
          if (!isMediaUrl(url)) xhr.open('GET', proxied(url), true)
        }
      })
      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        if (seq !== this.loadSeq) {
          done()
          return
        }
        hls.loadSource(url)
        done()
      })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        done()
        if (deck !== this.deck || seq !== this.loadSeq) return
        const network = data.type === Hls.ErrorTypes.NETWORK_ERROR
        this.events.onError(network ? 'Поток прервался.' : 'Не удалось воспроизвести поток.', network)
      })
      deck.hls = hls
      hls.attachMedia(deck.el)
    })
  }

  private get deck(): Deck {
    return this.decks[this.active]
  }

  get position(): number {
    return this.deck.el.currentTime
  }

  get duration(): number {
    const d = this.deck.el.duration
    return Number.isFinite(d) ? d : 0
  }

  get paused(): boolean {
    return this.deck.el.paused
  }

  private rate(el: HTMLAudioElement): void {
    el.playbackRate = this.speed
  }

  async load(stream: StreamSource, opts: { autoplay: boolean; startAt?: number }): Promise<void> {
    const seq = ++this.loadSeq
    this.nearEndFired = false
    window.clearTimeout(this.fadeTimer)
    const { el, gain } = this.deck
    const other = this.decks[1 - this.active]
    this.clearDeck(other)
    other.gain.gain.cancelScheduledValues(this.ctx.currentTime)
    other.gain.gain.value = 0
    this.fading = false

    gain.gain.cancelScheduledValues(this.ctx.currentTime)
    gain.gain.value = 1
    await this.attach(this.deck, stream, seq)
    if (seq !== this.loadSeq) return
    this.rate(el)
    if (opts.startAt) {
      let failed = false
      if (el.readyState < HTMLMediaElement.HAVE_METADATA) {
        failed = await new Promise<boolean>((resolve) => {
          const done = (isErr: boolean) => {
            el.removeEventListener('loadedmetadata', onMeta)
            el.removeEventListener('error', onErr)
            resolve(isErr)
          }
          const onMeta = () => done(false)
          const onErr = () => done(true)
          el.addEventListener('loadedmetadata', onMeta)
          el.addEventListener('error', onErr)
        })
      }
      if (seq !== this.loadSeq || failed) return
      el.currentTime = opts.startAt
    }
    if (opts.autoplay && seq === this.loadSeq) await this.play()
  }

  /** Плавный переход на следующий трек. Промис завершается, когда новая дека уже играет. */
  async crossfadeTo(stream: StreamSource): Promise<void> {
    const seq = ++this.loadSeq
    window.clearTimeout(this.fadeTimer)
    window.clearTimeout(this.idleSuspendTimer)
    if (this.ctx.state === 'suspended') await this.ctx.resume()
    const from = this.deck
    const to = this.decks[1 - this.active]
    const now = this.ctx.currentTime
    const remaining = Number.isFinite(from.el.duration)
      ? Math.max(1, (from.el.duration - from.el.currentTime) / Math.max(0.5, this.speed))
      : this.crossfadeSec
    const span = Math.min(this.crossfadeSec, remaining)

    await this.attach(to, stream, seq)
    if (seq !== this.loadSeq) return
    this.rate(to.el)
    to.gain.gain.cancelScheduledValues(now)
    to.gain.gain.value = 0
    this.fading = true
    this.nearEndFired = false
    try {
      await to.el.play()
    } catch (e) {
      this.fading = false
      throw e
    }
    if (seq !== this.loadSeq) {
      this.clearDeck(to)
      this.fading = false
      return
    }

    to.gain.gain.setValueAtTime(0, this.ctx.currentTime)
    to.gain.gain.linearRampToValueAtTime(1, this.ctx.currentTime + span)
    from.gain.gain.setValueAtTime(from.gain.gain.value, this.ctx.currentTime)
    from.gain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + span)
    this.active = 1 - this.active

    this.fadeTimer = window.setTimeout(() => {
      if (seq !== this.loadSeq) return
      this.clearDeck(from)
      this.fading = false
    }, span * 1000 + 100)
  }

  async play(): Promise<void> {
    window.clearTimeout(this.idleSuspendTimer)
    if (this.ctx.state === 'suspended') await this.ctx.resume()
    await this.deck.el.play()
  }

  pause(): void {
    window.clearTimeout(this.fadeTimer)
    this.fading = false
    for (const d of this.decks) d.el.pause()
    this.scheduleIdleSuspend()
  }

  stop(): void {
    this.loadSeq++
    window.clearTimeout(this.fadeTimer)
    this.fading = false
    for (const d of this.decks) this.clearDeck(d)
    this.events.onTime(0, 0)
    this.scheduleIdleSuspend()
  }

  seek(seconds: number): void {
    this.nearEndFired = false
    this.deck.el.currentTime = seconds
  }

  setVolume(volume: number, muted: boolean): void {
    const target = muted ? 0 : volume * volume
    this.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.015)
  }

  setEq(enabled: boolean, gains: number[]): void {
    this.eq.forEach((filter, i) => {
      filter.gain.setTargetAtTime(enabled ? (gains[i] ?? 0) : 0, this.ctx.currentTime, 0.02)
    })
  }

  setSpeed(speed: number, preservePitch: boolean): void {
    this.speed = speed
    for (const { el } of this.decks) {
      el.playbackRate = speed
      el.preservesPitch = preservePitch
    }
  }

  setReverb(amount: number): void {
    window.clearTimeout(this.reverbUnlink)
    if (amount > 0 && !this.reverbLinked) {
      this.eqTail.connect(this.reverb)
      this.reverbLinked = true
    }
    this.wet.gain.setTargetAtTime(amount * 0.75, this.ctx.currentTime, 0.05)
    this.dry.gain.setTargetAtTime(1 - amount * 0.25, this.ctx.currentTime, 0.05)
    if (amount <= 0 && this.reverbLinked) {
      // Отключаем после того, как хвост и громкость отзвучат, иначе будет щелчок.
      this.reverbUnlink = window.setTimeout(() => {
        this.eqTail.disconnect(this.reverb)
        this.reverbLinked = false
      }, 3000)
    }
  }

  setSpatial(on: boolean): void {
    this.lfoDepth.gain.setTargetAtTime(on ? 0.85 : 0, this.ctx.currentTime, 0.2)
  }

  /** Эффект «музыка из соседней комнаты / приглушённый верх» (0..1). */
  setMuffle(amount: number): void {
    const a = Math.max(0, Math.min(1, amount))
    const freq = a <= 0.01 ? 20000 : 18000 * Math.pow(420 / 18000, a)
    this.muffle.frequency.setTargetAtTime(freq, this.ctx.currentTime, 0.08)
    this.muffle.Q.setTargetAtTime(0.7 + a * 0.9, this.ctx.currentTime, 0.08)
  }

  /** Плавное затухание громкости перед выключением по таймеру сна (0..1). */
  setSleepGain(factor: number): void {
    const f = Math.max(0, Math.min(1, factor))
    this.sleepGain.gain.setTargetAtTime(f, this.ctx.currentTime, 0.15)
  }

  /** Вызывается при любой смене настроек, поэтому граф пересобирается, только когда значение правда изменилось. */
  setNormalize(on: boolean): void {
    if (this.normalized === on) return
    this.normalized = on
    this.panner.disconnect()
    this.panner.connect(on ? this.compressor : this.output)
  }

  setCrossfade(seconds: number): void {
    this.crossfadeSec = seconds
  }

  async setOutput(deviceId: string): Promise<void> {
    const ctx = this.ctx as AudioContext & { setSinkId(id: string): Promise<void> }
    await ctx.setSinkId(deviceId === 'default' ? '' : deviceId)
  }
}
