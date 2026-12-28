import {
  Disc3,
  Download,
  FolderPlus,
  Heart,
  History,
  ListMusic,
  ListPlus,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Shuffle,
  ThumbsDown,
  Trash2,
  Upload
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ScanProgress, Track } from '../../../shared/types'
import { Cover, EmptyState, IconButton, Mosaic, Section } from '../components/ui'
import { SwellIndex } from '../components/Swell'
import { PlaylistCard } from '../components/PlaylistMenu'
import { CatalogView, KineticTabMarker } from '../components/Kinetic'
import { TrackCard, TrackList, TrackRow } from '../components/Tracks'
import { totalDuration, tracksLabel } from '../lib/format'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useSettings } from '../store/settings'
import { toast, useUi } from '../store/ui'

type Tab = 'playlists' | 'liked' | 'local' | 'history'

const TABS: [Tab, string][] = [
  ['playlists', 'Плейлисты'],
  ['liked', 'Любимое'],
  ['local', 'Мои файлы'],
  ['history', 'История']
]

let lastTab: Tab = 'playlists'

const COVER_LOOKUP_PAUSE_MS = 220
const coverLookups = new Set<string>()

/** Подтягивает обложки импортированных треков по одной, чтобы не упереться в лимиты API. */
function useMissingCovers(playlistId: string) {
  const patchTrack = useLibrary((s) => s.patchTrack)
  useEffect(() => {
    let alive = true
    void (async () => {
      const tracks = useLibrary.getState().playlists.find((p) => p.id === playlistId)?.tracks ?? []
      for (const track of tracks) {
        if (!alive) return
        const imported = track.source === 'external' || track.source === 'spotify'
        if (track.cover || !imported || coverLookups.has(track.id)) continue
        coverLookups.add(track.id)
        const found = await window.nocta.findCover(track).catch(() => null)
        // Применяем и после ухода со страницы: повторного запроса для этого трека уже не будет.
        if (found) patchTrack(track.id, found)
        await new Promise((resolve) => setTimeout(resolve, COVER_LOOKUP_PAUSE_MS))
      }
    })()
    return () => {
      alive = false
    }
  }, [playlistId, patchTrack])
}

export function useRescan() {
  const setLocalTracks = useLibrary((s) => s.setLocalTracks)
  const [progress, setProgress] = useState<ScanProgress>({ phase: 'idle', done: 0, total: 0 })
  useEffect(() => window.nocta.onScanProgress(setProgress), [])
  const rescan = async () => {
    try {
      const tracks = await window.nocta.rescan()
      setLocalTracks(tracks)
      toast(`Найдено файлов: ${tracks.length}`)
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  return { progress, rescan }
}

export function LibraryPage() {
  const kinetic = useSettings((s) => s.settings.uiStyle === 'kinetic')
  const list = useSettings((s) => s.settings.kineticList)
  const [tab, setTabState] = useState<Tab>(lastTab)
  const playlists = useLibrary((s) => s.playlists)
  const liked = useLibrary((s) => s.liked)
  const history = useLibrary((s) => s.history)
  const localTracks = useLibrary((s) => s.localTracks)
  const openPicker = useUi((s) => s.openPicker)
  const setImportOpen = useUi((s) => s.setImportOpen)
  const setTab = (t: Tab) => {
    lastTab = t
    setTabState(t)
  }
  const tracksView = (tracks: Track[]) => kinetic && !list ? (
    <div className="card-grid">
      {tracks.map((track, index) => <TrackCard key={track.id} track={track} index={index} list={tracks} />)}
    </div>
  ) : <TrackList tracks={tracks} />
  const counts: Record<Tab, number> = {
    playlists: playlists.length,
    liked: liked.length,
    local: localTracks.length,
    history: history.length
  }

  return (
    <div className={kinetic && list ? 'page catalog-list' : 'page'}>
      {kinetic && <h1 className="catalog-title">Медиатека</h1>}
      <div className="library-head">
        <div className={kinetic ? 'tabs kinetic-tabs' : 'tabs'} role="tablist">
          {kinetic && <KineticTabMarker active={tab} />}
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'is-active' : ''}
              onClick={() => setTab(id)}
            >
              {label}
              {counts[id] > 0 && <small>{counts[id]}</small>}
            </button>
          ))}
        </div>
        <div className="library-actions">
          {kinetic && tab !== 'local' && <CatalogView />}
          <button type="button" className="btn" onClick={() => openPicker([])}>
            <Plus size={15} />
            Новый плейлист
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setImportOpen(true)}>
            <Upload size={15} />
            Импорт
          </button>
        </div>
      </div>

      {tab === 'playlists' &&
        (playlists.length || liked.length ? (
          <div className="card-grid">
            {liked.length > 0 && <LikedCard />}
            {playlists.map((p) => (
              <PlaylistCard key={p.id} playlist={p} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<ListMusic size={26} />}
            title="Плейлистов пока нет"
            text="Создайте свой или вставьте ссылку на плейлист Spotify, SoundCloud, Deezer и других сервисов"
            action={!kinetic && (
              <button type="button" className="btn btn-primary" onClick={() => setImportOpen(true)}>
                <Upload size={15} />
                Импортировать
              </button>
            )}
          />
        ))}


      {tab === 'liked' &&
        (liked.length ? (
          tracksView(liked)
        ) : (
          <EmptyState icon={<Heart size={26} />} title="Тут будут любимые треки" text="Нажмите на сердце у любого трека" />
        ))}
      {tab === 'liked' && <DislikedSection />}

      {tab === 'local' && <LocalTab />}

      {tab === 'history' &&
        (history.length ? (
          tracksView(history)
        ) : (
          <EmptyState icon={<History size={26} />} title="История пуста" text="Здесь появятся прослушанные треки" />
        ))}
    </div>
  )
}

/** «Не нравится» под любимыми: здесь их видно и можно вернуть, кнопкой или из меню трека. */
function DislikedSection() {
  const disliked = useLibrary((s) => s.disliked)
  const dislike = usePlayer((s) => s.dislike)
  if (!disliked.length) return null
  return (
    <Section
      title={`Не нравится: ${disliked.length}`}
      icon={<ThumbsDown size={18} />}
      hint="Их нет в миксе, на главной, в похожих и у исполнителей. Найти можно поиском, в своих плейлистах они остаются"
    >
      <div className="disliked-list">
        {disliked.map((t) => (
          <div key={t.id} className="disliked-row">
            <Cover src={t.cover} />
            <span>
              <strong>{t.title}</strong>
              <small>{t.artist}</small>
            </span>
            <button type="button" className="btn" onClick={() => dislike(t)}>
              Вернуть
            </button>
          </div>
        ))}
      </div>
    </Section>
  )
}

function LocalTab() {
  const tracks = useLibrary((s) => s.localTracks)
  const folders = useSettings((s) => s.settings.folders)
  const replace = useSettings((s) => s.replace)
  const { progress, rescan } = useRescan()
  const scanning = progress.phase === 'scanning'

  const addFolder = async () => {
    const before = folders.length
    const settings = await window.nocta.addFolder()
    replace(settings)
    if (settings.folders.length > before) await rescan()
  }

  return (
    <>
      <div className="local-bar">
        <span className="muted">
          {scanning
            ? `Сканируем… ${progress.done}${progress.total ? ` из ${progress.total}` : ''}`
            : folders.length
              ? `Папок: ${folders.length}`
              : 'Папки не выбраны'}
        </span>
        <span className="library-actions">
          {folders.length > 0 && (
            <button type="button" className="btn" disabled={scanning} onClick={rescan}>
              <RefreshCw size={15} className={scanning ? 'spin' : ''} />
              Обновить
            </button>
          )}
          <button type="button" className="btn" disabled={scanning} onClick={addFolder}>
            <FolderPlus size={15} />
            Добавить папку
          </button>
        </span>
      </div>
      {tracks.length ? (
        <TrackList tracks={tracks} />
      ) : (
        <EmptyState
          icon={<Disc3 size={26} />}
          title="Файлов пока нет"
          text="Выберите папку с музыкой: MP3, FLAC, M4A, OGG, OPUS и WAV"
        />
      )}
    </>
  )
}

/** Лайки живут как обычный плейлист: их видно среди остальных и можно запустить целиком. */
export function LikedCard() {
  const liked = useLibrary((s) => s.liked)
  const navigate = useUi((s) => s.navigate)
  return (
    <button type="button" className="playlist-card" data-playlist-id="liked" onClick={() => navigate({ name: 'liked' })}>
      <span className="card-cover liked-cover">
        <Heart size={44} fill="currentColor" strokeWidth={0} aria-hidden="true" />
      </span>
      <strong>Любимые треки</strong>
      <span>{tracksLabel(liked.length)}</span>
    </button>
  )
}

export function LikedPage() {
  const swell = useSettings(s => s.settings.uiStyle === 'swell')
  const liked = useLibrary((s) => s.liked)
  return (
    <div className="page">
      <CollectionHead
        cover={
          <span className="collection-cover liked-cover">
            <Heart size={72} fill="currentColor" strokeWidth={0} aria-hidden="true" />
          </span>
        }
        title="Любимые треки"
        tracks={liked}
      />
      {swell && <SwellIndex tracks={liked} />}
      {liked.length ? (
        <TrackList tracks={liked} />
      ) : (
        <EmptyState icon={<Heart size={26} />} title="Тут будут любимые треки" text="Нажмите на сердце у любого трека" />
      )}
    </div>
  )
}

export function CollectionHead({
  cover,
  title,
  subtitle,
  tracks,
  children
}: {
  cover: ReactNode
  title: string
  subtitle?: ReactNode
  tracks: Track[]
  children?: ReactNode
}) {
  const playTracks = usePlayer((s) => s.playTracks)
  const duration = totalDuration(tracks)
  return (
    <header className="collection-head">
      {cover}
      <div className="collection-text">
        <h1>{title}</h1>
        <p className="muted">
          {subtitle ?? tracksLabel(tracks.length)}
          {!subtitle && duration && ` · ${duration}`}
        </p>
        <div className="collection-actions">
          <button type="button" className="btn btn-primary" disabled={!tracks.length} onClick={() => playTracks(tracks)}>
            <Play size={15} fill="currentColor" />
            Играть
          </button>
          <button
            type="button"
            className="btn"
            disabled={!tracks.length}
            onClick={() => {
              const { shuffle, toggleShuffle } = usePlayer.getState()
              if (!shuffle) toggleShuffle()
              playTracks(tracks, Math.floor(Math.random() * tracks.length))
            }}
          >
            <Shuffle size={15} />
            Вперемешку
          </button>
          {children}
        </div>
      </div>
    </header>
  )
}

export function PlaylistPage({ id }: { id: string }) {
  const swell = useSettings(s => s.settings.uiStyle === 'swell')
  const playlist = useLibrary((s) => s.playlists.find((p) => p.id === id))
  const renamePlaylist = useLibrary((s) => s.renamePlaylist)
  const deletePlaylist = useLibrary((s) => s.deletePlaylist)
  const moveInPlaylist = useLibrary((s) => s.moveInPlaylist)
  const playTracks = usePlayer((s) => s.playTracks)
  const back = useUi((s) => s.back)
  const askConfirm = useUi((s) => s.askConfirm)
  const openPicker = useUi((s) => s.openPicker)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const dragFrom = useRef<number | null>(null)
  useMissingCovers(id)

  if (!playlist) {
    return (
      <div className="page">
        <EmptyState
          icon={<ListMusic size={26} />}
          title="Плейлист удалён"
          action={
            <button type="button" className="btn" onClick={back}>
              Назад
            </button>
          }
        />
      </div>
    )
  }

  const { tracks } = playlist
  const duration = totalDuration(tracks)
  const commitName = () => {
    if (name.trim()) renamePlaylist(id, name.trim())
    setEditing(false)
  }

  return (
    <div className="page">
      <header className="collection-head">
        <Mosaic main={playlist.cover} covers={tracks.map((t) => t.cover)} className="collection-cover" />
        <div className="collection-text">
          {editing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                commitName()
              }}
            >
              <input
                autoFocus
                className="title-input"
                value={name}
                aria-label="Название плейлиста"
                onChange={(e) => setName(e.target.value)}
                onBlur={commitName}
              />
            </form>
          ) : (
            <h1>{playlist.name}</h1>
          )}
          <p className="muted">
            {tracksLabel(tracks.length)}
            {duration && ` · ${duration}`}
          </p>
          <div className="collection-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!tracks.length}
              onClick={() => playTracks(tracks)}
            >
              <Play size={15} fill="currentColor" />
              Играть
            </button>
            <button
              type="button"
              className="btn"
              disabled={!tracks.length}
              onClick={() => {
                const { shuffle, toggleShuffle } = usePlayer.getState()
                if (!shuffle) toggleShuffle()
                playTracks(tracks, Math.floor(Math.random() * tracks.length))
              }}
            >
              <Shuffle size={15} />
              Вперемешку
            </button>
            <IconButton label="Добавить в другой плейлист" disabled={!tracks.length} onClick={() => openPicker(tracks)}>
              <ListPlus size={17} />
            </IconButton>
            <IconButton
              label="Переименовать"
              onClick={() => {
                setName(playlist.name)
                setEditing(true)
              }}
            >
              <Pencil size={16} />
            </IconButton>
            <IconButton
              label="Экспорт в M3U8"
              disabled={!tracks.length}
              onClick={async () => {
                const file = await window.nocta.exportPlaylist(playlist)
                if (file) toast('Плейлист сохранён')
              }}
            >
              <Download size={16} />
            </IconButton>
            <IconButton
              label="Удалить плейлист"
              onClick={() =>
                askConfirm({
                  title: 'Удалить плейлист?',
                  text: `«${playlist.name}» будет удалён. Сами треки и файлы останутся.`,
                  action: 'Удалить',
                  onConfirm: () => {
                    deletePlaylist(id)
                    back()
                  }
                })
              }
            >
              <Trash2 size={16} />
            </IconButton>
          </div>
        </div>
      </header>

      {swell && <SwellIndex key={id} tracks={tracks} />}
      {tracks.length ? (
        <div className="track-list">
          {tracks.map((t: Track, i) => (
            <TrackRow
              key={t.id}
              track={t}
              index={i}
              list={tracks}
              playlistId={id}
              dragHandlers={{
                draggable: true,
                onDragStart: () => (dragFrom.current = i),
                onDragOver: (e) => e.preventDefault(),
                onDrop: () => {
                  if (dragFrom.current !== null && dragFrom.current !== i) moveInPlaylist(id, dragFrom.current, i)
                  dragFrom.current = null
                }
              }}
            />
          ))}
        </div>
      ) : (
        <EmptyState icon={<ListMusic size={26} />} title="Плейлист пуст" text="Добавляйте треки через меню в поиске" />
      )}
    </div>
  )
}
