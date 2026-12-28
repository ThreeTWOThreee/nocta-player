import { useEffect, useLayoutEffect, useState } from 'react'
import { ChevronDown, ChevronUp, SkipBack, SkipForward, X } from 'lucide-react'
import { IconButton } from './components/ui'
import { islandStyle } from '../../shared/types'
import { Rail, RestartBar, TitleBar } from './components/Chrome'
import { useCurrentTrack } from './components/Controls'
import { MiniPlayer } from './components/MiniPlayer'
import { Wallpaper } from './components/Wallpaper'
import { useWallpaper } from './store/wallpaper'
import { SwellMotion } from './components/SwellMotion'
import { KineticMotion } from './components/Kinetic'
import { NebulaSmoke, TopSearch } from './components/Nebula'
import { AuraSky } from './components/Aura'
import { LiquidLight, LiquidWall } from './components/Liquid'
import { StageBackdrop } from './components/StagePlayer'
import { MOBILE } from './lib/platform'
import {
  Ambient,
  ConfirmDialog,
  EqPanel,
  ImportDialog,
  PlaylistPicker,
  SharePicker,
  Toasts,
  TrackContextMenu
} from './components/Overlays'
import { accentFor, dominantColor, hexToRgb, type Rgb } from './lib/color'
import { applyTheme, currentKind, setSystemDark } from './lib/theme'
import { animateMorph, animateThemeChange } from './lib/transitions'
import { HomePage } from './pages/Home'
import { ArtistPage } from './pages/Artist'
import { CollectionPage } from './pages/Collection'
import { FollowingPage } from './pages/Following'
import { LibraryPage, LikedPage, PlaylistPage } from './pages/Library'
import { ChatPage } from './pages/Chat'
import { FriendPage, FriendPlaylistPage, FriendsPage } from './pages/Friends'
import { FriendContextMenu } from './components/FriendMenu'
import { AtmospherePanel } from './components/AtmospherePanel'
import { SoundpadPanel } from './components/SoundpadPanel'
import { PlaylistContextMenu } from './components/PlaylistMenu'
import { StartupSplash } from './components/StartupSplash'
import { ProfilePage } from './pages/Profile'
import { RoomPage } from './pages/Room'
import { PlayerPage } from './pages/Player'
import { SearchPage } from './pages/Search'
import { SettingsPage } from './pages/Settings'
import { offerLegacyAccessCleanup } from './lib/legacyAccess'
import { useAccount } from './store/account'
import { useLibrary } from './store/library'
import { initPeers } from './lib/peer'
import { initRoom } from './store/room'
import { useFriends } from './store/friends'
import { engine, initPlayer, usePlayer } from './store/player'
import { initSoundpad } from './store/soundpad'
import { useSettings } from './store/settings'
import { toast, useUi } from './store/ui'
import { openProfileLink } from './lib/profileLink'

const VOLUME_STEP = 0.05
const SEEK_STEP_SEC = 5
const INK: Rgb = { r: 20, g: 20, b: 24 }
const MOUSE_BACK = 3
/** Окно скрыто дольше этого: выгружаем страницу. Короткий Alt+Tab ничего не перерисовывает. */
const SLEEP_DELAY_MS = 4000

function useTheme() {
  const theme = useSettings((s) => s.settings.theme)
  const customTheme = useSettings((s) => s.settings.customTheme)
  const motion = useSettings((s) => s.settings.motion)
  const uiStyle = useSettings((s) => s.settings.uiStyle)
  const miniIsland = useSettings((s) => s.settings.miniIsland)
  const liquidTint = useSettings((s) => s.settings.liquidTint)
  const islandScale = useSettings((s) => s.settings.islandScale)
  const auraDockScale = useSettings((s) => s.settings.auraDockScale)
  const uiScale = useSettings((s) => s.settings.uiScale)
  const accentFromCover = useSettings((s) => s.settings.accentFromCover)
  const customAccent = useSettings((s) => s.settings.accent)
  const cover = useCurrentTrack()?.cover
  const [coverColor, setCoverColor] = useState<Rgb | null>(null)
  const [systemTick, setSystemTick] = useState(0)

  useEffect(() => {
    window.nocta.systemIsDark().then((dark) => {
      setSystemDark(dark)
      setSystemTick((n) => n + 1)
    })
    return window.nocta.onSystemTheme((dark) => {
      const update = () => {
        setSystemDark(dark)
        setSystemTick((n) => n + 1)
      }
      if (useSettings.getState().settings.theme === 'system') animateThemeChange(update)
      else update()
    })
  }, [])

  useLayoutEffect(() => applyTheme(theme, customTheme), [theme, customTheme, systemTick])

  useLayoutEffect(() => {
    document.documentElement.dataset.motion = motion
  }, [motion])

  // До отрисовки: иначе первый кадр разметки Nebula успел бы показаться со стилями Original.
  useLayoutEffect(() => {
    document.documentElement.dataset.ui = uiStyle
  }, [uiStyle])

  // Плеер островком, стекло Liquid и размеры панелей, которые меняет правый щелчок.
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.mini = miniIsland || islandStyle(uiStyle) ? 'island' : 'default'
    root.dataset.tint = liquidTint
    root.style.setProperty('--island-scale', String(islandScale / 100))
    root.style.setProperty('--dock-scale', String(auraDockScale / 100))
  }, [uiStyle, miniIsland, liquidTint, islandScale, auraDockScale])

  // Масштаб на уровне окна: CSS-zoom на корне ломал высоту и ширину каркаса.
  useEffect(() => window.nocta.setZoom(uiScale / 100), [uiScale])

  // Смена дня и ночи использует уже рассчитанный цвет без повторной загрузки обложки.
  useEffect(() => {
    if (!accentFromCover || !cover) {
      setCoverColor(null)
      return
    }
    let alive = true
    dominantColor(cover).catch(() => null).then((color) => {
      if (alive) setCoverColor(color)
    })
    return () => { alive = false }
  }, [accentFromCover, cover])

  useLayoutEffect(() => {
    const root = document.documentElement
    const light = currentKind() === 'light'
    const apply = ({ r, g, b }: Rgb) => {
      const c = `${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}`
      root.style.setProperty('--accent', `rgb(${c})`)
      root.style.setProperty('--accent-rgb', c)
    }
    if (accentFromCover && cover && coverColor) {
      apply(accentFor(coverColor, light))
    } else {
      const custom = hexToRgb(customAccent)
      const white = custom.r > 240 && custom.g > 240 && custom.b > 240
      if (white && uiStyle === 'kinetic') apply(hexToRgb(light ? '#006851' : '#86e7cb'))
      else if (white && uiStyle === 'swell') apply(hexToRgb(light ? '#a93717' : '#ff865f'))
      else apply(white ? (light ? INK : custom) : accentFor(custom, light))
    }
  }, [accentFromCover, cover, coverColor, customAccent, uiStyle, theme, customTheme, systemTick])
}

function useKeyboard() {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return
      const target = e.target instanceof HTMLElement ? e.target : document.body
      const typing = target.matches('input:not([type=range]), textarea, select')
      const ui = useUi.getState()
      const p = usePlayer.getState()

      if (e.ctrlKey && e.code === 'KeyF') {
        e.preventDefault()
        if (ui.route.name === 'search') document.querySelector<HTMLInputElement>('.search-bar input')?.select()
        else ui.navigate({ name: 'search' })
        return
      }
      if (e.ctrlKey && e.code === 'Comma') {
        e.preventDefault()
        ui.navigate({ name: 'settings' })
        return
      }
      if (e.altKey && e.code === 'ArrowLeft') {
        e.preventDefault()
        ui.back()
        return
      }
      if (typing || target.isContentEditable) return
      if (target.matches('input[type=range]') && !e.ctrlKey && e.code.startsWith('Arrow')) return
      if (e.repeat && ['Space', 'KeyL', 'KeyM'].includes(e.code)) return

      if (e.ctrlKey && e.code === 'ArrowRight') p.next()
      else if (e.ctrlKey && e.code === 'ArrowLeft') p.prev()
      else if (e.code === 'Space' && !target.matches('button:focus-visible, [role=button]:focus-visible')) p.toggle()
      else if (e.code === 'ArrowRight') seekBy(SEEK_STEP_SEC)
      else if (e.code === 'ArrowLeft') seekBy(-SEEK_STEP_SEC)
      else if (e.code === 'ArrowUp') p.setVolume(Math.min(1, p.volume + VOLUME_STEP))
      else if (e.code === 'ArrowDown') p.setVolume(Math.max(0, p.volume - VOLUME_STEP))
      else if (e.code === 'KeyM') p.toggleMute()
      else if (e.code === 'KeyL') {
        const track = p.queue[p.index]
        if (track) useLibrary.getState().toggleLike(track)
      } else return
      e.preventDefault()
    }
    // Боковая кнопка мыши: в окне без истории браузера её никто другой не обработает.
    const mouseBack = (e: MouseEvent) => {
      if (e.button !== MOUSE_BACK) return
      e.preventDefault()
      useUi.getState().back()
    }
    // После клика пробел управляет музыкой. При навигации Tab сохраняем фокус кнопки.
    const releasePointerFocus = (event: MouseEvent) => {
      const focused = document.activeElement
      if (event.detail && focused instanceof HTMLElement && focused.matches('button, [role=button], input[type=range]') &&
          event.target instanceof Node && focused.contains(event.target)) focused.blur()
    }
    window.addEventListener('click', releasePointerFocus, true)
    window.addEventListener('keydown', handler)
    window.addEventListener('mouseup', mouseBack)
    return () => {
      window.removeEventListener('click', releasePointerFocus, true)
      window.removeEventListener('keydown', handler)
      window.removeEventListener('mouseup', mouseBack)
    }
  }, [])
}

function seekBy(delta: number): void {
  const { queue, seek } = usePlayer.getState()
  if (!queue.length || !engine.duration) return
  seek(Math.max(0, Math.min(engine.duration, engine.position + delta)))
}

function Route() {
  const route = useUi((s) => s.route)
  switch (route.name) {
    case 'home':
      return <HomePage />
    case 'player':
      return <PlayerPage />
    case 'search':
      return <SearchPage />
    case 'library':
      return <LibraryPage />
    case 'playlist':
      return <PlaylistPage id={route.id} />
    case 'artist':
      return <ArtistPage key={route.artist} route={route} />
    case 'following':
      return <FollowingPage />
    case 'liked':
      return <LikedPage />
    case 'collection':
      return <CollectionPage key={route.url} url={route.url} title={route.title} />
    case 'friends':
      return <FriendsPage />
    case 'friend':
      return <FriendPage key={route.pubkey} pubkey={route.pubkey} />
    case 'chat':
      return <ChatPage key={route.pubkey} pubkey={route.pubkey} />
    case 'friend-playlist':
      return <FriendPlaylistPage key={`${route.pubkey}:${route.pid}`} route={route} />
    case 'profile':
      return <ProfilePage />
    case 'room':
      return <RoomPage />
    case 'settings':
      return <SettingsPage />
  }
}

export function App() {
  const [ready, setReady] = useState(false)
  const routeName = useUi((s) => s.route.name)
  const hasTrack = usePlayer((s) => s.queue.length > 0)
  const asleep = useUi((s) => s.asleep)
  const wallpaper = useWallpaper(s => !!s.current && !s.unavailable)
  const uiStyle = useSettings((s) => s.settings.uiStyle)
  const testPlayerMode = useSettings((s) => s.settings.testPlayerMode)
  const stageActive = routeName === 'player' && testPlayerMode && hasTrack && !asleep
  // Каркас Nebula только на компьютере: на телефоне остаются нижние вкладки, меняется лишь вид.
  const nebulaDesk = uiStyle === 'nebula' && !MOBILE && !stageActive
  useTheme()
  useKeyboard()

  useLayoutEffect(() => {
    document.documentElement.dataset.stage = stageActive ? 'on' : 'off'
  }, [stageActive])

  useLayoutEffect(() => {
    document.documentElement.dataset.asleep = asleep ? '1' : '0'
  }, [asleep])

  useEffect(() => {
    let alive = true
    const offSync = window.nocta.onSyncLibrary((patch) => useLibrary.getState().applySync(patch))
    Promise.all([useSettings.getState().load(), useLibrary.getState().load()]).then(() => {
      if (!alive) return
      initPlayer()
      initSoundpad()
      usePlayer.getState().restoreSession()
      setReady(true)
      void useAccount.getState().init()
      void useFriends.getState().init().then(() => {
        initPeers()
        initRoom()
      })
      void offerLegacyAccessCleanup()
    })
    return () => {
      alive = false
      offSync()
    }
  }, [])

  // Кнопка «Назад» Android: шаг по истории страниц, на первой странице программа сворачивается.
  useEffect(() => {
    const onBack = (e: Event) => {
      const ui = useUi.getState()
      if (ui.route.name === 'player' || ui.history.length) {
        e.preventDefault()
        if (ui.history.length) ui.back()
        else ui.navigate({ name: 'home' })
      }
    }
    window.addEventListener('nocta-back', onBack)
    return () => window.removeEventListener('nocta-back', onBack)
  }, [])

  // Окно свернули или убрали в трей: через несколько секунд страница выгружается, кэш картинок сбрасывается.
  // Звук, друзья и комната живут вне React и работают дальше. Вернули окно: страница рисуется заново.
  useEffect(() => {
    let timer = 0
    const set = (hidden: boolean) => {
      window.clearTimeout(timer)
      if (!hidden) return useUi.setState({ asleep: false })
      timer = window.setTimeout(() => {
        useUi.setState({ asleep: true })
        window.setTimeout(() => window.nocta.freeMemory(), 500)
      }, SLEEP_DELAY_MS)
    }
    const onVisibility = () => set(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', onVisibility)
    const off = window.nocta.onWindowVisibility(set)
    return () => {
      off()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  // Ссылка на профиль: та, с которой запустили, и те, что пришли при открытой программе.
  useEffect(() => {
    void window.nocta.takeProfileLink().then((link) => link && openProfileLink(link))
    return window.nocta.onProfileLink(openProfileLink)
  }, [])

  // Новая версия на GitHub: раз за запуск, через несколько секунд, чтобы не мешать открытию.
  useEffect(() => {
    const timer = window.setTimeout(async () => {
      const update = await window.nocta.checkUpdate().catch(() => null)
      if (!update) return
      useUi.getState().askConfirm({
        title: 'Вышла новая версия',
        text: `Nocta ${update.version} уже на GitHub, у вас ${update.current}. Скачайте её и установите поверх: медиатека и настройки сохранятся.`,
        action: 'Скачать',
        cancel: 'Позже',
        tone: 'primary',
        onConfirm: () => window.nocta.openExternal(update.url)
      })
    }, 4000)
    return () => window.clearTimeout(timer)
  }, [])

  // Щелчок по уведомлению Windows о сообщении открывает эту переписку.
  useEffect(() => window.nocta.onOpenChat((pubkey) => useUi.getState().navigate({ name: 'chat', pubkey })), [])

  useEffect(() => {
    const told = new Set<string>()
    let hadOutage = false
    const off = window.nocta.onSourceDown((label) => {
      hadOutage = true
      if (told.has(label)) return
      told.add(label)
      toast(`${label} не отвечает из вашей сети. После смены VPN/обхода подключение обновится само или через Настройки → Источники.`, 'error')
    })
    const autoReconnect = () => {
      if (!hadOutage) return
      hadOutage = false
      told.clear()
      void window.nocta.reconnectSources().catch(() => {})
    }
    window.addEventListener('online', autoReconnect)
    window.addEventListener('focus', autoReconnect)
    return () => {
      off()
      window.removeEventListener('online', autoReconnect)
      window.removeEventListener('focus', autoReconnect)
    }
  }, [])

  const widget = usePlayer(s => s.widget)
  const [folded, setFolded] = useState(false)
  const expanded = !!widget && !folded
  const showMini = hasTrack && routeName !== 'player' && !asleep
  return (
    <div className={`app ${showMini ? 'has-mini' : ''} ${expanded ? 'service-open' : ''}`} data-wallpaper={wallpaper || undefined}>
      {!asleep &&
        (wallpaper ? (
          <Wallpaper />
        ) : stageActive ? (
          <StageBackdrop />
        ) : uiStyle === 'aura' ? (
          <AuraSky />
        ) : uiStyle === 'liquid' ? (
          <LiquidWall />
        ) : (
          <Ambient />
        ))}
      {!stageActive && uiStyle === 'liquid' && <LiquidLight />}
      {!asleep && uiStyle === 'swell' && <SwellMotion />}
      {!asleep && uiStyle === 'kinetic' && <KineticMotion />}
      <TitleBar />
      <RestartBar />
      <div className="body">
        <Rail />
        {/* Обёртка есть всегда: при смене интерфейса страница не создаётся заново. В Original она не даёт рамки (display: contents). */}
        <div className="stage">
          {nebulaDesk && !asleep && !wallpaper && <NebulaSmoke />}
          <main className="content" data-route={routeName}>{ready && !asleep && <Route />}</main>
          {nebulaDesk && routeName !== 'search' && <TopSearch />}
        </div>
        {widget && (
          <aside className="service-player" aria-label="Плеер сервиса">
            <header>
              <IconButton label="Предыдущий трек" onClick={() => usePlayer.getState().prev()}><SkipBack size={18} /></IconButton>
              <IconButton label="Следующий трек" onClick={() => usePlayer.getState().next()}><SkipForward size={18} /></IconButton>
              <button className="btn" onClick={() => window.nocta.openExternal(widget.link)}>Открыть в сервисе</button>
              <IconButton label={folded ? 'Развернуть плеер сервиса' : 'Свернуть плеер сервиса'}
                aria-expanded={expanded} onClick={() => animateMorph('player-morph', () => setFolded((value) => !value))}>
                {folded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
              </IconButton>
              <IconButton label="Закрыть плеер" onClick={() => usePlayer.setState({ widget: null })}><X size={18} /></IconButton>
            </header>
            <iframe hidden={folded} key={widget.embed} title="Плеер сервиса" src={widget.embed} allow="autoplay; encrypted-media; fullscreen" />
          </aside>
        )}
      </div>
      {showMini && <MiniPlayer />}
      <EqPanel />
      <AtmospherePanel />
      <SoundpadPanel />
      <TrackContextMenu />
      <PlaylistContextMenu />
      <PlaylistPicker />
      <SharePicker />
      <ImportDialog />
      <ConfirmDialog />
      <FriendContextMenu />
      <Toasts />
      <StartupSplash ready={ready} />
    </div>
  )
}
