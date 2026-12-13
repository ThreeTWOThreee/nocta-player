import { RefreshCw, Trophy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { SOURCE_META, type TopPlaylist } from '../../../shared/types'
import { CardSkeleton, Cover, EmptyState, Section } from '../components/ui'
import { useUi } from '../store/ui'

type Filter = TopPlaylist['source']

let cached: TopPlaylist[] | null = null
let lastFilter: Filter | null = null

export function ExternalCard({ playlist }: { playlist: TopPlaylist }) {
  const navigate = useUi((s) => s.navigate)
  return (
    <button
      type="button"
      className="playlist-card"
      onClick={() => navigate({ name: 'collection', url: playlist.link, title: playlist.name })}
    >
      <Cover src={playlist.cover} className="card-cover" />
      <strong title={playlist.name}>{playlist.name}</strong>
      <span>{playlist.subtitle ?? SOURCE_META[playlist.source].name}</span>
    </button>
  )
}

/** Топы сервисов. Общего топа людей Nocta без сервера нет: плейлисты друзей живут во вкладке «Общие». */
export function TopPlaylistsTab() {
  const [items, setItems] = useState(cached)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (cached) return
    let alive = true
    setError('')
    window.nocta
      .topPlaylists()
      .then((list) => {
        cached = list
        if (alive) setItems(list)
      })
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [attempt])

  const present = [...new Set(items?.map((p) => p.source))]
  const [filter, setFilterState] = useState<Filter | null>(lastFilter)
  const active = filter && present.includes(filter) ? filter : present[0]
  const setFilter = (next: Filter) => {
    lastFilter = next
    setFilterState(next)
  }

  return (
    <Section title="Топ плейлистов" icon={<Trophy size={18} />}>
      {present.length > 1 && (
        <div className="filter-row" role="group" aria-label="Откуда плейлисты">
          {present.map((id) => (
            <button key={id} type="button" className={active === id ? 'is-active' : ''} onClick={() => setFilter(id)}>
              {SOURCE_META[id].name}
            </button>
          ))}
        </div>
      )}
      {error ? (
        <EmptyState
          icon={<RefreshCw size={26} />}
          title="Топ не загрузился"
          text={error}
          action={
            <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
              Повторить
            </button>
          }
        />
      ) : !items ? (
        <CardSkeleton />
      ) : !items.length ? (
        <EmptyState icon={<Trophy size={26} />} title="Топов пока нет" text="Включите источники в настройках" />
      ) : (
        <div className="card-grid">
          {items
            .filter((p) => p.source === active)
            .map((p) => (
              <ExternalCard key={p.id} playlist={p} />
            ))}
        </div>
      )}
    </Section>
  )
}
