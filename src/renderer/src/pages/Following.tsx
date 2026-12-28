import { BellRing, Play, RefreshCw, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FollowedArtist, Release } from '../../../shared/types'
import { CardSkeleton, Cover, EmptyState } from '../components/ui'
import { SourceMark } from '../components/SourceMark'
import { KineticTabMarker } from '../components/Kinetic'
import { useSettings } from '../store/settings'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useUi } from '../store/ui'

type Tab = 'artists' | 'releases'

let lastTab: Tab = 'artists'
let cached: { key: string; items: Release[] } | null = null

const followKey = (artists: FollowedArtist[]) => artists.map((a) => a.key).join(',')

/** Новинки нужны и на главной, и в подписках: один запрос на оба экрана. */
export function useReleases(): { items: Release[] | null; failed: boolean; reload(): void } {
  const followed = useLibrary((s) => s.followed)
  const key = followKey(followed)
  const [items, setItems] = useState<Release[] | null>(cached?.key === key ? cached.items : null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (cached?.key === key) {
      setItems(cached.items)
      return
    }
    let alive = true
    setItems(null)
    setFailed(false)
    window.nocta
      .releases(followed)
      .then((found) => {
        cached = { key, items: found }
        if (alive) setItems(found)
      })
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [key, attempt])

  return {
    items,
    failed,
    reload: () => {
      cached = null
      setAttempt((n) => n + 1)
    }
  }
}

const KIND_LABEL: Record<Release['kind'], string> = { album: 'Альбом', single: 'Сингл', track: 'Трек' }

function formatDate(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString('ru', { day: 'numeric', month: 'long' })
}

export function ReleaseCard({ release, list }: { release: Release; list: Release[] }) {
  const navigate = useUi((s) => s.navigate)
  const playTracks = usePlayer((s) => s.playTracks)
  const open = () => {
    if (release.track) {
      const tracks = list.flatMap((r) => r.track ?? [])
      playTracks(tracks, tracks.indexOf(release.track))
    } else if (release.link) {
      navigate({ name: 'collection', url: release.link, title: release.title })
    }
  }
  return (
    <button type="button" className="playlist-card" onClick={open}>
      <Cover src={release.cover} className="card-cover" />
      <strong title={release.title}>{release.title}</strong>
      <span>
        {release.artist} · {KIND_LABEL[release.kind]}, {formatDate(release.date)}
      </span>
    </button>
  )
}

function ArtistTile({ artist }: { artist: FollowedArtist }) {
  const navigate = useUi((s) => s.navigate)
  const [source] = Object.keys(artist.ids) as (keyof FollowedArtist['ids'])[]
  return (
    <button type="button" className="artist-card" onClick={() => navigate({ name: 'artist', artist: artist.name })}>
      <span className="artist-picture">
        <Cover src={artist.picture} round />
        {source && <SourceMark source={source} />}
      </span>
      <strong>{artist.name}</strong>
    </button>
  )
}

function ReleasesTab() {
  const { items, failed, reload } = useReleases()
  if (failed) {
    return (
      <EmptyState
        icon={<RefreshCw size={26} />}
        title="Новинки не загрузились"
        text="Проверьте соединение"
        action={
          <button type="button" className="btn" onClick={reload}>
            Повторить
          </button>
        }
      />
    )
  }
  if (!items) return <CardSkeleton />
  if (!items.length) {
    return <EmptyState icon={<Sparkles size={26} />} title="Новинок пока нет" text="За последние 3 месяца ничего не вышло" />
  }
  return (
    <div className="card-grid">
      {items.map((r) => (
        <ReleaseCard key={r.id} release={r} list={items} />
      ))}
    </div>
  )
}

export function FollowingPage() {
  const kinetic = useSettings(s => s.settings.uiStyle === 'kinetic')
  const followed = useLibrary((s) => s.followed)
  const navigate = useUi((s) => s.navigate)
  const [tab, setTabState] = useState<Tab>(lastTab)
  const setTab = (next: Tab) => {
    lastTab = next
    setTabState(next)
  }

  if (!followed.length) {
    return (
      <div className="page">
        <EmptyState
          icon={<BellRing size={26} />}
          title="Подписок пока нет"
          text="Откройте профиль исполнителя и нажмите «Подписаться»: здесь появятся его новые релизы"
          action={
            <button type="button" className="btn btn-primary" onClick={() => navigate({ name: 'search' })}>
              Найти исполнителя
            </button>
          }
        />
      </div>
    )
  }

  return (
    <div className="page">
      <div className="library-head">
        <div className={kinetic ? 'tabs kinetic-tabs' : 'tabs'} role="tablist">
          {kinetic && <KineticTabMarker active={tab} />}
          <button type="button" role="tab" aria-selected={tab === 'artists'} className={tab === 'artists' ? 'is-active' : ''} onClick={() => setTab('artists')}>
            Исполнители
            <small>{followed.length}</small>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'releases'} className={tab === 'releases' ? 'is-active' : ''} onClick={() => setTab('releases')}>
            Новинки
          </button>
        </div>
        {tab === 'releases' && <PlayAllReleases />}
      </div>
      {tab === 'artists' ? (
        <div className="artist-grid">
          {followed.map((a) => (
            <ArtistTile key={a.key} artist={a} />
          ))}
        </div>
      ) : (
        <ReleasesTab />
      )}
    </div>
  )
}

function PlayAllReleases() {
  const { items } = useReleases()
  const playTracks = usePlayer((s) => s.playTracks)
  const tracks = items?.flatMap((r) => r.track ?? []) ?? []
  if (!tracks.length) return null
  return (
    <span className="library-actions">
      <button type="button" className="btn btn-primary" onClick={() => playTracks(tracks)}>
        <Play size={15} fill="currentColor" />
        Слушать новинки
      </button>
    </span>
  )
}
