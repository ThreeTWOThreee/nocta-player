import { radioQueue } from '../../../shared/stations'
import { BellRing, Cloud, Flame, History, ListMusic, ListPlus, Pause, Play, RefreshCw, Repeat2, Sparkles, Trophy, WifiOff } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { topPlayed } from '../../../shared/recommend'
import type { HomeFeed, MixCache, Track } from '../../../shared/types'
import { useSettings } from '../store/settings'
import { CardSkeleton, Cover, EmptyState, Mosaic, Section } from '../components/ui'
import { PlaylistCard } from '../components/PlaylistMenu'
import { CardGrid, TrackCard, TrackList, TrackRow } from '../components/Tracks'
import { SmokeFigure } from '../components/Nebula'
import { CoverOrbit } from '../components/Aura'
import { VinylCrate } from '../components/Vinyl'
import { SwellMix } from '../components/Swell'
import { KineticMix, KineticTabMarker } from '../components/Kinetic'
import { tracksLabel } from '../lib/format'
import { useKeepFilter } from '../lib/dislikes'
import { buildMix, mixIsStale } from '../lib/mix'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { toast, useUi } from '../store/ui'
import { ReleaseCard, useReleases } from './Following'
import { LikedCard } from './Library'
import { TopPlaylistsTab } from './TopPlaylists'

type HomeTab = 'foryou' | 'frequent' | 'top'

const HOME_TABS: [HomeTab, string][] = [
  ['foryou', 'Для вас'],
  ['frequent', 'Часто слушаю'],
  ['top', 'Топ плейлистов']
]

let cachedFeed: HomeFeed | null = null
let lastTab: HomeTab = 'foryou'

const CARD_LIMIT = 12
const CHART_LIMIT = 24
const MIX_PREVIEW = 6
const FREQUENT_LIMIT = 30
const RELEASES_PREVIEW = 6
/** Один и тот же пустой список: новый [] в селекторе zustand перерисовывал бы страницу без конца. */
const EMPTY: Track[] = []

/** Видно, что подборка живая: человек понимает, когда она собрана, а «Обновить» заметно меняет эту строку. */
function mixTime(mix: MixCache): string {
  const at = new Date(mix.generatedAt)
  const today = at.toDateString() === new Date().toDateString()
  const time = at.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
  return today ? `Обновлён сегодня в ${time}` : `Обновлён ${at.toLocaleDateString('ru', { day: 'numeric', month: 'long' })}`
}

/** Микс и его обновление: общий для шапки Original и шапки Nebula. */
function useMix() {
  const mix = useLibrary((s) => s.mix)
  const plays = useLibrary((s) => s.plays.length)
  const liked = useLibrary((s) => s.liked.length)
  const [busy, setBusy] = useState(false)

  const refresh = async (fresh: boolean) => {
    setBusy(true)
    try {
      await buildMix(fresh)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  // Смотрим и на новые прослушивания: человек может часами сидеть на главной, и подборка должна догонять его вкус.
  useEffect(() => {
    if (mixIsStale(mix, plays)) void refresh(false)
  }, [plays])

  const keep = useKeepFilter()
  // Дизлайк, поставленный после сборки, убирает трек из готового микса сразу, не дожидаясь новой подборки.
  const tracks = useMemo(() => (mix?.tracks ?? EMPTY).filter(keep), [mix, keep])
  const basis = mix?.cold
    ? `Пока здесь популярное в России. Слушайте и ставьте лайки, и подборка начнёт учиться. ${mix ? mixTime(mix) : ''}`
    : `${tracksLabel(tracks.length)}. Учтено прослушиваний: ${plays}, лайков: ${liked}. ${mix ? mixTime(mix) : ''}`
  return { tracks, busy, refresh, basis }
}

function MixHero() {
  const { tracks, busy, refresh, basis } = useMix()
  const createPlaylist = useLibrary((s) => s.createPlaylist)
  const playTracks = usePlayer((s) => s.playTracks)
  const navigate = useUi((s) => s.navigate)

  if (!tracks.length && busy) return <CardSkeleton count={MIX_PREVIEW} />
  if (!tracks.length) return null

  return (
    <>
      <section className="mix-hero" aria-label="Ваш микс">
        <Mosaic covers={tracks.map((t) => t.cover)} className="mix-art" />
        <div className="mix-text">
          <span className="mix-eyebrow">
            <Sparkles size={14} />
            Собрано для вас
          </span>
          <h1>Ваш микс</h1>
          <p>{basis}</p>
          <div className="collection-actions">
            <button type="button" className="btn btn-primary" onClick={() => playTracks(tracks)}>
              <Play size={15} fill="currentColor" />
              Слушать
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => refresh(true)}>
              <RefreshCw size={15} className={busy ? 'spin' : ''} />
              {busy ? 'Подбираем…' : 'Обновить'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                const playlist = createPlaylist(`Микс ${new Date().toLocaleDateString('ru')}`, tracks)
                toast('Микс сохранён как плейлист')
                navigate({ name: 'playlist', id: playlist.id })
              }}
            >
              <ListPlus size={15} />
              В плейлист
            </button>
          </div>
        </div>
      </section>
      <CardGrid>
        {tracks.slice(0, MIX_PREVIEW).map((t, i) => (
          <TrackCard key={t.id} track={t} index={i} list={tracks} />
        ))}
      </CardGrid>
      <div className="section-gap" />
    </>
  )
}

/** Общее у шапок микса Nebula и Aura: играет ли сейчас этот микс, запуск или пауза, сохранение в плейлист. */
function useMixControls(tracks: Track[]) {
  const playTracks = usePlayer((s) => s.playTracks)
  const toggle = usePlayer((s) => s.toggle)
  const playing = usePlayer((s) => s.playing)
  const fromMix = usePlayer((s) => s.queue.length > 0 && tracks.some((t) => t.id === s.queue[s.index]?.id))
  return {
    active: fromMix && playing,
    play: () => (fromMix ? toggle() : playTracks(tracks)),
    save: () => {
      const playlist = useLibrary.getState().createPlaylist(`Микс ${new Date().toLocaleDateString('ru')}`, tracks)
      toast('Микс сохранён как плейлист')
      useUi.getState().navigate({ name: 'playlist', id: playlist.id })
    }
  }
}

const mixMeta = (count: number, busy: boolean, basis: string) =>
  count ? basis : busy ? 'Подбираем треки…' : 'Подборка пока не собралась'

/** Сколько обложек микса летает вокруг заголовка в Aura. */
const ORBIT_SIZE = 8

/**
 * Шапка главной в Aura: огромное «Ваш микс», вокруг по наклонной орбите плывут обложки микса,
 * под ним стеклянные кнопки. Если играет этот микс, «Слушать» становится «Пауза».
 */
function AuraHero() {
  const { tracks, busy, refresh, basis } = useMix()
  const { active, play, save } = useMixControls(tracks)
  const covers = useMemo(() => tracks.slice(0, ORBIT_SIZE).map((t) => t.cover), [tracks])
  return (
    <section className={`aura-hero ${active ? 'is-playing' : ''}`} aria-label="Ваш микс">
      <div className="aura-stage">
        <CoverOrbit covers={covers} />
        <h1>Ваш микс</h1>
      </div>
      <p className="aura-hero-meta">{mixMeta(tracks.length, busy, basis)}</p>
      <div className="aura-hero-actions">
        <button type="button" className="aura-play" disabled={!tracks.length} onClick={play}>
          {active ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} />}
          {active ? 'Пауза' : 'Слушать'}
        </button>
        <button type="button" className="aura-chip" disabled={busy} onClick={() => refresh(true)}>
          <RefreshCw size={15} className={busy ? 'spin' : ''} />
          {busy ? 'Подбираем…' : 'Обновить'}
        </button>
        {tracks.length > 0 && (
          <button type="button" className="aura-chip" onClick={save}>
            <ListPlus size={15} />В плейлист
          </button>
        )}
      </div>
    </section>
  )
}

/**
 * Шапка главной в Vinyl: узкий крупный заголовок, кнопка «Старт» как у проигрывателя и ящик пластинок
 * из микса. Щелчок по пластинке ставит микс с неё.
 */
function VinylHero() {
  const { tracks, busy, refresh, basis } = useMix()
  const { active, play, save } = useMixControls(tracks)
  const playTracks = usePlayer((s) => s.playTracks)
  return (
    <section className={`vinyl-hero ${active ? 'is-playing' : ''}`} aria-label="Ваш микс">
      <div className="vinyl-hero-head">
        <h1>Ваш микс</h1>
        <p>{mixMeta(tracks.length, busy, basis)}</p>
        <span className="vinyl-hero-actions">
          <button type="button" className="vinyl-start" disabled={!tracks.length} onClick={play}>
            {active ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} />}
            {active ? 'Пауза' : 'Старт'}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => refresh(true)}>
            <RefreshCw size={15} className={busy ? 'spin' : ''} />
            {busy ? 'Подбираем…' : 'Обновить'}
          </button>
          {tracks.length > 0 && (
            <button type="button" className="btn" onClick={save}>
              <ListPlus size={15} />В плейлист
            </button>
          )}
        </span>
      </div>
      {tracks.length > 0 && <VinylCrate tracks={tracks.slice(0, 10)} onPick={(i) => playTracks(tracks, i)} />}
    </section>
  )
}

/**
 * Шапка главной в Liquid: большая карточка как виджет на айфоне. За ней размытая обложка микса, справа
 * веер из трёх обложек, внизу панель жидкого стекла с названием и круглыми кнопками.
 */
function LiquidHero() {
  const { tracks, busy, refresh, basis } = useMix()
  const { active, play, save } = useMixControls(tracks)
  const fan = tracks.slice(0, 3)
  return (
    <section className={`liquid-hero ${active ? 'is-playing' : ''}`} aria-label="Ваш микс">
      <div className="liquid-hero-art" aria-hidden="true">
        {fan[0] && <Cover src={fan[0].cover} className="liquid-hero-wash" />}
        <span className="liquid-hero-fan">
          {fan.map((t, i) => (
            <Cover key={t.id} src={t.cover} className={`liquid-hero-card is-${i}`} />
          ))}
        </span>
      </div>
      <div className="liquid-hero-panel">
        <span className="liquid-hero-text">
          <h1>Ваш микс</h1>
          <p>{mixMeta(tracks.length, busy, basis)}</p>
        </span>
        <span className="liquid-hero-actions">
          <button type="button" className="liquid-round" aria-label="Обновить" title="Обновить" disabled={busy} onClick={() => refresh(true)}>
            <RefreshCw size={18} className={busy ? 'spin' : ''} />
          </button>
          {tracks.length > 0 && (
            <button type="button" className="liquid-round" aria-label="В плейлист" title="В плейлист" onClick={save}>
              <ListPlus size={18} />
            </button>
          )}
          <button type="button" className="liquid-play" aria-label={active ? 'Пауза' : 'Слушать микс'} disabled={!tracks.length} onClick={play}>
            {active ? <Pause size={22} fill="currentColor" strokeWidth={0} /> : <Play size={22} fill="currentColor" strokeWidth={0} />}
          </button>
        </span>
      </div>
    </section>
  )
}

/**
 * Шапка главной в Nebula: большое «Ваш микс» и круглая кнопка поверх светящейся фигуры.
 * Если играет этот микс, кнопка ставит паузу, а фигура перетекает быстрее.
 */
function FlowHero() {
  const { tracks, busy, refresh, basis } = useMix()
  const { active, play, save } = useMixControls(tracks)

  return (
    <section className={`flow-hero ${active ? 'is-playing' : ''}`} aria-label="Ваш микс">
      <SmokeFigure lively={active} />
      <div className="flow-center">
        <h1>Ваш микс</h1>
        <button
          type="button"
          className={`flow-play ${active ? 'is-pause' : ''}`}
          aria-label={active ? 'Пауза' : 'Слушать микс'}
          title={active ? 'Пауза' : 'Слушать микс'}
          disabled={!tracks.length}
          onClick={play}
        >
          {active ? <Pause size={26} fill="currentColor" strokeWidth={0} /> : <Play size={26} fill="currentColor" strokeWidth={0} />}
        </button>
        <p className="flow-meta">{mixMeta(tracks.length, busy, basis)}</p>
        <div className="flow-actions">
          <button type="button" className="flow-link" disabled={busy} onClick={() => refresh(true)}>
            <RefreshCw size={14} className={busy ? 'spin' : ''} />
            {busy ? 'Подбираем…' : 'Обновить'}
          </button>
          {tracks.length > 0 && (
            <button type="button" className="flow-link" onClick={save}>
              <ListPlus size={14} />В плейлист
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

/** Первые треки микса на главной в Nebula, Aura и Kinetic. */
function MixPreview() {
  const kinetic = useSettings((s) => s.settings.uiStyle === 'kinetic')
  const all = useLibrary((s) => s.mix?.tracks ?? EMPTY)
  const keep = useKeepFilter()
  const tracks = useMemo(() => all.filter(keep), [all, keep])
  if (!tracks.length) return null
  if (kinetic) {
    return (
      <Section title="В подборке">
        <div className="kinetic-list">
          {tracks.slice(0, MIX_PREVIEW).map((track, index) => (
            <TrackRow key={track.id} track={track} index={index} list={tracks} />
          ))}
        </div>
      </Section>
    )
  }
  return (
    <Section title="Сейчас в миксе" icon={<Sparkles size={18} />}>
      <CardGrid>
        {tracks.slice(0, MIX_PREVIEW).map((t, i) => (
          <TrackCard key={t.id} track={t} index={i} list={tracks} />
        ))}
      </CardGrid>
    </Section>
  )
}

function NewReleases() {
  const followed = useLibrary((s) => s.followed.length)
  const navigate = useUi((s) => s.navigate)
  const { items } = useReleases()
  if (!followed || !items?.length) return null
  return (
    <Section
      title="Новое от ваших исполнителей"
      icon={<BellRing size={18} />}
      action={
        <button type="button" className="btn btn-light" onClick={() => navigate({ name: 'following' })}>
          Все подписки
        </button>
      }
    >
      <CardGrid>
        {items.slice(0, RELEASES_PREVIEW).map((r) => (
          <ReleaseCard key={r.id} release={r} list={items} />
        ))}
      </CardGrid>
    </Section>
  )
}

function FrequentTab() {
  const plays = useLibrary((s) => s.plays)
  const history = useLibrary((s) => s.history)
  const liked = useLibrary((s) => s.liked)
  const playlists = useLibrary((s) => s.playlists)
  const navigate = useUi((s) => s.navigate)
  const playTracks = usePlayer((s) => s.playTracks)
  const keep = useKeepFilter()
  const tracks = useMemo(
    () => topPlayed(plays, [...history, ...liked, ...playlists.flatMap((p) => p.tracks)], FREQUENT_LIMIT).filter(keep),
    [plays, history, liked, playlists, keep]
  )
  if (!tracks.length) {
    return (
      <EmptyState
        icon={<Repeat2 size={26} />}
        title="Пока нечего показать"
        text="Здесь появятся треки, которые вы дослушали хотя бы дважды"
        action={
          <button type="button" className="btn btn-primary" onClick={() => navigate({ name: 'search' })}>
            Найти музыку
          </button>
        }
      />
    )
  }
  return (
    <Section
      title="То, к чему вы возвращаетесь"
      icon={<Repeat2 size={18} />}
      action={
        <button type="button" className="btn btn-light" onClick={() => playTracks(tracks)}>
          <Play size={14} fill="currentColor" />
          Слушать
        </button>
      }
    >
      <TrackList tracks={tracks} />
    </Section>
  )
}

function SwellHero() {
  const { tracks, busy, refresh, basis } = useMix()
  const { save } = useMixControls(tracks)
  return <SwellMix tracks={tracks} busy={busy} refresh={() => refresh(true)} save={save} basis={basis} />
}

function KineticHero() {
  const { tracks, busy, refresh } = useMix()
  const { save } = useMixControls(tracks)
  return <KineticMix tracks={tracks} busy={busy} refresh={() => refresh(true)} save={save} />
}

function EclipseHero() {
  const { tracks, busy, refresh, basis } = useMix()
  const { active, play, save } = useMixControls(tracks)
  return (
    <section className="eclipse-hero">
      <div className="eclipse-sun" aria-hidden="true" />
      <small>NOCTA　/　ECLIPSE</small>
      <h1>Ваш микс</h1>
      <p>{mixMeta(tracks.length, busy, basis)}</p>
      <div>
        <button className="btn" disabled={!tracks.length} onClick={play}>
          {active ? <Pause size={16} /> : <Play size={16} />}{active ? 'Пауза' : 'Слушать'}
        </button>
        <button className="btn" aria-label="Обновить микс" disabled={busy} onClick={() => refresh(true)}><RefreshCw size={16} /></button>
        {!!tracks.length && <button className="btn" aria-label="Сохранить микс" onClick={save}><ListPlus size={18} /></button>}
      </div>
    </section>
  )
}

function RadioShelf() {
  const current = usePlayer(s => s.queue[s.index]?.id)
  const playing = usePlayer(s => s.playing)
  return <Section title="Радио" hint="Прямой эфир">
    <div className="radio-shelf">
      {radioQueue.map((t, i) => {
        const active = current === t.id
        return <button key={t.id} aria-pressed={active && playing}
          onClick={() => active ? usePlayer.getState().toggle() : usePlayer.getState().playTracks(radioQueue, i)}>
          {active && playing ? <Pause size={18} /> : <Play size={18} />}
          {t.title}
        </button>
      })}
    </div>
  </Section>
}

export function HomePage() {
  const uiStyle = useSettings((s) => s.settings.uiStyle)
  const [tab, setTabState] = useState<HomeTab>(lastTab)
  const setTab = (next: HomeTab) => {
    lastTab = next
    setTabState(next)
  }
  return (
    <div className="page">
      {uiStyle === 'nebula' && <FlowHero />}
      {uiStyle === 'aura' && <AuraHero />}
      {uiStyle === 'liquid' && <LiquidHero />}
      {uiStyle === 'vinyl' && <VinylHero />}
      {uiStyle === 'eclipse' && <EclipseHero />}
      {uiStyle === 'swell' && <SwellHero />}
      {uiStyle === 'kinetic' && <KineticHero />}
      <div className={uiStyle === 'kinetic' ? 'tabs home-tabs kinetic-tabs' : 'tabs home-tabs'} role="tablist">
        {uiStyle === 'kinetic' && <KineticTabMarker active={tab} />}
        {HOME_TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'is-active' : ''}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'foryou' && <ForYouTab heroAbove={uiStyle !== 'original'} />}
      {tab === 'frequent' && <FrequentTab />}
      {tab === 'top' && <TopPlaylistsTab />}
      <RadioShelf />
    </div>
  )
}

/** heroAbove: шапка микса уже стоит над вкладками (Nebula, Aura), здесь только его треки. */
function ForYouTab({ heroAbove }: { heroAbove: boolean }) {
  const [feed, setFeed] = useState(cachedFeed)
  const [loading, setLoading] = useState(!cachedFeed)
  const history = useLibrary((s) => s.history)
  const playlists = useLibrary((s) => s.playlists)
  const likedCount = useLibrary((s) => s.liked.length)

  const load = async () => {
    setLoading(true)
    try {
      const loaded = await window.nocta.home()
      setFeed(loaded)
      // Лента чарта иногда не отвечает: такой результат не запоминаем, при следующем открытии попробуем снова.
      cachedFeed = loaded.chart.length ? loaded : null
    } catch {
      setFeed({ soundcloud: [], trending: [], chart: [], errors: ['Нет соединения'] })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!cachedFeed) void load()
  }, [])

  const keep = useKeepFilter()
  const recent = history.filter(keep).slice(0, MIX_PREVIEW)
  const offline = !loading && feed && !feed.trending.length && !feed.chart.length && !feed.soundcloud.length
  // Тренды SoundCloud и Audius почти целиком западные и не делятся по странам: это запас на случай, если чарт не загрузился.
  const hasChart = Boolean(feed?.chart.length)

  const chartHint =
    feed?.chartSource === 'yandex'
      ? 'Чарт Яндекс Музыки'
      : feed?.chartSource === 'soundcloud'
        ? 'Из популярных русских плейлистов SoundCloud'
        : 'Чарт Apple Music. Полную версию ищем на SoundCloud и Audius'

  return (
    <>
      {heroAbove ? <MixPreview /> : <MixHero />}
      <NewReleases />

      {recent.length > 0 && (
        <Section title="Недавно играло" icon={<History size={18} />}>
          <CardGrid>
            {recent.map((t, i) => (
              <TrackCard key={t.id} track={t} index={i} list={recent} />
            ))}
          </CardGrid>
        </Section>
      )}

      {playlists.length + likedCount > 0 && (
        <Section title="Ваши плейлисты" icon={<ListMusic size={18} />}>
          <CardGrid>
            {likedCount > 0 && <LikedCard />}
            {playlists.slice(0, MIX_PREVIEW - (likedCount > 0 ? 1 : 0)).map((p) => (
              <PlaylistCard key={p.id} playlist={p} />
            ))}
          </CardGrid>
        </Section>
      )}

      {loading && !feed && (
        <Section title="Популярно в России" icon={<Trophy size={18} />}>
          <CardSkeleton />
        </Section>
      )}

      {offline && (
        <EmptyState
          icon={<WifiOff size={26} />}
          title="Подборки не загрузились"
          text={feed?.errors[0] ?? 'Проверьте соединение. Ваши файлы и плейлисты работают и без него.'}
          action={
            <button type="button" className="btn" onClick={load}>
              <RefreshCw size={15} />
              Повторить
            </button>
          }
        />
      )}

      {feed && hasChart && (
        <Section
          title="Популярно в России"
          icon={<Trophy size={18} />}
          hint={chartHint}
        >
          <CardGrid>
            {feed.chart.filter(keep).slice(0, CHART_LIMIT).map((t, i, list) => (
              <TrackCard key={t.id} track={t} index={i} list={list} />
            ))}
          </CardGrid>
        </Section>
      )}

      {feed && !hasChart && feed.soundcloud.length > 0 && (
        <Section title="В тренде на SoundCloud" icon={<Cloud size={18} />} hint="Полные треки">
          <CardGrid>
            {feed.soundcloud.filter(keep).slice(0, CARD_LIMIT).map((t, i, list) => (
              <TrackCard key={t.id} track={t} index={i} list={list} />
            ))}
          </CardGrid>
        </Section>
      )}

      {feed && !hasChart && feed.trending.length > 0 && (
        <Section title="В тренде на Audius" icon={<Flame size={18} />} hint="Полные треки">
          <CardGrid>
            {feed.trending.filter(keep).slice(0, CARD_LIMIT).map((t, i, list) => (
              <TrackCard key={t.id} track={t} index={i} list={list} />
            ))}
          </CardGrid>
        </Section>
      )}
    </>
  )
}
