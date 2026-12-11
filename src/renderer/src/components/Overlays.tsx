import {
  Check,
  CircleAlert,
  ExternalLink,
  FileText,
  FolderOpen,
  Heart,
  ThumbsDown,
  Mic2,
  Pin,
  PinOff,
  Link2,
  ListEnd,
  ListPlus,
  ListStart,
  Play,
  Plus,
  Send,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { splitArtists } from '../../../shared/recommend'
import { EQ_BANDS, EQ_PRESETS, type ImportProgress, type ImportResult, type Track } from '../../../shared/types'
import { lightBackdrop } from '../lib/color'
import { tracksLabel } from '../lib/format'
import { currentKind } from '../lib/theme'
import { useExit, usePresence } from '../lib/transitions'
import { CardAvatar } from '../pages/Friends'
import { publicTrack } from '../../../../server/protocol'
import { PINNED_MAX } from '../../../shared/friends'
import { cardName, useFriends } from '../store/friends'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useSettings } from '../store/settings'
import { toast, useUi } from '../store/ui'
import { MOBILE } from '../lib/platform'
import { Cover, IconButton, Mosaic, Slider, Toggle } from './ui'

const MENU_ARTISTS = 3

export function Toasts() {
  const toasts = useUi((s) => s.toasts)
  const dismiss = useUi((s) => s.dismissToast)
  if (!toasts.length) return null
  return createPortal(
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind === 'error' ? 'toast-error' : ''}`}>
          {t.kind === 'error' ? <CircleAlert size={16} /> : <Check size={16} />}
          <span>{t.text}</span>
          <IconButton label="Закрыть" size="sm" onClick={() => dismiss(t.id)}>
            <X size={14} />
          </IconButton>
        </div>
      ))}
    </div>,
    document.body
  )
}

function useEscape(onClose: () => void, active = true) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!active) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current()
    }
    const onBack = (e: Event) => {
      e.preventDefault()
      e.stopImmediatePropagation()
      close.current()
    }
    window.addEventListener('keydown', handler)
    window.addEventListener('nocta-back', onBack, true)
    return () => {
      window.removeEventListener('keydown', handler)
      window.removeEventListener('nocta-back', onBack, true)
    }
  }, [active])
}

export function TrackContextMenu() {
  const menu = useUi((s) => s.menu)
  const openMenu = useUi((s) => s.openMenu)
  const openPicker = useUi((s) => s.openPicker)
  const navigate = useUi((s) => s.navigate)
  const hasFriends = useFriends((s) => s.friends.length > 0)
  const liked = useLibrary((s) => Boolean(menu) && s.liked.some((t) => t.id === menu!.track.id))
  const toggleLike = useLibrary((s) => s.toggleLike)
  const disliked = useLibrary((s) => Boolean(menu) && s.disliked.some((t) => t.id === menu!.track.id))
  const pinned = useFriends((s) => s.profile?.pinned) ?? NO_PINNED
  const friendsOn = useFriends((s) => s.enabled)
  const removeFromPlaylist = useLibrary((s) => s.removeFromPlaylist)
  const box = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: 0, top: 0 })
  const close = () => openMenu(null)
  useEscape(close, Boolean(menu))

  useLayoutEffect(() => {
    if (!menu || !box.current) return
    const { width, height } = box.current.getBoundingClientRect()
    setPosition({
      left: Math.max(12, Math.min(menu.x, window.innerWidth - width - 12)),
      top: Math.max(12, Math.min(menu.y, window.innerHeight - height - 12))
    })
  }, [menu])

  if (!menu) return null
  const { track, playlistId } = menu
  const player = usePlayer.getState()
  const isPinned = pinned.some((t) => t.id === track.id)
  const item = (icon: ReactNode, label: string, action: () => void) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        action()
        close()
      }}
    >
      {icon}
      {label}
    </button>
  )
  return (
    <div className="menu-backdrop" onClick={close} onContextMenu={(e) => (e.preventDefault(), close())}>
      <div
        ref={box}
        className="menu"
        role="menu"
        aria-label={track.title}
        style={position}
        onClick={(e) => e.stopPropagation()}
      >
        {item(<Play size={15} />, 'Играть', () => player.playTracks([track]))}
        {item(<ListStart size={15} />, 'Играть следующим', () => player.playNext([track]))}
        {item(<ListEnd size={15} />, 'Добавить в очередь', () => player.addToQueue([track]))}
        <hr />
        {item(<ListPlus size={15} />, 'Добавить в плейлист', () => openPicker([track]))}
        {hasFriends && item(<Send size={15} />, 'Отправить другу', () => useUi.getState().openShare(track))}
        {item(<Heart size={15} />, liked ? 'Убрать из любимых' : 'В любимые', () => toggleLike(track))}
        {item(<ThumbsDown size={15} />, disliked ? 'Убрать «Не нравится»' : 'Не нравится', () => player.dislike(track))}
        {friendsOn && item(isPinned ? <PinOff size={15} /> : <Pin size={15} />, isPinned ? 'Убрать из профиля' : 'Закрепить в профиле', () => togglePin(track))}
        {splitArtists(track.artist)
          .slice(0, MENU_ARTISTS)
          .map((name) => (
            <Fragment key={name}>{item(<Mic2 size={15} />, name, () => navigate({ name: 'artist', artist: name }))}</Fragment>
          ))}
        {(track.link || track.filePath) && <hr />}
        {track.link && item(<ExternalLink size={15} />, 'Открыть в источнике', () => window.nocta.openExternal(track.link!))}
        {track.filePath && item(<FolderOpen size={15} />, 'Показать в папке', () => window.nocta.showInFolder(track.filePath!))}
        {playlistId && (
          <>
            <hr />
            {item(<Trash2 size={15} />, 'Убрать из плейлиста', () => removeFromPlaylist(playlistId, track.id))}
          </>
        )}
      </div>
    </div>
  )
}

export function Modal({
  title,
  onClose,
  children,
  wide
}: {
  title: string
  onClose(): void
  children: ReactNode
  wide?: boolean
}) {
  // Крестик, Esc и щелчок мимо закрывают плавно. Действия внутри окна закрывают его сами, сразу.
  const [closing, exit] = useExit()
  const close = () => exit(onClose)
  useEscape(close)
  return (
    <div className={`modal-backdrop ${closing ? 'is-closing' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <IconButton label="Закрыть" size="sm" onClick={close}>
            <X size={16} />
          </IconButton>
        </header>
        {children}
      </div>
    </div>
  )
}

/** Пересылка трека другу: он придёт карточкой в переписку и сыграет у друга по кнопке. */
export function SharePicker() {
  const track = useUi((s) => s.share)
  const openShare = useUi((s) => s.openShare)
  const friends = useFriends((s) => s.friends)
  if (!track) return null
  const close = () => openShare(null)
  return (
    <Modal title="Отправить другу" onClose={close}>
      <p className="muted share-track">
        {track.artist ? `${track.artist} — ` : ''}
        {track.title}
      </p>
      <div className="picker-list">
        {friends.map((f) => (
          <button
            key={f.pubkey}
            type="button"
            className="picker-item"
            onClick={() => {
              const name = cardName(f.card, f.pubkey)
              close()
              window.nocta
                .friendsSendChat(f.pubkey, undefined, track)
                .then(() => toast(`Отправлено: ${name}`))
                .catch((e: Error) => toast(e.message, 'error'))
            }}
          >
            <CardAvatar card={f.card} pubkey={f.pubkey} size={40} online={f.online} />
            <span>
              <strong>{cardName(f.card, f.pubkey)}</strong>
              <small>{f.online ? 'В сети' : 'Получит, когда откроет Nocta'}</small>
            </span>
          </button>
        ))}
      </div>
    </Modal>
  )
}

export function PlaylistPicker() {
  const picker = useUi((s) => s.picker)
  const openPicker = useUi((s) => s.openPicker)
  const playlists = useLibrary((s) => s.playlists)
  const addToPlaylist = useLibrary((s) => s.addToPlaylist)
  const createPlaylist = useLibrary((s) => s.createPlaylist)
  const [name, setName] = useState('')
  if (!picker) return null
  const close = () => {
    setName('')
    openPicker(null)
  }
  const create = () => {
    const title = name.trim()
    if (!title) return
    createPlaylist(title, picker)
    toast(`Создан плейлист «${title}»`)
    close()
  }
  return (
    <Modal title="Добавить в плейлист" onClose={close}>
      <form
        className="input-row"
        onSubmit={(e) => {
          e.preventDefault()
          create()
        }}
      >
        <input
          autoFocus
          value={name}
          placeholder="Новый плейлист"
          aria-label="Название нового плейлиста"
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="btn" disabled={!name.trim()}>
          <Plus size={15} />
          Создать
        </button>
      </form>
      <div className="picker-list">
        {playlists.map((p) => (
          <button
            key={p.id}
            type="button"
            className="picker-item"
            onClick={() => {
              const added = addToPlaylist(p.id, picker)
              toast(added ? `Добавлено в «${p.name}»` : `Уже есть в «${p.name}»`)
              close()
            }}
          >
            <Mosaic main={p.cover} covers={p.tracks.map((t) => t.cover)} />
            <span>
              <strong>{p.name}</strong>
              <small>{tracksLabel(p.tracks.length)}</small>
            </span>
          </button>
        ))}
        {!playlists.length && <p className="muted">Плейлистов пока нет. Создайте первый.</p>}
      </div>
    </Modal>
  )
}

type ImportTab = 'link' | 'file' | 'text'

const LINK_SOURCES = [
  ['Яндекс Музыка', 'плейлисты, альбомы и треки'],
  ['YouTube Music', 'плейлисты, альбомы и треки (и ссылки youtu.be)'],
  ['Spotify', 'публичные плейлисты до 100 треков, альбомы, треки'],
  ['Закрытый Spotify', 'выделите трек в приложении Spotify, нажмите Ctrl+A и Ctrl+C и вставьте сюда'],
  ['SoundCloud', 'плейлисты, профили, лайки, треки'],
  ['Deezer', 'плейлисты и альбомы'],
  ['Audius', 'плейлисты, альбомы и треки'],
  ['Apple Music', 'альбомы и песни']
]

const FILE_SOURCES = [
  ['Spotify', 'большие плейлисты: CSV из Exportify или Playlist1.json'],
  ['Apple Music', 'Library.xml'],
  ['Другие сервисы', 'CSV из TuneMyMusic и подобных'],
  ['Плееры', 'M3U, M3U8, PLS, XSPF'],
  ['Аудиофайлы', 'MP3, FLAC, M4A, OGG, WAV']
]

/** Вставленные треки читаются по одному, на большом плейлисте это минуты: показываем счётчик. */
export function useImportLabel(): string {
  const [progress, setProgress] = useState<ImportProgress | null>(null)
  useEffect(() => window.nocta.onImportProgress(setProgress), [])
  return progress && progress.done < progress.total ? `Загрузка ${progress.done} из ${progress.total}…` : 'Загрузка…'
}

export function ImportDialog() {
  const busyLabel = useImportLabel()
  const open = useUi((s) => s.importOpen)
  const setOpen = useUi((s) => s.setImportOpen)
  const navigate = useUi((s) => s.navigate)
  const addImported = useLibrary((s) => s.addImported)
  const [tab, setTab] = useState<ImportTab>('link')
  const [url, setUrl] = useState('')
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dragOver, setDragOver] = useState(false)

  if (!open) return null

  const close = () => {
    setOpen(false)
    setError('')
    setUrl('')
    setText('')
    setName('')
  }

  const run = async (task: () => Promise<ImportResult>) => {
    setBusy(true)
    setError('')
    try {
      const { playlists } = await task()
      const usable = playlists.filter((p) => p.tracks.length)
      if (!usable.length) {
        if (playlists.length) setError('В источнике не нашлось ни одного трека.')
        return
      }
      const created = addImported(usable)
      const total = created.reduce((n, p) => n + p.tracks.length, 0)
      const warnings = usable.flatMap((p) => p.warning ?? [])
      toast(`Импортировано: ${tracksLabel(total)}`)
      warnings.forEach((w) => toast(w))
      close()
      navigate(created.length === 1 ? { name: 'playlist', id: created[0].id } : { name: 'library' })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const paths = [...e.dataTransfer.files].map((f) => window.nocta.pathForFile(f)).filter(Boolean)
    if (paths.length) void run(() => window.nocta.importFiles(paths))
  }

  const tabs: [ImportTab, string, ReactNode][] = [
    ['link', 'Ссылка', <Link2 size={15} key="l" />],
    ['file', 'Файл', <Upload size={15} key="f" />],
    ['text', 'Текст', <FileText size={15} key="t" />]
  ]

  return (
    <Modal title="Импорт плейлиста" onClose={close} wide>
      <div className="tabs" role="tablist">
        {tabs.map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'is-active' : ''}
            onClick={() => {
              setTab(id)
              setError('')
            }}
          >
            {icon}
            {label}
          </button>
        ))}
      </div>

      {tab === 'link' && (
        <form
          className="import-pane"
          onSubmit={(e) => {
            e.preventDefault()
            if (url.trim()) void run(() => window.nocta.importUrl(url))
          }}
        >
          <div className="input-row">
            <input
              autoFocus
              value={url}
              placeholder="https://open.spotify.com/playlist/…"
              aria-label="Ссылка на плейлист"
              onChange={(e) => setUrl(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" disabled={busy || !url.trim()}>
              {busy ? busyLabel : 'Импортировать'}
            </button>
          </div>
          <dl className="import-sources">
            {LINK_SOURCES.map(([n, d]) => (
              <div key={n}>
                <dt>{n}</dt>
                <dd>{d}</dd>
              </div>
            ))}
          </dl>
        </form>
      )}

      {tab === 'file' && (
        <div className="import-pane">
          <button
            type="button"
            className={`dropzone ${dragOver ? 'is-over' : ''}`}
            disabled={busy}
            onClick={() => void run(() => window.nocta.importFiles())}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
          >
            <Upload size={22} />
            <strong>{busy ? 'Читаем файлы…' : MOBILE ? 'Нажмите, чтобы выбрать файлы' : 'Перетащите файлы или нажмите для выбора'}</strong>
          </button>
          <dl className="import-sources">
            {FILE_SOURCES.map(([n, d]) => (
              <div key={n}>
                <dt>{n}</dt>
                <dd>{d}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {tab === 'text' && (
        <form
          className="import-pane"
          onSubmit={(e) => {
            e.preventDefault()
            if (text.trim()) void run(() => window.nocta.importText(text, name))
          }}
        >
          <input
            value={name}
            placeholder="Название плейлиста"
            aria-label="Название плейлиста"
            onChange={(e) => setName(e.target.value)}
          />
          <textarea
            value={text}
            rows={8}
            placeholder={
              'Исполнитель - Название\nКино - Группа крови\nMetallica - One\n\nИли вставьте треки, скопированные в приложении Spotify'
            }
            aria-label="Список треков"
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={busy || !text.trim()}>
            {busy ? busyLabel : 'Создать плейлист'}
          </button>
        </form>
      )}

      {error && (
        <p className="form-error" role="alert">
          <CircleAlert size={15} />
          {error}
        </p>
      )}
    </Modal>
  )
}

export function ConfirmDialog() {
  const confirm = useUi((s) => s.confirm)
  const askConfirm = useUi((s) => s.askConfirm)
  if (!confirm) return null
  const close = () => askConfirm(null)
  return (
    <Modal title={confirm.title} onClose={close}>
      <p className="muted">{confirm.text}</p>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={close}>
          {confirm.cancel ?? 'Отмена'}
        </button>
        <button
          type="button"
          className={`btn ${confirm.tone === 'primary' ? 'btn-primary' : 'btn-danger'}`}
          onClick={() => {
            confirm.onConfirm()
            close()
          }}
        >
          {confirm.action}
        </button>
      </div>
    </Modal>
  )
}

function bandLabel(freq: number): string {
  return freq >= 1000 ? `${freq / 1000}к` : String(freq)
}

export function EqPanel() {
  const open = useUi((s) => s.eqOpen)
  const setOpen = useUi((s) => s.setEqOpen)
  const settings = useSettings((s) => s.settings)
  const update = useSettings((s) => s.update)
  const close = () => setOpen(false)
  useEscape(close, open)
  const { mounted, closing } = usePresence(open)
  if (!mounted) return null

  const setBand = (i: number, value: number) => {
    const eqGains = [...settings.eqGains]
    eqGains[i] = value
    update({ eqGains, eqPreset: '', eqEnabled: true })
  }

  return (
    <aside className={`drawer ${closing ? 'is-closing' : ''}`} aria-label="Звук">
      <header>
        <h2>Звук</h2>
        <IconButton label="Закрыть" size="sm" onClick={close}>
          <X size={16} />
        </IconButton>
      </header>

      <div className="setting-line">
        <span>Эквалайзер</span>
        <Toggle label="Эквалайзер" checked={settings.eqEnabled} onChange={(eqEnabled) => update({ eqEnabled })} />
      </div>
      <div className="preset-list">
        {Object.entries(EQ_PRESETS).map(([name, gains]) => (
          <button
            key={name}
            type="button"
            className={settings.eqPreset === name ? 'is-active' : ''}
            onClick={() => update({ eqPreset: name, eqGains: gains, eqEnabled: true })}
          >
            {name}
          </button>
        ))}
      </div>
      <div className={`eq-bands ${settings.eqEnabled ? '' : 'is-off'}`}>
        {EQ_BANDS.map((freq, i) => (
          <label key={freq}>
            <Slider
              className="slider-vertical"
              label={`Полоса ${bandLabel(freq)} Гц`}
              value={settings.eqGains[i]}
              min={-12}
              max={12}
              step={0.5}
              onChange={(v) => setBand(i, v)}
            />
            <span>{bandLabel(freq)}</span>
          </label>
        ))}
      </div>

      <div className="setting-stack">
        <span>Скорость</span>
        <strong>{settings.speed.toFixed(2)}×</strong>
      </div>
      <Slider label="Скорость" value={settings.speed} min={0.5} max={2} step={0.05} onChange={(speed) => update({ speed })} />

      <div className="setting-stack">
        <span>Реверберация</span>
        <strong>{Math.round(settings.reverb * 100)}%</strong>
      </div>
      <Slider label="Реверберация" value={settings.reverb} onChange={(reverb) => update({ reverb })} />

      <div className="setting-line">
        <span>
          8D-звук
          <small>Звук кружит вокруг головы, лучше в наушниках</small>
        </span>
        <Toggle label="8D-звук" checked={settings.spatial8d} onChange={(spatial8d) => update({ spatial8d })} />
      </div>
      <div className="setting-line">
        <span>
          Выравнивание громкости
          <small>Сглаживает разницу между треками</small>
        </span>
        <Toggle label="Выравнивание громкости" checked={settings.normalize} onChange={(normalize) => update({ normalize })} />
      </div>
    </aside>
  )
}

interface AmbientArt {
  from: string
  src: string
  /** Светлый вариант не получился: показывается сама обложка, приглушённо. */
  raw?: boolean
}

export function Ambient() {
  const cover = usePlayer((s) => s.queue[s.index]?.cover)
  const enabled = useSettings((s) => s.settings.ambient)
  // Смена темы и цветов своей темы меняет вид фона: светлый или тёмный.
  useSettings((s) => s.settings.theme)
  useSettings((s) => s.settings.customTheme)
  const isPlayer = useUi((s) => s.route.name === 'player')
  const light = currentKind() === 'light'
  const [art, setArt] = useState<AmbientArt | null>(null)

  useEffect(() => {
    if (!light || !enabled || !cover) return
    let alive = true
    lightBackdrop(cover)
      .then((src) => alive && setArt({ from: cover, src }))
      .catch(() => alive && setArt({ from: cover, src: cover, raw: true }))
    return () => {
      alive = false
    }
  }, [light, enabled, cover])

  if (!enabled || !cover) return null
  // Пока светлая картинка нового трека считается, остаётся прежняя: без вспышки пустого фона.
  const shown: AmbientArt | null = light ? art : { from: cover, src: cover, raw: true }
  if (!shown) return null
  return (
    <div className={`ambient ${isPlayer ? 'is-strong' : ''} ${shown.raw ? '' : 'is-pastel'}`} aria-hidden="true">
      <Cover key={shown.src} src={shown.src} />
    </div>
  )
}

const NO_PINNED: never[] = []

/** Закреплённые треки в профиле: до PINNED_MAX, новый встаёт первым. */
function togglePin(track: Track): void {
  const { profile, updateProfile } = useFriends.getState()
  const pinned = profile?.pinned ?? []
  const has = pinned.some((t) => t.id === track.id)
  if (!has && pinned.length >= PINNED_MAX) return toast(`В профиле до ${PINNED_MAX} треков. Уберите один в профиле.`, 'error')
  const shared = publicTrack(track)
  if (!has && !shared) return toast('Этот трек нельзя показать друзьям.', 'error')
  updateProfile({ pinned: has ? pinned.filter((t) => t.id !== track.id) : [shared!, ...pinned] })
    .then(() => toast(has ? 'Убрано из профиля' : 'Закреплено в профиле'))
    .catch((e: Error) => toast(e.message, 'error'))
}
