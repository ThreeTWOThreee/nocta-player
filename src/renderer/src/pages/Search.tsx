import { Check, ChevronDown, CircleAlert, Link2, Music, Search as SearchIcon, Users, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { SOURCE_META, sourcesFor, type TopPlaylist, type SearchSection, type SearchSourceId } from '../../../shared/types'
import { CardSkeleton, EmptyState, IconButton, Section } from '../components/ui'
import { SourceIcon, SourceMark } from '../components/SourceMark'
import { useImportLabel } from '../components/Overlays'
import { CatalogView, KineticTabMarker } from '../components/Kinetic'
import { ArtistCard, CardGrid, TrackCard, TrackList } from '../components/Tracks'
import { tracksLabel } from '../lib/format'
import { ExternalCard } from './TopPlaylists'
import { PlaylistCard } from '../components/PlaylistMenu'
import { rememberSearch, useRecentSearch, useLibrary } from '../store/library'
import { useSettings } from '../store/settings'
import { toast, useUi } from '../store/ui'
import { sourceNote } from '../lib/platform'

const DEBOUNCE_MS = 350
const LINK_PATTERN =
  /^(https?:\/\/|www\.|spotify:(?:track|album|playlist):)|(spotify|soundcloud|deezer|audius|music\.yandex|youtube|youtu)\.[a-z]+\//i

/**
 * Шторка «Где искать»: галочки включённых источников. Снятый источник не получает поисковых запросов,
 * остальное (звук, каталог, импорт) он делает как обычно. Выбор запоминается в настройках.
 */
function SourcesDrawer() {
  const allSources = useSettings((s) => s.settings.sources)
  const scope = useSettings((s) => s.settings.sourceScope)
  const sources = sourcesFor({ sources: allSources, sourceScope: scope }, 'search')
  const exclude = useSettings((s) => s.settings.searchExclude)
  const spotifyOn = useSettings((s) => s.settings.spotifySearch)
  const update = useSettings((s) => s.update)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const enabled: (SearchSourceId | 'spotify')[] = (Object.keys(sources) as SearchSourceId[]).filter((id) => sources[id])
  enabled.push('spotify')
  const isOn = (id: SearchSourceId | 'spotify') => (id === 'spotify' ? spotifyOn : !exclude.includes(id))
  const chosen = enabled.filter(isOn)

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', esc)
    }
  }, [open])

  const toggle = (id: SearchSourceId | 'spotify') => {
    const on = isOn(id)
    // Последний отмеченный не снимается: поиск без источников ничего бы не нашёл.
    if (on && chosen.length <= 1) return
    if (id === 'spotify') update({ spotifySearch: !on })
    else update({ searchExclude: on ? [...exclude, id] : exclude.filter((x) => x !== id) })
  }
  const all = chosen.length === enabled.length

  return (
    <div className="search-sources" ref={box}>
      <button
        type="button"
        className={`search-sources-btn ${open ? 'is-open' : ''}`}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`Где искать: ${all ? 'все источники' : chosen.map((id) => SOURCE_META[id].name).join(', ')}`}
        onClick={() => setOpen(!open)}
      >
        <span className="search-sources-icons" aria-hidden="true">
          {chosen.slice(0, 4).map((id) => (
            <SourceIcon key={id} source={id} size={16} />
          ))}
        </span>
        <span className="search-sources-label">{all ? 'Все' : `${chosen.length} из ${enabled.length}`}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className="search-sources-sheet" role="group" aria-label="Где искать">
          <div className="search-sources-head">
            <strong>Где искать</strong>
            {!all && (
              <button type="button" className="btn-link" onClick={() => update({ searchExclude: [], spotifySearch: true })}>
                Везде
              </button>
            )}
          </div>
          {enabled.map((id) => {
            const on = isOn(id)
            return (
              <button key={id} type="button" role="menuitemcheckbox" aria-checked={on} className="search-source-row" onClick={() => toggle(id)}>
                <SourceIcon source={id} size={22} />
                <span>
                  <strong>{SOURCE_META[id].name}</strong>
                  <small>{sourceNote(id)}</small>
                </span>
                <i className={`search-source-check ${on ? 'is-on' : ''}`} aria-hidden="true">
                  {on && <Check size={13} strokeWidth={3} />}
                </i>
              </button>
            )
          })}
          <p className="search-sources-note">Выключенные в настройках источники здесь не показываются.</p>
        </div>
      )}
    </div>
  )
}

/** Вставили ссылку вместо запроса: сразу предлагаем импорт. */
function LinkImport({ link }: { link: string }) {
  const busyLabel = useImportLabel()
  const addImported = useLibrary((s) => s.addImported)
  const navigate = useUi((s) => s.navigate)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async () => {
    setBusy(true)
    setError('')
    try {
      const { playlists } = await window.nocta.importUrl(link)
      const usable = playlists.filter((p) => p.tracks.length)
      if (!usable.length) {
        setError('По этой ссылке нет ни одного трека.')
        return
      }
      const [created] = addImported(usable)
      toast(`Импортировано: ${tracksLabel(created.tracks.length)}`)
      usable.flatMap((p) => p.warning ?? []).forEach((w) => toast(w))
      navigate({ name: 'playlist', id: created.id })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="link-hint">
        <span>
          <strong>Похоже на ссылку</strong>
          <small>Можно добавить этот плейлист, альбом или трек в медиатеку</small>
        </span>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={run}>
          <Link2 size={15} />
          {busy ? busyLabel : 'Импортировать'}
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          <CircleAlert size={15} />
          {error}
        </p>
      )}
    </>
  )
}

export function SearchPage() {
  const kinetic = useSettings((s) => s.settings.uiStyle === 'kinetic')
  const list = useSettings((s) => s.settings.uiStyle === 'kinetic' && s.settings.kineticList)
  const recent = useRecentSearch(s => s.tracks)
  const library = useLibrary(s => s.playlists)
  const [lists, setLists] = useState<TopPlaylist[]>([])
  const [playlists, setPlaylists] = useState(false)
  const query = useUi((s) => s.searchQuery)
  const setQuery = useUi((s) => s.setSearchQuery)
  const sources = useSettings((s) => s.settings.sources)
  const sourceScope = useSettings((s) => s.settings.sourceScope)
  const exclude = useSettings((s) => s.settings.searchExclude)
  const spotifySearch = useSettings((s) => s.settings.spotifySearch)
  const [results, setResults] = useState<SearchSection[] | null>(null)
  const [loading, setLoading] = useState(false)
  const requestId = useRef(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => input.current?.focus(), [])

  const isLink = LINK_PATTERN.test(query.trim())

  useEffect(() => {
    const q = query.trim()
    const id = ++requestId.current
    setLists([])
    setResults(null)
    if (!q || isLink) {
      setResults(null)
      setLoading(false)
      return
    }
    setLoading(true)
    const timer = window.setTimeout(async () => {
      try {
        if (playlists) {
          const found = await window.nocta.searchPlaylists(q)
          if (id === requestId.current) setLists(found)
          return
        }
        const sections = await window.nocta.search(q)
        if (id === requestId.current) setResults(sections)
      } catch (e) {
        if (id === requestId.current) {
          setResults([])
          toast((e as Error).message || 'Не удалось выполнить поиск', 'error')
        }
      } finally {
        if (id === requestId.current) setLoading(false)
      }
    }, DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [playlists, query, sources, sourceScope, exclude, spotifySearch])

  const local = library.filter(p => p.name.toLowerCase().includes(query.trim().toLowerCase()))
  const visible = playlists ? [] : results ?? []
  const artists = visible.flatMap((s) => s.artists)
  const hasResults = visible.some((s) => s.tracks.length || s.artists.length)

  return (
    <div className={kinetic ? (list ? 'page catalog-search catalog-list' : 'page catalog-search') : 'page'}>
      <div className="search-bar">
        <SearchIcon size={19} aria-hidden="true" />
        <input
          ref={input}
          value={query}
          placeholder={playlists ? "Название плейлиста" : "Трек, исполнитель или ссылка"}
          aria-label="Поиск"
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <IconButton label="Очистить" size="sm" onClick={() => setQuery('')}>
            <X size={16} />
          </IconButton>
        )}
        <SourcesDrawer />
      </div>

      {isLink && <LinkImport link={query.trim()} />}

      {!isLink && <div className={kinetic ? 'tabs kinetic-tabs' : 'tabs'}>
        {kinetic && <KineticTabMarker active={playlists} />}
        <button aria-pressed={!playlists} className={!playlists ? 'is-active' : ''} onClick={() => setPlaylists(false)}>Треки</button>
        <button aria-pressed={playlists} className={playlists ? 'is-active' : ''} onClick={() => setPlaylists(true)}>Плейлисты</button>
        {kinetic && <CatalogView />}
      </div>}
      {playlists && !isLink && <>
        {!!local.length && <Section title="Мои плейлисты"><CardGrid>
          {local.map(p => <PlaylistCard key={p.id} playlist={p} />)}
        </CardGrid></Section>}
        {!!lists.length && <Section title="В сети"><CardGrid>
          {lists.map(p => <ExternalCard key={p.id} playlist={p} />)}
        </CardGrid></Section>}
        {!loading && !lists.length && !local.length && <EmptyState icon={<Music size={26} />}
          title={query.trim() ? 'Плейлисты не найдены' : 'Поиск плейлистов'}
          text="Ищите в медиатеке, SoundCloud и Deezer. Проверьте выбор источников." />}
      </>}
      {!playlists && !query.trim() && recent.length > 0 && <Section title="История поиска"
        action={<button className="btn-link" onClick={() => rememberSearch()}>Очистить</button>}>
        {list ? <TrackList tracks={recent} /> :
          <CardGrid>{recent.map((track, index) => <TrackCard key={track.id} track={track} index={index} list={recent} />)}</CardGrid>}
      </Section>}
      {!playlists && !query.trim() && !recent.length && (
        <EmptyState
          icon={<SearchIcon size={26} />}
          title="Поиск сразу по всем источникам"
          text="SoundCloud и Audius играют полные треки, Deezer и Apple Music показывают каталог, а Nocta сама ищет полную версию. Сюда же можно вставить ссылку из Spotify или SoundCloud и треки, скопированные в приложении Spotify."
        />
      )}

      {loading && !results && <CardSkeleton />}

      {!playlists && results && !hasResults && !loading && (
        <EmptyState icon={<Music size={26} />} title="Ничего не найдено" text="Попробуйте другое написание" />
      )}

      {visible
        .filter((s) => s.error)
        .map((s) => (
          <p key={s.source} className="form-error" role="alert">
            <CircleAlert size={15} />
            {s.error}
          </p>
        ))}

      {visible
        .filter((s) => s.tracks.length)
        .map((s) => (
          <Section
            key={s.source}
            title={SOURCE_META[s.source].name}
            icon={<SourceMark source={s.source} />}
            hint={sourceNote(s.source)}
          >
            {list ? <TrackList tracks={s.tracks} fromSearch /> : (
              <CardGrid>
                {s.tracks.map((t, i) => (
                  <TrackCard fromSearch key={t.id} track={t} index={i} list={s.tracks} />
                ))}
              </CardGrid>
            )}
          </Section>
        ))}

      {artists.length > 0 && (
        <Section title="Исполнители" icon={<Users size={18} />}>
          <div className="artist-grid">
            {artists.map((a) => (
              <ArtistCard key={a.id} artist={a} />
            ))}
          </div>
        </Section>
      )}
    </div>
  )
}
