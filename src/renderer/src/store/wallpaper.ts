import { create } from 'zustand'

type Kind = 'image' | 'video'
interface Wallpaper {
  kind: Kind
  source: Blob | string
  name: string
}

// Медиа остаётся на устройстве. В настройках плеера хранится только прозрачность.
function storage(value?: Wallpaper | null): Promise<Wallpaper | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('nocta-wallpaper', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('media')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('media', value === undefined ? 'readonly' : 'readwrite')
      const media = tx.objectStore('media')
      tx.onabort = () => reject(tx.error)
      db.close()
      if (value === undefined) {
        const read = media.get('background')
        tx.oncomplete = () => resolve(read.result)
      } else {
        if (value === null) media.delete('background')
        else media.put(value, 'background')
        tx.oncomplete = () => resolve(value ?? undefined)
      }
    }
  })
}

function probe(src: string, kind: Kind): Promise<boolean> {
  return new Promise((resolve) => {
    const media = kind === 'image' ? new Image() : document.createElement('video')
    const timeout = window.setTimeout(() => finish(false), 15000)
    function finish(ok: boolean) {
      clearTimeout(timeout)
      media.onload = media.onloadeddata = media.onerror = null
      media.removeAttribute('src')
      if (media instanceof HTMLVideoElement) media.load()
      resolve(ok)
    }
    media.onerror = () => finish(false)
    if (media instanceof HTMLVideoElement) {
      media.muted = true
      media.playsInline = true
      media.preload = 'auto'
      media.onloadeddata = () => finish(media.videoWidth > 0)
    } else {
      media.referrerPolicy = 'no-referrer'
      media.onload = () => finish(media.naturalWidth > 0)
    }
    media.src = src
  })
}

async function prepare(input: File | string): Promise<Wallpaper> {
  const remote = typeof input === 'string'
  let name: string
  if (remote) {
    const url = new URL(input)
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error()
    name = url.hostname
  } else {
    name = input.name
  }
  const src = remote ? input : URL.createObjectURL(input)
  try {
    // У прямых ссылок часто нет расширения. Проверяем, что сам плеер декодирует файл.
    const video = remote ? /\.(mp4|webm|mov|m4v|ogv)$/i.test(new URL(src).pathname) : input.type.startsWith('video/')
    const kinds: Kind[] = video ? ['video', 'image'] : ['image', 'video']
    for (const kind of kinds) {
      if (await probe(src, kind)) return { kind, name, source: remote ? input : input.slice(0, input.size, input.type) }
    }
    throw new Error()
  } finally {
    if (!remote) URL.revokeObjectURL(src)
  }
}

interface WallpaperState {
  current?: Wallpaper
  unavailable?: boolean
  busy: boolean
  error?: string
  change(input: File | string | null): Promise<boolean>
}

export const useWallpaper = create<WallpaperState>((set, get) => ({
  busy: true,
  async change(input) {
    if (get().busy) return false
    set({ busy: true, error: undefined })
    let error = typeof input === 'string'
      ? 'Проверьте прямую HTTPS-ссылку на фото или видео.'
      : 'Не удалось открыть файл. Попробуйте другое фото или видео.'
    try {
      const next = input === null ? null : await prepare(input)
      error = 'Не удалось сохранить фон. Проверьте свободное место на устройстве.'
      const current = await storage(next)
      set({ current, busy: false, unavailable: false })
      return true
    } catch {
      set({ busy: false, error })
      return false
    }
  }
}))

void storage().then(
  (current) => useWallpaper.setState({ current, busy: false }),
  () => useWallpaper.setState({ error: 'Не удалось открыть хранилище фона.', busy: false })
)
