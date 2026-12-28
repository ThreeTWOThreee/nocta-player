import { AudioLines, Heart, MoreHorizontal, Play } from 'lucide-react'
import { memo, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { SOURCE_META, type Artist, type Track } from '../../../shared/types'
import { countLabel, formatCompact, formatCount, formatDuration, PLAYS } from '../lib/format'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useUi } from '../store/ui'
import { ArtistLinks } from './ArtistLinks'
import { Cover, IconButton, PreviewChip } from './ui'
import { SourceMark } from './SourceMark'

function useTrackState(id: string) {
  const current = usePlayer((s) => s.queue[s.index]?.id === id)
  const playing = usePlayer((s) => s.playing)
  return { current, playing: current && playing }
}

/** Прослушивания на сервисе, если он их отдаёт: «▶ 1,2 млн», полное число в подсказке. */
function Plays({ track, className }: { track: Track; className: string }) {
  if (!track.plays) return null
  return (
    <span className={className} title={`${countLabel(track.plays, PLAYS)} на ${SOURCE_META[track.source].name}`}>
      <Play size={9} fill="currentColor" strokeWidth={0} aria-hidden="true" />
      {formatCompact(track.plays)}
    </span>
  )
}

function openMenu(e: MouseEvent, track: Track, playlistId?: string) {
  e.preventDefault()
  e.stopPropagation()
  useUi.getState().openMenu({ x: e.clientX, y: e.clientY, track, playlistId })
}

export const TrackRow = memo(function TrackRow({
  track,
  index,
  list,
  playlistId,
  fromSearch = false,
  dragHandlers
}: {
  track: Track
  index: number
  list: Track[]
  playlistId?: string
  fromSearch?: boolean
  dragHandlers?: {
    draggable: boolean
    onDragStart(): void
    onDragOver(e: React.DragEvent): void
    onDrop(): void
  }
}) {
  const { current, playing } = useTrackState(track.id)
  const liked = useLibrary((s) => s.liked.some((t) => t.id === track.id))
  const toggleLike = useLibrary((s) => s.toggleLike)
  const playTracks = usePlayer((s) => s.playTracks)
  const toggle = usePlayer((s) => s.toggle)
  const start = () => (current && !fromSearch ? toggle() : playTracks(list, index, fromSearch))

  return (
    <div
      className={`track-row ${current ? 'is-current' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`${track.artist ? `${track.artist} — ` : ''}${track.title}`}
      onClick={start}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          start()
        }
      }}
      onContextMenu={(e) => openMenu(e, track, playlistId)}
      {...dragHandlers}
    >
      <span className="track-index">
        {playing ? <AudioLines size={16} className="pulse" /> : <span className="track-number">{index + 1}</span>}
        <Play size={15} fill="currentColor" strokeWidth={0} className="track-play" />
      </span>
      <Cover src={track.cover} className="track-cover" />
      <div className="track-text">
        <strong title={track.title}>{track.title}</strong>
        <span>
          <ArtistLinks artist={track.artist} />
          <Plays track={track} className="track-plays" />
        </span>
      </div>
      <span className="track-album">{track.album}</span>
      <span className="track-meta">
        {track.previewOnly && <PreviewChip />}
        <SourceMark source={track.source} />
      </span>
      <span className="track-duration">{formatDuration(track.durationMs)}</span>
      <span className="track-actions">
        <IconButton
          label={liked ? 'Убрать из любимых' : 'В любимые'}
          active={liked}
          size="sm"
          className={liked ? 'is-kept' : ''}
          onClick={(e) => {
            e.stopPropagation()
            toggleLike(track)
          }}
        >
          <Heart size={15} fill={liked ? 'currentColor' : 'none'} />
        </IconButton>
        <IconButton label="Ещё" size="sm" onClick={(e) => openMenu(e, track, playlistId)}>
          <MoreHorizontal size={16} />
        </IconButton>
      </span>
    </div>
  )
})

export function TrackList({ tracks, playlistId, fromSearch }: { tracks: Track[]; playlistId?: string; fromSearch?: boolean }) {
  return (
    <div className="track-list">
      {tracks.map((t, i) => (
        <TrackRow key={t.id} track={t} index={i} list={tracks} playlistId={playlistId} fromSearch={fromSearch} />
      ))}
    </div>
  )
}

export const TrackCard = memo(function TrackCard({
  fromSearch = false,
  track,
  index,
  list
}: {
  fromSearch?: boolean
  track: Track
  index: number
  list: Track[]
}) {
  const { current, playing } = useTrackState(track.id)
  const playTracks = usePlayer((s) => s.playTracks)
  const toggle = usePlayer((s) => s.toggle)
  return (
    <article
      className={`card ${current ? 'is-current' : ''}`}
      style={{ '--i': Math.min(index, 12) } as CSSProperties}
      onContextMenu={(e) => openMenu(e, track)}
    >
      <button
        type="button"
        className="card-button"
        aria-label={`Играть: ${track.title}`}
        onClick={() => current && !fromSearch ? toggle() : playTracks(list, index, fromSearch)}
      >
        <Cover src={track.cover} className="card-cover" />
        <span className="card-play">
          {playing ? <AudioLines size={20} className="pulse" /> : <Play size={20} fill="currentColor" strokeWidth={0} />}
        </span>
        {track.previewOnly && (
          <span className="card-chip">
            <PreviewChip />
          </span>
        )}
        <Plays track={track} className="card-plays" />
      </button>
      <div className="card-text">
        <strong title={track.title}>{track.title}</strong>
        <span title={track.artist}>
          <ArtistLinks artist={track.artist} fallback="" />
        </span>
      </div>
    </article>
  )
})

export function CardGrid({ children }: { children: ReactNode }) {
  return <div className="card-grid">{children}</div>
}

export function ArtistCard({ artist }: { artist: Artist }) {
  const navigate = useUi((s) => s.navigate)
  return (
    <button
      type="button"
      className="artist-card"
      onClick={() => navigate({ name: 'artist', artist: artist.name, source: artist.source, id: artist.sourceId })}
    >
      <span className="artist-picture">
        <Cover src={artist.picture} round />
        <SourceMark source={artist.source} />
      </span>
      <strong>{artist.name}</strong>
      {artist.followers !== undefined && <span>{formatCount(artist.followers)} слушателей</span>}
    </button>
  )
}
