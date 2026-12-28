import { Check, FileImage, Film, Link2, RotateCcw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { canAnimate } from '../lib/transitions'
import { useSettings } from '../store/settings'
import { useWallpaper } from '../store/wallpaper'
import { IconButton, Slider } from './ui'

export function Wallpaper() {
  const current = useWallpaper(s => s.current)
  const opacity = useSettings(s => s.settings.wallpaperOpacity)
  const motion = useSettings(s => s.settings.motion)
  const video = useRef<HTMLVideoElement>(null)
  const image = useRef<HTMLImageElement>(null)

  useEffect(() => {
    const element = video.current ?? image.current
    if (!current || !element) return
    const { source } = current
    const url = typeof source === 'string' ? source : URL.createObjectURL(source)
    element.onerror = () => {
      if (current === useWallpaper.getState().current) {
        useWallpaper.setState({ unavailable: true, error: 'Фон недоступен. Выберите другой файл или ссылку.' })
      }
    }
    element.src = url
    return () => {
      element.onerror = null
      element.removeAttribute('src')
      if (element instanceof HTMLVideoElement) element.load()
      if (typeof source !== 'string') URL.revokeObjectURL(url)
    }
  }, [current])

  useEffect(() => {
    const player = video.current
    if (!player) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => {
      if (document.hidden || reduced.matches || !canAnimate()) player.pause()
      else void player.play().catch(() => {}) // Энергосбережение может разрешить только первый кадр.
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    reduced.addEventListener('change', sync)
    return () => {
      document.removeEventListener('visibilitychange', sync)
      reduced.removeEventListener('change', sync)
    }
  }, [current, motion])

  return (
    <div className="wallpaper" aria-hidden="true">
      {current?.kind === 'video' ? (
        <video ref={video} style={{ opacity: opacity / 100 }} muted loop playsInline preload="auto" disablePictureInPicture />
      ) : (
        <img ref={image} style={{ opacity: opacity / 100 }} alt="" referrerPolicy="no-referrer" />
      )}
    </div>
  )
}

export function WallpaperPicker() {
  const { current, busy, error, change } = useWallpaper()
  const opacity = useSettings(s => s.settings.wallpaperOpacity)
  const file = useRef<HTMLInputElement>(null)
  const [link, setLink] = useState<string | null>(null)
  const isVideo = current?.kind === 'video'
  const title = current ? (isVideo ? 'Видео' : 'Фото') : 'Фото или видео'
  const source = current && typeof current.source === 'string' ? current.source : ''
  return (
    <div className="wallpaper-picker">
      <div className="wallpaper-row">
        <div className="setting-text">
          <span>{title}</span>
          <small role="status">{busy ? 'Загрузка…' : current?.name}</small>
        </div>
        <div className="wallpaper-buttons">
          <input ref={file} type="file" accept="image/*,video/*" hidden aria-label="Файл фона"
            onChange={event => {
              const picked = event.target.files?.[0]
              event.target.value = ''
              if (picked) {
                setLink(null)
                void change(picked)
              }
            }} />
          <button type="button" className="btn" disabled={busy} onClick={() => file.current?.click()}>
            {isVideo ? <Film size={16} /> : <FileImage size={16} />} Файл
          </button>
          <button type="button" className="btn" aria-expanded={link !== null} disabled={busy}
            onClick={() => setLink(link === null ? source : null)}>
            <Link2 size={16} /> Ссылка
          </button>
          {current && (
            <IconButton label="Вернуть фон темы" disabled={busy} onClick={() => { setLink(null); void change(null) }}>
              <RotateCcw size={17} />
            </IconButton>
          )}
        </div>
      </div>
      {link !== null && (
        <form className="wallpaper-link" onSubmit={async event => {
          event.preventDefault()
          if (await change(link.trim())) setLink(null)
        }}>
          <input autoFocus type="url" required aria-label="Прямая ссылка на фон" placeholder="https://…"
            value={link} disabled={busy} onChange={event => setLink(event.target.value)}
            onKeyDown={event => { if (event.key === 'Escape') setLink(null) }} />
          <IconButton type="submit" label="Применить ссылку" disabled={busy || !link.trim()}><Check size={19} /></IconButton>
          <IconButton label="Отменить ввод ссылки" onClick={() => setLink(null)}><X size={18} /></IconButton>
        </form>
      )}
      {error && <small className="wallpaper-error" role="alert">{error}</small>}
      {current && (
        <div className="wallpaper-row">
          <span>Видимость фона</span>
          <Slider label="Видимость фона" min={5} max={65} step={1} value={opacity}
            onChange={wallpaperOpacity => {
              const { settings, replace } = useSettings.getState()
              replace({ ...settings, wallpaperOpacity })
            }}
            onCommit={wallpaperOpacity => useSettings.getState().update({ wallpaperOpacity })} />
          <output>{opacity}%</output>
        </div>
      )}
    </div>
  )
}
