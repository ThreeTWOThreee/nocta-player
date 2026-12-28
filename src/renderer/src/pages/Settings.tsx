import {
  CircleUserRound,
  ExternalLink,
  UserPlus,
  UserRound,
  UsersRound,
  Check,
  Database,
  Folder,
  FolderPlus,
  Info,
  Keyboard,
  Monitor,
  Palette,
  Plug,
  Radio,
  RefreshCw,
  Search,
  Shield,
  SlidersHorizontal,
  Trash2,
  Volume2,
  X,
  type LucideIcon
} from 'lucide-react'
import { Children, createContext, isValidElement, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { contrastRatio, THEMES, type CustomTheme, type ThemeId } from '../../../shared/themes'
import { islandStyle, SOURCE_META, type MotionMode, type SearchSourceId, type Settings, type SourceScope, type SpotifyStatus, type UiStyle } from '../../../shared/types'
import { IconButton, Slider, Toggle } from '../components/ui'
import { SwellPreview } from '../components/SwellWave'
import { WallpaperPicker } from '../components/Wallpaper'
import { KineticTabMarker } from '../components/Kinetic'
import { SourceMark } from '../components/SourceMark'
import { AccountSection } from '../components/Account'
import { removeLegacyAccess } from '../lib/legacyAccess'
import { applyTheme, changeTheme, changeUiStyle } from '../lib/theme'
import { useLibrary } from '../store/library'
import { useSettings } from '../store/settings'
import { useSoundpad } from '../store/soundpad'
import { toast, useUi } from '../store/ui'
import { useRescan } from './Library'
import { MOBILE, LINUX, ON_THIS_DEVICE, sourceNote } from '../lib/platform'
import { profileLink } from '../../../shared/friends'
import { DEVELOPER_PUBKEY, type CensusUser } from '../../../shared/census'
import { openProfileLink } from '../lib/profileLink'
import { useFriends } from '../store/friends'
import { Avatar } from './Profile'
import developerAvatar from '../assets/developer.webp'

interface Category {
  id: string
  label: string
  icon: LucideIcon
  render(): ReactNode
}

const SHORTCUTS: [string, string][] = [
  ['Пробел', 'Пауза и воспроизведение'],
  ['Ctrl + → / ←', 'Следующий и предыдущий трек'],
  ['→ / ←', 'Перемотка на 5 секунд'],
  ['↑ / ↓', 'Громкость'],
  ['M', 'Без звука'],
  ['L', 'В любимые'],
  ['Alt + ←', 'Назад'],
  ['Ctrl + F', 'Поиск'],
  ['Ctrl + ,', 'Настройки']
]

const PLAYER_LAYOUTS: [Settings['playerLayout'], string][] = [
  ['full', 'Полный'],
  ['minimal', 'Минимальный']
]

const LIQUID_TINTS: [Settings['liquidTint'], string][] = [
  ['clear', 'Прозрачное'],
  ['tinted', 'Тонированное']
]

const VINYL_RPMS: [Settings['vinylRpm'], string][] = [
  ['33', '33⅓'],
  ['45', '45']
]

const MOTION_OPTIONS: [MotionMode, string][] = [
  ['smooth', 'Плавные'],
  ['fast', 'Быстрые'],
  ['off', 'Выключены'],
  ['system', 'Как в Windows']
]

const ACTIVITY_OPTIONS: [Settings['activityAudience'], string][] = [
  ['nobody', 'Никому'],
  ['friends', 'Друзьям']
]

const INVITE_OPTIONS: [Settings['playlistInvites'], string][] = [
  ['allow', 'Сразу'],
  ['ask', 'Спрашивать'],
  ['deny', 'Никто']
]

const INVITE_HINTS: Record<Settings['playlistInvites'], string> = {
  allow: 'Друзья добавляют вас в плейлист без вопросов',
  ask: 'Вы попадёте в плейлист только после согласия',
  deny: 'Друзья не смогут вас пригласить'
}

/** Текст поиска по настройкам: строки, которые ему не подходят, не рисуются. */
const QueryContext = createContext('')

function useVisible(title: string, hint?: ReactNode): boolean {
  const query = useContext(QueryContext).trim().toLowerCase()
  if (!query) return true
  return `${title} ${typeof hint === 'string' ? hint : ''}`.toLowerCase().includes(query)
}

const INLINE_INPUTS = new Set(['checkbox', 'color', 'range'])

/**
 * Поле ввода, список или переключатель вариантов: на телефоне они встают под подпись, в строку сжимаются
 * до нечитаемого. Раньше это решал CSS :has(), но WebView старше Chrome 105 его не понимает.
 */
function stacks(children: ReactNode): boolean {
  return Children.toArray(children).some((child) => {
    if (!isValidElement(child)) return false
    if (child.type === Segmented || child.type === 'select' || child.type === 'textarea' || child.type === OutputDevices) return true
    return child.type === 'input' && !INLINE_INPUTS.has(String((child.props as { type?: string }).type ?? 'text'))
  })
}

function Row({ title, hint, stack, children }: { title: string; hint?: ReactNode; stack?: boolean; children: ReactNode }) {
  if (!useVisible(title, hint)) return null
  return (
    <div className={(stack ?? stacks(children)) ? 'setting-row setting-row-stack' : 'setting-row'}>
      <div className="setting-text">
        <span>{title}</span>
        {hint && <small>{hint}</small>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  )
}

function Group({ title, note, children }: { title?: string; note?: string; children: ReactNode }) {
  const searching = useContext(QueryContext).trim().length > 0
  const ref = useRef<HTMLElement>(null)
  // Группа без строк (всё отфильтровано поиском) прячется. Без :has(): старый WebView на телефонах его не знает.
  useLayoutEffect(() => {
    const el = ref.current
    if (el) el.toggleAttribute('data-empty', !el.querySelector('.settings-card')?.childElementCount)
  })
  return (
    <section ref={ref} className="settings-group">
      {title && <h2>{title}</h2>}
      {note && !searching && <p className="settings-group-note">{note}</p>}
      <div className="settings-card">{children}</div>
    </section>
  )
}

type BoolField = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

/** Вся строка нажимается как переключатель: не надо целиться в маленький рычажок. */
function BoolRow({ field, title, hint }: { field: BoolField; title: string; hint?: string }) {
  const value = useSettings((s) => s.settings[field])
  const update = useSettings((s) => s.update)
  if (!useVisible(title, hint)) return null
  return (
    <button
      type="button"
      className="setting-row"
      role="switch"
      aria-checked={value}
      onClick={() => update({ [field]: !value })}
    >
      <span className="setting-text">
        <span>{title}</span>
        {hint && <small>{hint}</small>}
      </span>
      <span className={`toggle ${value ? 'is-on' : ''}`} aria-hidden="true">
        <span />
      </span>
    </button>
  )
}

function Segmented<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange
}: {
  label: string
  value: T
  options: [T, string][]
  disabled?: boolean
  onChange(value: T): void
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          disabled={disabled}
          className={value === id ? 'is-active' : ''}
          onClick={() => onChange(id)}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

function ThemeCard({ id, name, swatch }: { id: ThemeId; name: string; swatch?: [string, string, string] }) {
  const active = useSettings((s) => s.settings.theme === id)
  const pick = () => changeTheme(id)
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      className={`theme-card ${active ? 'is-active' : ''}`}
      onClick={pick}
    >
      <div className={`theme-preview ${swatch ? '' : 'is-system'}`} style={swatch ? { background: swatch[0] } : undefined}>
        {swatch && (
          <>
            <i className="tp-rail" style={{ background: swatch[1] }} />
            <span className="tp-body">
              <i className="tp-line" style={{ background: swatch[2], width: '56%' }} />
              <i className="tp-card" style={{ background: swatch[1] }} />
            </span>
          </>
        )}
      </div>
      <span className="theme-name">
        {active && <Check size={14} />}
        {name}
      </span>
    </button>
  )
}

const UI_STYLES: [UiStyle, string, string][] = [
  ['original', 'Original', 'Привычный вид Nocta: панель значков и плавающий плеер'],
  ['nebula', 'Nebula', 'Свечение, крупные заголовки и плеер во всю ширину'],
  ['aura', 'Aura', 'Стекло над светом обложки, который дышит в такт музыке'],
  ['liquid', 'Liquid', 'Жидкое стекло как на айфоне: вкладки и плеер капсулами внизу'],
  ['vinyl', 'Vinyl', 'Проигрыватель: обложка крутится пластинкой, её можно крутить рукой'],
  ['eclipse', 'Eclipse', 'Солнечное затмение, медные акценты и компактный плеер'],
  ['swell', 'Swell', 'Волна выбора треков, рельефная шкала времени и тёплая палитра'],
  ['kinetic', 'Kinetic', 'Лента обложек с жестами, смена вида каталога и очередь сбоку']
]

/** Схема интерфейса из простых фигур: в цветах текущей темы, чтобы было видно, как он ляжет на неё. */
function UiPreview({ id }: { id: UiStyle }) {
  if (id === 'original') {
    return (
      <span className="ui-preview is-original" aria-hidden="true">
        <span className="up-rail">
          <i />
          <i />
          <i />
        </span>
        <span className="up-main">
          <i className="up-hero" />
          <span className="up-cards">
            <i />
            <i />
            <i />
          </span>
          <i className="up-mini" />
        </span>
      </span>
    )
  }
  if (id === 'liquid') {
    return (
      <span className="ui-preview is-liquid" aria-hidden="true">
        <i className="up-wall" />
        <i className="up-card" />
        <i className="up-pill" />
        <i className="up-tabbar" />
      </span>
    )
  }
  if (id === 'vinyl') {
    return (
      <span className="ui-preview is-vinyl" aria-hidden="true">
        <i className="up-sleeve" />
        <i className="up-record" />
        <i className="up-arm" />
      </span>
    )
  }
  if (id === 'swell') return <SwellPreview />
  if (id === 'kinetic') return <span className="ui-preview is-kinetic" aria-hidden="true" />
  if (id === 'eclipse') return <span className="ui-preview is-eclipse" aria-hidden="true" />
  if (id === 'aura') {
    return (
      <span className="ui-preview is-aura" aria-hidden="true">
        <i className="up-sky" />
        <i className="up-dock" />
        <i className="up-word" />
        <span className="up-moons">
          <i />
          <i />
          <i />
        </span>
        <i className="up-island" />
      </span>
    )
  }
  return (
    <span className="ui-preview is-nebula" aria-hidden="true">
      <span className="up-side">
        <i className="up-logo" />
        <i className="up-nav is-on" />
        <i className="up-nav" />
        <i className="up-nav" />
      </span>
      <span className="up-panel">
        <i className="up-search" />
        <i className="up-glow" />
        <i className="up-title" />
      </span>
      <i className="up-bar" />
    </span>
  )
}

function UiStylePicker() {
  const value = useSettings((s) => s.settings.uiStyle)
  return (
    <div className="ui-style-grid" role="radiogroup" aria-label="Интерфейс">
      {UI_STYLES.map(([id, name, hint]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          className={`ui-style-card ${value === id ? 'is-active' : ''}`}
          onClick={() => value !== id && changeUiStyle(id)}
        >
          <UiPreview id={id} />
          <span className="theme-name">
            {value === id && <Check size={14} />}
            {name}
          </span>
          <small>{hint}</small>
        </button>
      ))}
    </div>
  )
}

/** Размер панели в процентах: на ходу меняется только окно, в файл настроек пишется при отпускании. */
function PanelScaleRow({ field, title, hint }: { field: 'islandScale' | 'auraDockScale'; title: string; hint: string }) {
  const value = useSettings((s) => s.settings[field])
  const update = useSettings((s) => s.update)
  const preview = (next: number) => {
    const { settings, replace } = useSettings.getState()
    replace({ ...settings, [field]: next })
  }
  return (
    <Row title={title} hint={`${value}%. ${hint}`}>
      <Slider label={title} value={value} min={80} max={150} step={5} onChange={preview} onCommit={(v) => update({ [field]: v })} />
    </Row>
  )
}

/**
 * Масштаб меняет размер самого ползунка: если применять его на ходу, значение убегает из-под курсора.
 * Поэтому при перетаскивании меняется только подпись, а окно масштабируется при отпускании.
 */
function ScaleRow() {
  const uiScale = useSettings((s) => s.settings.uiScale)
  const update = useSettings((s) => s.update)
  const [draft, setDraft] = useState<number | null>(null)
  const shown = draft ?? uiScale
  return (
    <Row title="Масштаб интерфейса" hint={`${shown}%`}>
      <Slider
        label="Масштаб интерфейса"
        value={shown}
        min={80}
        max={130}
        step={5}
        onChange={setDraft}
        onCommit={(value) => {
          setDraft(null)
          if (value !== uiScale) update({ uiScale: value })
        }}
      />
    </Row>
  )
}

/** Меньше этого основной текст на фоне читать трудно (WCAG AA). */
const READABLE_CONTRAST = 4.5
/** Цвет в окне выбора меняется на каждое движение мыши: в файл настроек он пишется, когда движение остановилось. */
const THEME_SAVE_DELAY_MS = 250

const CUSTOM_COLORS: [keyof CustomTheme, string, string][] = [
  ['bg', 'Фон', 'Цвет окна'],
  ['surface', 'Панели', 'Карточки, меню и всплывающие окна'],
  ['text', 'Текст', 'Подписи и вторичный текст Nocta подберёт сама']
]

/** Своя тема: три цвета, изменения видны сразу. Акцент в неё не входит, он настраивается в группе «Цвет». */
function CustomThemeEditor() {
  const saved = useSettings((s) => s.settings.customTheme)
  const update = useSettings((s) => s.update)
  const [draft, setDraft] = useState(saved)
  const pending = useRef<{ timer: number; value: CustomTheme } | null>(null)

  useEffect(() => setDraft(saved), [saved])

  const flush = () => {
    if (!pending.current) return
    window.clearTimeout(pending.current.timer)
    update({ customTheme: pending.current.value })
    pending.current = null
  }
  // Ушли со страницы, не дождавшись паузы: последний цвет всё равно сохраняется.
  useEffect(() => flush, [])

  const change = (next: CustomTheme) => {
    setDraft(next)
    applyTheme('custom', next)
    if (pending.current) window.clearTimeout(pending.current.timer)
    pending.current = { value: next, timer: window.setTimeout(flush, THEME_SAVE_DELAY_MS) }
  }

  const contrast = contrastRatio(draft.text, draft.bg)
  return (
    <Group title="Своя тема" note="Три цвета, остальное Nocta подберёт сама. Акцент настраивается ниже, в группе «Цвет»">
      <Row title="Основа" hint="Взять цвета готовой темы и менять их дальше">
        <select
          value=""
          aria-label="Основа своей темы"
          onChange={(e) => {
            const base = THEMES.find((t) => t.id === e.target.value)
            if (base) change({ bg: base.swatch[0], surface: base.swatch[1], text: base.swatch[2] })
          }}
        >
          <option value="" disabled>
            Выбрать…
          </option>
          {THEMES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </Row>
      {CUSTOM_COLORS.map(([key, title, hint]) => (
        <Row key={key} title={title} hint={hint}>
          <input type="color" value={draft[key]} aria-label={`${title}: цвет`} onChange={(e) => change({ ...draft, [key]: e.target.value })} />
        </Row>
      ))}
      {contrast < READABLE_CONTRAST && (
        <p className="setting-warn" role="status">
          Текст плохо читается на этом фоне: контраст {contrast.toFixed(1)} при нужных {READABLE_CONTRAST.toLocaleString('ru-RU')}. Сделайте текст или фон
          контрастнее.
        </p>
      )}
    </Group>
  )
}

function AppearanceSection() {
  const s = useSettings((state) => state.settings)
  const update = useSettings((state) => state.update)
  const showThemes = useVisible('Тема оформления день ночь светлая тёмная своя')
  const showUi = useVisible('Интерфейс вид Original Nebula Aura Liquid Vinyl Eclipse Kinetic Swell')
  const showWallpaper = useVisible('Свой фон плеера фото видео картинка обои файл ссылка видимость фона')
  const custom = s.customTheme
  return (
    <>
      {showWallpaper && <Group title="Свой фон"><WallpaperPicker /></Group>}
      {showUi && (
        <Group title="Интерфейс" note="Меняет весь вид программы. Медиатека, настройки и цветовая тема остаются прежними">
          <UiStylePicker />
        </Group>
      )}
      {showThemes && (
        <Group title="Тема">
          <div className="theme-grid" role="radiogroup" aria-label="Тема оформления">
            <ThemeCard id="system" name="Как в системе" />
            {THEMES.map((t) => (
              <ThemeCard key={t.id} id={t.id} name={t.name} swatch={t.swatch} />
            ))}
            <ThemeCard id="custom" name="Своя" swatch={[custom.bg, custom.surface, custom.text]} />
          </div>
        </Group>
      )}
      {s.theme === 'custom' && <CustomThemeEditor />}
      <Group title="Плеер">
        <Row title="Вид плеера" hint="Минимальный: обложка, название, полоса времени и управление с повтором и перемешиванием. Остальное под «Больше кнопок», выбранный вид запоминается">
          <Segmented label="Вид плеера" value={s.playerLayout} options={PLAYER_LAYOUTS} onChange={(playerLayout) => update({ playerLayout })} />
        </Row>
        <BoolRow
          field="testPlayerMode"
          title="Тестовый Live-режим плеера"
          hint="Экспериментальный экран: слева обложка и живые виджеты (звук, очередь, активность, друзья), справа крупный синхронный текст"
        />
        {!islandStyle(s.uiStyle) && (
          <BoolRow field="miniIsland" title="Плеер островком" hint="Плеер внизу по центру, скруглённый и крупнее, как в Aura" />
        )}
        {!MOBILE && (s.miniIsland || islandStyle(s.uiStyle)) && (
          <PanelScaleRow field="islandScale" title="Размер плеера" hint="Или правый щелчок по самому плееру" />
        )}
      </Group>
      {s.uiStyle === 'kinetic' && (
        <Group title="Kinetic">
          <BoolRow field="kineticList" title="Показывать списком" hint="В поиске и медиатеке. Можно переключить прямо на странице" />
          {!MOBILE && <BoolRow field="kineticSplit" title="Очередь рядом с плеером" hint="В полном виде на широком экране очередь прокручивается отдельно" />}
        </Group>
      )}
      {s.uiStyle === 'aura' && (
        <Group title="Aura">
          {!MOBILE && <PanelScaleRow field="auraDockScale" title="Размер панели разделов" hint="Или правый щелчок по самой панели" />}
          <BoolRow field="auraPulse" title="Небо пульсирует в такт" hint="На ударах баса небо чуть раздувается и светлеет. Только на компьютере" />
        </Group>
      )}
      {s.uiStyle === 'liquid' && (
        <Group title="Liquid">
          <Row title="Стекло" hint="Прозрачное показывает, что под ним, как в iOS. Тонированное плотнее и читается лучше">
            <Segmented label="Стекло" value={s.liquidTint} options={LIQUID_TINTS} onChange={(liquidTint) => update({ liquidTint })} />
          </Row>
        </Group>
      )}
      {s.uiStyle === 'vinyl' && (
        <Group title="Vinyl">
          <Row title="Скорость пластинки" hint="Оборотов в минуту: как быстро крутится пластинка в плеере">
            <Segmented label="Скорость пластинки" value={s.vinylRpm} options={VINYL_RPMS} onChange={(vinylRpm) => update({ vinylRpm })} />
          </Row>
        </Group>
      )}
      <Group title="Цвет">
        <BoolRow field="accentFromCover" title="Цвет от обложки" hint="Акцент подстраивается под текущий трек" />
        <Row title="Свой акцентный цвет" hint="Для чёрно-белых обложек или если цвет от обложки выключен">
          <input
            type="color"
            value={s.accent}
            aria-label="Акцентный цвет"
            onChange={(e) => update({ accent: e.target.value })}
          />
        </Row>
        <BoolRow field="ambient" title="Фон из обложки" hint="Мягкое свечение за интерфейсом" />
        {!MOBILE && <BoolRow field="visualizer" title="Визуализатор" hint="Спектр за кнопками плеера" />}
      </Group>
      <Group title="Анимации">
        <Row
          title="Анимации интерфейса"
          hint="Переходы между экранами, смена темы, отклик кнопок. Работают, даже если анимации выключены в Windows, кроме варианта «Как в Windows»"
        >
          <Segmented
            label="Анимации"
            value={s.motion}
            options={MOTION_OPTIONS}
            onChange={(motion) => update({ motion })}
          />
        </Row>
      </Group>
      {!MOBILE && (
        <Group title="Размер">
          <ScaleRow />
        </Group>
      )}
    </>
  )
}

function OutputDevices() {
  const value = useSettings((s) => s.settings.outputDevice)
  const update = useSettings((s) => s.update)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])

  useEffect(() => {
    navigator.mediaDevices
      .enumerateDevices()
      .then((list) => setDevices(list.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'communications')))
      .catch(() => setDevices([]))
  }, [])

  return (
    <select value={value} aria-label="Устройство вывода" onChange={(e) => update({ outputDevice: e.target.value })}>
      <option value="default">Как в системе</option>
      {devices
        .filter((d) => d.deviceId !== 'default')
        .map((d) => (
          <option key={d.deviceId} value={d.deviceId}>
            {d.label || 'Устройство вывода'}
          </option>
        ))}
    </select>
  )
}

function AudioSection() {
  const crossfadeSec = useSettings((s) => s.settings.crossfadeSec)
  const update = useSettings((s) => s.update)
  const setEqOpen = useUi((s) => s.setEqOpen)
  const setSoundpadOpen = useSoundpad((s) => s.setOpen)
  const soundpadActive = useSoundpad((s) => s.active)
  return (
    <>
      <Group title="Вывод">
        {/* WebView на телефоне не умеет выбирать устройство вывода: звук идёт туда, куда направит система. */}
        {!MOBILE && (
          <Row title="Устройство вывода">
            <OutputDevices />
          </Row>
        )}
        {!MOBILE && (
          <Row
            title="В микрофон (Soundpad)"
            hint="Воспроизводить музыку прямо в микрофон для Discord и игр, с подмешиванием вашего голоса и горячей клавишей"
          >
            <button
              type="button"
              className={`btn ${soundpadActive ? 'btn-primary' : ''}`}
              onClick={() => setSoundpadOpen(true)}
            >
              <Radio size={15} />
              {soundpadActive ? 'В эфире' : 'Настроить'}
            </button>
          </Row>
        )}
        <BoolRow field="normalize" title="Выравнивание громкости" hint="Сглаживает разницу между треками" />
      </Group>
      <Group title="Воспроизведение">
        <Row title="Кроссфейд" hint={crossfadeSec ? `${crossfadeSec} сек` : 'Выключен'}>
          <Slider
            label="Кроссфейд"
            value={crossfadeSec}
            min={0}
            max={12}
            step={1}
            onChange={(v) => update({ crossfadeSec: v })}
          />
        </Row>
        <BoolRow field="preservePitch" title="Сохранять тональность" hint="При изменении скорости голос не меняется" />
        <BoolRow field="resumeSession" title="Продолжать с места остановки" hint="Запоминает очередь и позицию" />
        <BoolRow field="autoContinue" title="Бесконечная лента" hint="Когда очередь подходит к концу, Nocta дописывает похожие треки" />
      </Group>
      <Group title="Эффекты">
        <Row title="Эквалайзер и эффекты" hint="10 полос, пресеты, реверберация, 8D-звук">
          <button type="button" className="btn" onClick={() => setEqOpen(true)}>
            <SlidersHorizontal size={15} />
            Открыть
          </button>
        </Row>
      </Group>
    </>
  )
}

function SourcesSection() {
  const sources = useSettings((s) => s.settings.sources)
  const [reconnecting, setReconnecting] = useState(false)
  const reconnect = async () => {
    if (reconnecting) return
    setReconnecting(true)
    try {
      const res = await window.nocta.reconnectSources()
      if (!sources.soundcloud) toast('Соединения источников сброшены')
      else if (res.soundcloud) toast('SoundCloud подключён, перезапуск не нужен')
      else toast('SoundCloud пока не отвечает — проверьте обход или VPN', 'error')
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setReconnecting(false)
    }
  }
  return (
    <>
      <Group
        title="Поиск и звук"
        note="Где источник даёт треки. Лента: рекомендации, чарт, микс и похожие. Поиск: только результаты поиска. Звук для игры включённый источник ищет везде"
      >
        {(Object.keys(sources) as SearchSourceId[]).map((id) => (
          <SourceRow key={id} id={id} />
        ))}
        <Row
          title="Переподключить источники"
          hint="Сбрасывает кэш соединений и прокси после смены VPN или обхода блокировок без перезапуска Nocta"
        >
          <button type="button" className="btn" disabled={reconnecting} onClick={() => void reconnect()}>
            {reconnecting ? 'Проверяю…' : 'Переподключить'}
          </button>
        </Row>
        <BoolRow
          field="findFullVersion"
          title="Искать полную версию"
          hint="Вместо превью 30 сек проверяет SoundCloud, Audius и ваши файлы. Подходит только точное совпадение"
        />
      </Group>
      <Group title="Рекомендации">
        <BoolRow
          field="russianFirst"
          title="Русская музыка в приоритете"
          hint="Занимает первые места и большую часть микса. Остальное подбирается по вашему вкусу"
        />
      </Group>
      <Group title="Импорт">
        <Row
          title="Spotify"
          hint="Плейлист, альбом или трек по ссылке, публичные плейлисты до 100 треков. Закрытые и большие: скопируйте треки в приложении Spotify и вставьте в импорт"
        >
          <SourceMark source="spotify" />
        </Row>
      </Group>
      <SpotifyConnect />
    </>
  )
}

const SPOTIFY_REDIRECT = 'http://127.0.0.1:43821/callback'

/**
 * Свой вход в Spotify: только поиск по каталогу, звук ищется в других источниках.
 * Client ID у каждого свой: общий в открытой программе упёрся бы в лимит Spotify в 5 человек.
 */
function SpotifyConnect() {
  const [status, setStatus] = useState<SpotifyStatus | null>(null)
  const [clientId, setClientId] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(
    () =>
      void window.nocta
        .spotifyStatus()
        .then((s) => {
          setStatus(s)
          setClientId(s.clientId)
        })
        .catch(() => {}),
    []
  )

  const connect = async () => {
    if (!clientId.trim() || busy) return
    setBusy(true)
    try {
      const next = await window.nocta.spotifyConnect(clientId)
      setStatus(next)
      toast(next.name ? `Spotify подключён: ${next.name}` : 'Spotify подключён')
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const disconnect = async () => {
    setStatus(await window.nocta.spotifyDisconnect())
    toast('Spotify отключён')
  }
  const copyRedirect = () => {
    void navigator.clipboard.writeText(SPOTIFY_REDIRECT).then(() => toast('Адрес скопирован'))
  }

  if (status?.connected) {
    return (
      <Group title="Spotify">
        <Row
          title={status.name ? `Подключён: ${status.name}` : 'Подключён'}
          hint="Поиск по Spotify включается в шторке «Где искать». Аудио Spotify защищено, поэтому найденное играет с SoundCloud, Audius или как превью"
        >
          <SourceMark source="spotify" />
          <button type="button" className="btn" onClick={() => void disconnect()}>
            Отключить
          </button>
        </Row>
      </Group>
    )
  }

  return (
    <Group title="Spotify">
      <Row
        title="Расширенный поиск по Spotify (свой Client ID)"
        hint="Базовый поиск по каталогу Spotify (артисты, хиты, ссылки, плейлисты и превью) уже работает без входа. Свой Client ID и Premium дополнительно открывают официальный Web API"
      >
        <input
          value={clientId}
          placeholder="Client ID"
          aria-label="Client ID Spotify"
          spellCheck={false}
          disabled={busy}
          onChange={(e) => setClientId(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void connect()}
        />
        {busy ? (
          <button type="button" className="btn" onClick={() => void window.nocta.spotifyCancel()}>
            Отмена
          </button>
        ) : (
          <button type="button" className="btn btn-primary" disabled={!clientId.trim()} onClick={() => void connect()}>
            Подключить
          </button>
        )}
      </Row>
      {busy && <Row title="Ждём вход в браузере" hint="Войдите в Spotify и нажмите «Agree». На это есть 5 минут"><span /></Row>}
      <Row
        title="Как получить Client ID"
        hint={
          <ol className="setting-steps">
            <li>
              Откройте{' '}
              <button type="button" className="btn-link" onClick={() => window.nocta.openExternal('https://developer.spotify.com/dashboard')}>
                developer.spotify.com/dashboard
              </button>{' '}
              и войдите своим аккаунтом Spotify.
            </li>
            <li>
              Нажмите Create app. Название любое, в Redirect URI вставьте <code>{SPOTIFY_REDIRECT}</code>{' '}
              <button type="button" className="btn-link" onClick={copyRedirect}>
                скопировать
              </button>
              , отметьте Web API и нажмите Save.
            </li>
            <li>Откройте Settings приложения, скопируйте Client ID и вставьте сюда. Client Secret не нужен, никому его не давайте.</li>
            <li>Друзья могут подключиться к вашему приложению, если добавить их почту Spotify в User Management (до 5 человек), или завести своё.</li>
          </ol>
        }
      >
        <SourceMark source="spotify" />
      </Row>
    </Group>
  )
}

const SCOPES: [SourceScope, string][] = [
  ['all', 'Везде'],
  ['feed', 'Лента'],
  ['search', 'Поиск']
]

/** Выбор области стоит под подсказкой: справа в строке на телефоне ему не хватает места. */
function SourceRow({ id }: { id: SearchSourceId }) {
  const sources = useSettings((s) => s.settings.sources)
  const scopes = useSettings((s) => s.settings.sourceScope)
  const update = useSettings((s) => s.update)
  const meta = SOURCE_META[id]
  const hint = id === 'soundcloud' ? `${meta.note}. Неофициальный доступ: может временно перестать работать` : sourceNote(id)
  if (!useVisible(meta.name, hint)) return null
  return (
    <div className="setting-row">
      <div className="setting-text">
        <span>{meta.name}</span>
        <small>{hint}</small>
        {sources[id] && (
          <div className="source-scope">
            <Segmented
              label={`Где использовать ${meta.name}`}
              value={scopes[id] ?? 'all'}
              options={SCOPES}
              onChange={(scope) => {
                const next = { ...scopes }
                if (scope === 'all') delete next[id]
                else next[id] = scope
                update({ sourceScope: next })
              }}
            />
          </div>
        )}
      </div>
      <div className="setting-control">
        <SourceMark source={id} />
        <Toggle label={meta.name} checked={sources[id]} onChange={(on) => update({ sources: { ...sources, [id]: on } })} />
      </div>
    </div>
  )
}

function LibrarySection() {
  const folders = useSettings((s) => s.settings.folders)
  const replace = useSettings((s) => s.replace)
  const localCount = useLibrary((s) => s.localTracks.length)
  const { progress, rescan } = useRescan()
  const scanning = progress.phase === 'scanning'

  const addFolder = async () => {
    const before = folders.length
    const next = await window.nocta.addFolder()
    replace(next)
    if (next.folders.length > before) await rescan()
  }

  return (
    <Group title="Папки с музыкой">
      <Row title={MOBILE ? 'Файлы на телефоне' : 'Файлы на компьютере'} hint={`В медиатеке: ${localCount}`}>
        <button type="button" className="btn" disabled={scanning} onClick={rescan}>
          <RefreshCw size={15} className={scanning ? 'spin' : ''} />
          {scanning ? `${progress.done}${progress.total ? `/${progress.total}` : ''}` : 'Обновить'}
        </button>
        <button type="button" className="btn" disabled={scanning} onClick={addFolder}>
          <FolderPlus size={15} />
          Добавить
        </button>
      </Row>
      {folders.map((folder) => (
        <Row key={folder} title={folder}>
          <IconButton
            label={`Убрать папку ${folder}`}
            size="sm"
            onClick={async () => {
              replace(await window.nocta.removeFolder(folder))
              await rescan()
            }}
          >
            <Trash2 size={15} />
          </IconButton>
        </Row>
      ))}
    </Group>
  )
}

/** Служба автонастройки доступа из версий до 0.17.0. Строка видна, только пока служба есть в Windows. */
function LegacyAccessGroup() {
  const [installed, setInstalled] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => void window.nocta.legacyAccess().then(setInstalled).catch(() => {}), [])
  if (!installed) return null
  const remove = async () => {
    setBusy(true)
    if (await removeLegacyAccess()) setInstalled(false)
    setBusy(false)
  }
  return (
    <Group title="Старый компонент доступа">
      <Row
        title="Служба доступа к SoundCloud"
        hint="Осталась от прошлых версий Nocta и больше не используется. Windows спросит разрешение администратора"
      >
        <button type="button" className="btn" disabled={busy} onClick={() => void remove()}>
          {busy ? 'Удаляем…' : 'Удалить'}
        </button>
      </Row>
    </Group>
  )
}

function SystemSection() {
  return (
    <>
      <Group title="Окно">
        <BoolRow field="closeToTray" title="Сворачивать в трей" hint="Кнопка закрытия оставляет музыку играть" />
        <BoolRow field="alwaysOnTop" title="Поверх всех окон" />
      </Group>
      <Group title="Запуск">
        {!LINUX && <BoolRow field="startOnBoot" title="Запускать вместе с Windows" hint="Работает в установленной версии" />}
        <BoolRow field="hardwareAcceleration" title="Аппаратное ускорение" hint="Применится после перезапуска" />
      </Group>
      <LegacyAccessGroup />
    </>
  )
}

/** Что друзья видят из медиатеки. Плейлисты можно скрыть по одному. */
function SharedFavorites() {
  const sharePlaylists = useSettings((s) => s.settings.friendsSharePlaylists)
  const playlists = useLibrary((s) => s.playlists)
  const setHidden = useLibrary((s) => s.setPlaylistHidden)
  return (
    <Group title="Любимое в профиле">
      <BoolRow field="friendsShareLikes" title="Показывать друзьям лайки" hint="Последние 100 треков из «Любимых»" />
      <BoolRow field="friendsSharePlaylists" title="Показывать друзьям плейлисты" hint="Друг сможет включить их и сохранить себе" />
      {sharePlaylists &&
        playlists.map((p) => (
          <Row key={p.id} title={p.name} hint={p.hiddenFromFriends ? "Плейлист скрыт от друзей" : "Плейлист виден друзьям"}>
            <Toggle label={`Показывать друзьям: ${p.name}`} checked={!p.hiddenFromFriends} onChange={(v) => setHidden(p.id, !v)} />
          </Row>
        ))}
    </Group>
  )
}

/** Всё хранится на этом компьютере: сервера, который выполнял бы эти настройки, больше нет. */
function FriendsPrivacy() {
  const settings = useSettings((s) => s.settings)
  const update = useSettings((s) => s.update)
  const shown = settings.friendsShowOnline
  return (
    <>
      <Group title="Друзья">
        <BoolRow
          field="friendsShowOnline"
          title="Показывать, что я в сети"
          hint="Если выключить, друзья не увидят ни статус, ни трек, а прямая связь не откроется. Сообщения всё равно дойдут"
        />
        <Row title="Показывать друзьям, что я слушаю" hint={shown ? 'Видят только друзья' : 'Скрыто вместе со статусом'}>
          <Toggle
            label="Показывать друзьям, что я слушаю"
            checked={settings.onlineShareListening && shown}
            disabled={!shown}
            onChange={(v) => update({ onlineShareListening: v })}
          />
        </Row>
        <BoolRow field="friendRequests" title="Принимать заявки в друзья" hint="Если выключить, добавлять людей сможете только вы" />
        <BoolRow field="chatNotifications" title="Уведомления о сообщениях" hint={MOBILE ? 'Уведомление на телефоне, когда Nocta свёрнута' : 'Уведомление Windows, когда Nocta свёрнута или в трее'} />
        <BoolRow
          field="friendsSearchable"
          title="Находить меня по нику"
          hint="Ник, имя и маленький аватар лежат открыто на публичных ретрансляторах: их видят все в интернете"
        />
        <BoolRow
          field="reportToDeveloper"
          title="Отметка для разработчика"
          hint="Раз в сутки и после входа в аккаунт или смены ника разработчик получает ник, имя, версию Nocta и систему, чтобы знать, сколько людей пользуются программой. Зашифровано: прочитать может только он. В приватном режиме не отправляется"
        />
        <Row title="Приглашения в общие плейлисты" hint={INVITE_HINTS[settings.playlistInvites]}>
          <Segmented
            label="Приглашения в общие плейлисты"
            value={settings.playlistInvites}
            options={INVITE_OPTIONS}
            onChange={(playlistInvites) => update({ playlistInvites })}
          />
        </Row>
      </Group>
      <SharedFavorites />
      <Group title="Активность в профиле">
        <Row title="Кому видна активность" hint="Друзья увидят недельную сводку в вашем профиле">
          <Segmented
            label="Кому видна активность"
            value={settings.activityAudience}
            options={ACTIVITY_OPTIONS}
            onChange={(activityAudience) => update({ activityAudience })}
          />
        </Row>
        {settings.activityAudience !== 'nobody' && (
          <>
            <BoolRow field="activityScreen" title="Экранное время" hint="Сколько окно Nocta было активно" />
            <BoolRow field="activityTracks" title="Треки" hint="Двадцать самых прослушанных за неделю" />
          </>
        )}
      </Group>
    </>
  )
}

function PrivacySection() {
  const askConfirm = useUi((s) => s.askConfirm)
  const deleteStats = async () => {
    try {
      await window.nocta.clearActivity()
      toast('Статистика удалена')
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  return (
    <>
      <Group title="Режим">
        <BoolRow
          field="privateMode"
          title="Приватный режим"
          hint="Скрывает вас в Discord и от друзей, останавливает статистику и историю. Действует, пока его не выключить"
        />
      </Group>
      {!MOBILE && (
        <Group title="Discord">
          <BoolRow
            field="discordPresence"
            title="Статус в Discord"
            hint="Виден, пока открыта Nocta: и на паузе, и без трека"
          />
        </Group>
      )}
      <Group title="Статистика">
        <BoolRow
          field="activityTracking"
          title="Вести статистику"
          hint={`Время прослушивания и экранное время, 7 дней ${ON_THIS_DEVICE}`}
        />
        <Row title="Удалить статистику" hint={`Стирает её ${ON_THIS_DEVICE}`}>
          <button
            type="button"
            className="btn"
            onClick={() =>
              askConfirm({
                title: 'Удалить статистику?',
                text: 'Время прослушивания и экранное время за неделю будут удалены.',
                action: 'Удалить',
                onConfirm: deleteStats
              })
            }
          >
            Удалить
          </button>
        </Row>
      </Group>
      <FriendsPrivacy />
    </>
  )
}

function KeysSection() {
  return (
    <Group title="Горячие клавиши">
      {SHORTCUTS.map(([keys, action]) => (
        <Row key={keys} title={action}>
          <kbd>{keys}</kbd>
        </Row>
      ))}
    </Group>
  )
}

function DataSection() {
  const clearHistory = useLibrary((s) => s.clearHistory)
  const askConfirm = useUi((s) => s.askConfirm)
  return (
    <>
      <Group title="История">
        <BoolRow field="keepHistory" title="Вести историю" hint="На ней же учатся рекомендации" />
        <Row title="Очистить историю" hint="Рекомендации начнут учиться заново">
          <button
            type="button"
            className="btn"
            onClick={() =>
              askConfirm({
                title: 'Очистить историю?',
                text: 'Список прослушанных треков и данные для рекомендаций будут удалены.',
                action: 'Очистить',
                onConfirm: clearHistory
              })
            }
          >
            Очистить
          </button>
        </Row>
      </Group>
      <Group title="Резервная копия">
        <Row title="Плейлисты, любимое и настройки" hint="Ключ API в копию не входит">
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const file = await window.nocta.exportBackup()
              if (file) toast('Копия сохранена')
            }}
          >
            Сохранить
          </button>
          <button
            type="button"
            className="btn"
            onClick={() =>
              askConfirm({
                title: 'Восстановить из копии?',
                text: 'Текущие плейлисты, любимое и настройки будут заменены данными из файла.',
                action: 'Выбрать файл',
                onConfirm: async () => {
                  try {
                    if (await window.nocta.importBackup()) window.location.reload()
                  } catch (e) {
                    toast((e as Error).message, 'error')
                  }
                }
              })
            }
          >
            Восстановить
          </button>
        </Row>
      </Group>
    </>
  )
}

function AboutSection() {
  const [info, setInfo] = useState<{ version: string; userData: string } | null>(null)
  useEffect(() => {
    window.nocta.appInfo().then(setInfo)
  }, [])
  if (!info) return null
  return (
    <>
      <Group>
        <Row title="Nocta" hint="Музыкальный плеер без рекламы и подписок">
          <span className="muted">v{info.version}</span>
        </Row>
        <UpdateRow />
        <Row title="Папка данных" hint={info.userData}>
          {!MOBILE && <button type="button" className="btn" onClick={() => window.nocta.showInFolder(`${info.userData}${LINUX ? '/' : '\\'}settings.json`)}>
            Открыть
          </button>}
        </Row>
      </Group>
      <Group title="Разработчик">
        <DeveloperCard />
      </Group>
    </>
  )
}

/** Проверка вручную: при запуске она идёт сама, а здесь видно и «у вас последняя». */
function UpdateRow() {
  const [state, setState] = useState<'idle' | 'busy' | 'latest'>('idle')
  const check = async () => {
    setState('busy')
    const update = await window.nocta.checkUpdate().catch(() => null)
    if (!update) return setState('latest')
    setState('idle')
    useUi.getState().askConfirm({
      title: 'Вышла новая версия',
      text: `Nocta ${update.version} уже на GitHub, у вас ${update.current}. Скачайте её и установите поверх: медиатека и настройки сохранятся.`,
      action: 'Скачать',
      cancel: 'Позже',
      tone: 'primary',
      onConfirm: () => window.nocta.openExternal(update.url)
    })
  }
  return (
    <Row title="Обновления" hint={state === 'latest' ? 'Новее версии на GitHub не нашлось' : 'Nocta сама проверяет GitHub при запуске'}>
      <button type="button" className="btn" disabled={state === 'busy'} onClick={check}>
        {state === 'busy' ? 'Проверяю…' : 'Проверить'}
      </button>
    </Row>
  )
}

/** Профиль автора в Nocta: ключ открытый, по нему можно только отправить заявку. */
const DEVELOPER = {
  pubkey: DEVELOPER_PUBKEY,
  nick: 'ArchiK',
  accent: '#a855f7',
  github: 'https://github.com/ThreeTWOThreee'
}

function DeveloperCard() {
  const me = useFriends((s) => s.me)
  const isFriend = useFriends((s) => s.friends.some((f) => f.pubkey === DEVELOPER.pubkey))
  const navigate = useUi((s) => s.navigate)
  const link = profileLink(DEVELOPER.pubkey, DEVELOPER.nick)
  return (
    <div className="developer-card">
      <Avatar user={{ name: DEVELOPER.nick, nick: DEVELOPER.nick, accent: DEVELOPER.accent, avatar: developerAvatar }} size={52} />
      <div className="developer-text">
        <strong>{DEVELOPER.nick}</strong>
        <span>Автор Nocta · @{DEVELOPER.nick}</span>
      </div>
      <div className="developer-actions">
        {!DEVELOPER.pubkey ? null : me === DEVELOPER.pubkey ? (
          <button type="button" className="btn" onClick={() => navigate({ name: 'profile' })}>
            Это вы
          </button>
        ) : isFriend ? (
          <button type="button" className="btn" onClick={() => navigate({ name: 'friend', pubkey: DEVELOPER.pubkey })}>
            <UserRound size={15} aria-hidden="true" />
            Профиль
          </button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => openProfileLink(link)}>
            <UserPlus size={15} aria-hidden="true" />
            В друзья
          </button>
        )}
        <button type="button" className="btn" onClick={() => window.nocta.openExternal(DEVELOPER.github)}>
          <ExternalLink size={15} aria-hidden="true" />
          GitHub
        </button>
      </div>
    </div>
  )
}

const WINDOWS_ONLY = new Set(['system', 'keys'])

const CATEGORIES: Category[] = [
  { id: 'account', label: 'Аккаунт', icon: CircleUserRound, render: () => <AccountSection /> },
  { id: 'appearance', label: 'Оформление', icon: Palette, render: () => <AppearanceSection /> },
  { id: 'audio', label: 'Звук', icon: Volume2, render: () => <AudioSection /> },
  { id: 'sources', label: 'Источники', icon: Plug, render: () => <SourcesSection /> },
  { id: 'library', label: 'Медиатека', icon: Folder, render: () => <LibrarySection /> },
  { id: 'system', label: 'Система', icon: Monitor, render: () => <SystemSection /> },
  { id: 'privacy', label: 'Приватность', icon: Shield, render: () => <PrivacySection /> },
  { id: 'keys', label: 'Клавиши', icon: Keyboard, render: () => <KeysSection /> },
  { id: 'data', label: 'Данные', icon: Database, render: () => <DataSection /> },
  { id: 'about', label: 'О программе', icon: Info, render: () => <AboutSection /> }
].filter((c) => !MOBILE || !WINDOWS_ONLY.has(c.id))

const PLATFORM_NAMES: Record<string, string> = { win32: 'Windows', android: 'Android', ios: 'iPhone', linux: 'Linux', darwin: 'macOS' }

/**
 * Список пользователей виден только с ключом разработчика: отметки зашифрованы им, другой ключ их не откроет,
 * даже если показать этот раздел силой.
 */
function DeveloperUsers() {
  const [users, setUsers] = useState<CensusUser[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = async () => {
    setBusy(true)
    setError('')
    try {
      setUsers(await window.nocta.developerUsers())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => void load(), [])
  const week = Date.now() - 7 * 86_400_000
  return (
    <Group
      title={users ? `Устройств: ${users.length}, за неделю: ${users.filter((u) => u.at > week).length}` : 'Устройства'}
      note="Отметки за 120 дней, по одной строке на устройство. Человек без аккаунта показан без ника. Подделать отметку может любой, кто знает ваш открытый ключ"
    >
      <Row title="Обновить" hint={busy ? 'Читаем ретрансляторы…' : error || 'Отметки приходят раз в сутки с каждого устройства'}>
        <button type="button" className="btn" disabled={busy} onClick={() => void load()}>
          <RefreshCw size={15} />
          Обновить
        </button>
      </Row>
      {users?.map((u) => (
        <Row
          key={u.device}
          title={u.nick ? `@${u.nick}${u.name ? ` · ${u.name}` : ''}` : u.name || (u.account ? 'Без ника' : 'Без аккаунта')}
          hint={`${PLATFORM_NAMES[u.platform] ?? u.platform} · ${u.version} · ${new Date(u.at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}`}
        >
          {u.pubkey && <code className="muted">{u.pubkey.slice(0, 8)}</code>}
        </Row>
      ))}
    </Group>
  )
}

const USERS_CATEGORY = { id: 'users', label: 'Пользователи', icon: UsersRound, render: () => <DeveloperUsers /> }

let lastCategory = CATEGORIES[0].id

export function openSettings(category: string): void {
  lastCategory = category
  useUi.getState().navigate({ name: 'settings' })
}

export function SettingsPage() {
  const kinetic = useSettings(s => s.settings.uiStyle === 'kinetic')
  const [active, setActiveState] = useState(lastCategory)
  const [query, setQuery] = useState('')
  const searching = query.trim().length > 0
  const developer = useFriends((s) => Boolean(DEVELOPER_PUBKEY) && s.me === DEVELOPER_PUBKEY)
  const categories = developer ? [...CATEGORIES, USERS_CATEGORY] : CATEGORIES
  const current = categories.find((c) => c.id === active) ?? CATEGORIES[0]

  const setActive = (id: string) => {
    lastCategory = id
    setActiveState(id)
    setQuery('')
  }

  return (
    <div className="page settings-page">
      <aside className="settings-side">
        <label className="settings-search">
          <Search size={15} aria-hidden="true" />
          <input
            value={query}
            placeholder="Поиск настроек"
            aria-label="Поиск настроек"
            onChange={(e) => setQuery(e.target.value)}
          />
          {searching && (
            <IconButton label="Очистить" size="sm" onClick={() => setQuery('')}>
              <X size={14} />
            </IconButton>
          )}
        </label>
        <nav className="settings-nav" aria-label="Разделы настроек">
          {kinetic && !searching && <KineticTabMarker active={active} />}
          {categories.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={!searching && id === active ? 'is-active' : ''}
              aria-current={!searching && id === active ? 'page' : undefined}
              onClick={() => setActive(id)}
            >
              <Icon className="settings-icon" size={17} strokeWidth={1.75} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
      </aside>

      <QueryContext.Provider value={query}>
        <div className="settings-pane">
          {searching ? (
            <div key="search">
              <h1 className="settings-title">Результаты поиска</h1>
              {CATEGORIES.filter((c) => c.id !== 'about' && c.id !== 'account').map((c) => (
                <div key={c.id}>{c.render()}</div>
              ))}
            </div>
          ) : (
            <div key={current.id}>
              <h1 className="settings-title">{current.label}</h1>
              {current.render()}
            </div>
          )}
        </div>
      </QueryContext.Provider>
    </div>
  )
}
