import { Download, Eye, EyeOff, Image, Pencil, Play, RotateCcw, Shuffle, Trash2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type TouchEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Playlist } from '../../../shared/types'
import { tracksLabel } from '../lib/format'
import { MOBILE } from '../lib/platform'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { toast, useUi } from '../store/ui'
import { Mosaic } from './ui'

const LONG_PRESS_MS = 450
const MOVE_CANCEL_PX = 10

/** Карточка плейлиста: клик открывает, ПКМ (компьютер) или долгое нажатие (телефон) открывает настройки плейлиста. */
export function PlaylistCard({ playlist }: { playlist: Playlist }) {
  const navigate = useUi((s) => s.navigate)
  const openPlaylistMenu = useUi((s) => s.openPlaylistMenu)
  const timer = useRef(0)
  const start = useRef<{ x: number; y: number } | null>(null)
  const held = useRef(false)

  const clear = () => {
    window.clearTimeout(timer.current)
    timer.current = 0
    start.current = null
  }

  useEffect(() => clear, [])

  const onTouchStart = (e: TouchEvent<HTMLButtonElement>) => {
    if (e.touches.length !== 1) return
    const t = e.touches[0]
    held.current = false
    start.current = { x: t.clientX, y: t.clientY }
    timer.current = window.setTimeout(() => {
      held.current = true
      if (typeof navigator.vibrate === 'function') navigator.vibrate(14)
      openPlaylistMenu({ x: t.clientX, y: t.clientY, playlistId: playlist.id })
    }, LONG_PRESS_MS)
  }

  const onTouchMove = (e: TouchEvent<HTMLButtonElement>) => {
    if (!start.current || e.touches.length !== 1) return
    const t = e.touches[0]
    if (Math.hypot(t.clientX - start.current.x, t.clientY - start.current.y) > MOVE_CANCEL_PX) clear()
  }

  return (
    <button
      type="button"
      className="playlist-card"
      data-playlist-id={playlist.id}
      onClick={() => {
        if (held.current) {
          held.current = false
          return
        }
        navigate({ name: 'playlist', id: playlist.id })
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        openPlaylistMenu({ x: e.clientX, y: e.clientY, playlistId: playlist.id })
      }}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={clear}
      onTouchCancel={clear}
    >
      <Mosaic main={playlist.cover} covers={playlist.tracks.map((t) => t.cover)} className="card-cover" />
      <strong>{playlist.name}</strong>
      <span>{tracksLabel(playlist.tracks.length)}</span>
    </button>
  )
}

/** Сжимает выбранную обложку плейлиста до 512px JPEG, чтобы не раздувать медиатеку и синхронизацию. */
function readCoverImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Не удалось прочитать картинку'))
    reader.onload = () => {
      const img = new window.Image()
      img.onerror = () => reject(new Error('Неверный формат картинки'))
      img.onload = () => {
        const size = 512
        const canvas = document.createElement('canvas')
        const side = Math.min(img.width, img.height)
        const sx = Math.floor((img.width - side) / 2)
        const sy = Math.floor((img.height - side) / 2)
        canvas.width = Math.min(size, side)
        canvas.height = Math.min(size, side)
        const ctx = canvas.getContext('2d')
        if (!ctx) return reject(new Error('Не удалось обработать картинку'))
        ctx.drawImage(img, sx, sy, side, side, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/jpeg', 0.84))
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}

export function PlaylistContextMenu() {
  const menu = useUi((s) => s.playlistMenu)
  const openPlaylistMenu = useUi((s) => s.openPlaylistMenu)
  const askConfirm = useUi((s) => s.askConfirm)
  const playlist = useLibrary((s) => (menu ? s.playlists.find((p) => p.id === menu.playlistId) : undefined))
  const renamePlaylist = useLibrary((s) => s.renamePlaylist)
  const setPlaylistCover = useLibrary((s) => s.setPlaylistCover)
  const setPlaylistHidden = useLibrary((s) => s.setPlaylistHidden)
  const deletePlaylist = useLibrary((s) => s.deletePlaylist)
  const playTracks = usePlayer((s) => s.playTracks)

  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState('')
  const [pos, setPos] = useState({ left: 0, top: 0 })
  const box = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const close = () => {
    setRenaming(false)
    openPlaylistMenu(null)
  }

  useEffect(() => {
    setRenaming(false)
    if (playlist) setDraft(playlist.name)
  }, [menu?.playlistId])

  useEffect(() => {
    if (!menu) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    const onBack = (e: Event) => {
      e.preventDefault()
      e.stopImmediatePropagation()
      close()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('nocta-back', onBack, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('nocta-back', onBack, true)
    }
  }, [menu])

  useLayoutEffect(() => {
    if (!menu || !box.current || MOBILE) return
    const { width, height } = box.current.getBoundingClientRect()
    const left = Math.min(menu.x, window.innerWidth - width - 12)
    const top = Math.min(menu.y, window.innerHeight - height - 12)
    setPos({ left: Math.max(12, left), top: Math.max(12, top) })
  }, [menu, renaming])

  if (!menu || !playlist) return null

  const saveRename = () => {
    const trimmed = draft.trim()
    if (trimmed && trimmed !== playlist.name) {
      renamePlaylist(playlist.id, trimmed)
      toast('Плейлист переименован')
    }
    close()
  }

  return createPortal(
    <div className={`pl-menu-backdrop ${MOBILE ? 'is-sheet' : ''}`} onMouseDown={close} onContextMenu={(e) => { e.preventDefault(); close() }}>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          try {
            const url = await readCoverImage(file)
            setPlaylistCover(playlist.id, url)
            toast('Обложка плейлиста обновлена')
            close()
          } catch (err) {
            toast((err as Error).message, 'error')
          }
        }}
      />
      <div
        ref={box}
        role="menu"
        aria-label={`Настройки плейлиста «${playlist.name}»`}
        className={`pl-menu ${MOBILE ? 'is-sheet' : ''}`}
        style={MOBILE ? undefined : { left: pos.left, top: pos.top }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pl-menu-head">
          <Mosaic main={playlist.cover} covers={playlist.tracks.map((t) => t.cover)} className="pl-menu-cover" />
          <div className="pl-menu-meta">
            <strong>{playlist.name}</strong>
            <small>{tracksLabel(playlist.tracks.length)}</small>
          </div>
          {MOBILE && (
            <button type="button" className="pl-menu-close" aria-label="Закрыть" onClick={close}>
              <X size={18} />
            </button>
          )}
        </div>

        {renaming ? (
          <form
            className="pl-menu-rename"
            onSubmit={(e) => {
              e.preventDefault()
              saveRename()
            }}
          >
            <input
              autoFocus
              value={draft}
              maxLength={80}
              aria-label="Новое название плейлиста"
              onChange={(e) => setDraft(e.target.value)}
            />
            <div className="pl-menu-rename-btns">
              <button type="button" className="btn" onClick={() => setRenaming(false)}>
                Отмена
              </button>
              <button type="submit" className="btn btn-primary" disabled={!draft.trim()}>
                Сохранить
              </button>
            </div>
          </form>
        ) : (
          <div className="pl-menu-items">
            <button
              type="button"
              role="menuitem"
              disabled={!playlist.tracks.length}
              onClick={() => {
                playTracks(playlist.tracks)
                close()
              }}
            >
              <Play size={15} />
              Играть
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!playlist.tracks.length}
              onClick={() => {
                const { shuffle, toggleShuffle } = usePlayer.getState()
                if (!shuffle) toggleShuffle()
                playTracks(playlist.tracks, Math.floor(Math.random() * playlist.tracks.length))
                close()
              }}
            >
              <Shuffle size={15} />
              Вперемешку
            </button>
            <hr />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setDraft(playlist.name)
                setRenaming(true)
              }}
            >
              <Pencil size={15} />
              Переименовать
            </button>
            <button type="button" role="menuitem" onClick={() => fileInput.current?.click()}>
              <Image size={15} />
              Сменить обложку
            </button>
            {playlist.cover && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setPlaylistCover(playlist.id, undefined)
                  toast('Обложка сброшена к мозаике')
                  close()
                }}
              >
                <RotateCcw size={15} />
                Сбросить обложку
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const nextHidden = !playlist.hiddenFromFriends
                setPlaylistHidden(playlist.id, nextHidden)
                toast(nextHidden ? 'Плейлист скрыт от друзей' : 'Плейлист снова виден друзьям')
                close()
              }}
            >
              {playlist.hiddenFromFriends ? <Eye size={15} /> : <EyeOff size={15} />}
              {playlist.hiddenFromFriends ? 'Показать друзьям' : 'Скрыть от друзей'}
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!playlist.tracks.length}
              onClick={async () => {
                const file = await window.nocta.exportPlaylist(playlist)
                if (file) toast('Плейлист сохранён')
                close()
              }}
            >
              <Download size={15} />
              Экспорт в M3U8
            </button>
            <hr />
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              onClick={() => {
                const id = playlist.id
                const name = playlist.name
                close()
                askConfirm({
                  title: 'Удалить плейлист?',
                  text: `«${name}» будет удалён. Сами треки и файлы останутся.`,
                  action: 'Удалить',
                  onConfirm: () => deletePlaylist(id)
                })
              }}
            >
              <Trash2 size={15} />
              Удалить плейлист
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
