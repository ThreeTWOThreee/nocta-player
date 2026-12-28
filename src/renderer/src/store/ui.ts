import { create } from 'zustand'
import type { SourceId, Track } from '../../../shared/types'
import { animateChange } from '../lib/transitions'

export type Route =
  | { name: 'home' }
  | { name: 'player' }
  | { name: 'search' }
  /** Подбор очереди под настроение. */
  | { name: 'library' }
  | { name: 'playlist'; id: string }
  | { name: 'artist'; artist: string; source?: SourceId; id?: string }
  | { name: 'following' }
  | { name: 'liked' }
  /** Альбом или чужой плейлист: треки читаются по ссылке и в медиатеку не попадают, пока их не сохранят. */
  | { name: 'collection'; url: string; title?: string }
  | { name: 'friends' }
  | { name: 'friend'; pubkey: string }
  | { name: 'chat'; pubkey: string }
  /** Плейлист друга: треки приходят от него по запросу. */
  | { name: 'friend-playlist'; pubkey: string; pid: string; title: string }
  | { name: 'profile' }
  /** Комната совместного прослушивания. */
  | { name: 'room' }
  | { name: 'settings' }

export interface Toast {
  id: number
  text: string
  kind: 'info' | 'error'
}

export interface TrackMenu {
  x: number
  y: number
  track: Track
  playlistId?: string
}

interface ConfirmRequest {
  title: string
  text: string
  action: string
  /** Подпись второй кнопки, по умолчанию «Отмена». */
  cancel?: string
  /** primary для безопасного действия: красная кнопка только для удаления и замены. */
  tone?: 'danger' | 'primary'
  onConfirm(): void
}

export interface PlaylistMenuState {
  x: number
  y: number
  playlistId: string
}

interface UiState {
  route: Route
  history: Route[]
  toasts: Toast[]
  menu: TrackMenu | null
  playlistMenu: PlaylistMenuState | null
  picker: Track[] | null
  /** Трек, который пересылают другу в переписку. */
  share: Track | null
  importOpen: boolean
  eqOpen: boolean
  confirm: ConfirmRequest | null
  searchQuery: string
  /** Окно свёрнуто или в трее: страница не рисуется, память отдаётся. */
  asleep: boolean

  navigate(route: Route): void
  back(): void
  toast(text: string, kind?: Toast['kind']): void
  dismissToast(id: number): void
  openMenu(menu: TrackMenu | null): void
  openPlaylistMenu(menu: PlaylistMenuState | null): void
  openPicker(tracks: Track[] | null): void
  openShare(track: Track | null): void
  setImportOpen(open: boolean): void
  setEqOpen(open: boolean): void
  askConfirm(request: ConfirmRequest | null): void
  setSearchQuery(query: string): void
}

let toastId = 0

/**
 * Прокрутка страниц в истории, параллельно history: «Назад» возвращает на то же место. Блок .content общий
 * для всех страниц, поэтому без сброса новая страница открывалась прокрученной, как предыдущая.
 */
const scrolls: number[] = []
const HISTORY_MAX = 31

function scrollContent(top: number): void {
  const apply = () => {
    const el = document.querySelector<HTMLElement>('.content')
    if (el) el.scrollTop = top
  }
  apply()
  // Без анимации перехода React дорисует новую страницу чуть позже: ещё раз в следующем кадре.
  requestAnimationFrame(apply)
}

export const useUi = create<UiState>((set, get) => ({
  route: { name: 'home' },
  history: [],
  toasts: [],
  menu: null,
  playlistMenu: null,
  picker: null,
  share: null,
  importOpen: false,
  eqOpen: false,
  confirm: null,
  searchQuery: '',
  asleep: false,

  navigate(route) {
    const current = get().route
    if (JSON.stringify(current) === JSON.stringify(route)) return
    animateChange(() => {
      const previous = get().route
      if (JSON.stringify(previous) === JSON.stringify(route)) return
      scrolls.push(document.querySelector<HTMLElement>('.content')?.scrollTop ?? 0)
      scrolls.splice(0, Math.max(0, scrolls.length - HISTORY_MAX))
      set({ route, history: [...get().history.slice(-(HISTORY_MAX - 1)), previous], menu: null })
      scrollContent(0)
    }, route.name === 'player' ? 'player-open' : current.name === 'player' ? 'player-close' : 'page-forward', [current, route])
  },
  back() {
    const { history, route } = get()
    if (!history.length) return
    animateChange(() => {
      const stack = [...get().history]
      const previous = stack.pop()
      if (!previous) return
      set({ route: previous, history: stack })
      scrollContent(scrolls.pop() ?? 0)
    }, route.name === 'player' ? 'player-close' : history.at(-1)?.name === 'player' ? 'player-open' : 'page-back', [route, history[history.length - 1]])
  },
  toast(text, kind = 'info') {
    // Одна ошибка из нескольких запросов подряд: одно уведомление, а не стопка одинаковых поверх страницы.
    if (get().toasts.some((t) => t.text === text)) return
    const id = ++toastId
    set({ toasts: [...get().toasts.slice(-3), { id, text, kind }] })
    window.setTimeout(() => get().dismissToast(id), kind === 'error' ? 8000 : 3500)
  },
  dismissToast(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) })
  },
  openMenu: (menu) => set({ menu, playlistMenu: null }),
  openPlaylistMenu: (playlistMenu) => set({ playlistMenu, menu: null }),
  openPicker: (picker) => set({ picker, menu: null }),
  openShare: (share) => set({ share, menu: null }),
  setImportOpen: (importOpen) => set({ importOpen }),
  setEqOpen: (eqOpen) => set({ eqOpen }),
  askConfirm: (confirm) => set({ confirm }),
  setSearchQuery: (searchQuery) => set({ searchQuery })
}))

export const toast = (text: string, kind?: Toast['kind']) => useUi.getState().toast(text, kind)
