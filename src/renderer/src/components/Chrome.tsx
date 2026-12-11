import {
  ArrowLeft,
  BellRing,
  Copy,
  EyeOff,
  Headphones,
  House,
  Library,
  Menu,
  Minus,
  Moon,
  Pin,
  PinOff,
  Play,
  RotateCw,
  Search,
  Settings,
  Square,
  Sun,
  UserRound,
  Users,
  X
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react'
import { createPortal } from 'react-dom'
import type { SearchSourceId } from '../../../shared/types'
import { toggleDayNight } from '../lib/theme'
import { canAnimate, useExit } from '../lib/transitions'
import { Avatar, displayName } from '../pages/Profile'
import { useLibrary } from '../store/library'
import { useFriends } from '../store/friends'
import { usePlayer } from '../store/player'
import { useSettings } from '../store/settings'
import { MOBILE } from '../lib/platform'
import { useLightKind } from './Aura'
import { Logo } from './Logo'
import { useSizeMenu } from './SizeMenu'
import { useUi, type Route } from '../store/ui'

interface NavItem {
  route: Route
  label: string
  icon: ComponentType<{ size?: number; fill?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>
  /** Заливка подходит только простым фигурам: шестерёнка и лупа превращаются в кляксу. */
  filled?: boolean
}

/** Главное всегда на виду, остальное под «Ещё»: одинаково на компьютере и телефоне. */
const MAIN: NavItem[] = [
  { route: { name: 'home' }, label: 'Главная', icon: House, filled: true },
  { route: { name: 'player' }, label: 'Плеер', icon: Play, filled: true },
  { route: { name: 'search' }, label: 'Поиск', icon: Search },
  { route: { name: 'library' }, label: 'Медиатека', icon: Library }
]
const MORE: NavItem[] = [
  { route: { name: 'following' }, label: 'Подписки', icon: BellRing },
  { route: { name: 'friends' }, label: 'Друзья', icon: Users },
  { route: { name: 'room' }, label: 'Комнаты', icon: Headphones },
  { route: { name: 'settings' }, label: 'Настройки', icon: Settings }
]

const TITLES: Record<Route['name'], string> = {
  home: 'Главная',
  player: 'Плеер',
  search: 'Поиск',
  library: 'Медиатека',
  playlist: 'Плейлист',
  artist: 'Исполнитель',
  following: 'Подписки',
  liked: 'Любимые треки',
  collection: 'Коллекция',
  friends: 'Друзья',
  friend: 'Друг',
  chat: 'Переписка',
  'friend-playlist': 'Плейлист друга',
  profile: 'Мой профиль',
  room: 'Комната',
  settings: 'Настройки'
}

/** Номер версии Nocta: виден в заголовке окна, а в Nebula, где заголовок пустой, под логотипом на панели. */
function useAppVersion(): string {
  const [version, setVersion] = useState('')
  useEffect(() => {
    window.nocta.appInfo().then((info) => setVersion(info.version))
  }, [])
  return version
}

export function TitleBar() {
  const name = useUi((s) => s.route.name)
  const pinned = useSettings((s) => s.settings.alwaysOnTop)
  const privateMode = useSettings((s) => s.settings.privateMode)
  const update = useSettings((s) => s.update)
  const dark = !useLightKind()
  const [maximized, setMaximized] = useState(false)
  const version = useAppVersion()
  const canGoBack = useUi((s) => s.history.length > 0)
  const back = useUi((s) => s.back)

  useEffect(() => window.nocta.onWindowState((s) => setMaximized(s.maximized)), [])

  return (
    <header className="titlebar">
      <div className="titlebar-brand">
        {canGoBack && (
          <button type="button" className="titlebar-back" aria-label="Назад" title="Назад (Alt + ←)" onClick={back}>
            <ArrowLeft size={16} />
          </button>
        )}
        <Logo />
        <span>Nocta</span>
        {version && <small>v{version}</small>}
      </div>
      <div className="titlebar-title">{TITLES[name]}</div>
      <div className="titlebar-actions">
        {privateMode && (
          <button
            type="button"
            className="is-active"
            aria-label="Выключить приватный режим"
            title="Приватный режим включён. Нажмите, чтобы выключить"
            onClick={() => update({ privateMode: false })}
          >
            <EyeOff size={15} />
          </button>
        )}
        <button
          type="button"
          aria-label={dark ? 'Светлая тема' : 'Тёмная тема'}
          title={dark ? 'Светлая тема' : 'Тёмная тема'}
          onClick={(e) => toggleDayNight({ x: e.clientX, y: e.clientY })}
        >
          {dark ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        {!MOBILE && (
        <>
        <button
          type="button"
          className={pinned ? 'is-active' : ''}
          aria-label={pinned ? 'Открепить окно' : 'Поверх всех окон'}
          title={pinned ? 'Открепить окно' : 'Поверх всех окон'}
          onClick={() => update({ alwaysOnTop: !pinned })}
        >
          {pinned ? <PinOff size={15} /> : <Pin size={15} />}
        </button>
        <button type="button" aria-label="Свернуть" title="Свернуть" onClick={() => window.nocta.windowAction('minimize')}>
          <Minus size={16} />
        </button>
        <button
          type="button"
          aria-label={maximized ? 'Восстановить' : 'Развернуть'}
          title={maximized ? 'Восстановить' : 'Развернуть'}
          onClick={() => window.nocta.windowAction('maximize')}
        >
          {maximized ? <Copy size={13} /> : <Square size={13} />}
        </button>
        <button
          type="button"
          className="titlebar-close"
          aria-label="Закрыть"
          title="Закрыть"
          onClick={() => window.nocta.windowAction('close')}
        >
          <X size={16} />
        </button>
        </>
        )}
      </div>
    </header>
  )
}

/** Страница принадлежит разделу: плейлист медиатеке, переписка друзьям. */
function inSection(section: Route['name'], name: Route['name']): boolean {
  return (
    name === section ||
    (section === 'library' && (name === 'playlist' || name === 'liked' || name === 'collection')) ||
    (section === 'search' && name === 'artist') ||
    (section === 'friends' && (name === 'friend' || name === 'chat' || name === 'friend-playlist'))
  )
}

function RailButton({
  item,
  onPick,
  labeled = MOBILE,
  prefix
}: {
  item: NavItem
  onPick?: () => void
  labeled?: boolean
  prefix?: string
}) {
  const name = useUi((s) => s.route.name)
  const navigate = useUi((s) => s.navigate)
  const active = inSection(item.route.name, name)
  // На значке «Друзья» и заявки, и непрочитанные сообщения: и то и другое ждёт ответа.
  const requests = useFriends((s) =>
    item.route.name === 'friends' ? s.incoming.length + Object.values(s.chats).reduce((sum, c) => sum + c.unread, 0) : 0
  )
  const Icon = item.icon
  return (
    <button
      type="button"
      className={`rail-btn ${active ? 'is-active' : ''}`}
      aria-label={item.label}
      aria-current={active ? 'page' : undefined}
      title={item.label}
      onClick={() => {
        navigate(item.route)
        onPick?.()
      }}
    >
      {prefix && <span className="studio-rail-idx">{prefix}</span>}
      <Icon size={prefix ? 16 : 21} fill={active && item.filled ? 'currentColor' : 'none'} strokeWidth={active ? 2.5 : 2} aria-hidden />
      {requests > 0 && <span className="rail-badge">{requests}</span>}
      {labeled && <span className="rail-label">{item.label}</span>}
    </button>
  )
}

/** Профиль есть всегда: в нём лежит статистика, и она работает без регистрации. */
function ProfileButton({ onPick, labeled = MOBILE, named = false }: { onPick?: () => void; labeled?: boolean; named?: boolean }) {
  const profile = useFriends((s) => s.profile)
  const name = useUi((s) => s.route.name)
  const navigate = useUi((s) => s.navigate)
  const active = name === 'profile'
  const user = profile && (profile.avatar || profile.name || profile.nick) ? profile : null
  return (
    <button
      type="button"
      className={`rail-btn ${active ? 'is-active' : ''}`}
      aria-label="Профиль"
      aria-current={active ? 'page' : undefined}
      title="Профиль"
      onClick={() => {
        navigate({ name: 'profile' })
        onPick?.()
      }}
    >
      {user ? <Avatar user={user} size={MOBILE ? 24 : 30} /> : <UserRound size={21} strokeWidth={active ? 2.6 : 2} aria-hidden />}
      {labeled && <span className="rail-label">{named && user ? displayName(user) : 'Профиль'}</span>}
    </button>
  )
}

/** Лента главной, микс и кэши собраны со старым набором источников: честнее перезапустить, чем показывать смесь. */
export function RestartBar() {
  const changed = useSettings((s) =>
    (Object.keys(s.settings.sources) as SearchSourceId[]).some((id) => s.settings.sources[id] !== s.startSources[id])
  )
  const [busy, setBusy] = useState(false)
  if (!changed) return null
  const restart = async () => {
    setBusy(true)
    await useLibrary.getState().flush().catch(() => {})
    await window.nocta.relaunch().catch(() => setBusy(false))
  }
  return (
    <div className="restart-bar" role="status">
      <span>Источники изменены. Перезапустите Nocta, чтобы изменения применились везде</span>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={restart}>
        <RotateCw size={14} />
        {busy ? 'Перезапускаем…' : 'Перезапустить'}
      </button>
    </div>
  )
}

/** Сколько ждёт ответа у друзей: заявки и непрочитанные. Видно на «Ещё», пока раздел спрятан. */
function useFriendsWaiting(): number {
  return useFriends((s) => s.incoming.length + Object.values(s.chats).reduce((sum, c) => sum + c.unread, 0))
}

/**
 * «Ещё»: остальные разделы. На телефоне шторка снизу плиткой, на компьютере меню рядом с панелью.
 * Закрывается выбором, щелчком мимо, Esc и кнопкой «Назад» телефона.
 */
function MoreButton({ labeled = MOBILE }: { labeled?: boolean }) {
  const name = useUi((s) => s.route.name)
  const waiting = useFriendsWaiting()
  const [open, setOpen] = useState(false)
  const [closing, exit] = useExit()
  const active = name === 'profile' || MORE.some((i) => inSection(i.route.name, name))
  // Мимо, Esc и «Назад» закрывают плавно. Выбор раздела закрывает сразу: дальше идёт переход страницы.
  const dismiss = () => exit(() => setOpen(false))
  useEffect(() => {
    if (!open) return
    const back = (e: Event) => {
      e.preventDefault()
      e.stopImmediatePropagation()
      dismiss()
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && dismiss()
    window.addEventListener('nocta-back', back, true)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('nocta-back', back, true)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  const close = () => setOpen(false)
  return (
    <>
      <button
        type="button"
        className={`rail-btn ${active || open ? 'is-active' : ''}`}
        aria-label="Ещё"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Ещё"
        onClick={() => (open ? dismiss() : setOpen(true))}
      >
        <Menu size={21} strokeWidth={active ? 2.6 : 2} aria-hidden />
        {waiting > 0 && !open && <span className="rail-badge">{waiting}</span>}
        {labeled && <span className="rail-label">Ещё</span>}
      </button>
      {/* В body: у нижней панели телефона размытый фон, он запирает шторку в своём слое под мини-плеером. */}
      {open &&
        createPortal(
        <>
          <div className={`more-scrim ${closing ? 'is-closing' : ''}`} onClick={dismiss} />
          <div className={`${MOBILE ? 'more-sheet' : 'more-pop'} ${closing ? 'is-closing' : ''}`} role="dialog" aria-label="Ещё разделы">
            {MOBILE && <span className="more-grip" aria-hidden="true" />}
            <div className="more-grid">
              <ProfileButton onPick={close} labeled />
              {MORE.map((item) => (
                <RailButton key={item.label} item={item} onPick={close} labeled />
              ))}
            </div>
          </div>
        </>,
          document.body
        )}
    </>
  )
}

/** Nebula на компьютере: места хватает, поэтому все разделы на виду с подписями, профиль и настройки внизу. */
function NebulaRail() {
  const settings = MORE.find((item) => item.route.name === 'settings')!
  const version = useAppVersion()
  return (
    <nav className="rail nebula-rail" aria-label="Разделы">
      <div className="nebula-brand">
        <Logo size={26} />
        <span>Nocta</span>
        {version && <small>v{version}</small>}
      </div>
      <div className="rail-group">
        {MAIN.map((item) => (
          <RailButton key={item.label} item={item} labeled />
        ))}
      </div>
      <div className="rail-group nebula-more">
        {MORE.filter((item) => item !== settings).map((item) => (
          <RailButton key={item.label} item={item} labeled />
        ))}
      </div>
      <div className="nebula-me">
        <ProfileButton labeled named />
        <RailButton item={settings} labeled={false} />
      </div>
    </nav>
  )
}

/**
 * Подсветка открытого раздела, которая переезжает между кнопками, а не появляется заново: ширина панели
 * не меняется, значки стоят на месте. Положение и ширина берутся у кнопки .is-active. stretch: на ходу
 * капля вытягивается и сплющивается, как жидкость (Liquid).
 */
function useSlidingLight(route: string, stretch = false) {
  const nav = useRef<HTMLElement>(null)
  const light = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const box = nav.current
    const glow = light.current
    if (!box || !glow) return
    const place = (animate: boolean) => {
      const active = box.querySelector<HTMLElement>('.rail-btn.is-active')
      glow.style.opacity = active ? '' : '0'
      if (!active) return
      // Первое появление и изменение размера окна без анимации: подсветка просто стоит на месте.
      if (!animate) glow.style.transition = 'none'
      glow.style.width = `${active.offsetWidth}px`
      glow.style.transform = `translateX(${active.offsetLeft}px)`
      if (!animate) {
        void glow.offsetWidth
        glow.style.transition = ''
      } else if (stretch && canAnimate()) {
        glow.animate([{ scale: '1 1' }, { scale: '1.16 0.84', offset: 0.35 }, { scale: '0.96 1.05', offset: 0.7 }, { scale: '1 1' }], {
          duration: 520,
          easing: 'ease-out'
        })
      }
    }
    place(Boolean(glow.dataset.placed))
    glow.dataset.placed = '1'
    // ResizeObserver зовёт сразу при подписке: без проверки ширины он гасил бы анимацию переезда.
    let width = box.offsetWidth
    const observer = new ResizeObserver(() => {
      if (box.offsetWidth === width) return
      width = box.offsetWidth
      place(false)
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [route, stretch])
  return { nav, light }
}

/**
 * Aura на компьютере: все разделы стеклянной капсулой по центру заголовка окна, над небом. Только значки
 * с подсказкой: капсула одной ширины, по ней скользит подсветка. Правый щелчок открывает размер капсулы.
 */
function AuraRail() {
  const settings = MORE.find((item) => item.route.name === 'settings')!
  const route = useUi((s) => s.route.name)
  const { nav, light } = useSlidingLight(route)
  const size = useSizeMenu('dock')
  return (
    <nav ref={nav} className="rail aura-dock" aria-label="Разделы" onContextMenu={size.open}>
      <span ref={light} className="dock-light" aria-hidden="true" />
      {MAIN.map((item) => (
        <RailButton key={item.label} item={item} labeled={false} />
      ))}
      <span className="aura-dock-gap" aria-hidden="true" />
      {MORE.filter((item) => item !== settings).map((item) => (
        <RailButton key={item.label} item={item} labeled={false} />
      ))}
      <ProfileButton labeled={false} />
      <RailButton item={settings} labeled={false} />
      {size.menu}
    </nav>
  )
}

/**
 * Liquid на компьютере: вкладки капсулой жидкого стекла внизу по центру, как на айфоне. Подпись под значком,
 * остальные разделы под «Ещё». Капля подсветки перетекает к открытой вкладке и на ходу вытягивается.
 */
function LiquidRail() {
  const route = useUi((s) => s.route.name)
  const { nav, light } = useSlidingLight(route, true)
  return (
    <nav ref={nav} className="rail liquid-tabs" aria-label="Разделы">
      <span ref={light} className="dock-light" aria-hidden="true" />
      {MAIN.map((item) => (
        <RailButton key={item.label} item={item} labeled />
      ))}
      <MoreButton labeled />
    </nav>
  )
}

/** Bloom на компьютере: парящая стеклянная капсула слева с мягким свечением. */
function BloomRail() {
  return (
    <nav className="rail bloom-rail" aria-label="Разделы">
      <div className="rail-group">
        <RailButton item={MAIN[0]} />
      </div>
      <div className="rail-group rail-main">
        {MAIN.slice(1).map((item) => (
          <RailButton key={item.label} item={item} />
        ))}
      </div>
      <div className="rail-group">
        <MoreButton />
      </div>
    </nav>
  )
}

/** Studio на компьютере: верхняя архитектурная консоль навигации с нумерованными вкладками. */
function StudioRail() {
  const settings = MORE.find((item) => item.route.name === 'settings')!
  const playing = usePlayer((s) => s.playing)
  return (
    <nav className="rail studio-rail" aria-label="Разделы">
      <div className="studio-rail-brand" aria-hidden="true">
        <i className={`studio-led ${playing ? 'is-on' : ''}`} />
        <span>STUDIO</span>
      </div>
      <div className="studio-rail-nav">
        {MAIN.map((item, i) => (
          <RailButton key={item.label} item={item} labeled prefix={String(i + 1).padStart(2, '0')} />
        ))}
      </div>
      <div className="studio-rail-right">
        {MORE.filter((item) => item !== settings).map((item) => (
          <RailButton key={item.label} item={item} labeled={false} />
        ))}
        <ProfileButton labeled={false} />
        <RailButton item={settings} labeled={false} />
      </div>
    </nav>
  )
}

export function Rail() {
  const ready = useSettings((s) => s.ready)
  const uiStyle = useSettings((s) => s.settings.uiStyle)
  // До чтения настроек неизвестно, какой интерфейс рисовать: пустая панель вместо мелькания чужого вида.
  // Страница в это время тоже ещё пустая, она ждёт тех же настроек.
  if (!ready) return <nav className="rail" aria-label="Разделы" />
  if (uiStyle === 'nebula' && !MOBILE) return <NebulaRail />
  if (uiStyle === 'aura' && !MOBILE) return <AuraRail />
  if (uiStyle === 'liquid' && !MOBILE) return <LiquidRail />
  if (uiStyle === 'bloom' && !MOBILE) return <BloomRail />
  if (uiStyle === 'studio' && !MOBILE) return <StudioRail />
  return (
    <nav className="rail" aria-label="Разделы">
      {/* Главная наверху, как было до 0.13: на телефоне группы растворяются в одну строку. */}
      <div className="rail-group">
        <RailButton item={MAIN[0]} />
      </div>
      <div className="rail-group rail-main">
        {MAIN.slice(1).map((item) => (
          <RailButton key={item.label} item={item} />
        ))}
      </div>
      <div className="rail-group">
        <MoreButton />
      </div>
    </nav>
  )
}
