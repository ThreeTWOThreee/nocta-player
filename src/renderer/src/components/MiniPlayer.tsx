import { SkipBack, SkipForward, SlidersHorizontal } from 'lucide-react'
import { islandStyle } from '../../../shared/types'
import { PlayingCover, useTrackSwipe } from './NowPlaying'
import { usePlayer } from '../store/player'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { PlayButton, ProgressBar, RepeatButton, ShuffleButton, useCurrentTrack, VolumeControl } from './Controls'
import { Cover, IconButton, PreviewChip } from './ui'
import { PlayingSource } from './SourceMark'
import { useSizeMenu } from './SizeMenu'
import { SoundpadButton } from './SoundpadPanel'
import { VinylRecord } from './Vinyl'
import { MOBILE } from '../lib/platform'

export function MiniPlayer() {
  const track = useCurrentTrack()
  const stream = usePlayer((s) => s.stream)
  const prev = usePlayer((s) => s.prev)
  const next = usePlayer((s) => s.next)
  const navigate = useUi((s) => s.navigate)
  const setEqOpen = useUi((s) => s.setEqOpen)
  const eqOpen = useUi((s) => s.eqOpen)
  // Минимальный вид: без значка источника и эквалайзера. Повтор и перемешивание есть в обоих видах.
  const lean = useSettings((s) => s.settings.playerLayout === 'minimal')
  const vinyl = useSettings((s) => s.settings.uiStyle === 'vinyl')
  const playing = usePlayer((s) => s.playing)
  const backdrop = useSettings((s) => s.settings.uiStyle !== 'original' || s.settings.miniIsland)
  const island = useSettings((s) => s.settings.miniIsland || islandStyle(s.settings.uiStyle))
  const swipe = useTrackSwipe(() => navigate({ name: 'player' }), true)
  const size = useSizeMenu('island')
  if (!track) return null
  return (
    <footer className="mini" aria-label="Сейчас играет" onContextMenu={island && !MOBILE ? size.open : undefined}>
      {size.menu}
      {/* Nebula и Aura: размытая обложка за кнопками, как свет от экрана. */}
      {backdrop && (
        <div className="mini-backdrop" aria-hidden="true">
          <Cover src={track.cover} />
        </div>
      )}
      <ProgressBar compact />
      <div className="mini-body">
        <button
          type="button"
          className="mini-track"
          aria-label="Открыть плеер"
          title="Открыть плеер"
          {...swipe}
        >
          <span className="mini-open">
            {vinyl ? <VinylRecord cover={track.cover} spinning={playing} className="vinyl-mini" /> : <PlayingCover track={track} />}
          </span>
          <span key={track.id} className="mini-meta track-enter">
            <strong className="mini-title">{track.title}</strong>
            <small>{track.artist}</small>
          </span>
        </button>
        {stream && !lean && <PlayingSource source={track.source} via={stream.via} />}
        {stream?.quality === 'preview' && <PreviewChip />}
        {/* mini-wide: кнопки, которым на узкой полоске телефона нет места. Прячутся по классу, а не по номеру в ряду. */}
        <div className="mini-controls">
          <RepeatButton iconSize={17} className="mini-wide" />
          <IconButton label="Предыдущий" className="mini-wide" onClick={prev}>
            <SkipBack size={19} />
          </IconButton>
          <PlayButton size="md" />
          <IconButton label="Следующий" onClick={() => next()}>
            <SkipForward size={19} />
          </IconButton>
          <ShuffleButton iconSize={17} className="mini-wide" />
        </div>
        <div className="mini-right">
          <SoundpadButton />
          {!lean && (
            <IconButton label="Звук и эквалайзер" active={eqOpen} onClick={() => setEqOpen(!eqOpen)}>
              <SlidersHorizontal size={17} />
            </IconButton>
          )}
          <VolumeControl />
        </div>
      </div>
    </footer>
  )
}
