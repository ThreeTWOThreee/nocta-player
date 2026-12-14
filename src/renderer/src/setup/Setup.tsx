import {
  ArrowUpCircle,
  Check,
  ChevronRight,
  CircleAlert,
  Cloud,
  FolderOpen,
  Minus,
  Monitor,
  Moon,
  RotateCw,
  Sparkles,
  SlidersHorizontal,
  Sun,
  Trash2,
  X
} from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { SetupInfo, SetupOptions, SetupProgress } from '../../../shared/setup'
import { installRelation, type InstallRelation } from '../../../shared/update'
import { resolveTheme, themeKind, type CustomTheme, type ThemeId } from '../../../shared/themes'
import { Logo } from '../components/Logo'
import { animateChange, animateThemeChange } from '../lib/transitions'

type Step = 'welcome' | 'theme' | 'options' | 'install' | 'done'

const FRESH_STEPS: [Step, string][] = [
  ['welcome', 'Знакомство'],
  ['theme', 'Оформление'],
  ['options', 'Параметры'],
  ['install', 'Установка'],
  ['done', 'Готово']
]

const UPDATE_STEPS: [Step, string][] = [
  ['welcome', 'Обновление'],
  ['options', 'Параметры'],
  ['install', 'Установка'],
  ['done', 'Готово']
]

const REINSTALL_STEPS: [Step, string][] = [
  ['welcome', 'Состояние'],
  ['options', 'Параметры'],
  ['install', 'Переустановка'],
  ['done', 'Готово']
]

const THEME_CHOICES: [ThemeId, string, typeof Sun][] = [
  ['light', 'Светлая', Sun],
  ['dark', 'Тёмная', Moon],
  ['system', 'Как в системе', Monitor]
]

const FEATURES: [ReactNode, string, string][] = [
  [<Cloud size={18} key="c" />, 'Вся музыка в одном месте', 'SoundCloud, Spotify, Deezer и ваши файлы'],
  [<Sparkles size={18} key="s" />, 'Подборки под ваш вкус', 'Микс учится на том, что вы слушаете и пропускаете'],
  [<SlidersHorizontal size={18} key="e" />, 'Звук как вам нравится', 'Эквалайзер, кроссфейд и тексты песен, без рекламы']
]

function applyAttributes(theme: ThemeId, systemDark: boolean, custom?: CustomTheme): void {
  const resolved = resolveTheme(theme, systemDark)
  const kind = themeKind(resolved, custom)
  // Свою тему установщик не рисует: берёт только её вид, светлый или тёмный.
  document.documentElement.dataset.theme = resolved === 'custom' ? kind : resolved
  document.documentElement.dataset.kind = kind
}

function formatSize(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1).replace('.', ',')} ГБ`
  return `${Math.round(bytes / 1e6)} МБ`
}

function WindowButtons() {
  return (
    <div className="setup-window">
      <button type="button" aria-label="Свернуть" onClick={() => window.noctaSetup.minimize()}>
        <Minus size={15} />
      </button>
      <button type="button" className="is-close" aria-label="Закрыть" onClick={() => window.noctaSetup.close()}>
        <X size={15} />
      </button>
    </div>
  )
}

function Option({
  checked,
  title,
  hint,
  onChange
}: {
  checked: boolean
  title: string
  hint?: string
  onChange(value: boolean): void
}) {
  return (
    <button type="button" className="setup-option" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}>
      <span>
        <strong>{title}</strong>
        {hint && <small>{hint}</small>}
      </span>
      <span className={`toggle ${checked ? 'is-on' : ''}`} aria-hidden="true">
        <span />
      </span>
    </button>
  )
}

export function Setup() {
  const [info, setInfo] = useState<SetupInfo | null>(null)
  const [uninstalling, setUninstalling] = useState(false)

  const loadInfo = useCallback(async () => {
    const data = await window.noctaSetup.info()
    applyAttributes(data.theme, data.systemDark, data.customTheme)
    setInfo(data)
  }, [])

  useEffect(() => {
    void loadInfo()
  }, [loadInfo])

  if (!info) return null
  if (info.mode === 'uninstall') return <Uninstall />
  if (uninstalling && info.existingDir) {
    return (
      <Uninstall
        targetDir={info.existingDir}
        version={info.existingVersion}
        onBack={() => animateChange(() => setUninstalling(false))}
        onReset={async () => {
          await loadInfo()
          animateChange(() => setUninstalling(false))
        }}
      />
    )
  }
  return <Install info={info} onUninstall={() => animateChange(() => setUninstalling(true))} />
}

function stepsFor(relation: InstallRelation): [Step, string][] {
  if (relation === 'update') return UPDATE_STEPS
  if (relation === 'same' || relation === 'downgrade') return REINSTALL_STEPS
  return FRESH_STEPS
}

function Install({ info, onUninstall }: { info: SetupInfo; onUninstall(): void }) {
  const relation = installRelation(info.version, info.existingVersion)
  const steps = stepsFor(relation)
  const [step, setStep] = useState<Step>('welcome')
  const [options, setOptions] = useState<SetupOptions>({
    dir: info.defaultDir,
    desktop: true,
    startMenu: true,
    // При обновлении автозапуск остаётся таким, каким его выбрали в программе.
    startOnBoot: info.startOnBoot
  })
  // Тема из настроек программы: пока человек не нажал на карточку, установщик её не трогает.
  const [theme, setTheme] = useState<ThemeId>(info.theme)
  const [progress, setProgress] = useState<SetupProgress | null>(null)
  const [error, setError] = useState('')
  const [launch, setLaunch] = useState(true)

  useEffect(() => window.noctaSetup.onProgress(setProgress), [])

  const go = (next: Step) => animateChange(() => setStep(next))
  const set = (patch: Partial<SetupOptions>) => setOptions((o) => ({ ...o, ...patch }))

  const pickTheme = (next: ThemeId) => {
    animateThemeChange(() => {
      applyAttributes(next, info.systemDark)
      setTheme(next)
    })
    void window.noctaSetup.setTheme(next)
  }

  const startInstall = async () => {
    go('install')
    setError('')
    setProgress(null)
    try {
      await window.noctaSetup.install(options)
      go('done')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const dark = themeKind(resolveTheme(theme, info.systemDark), info.customTheme) === 'dark'
  const keepsOwnTheme = !THEME_CHOICES.some(([id]) => id === theme)
  const index = steps.findIndex(([id]) => id === step)
  const percent = progress?.phase === 'finish' ? 100 : progress ? Math.round((progress.done / progress.total) * 100) : 0
  const enoughSpace = info.freeBytes === null || info.freeBytes > info.sizeBytes
  const sameFolder = Boolean(info.existingDir && options.dir.toLowerCase() === info.existingDir.toLowerCase())
  const action: 'install' | 'update' | 'reinstall' = !sameFolder ? 'install' : relation === 'update' ? 'update' : 'reinstall'

  const actionLabel = action === 'update' ? 'Обновить' : action === 'reinstall' ? 'Переустановить' : 'Установить'
  const progressTitle =
    action === 'update' ? 'Обновляем Nocta' : action === 'reinstall' ? 'Переустанавливаем Nocta' : 'Устанавливаем Nocta'
  const doneTitle = action === 'update' ? 'Nocta обновлена' : action === 'reinstall' ? 'Nocta переустановлена' : 'Nocta установлена'

  return (
    <div className="setup">
      <aside className="setup-side">
        <div className="setup-brand">
          <Logo size={22} />
          <strong>Nocta</strong>
        </div>
        <ol className="setup-steps">
          {steps.map(([id, label], i) => (
            <li key={id} className={i === index ? 'is-current' : i < index ? 'is-done' : ''}>
              <span className="setup-dot">{i < index && <Check size={11} strokeWidth={3.4} />}</span>
              {label}
            </li>
          ))}
        </ol>
        <small className="setup-version">Версия {info.version}</small>
      </aside>

      <main className="setup-main">
        <header className="setup-top">
          <button
            type="button"
            className="setup-theme"
            aria-label={dark ? 'Светлая тема' : 'Тёмная тема'}
            title={dark ? 'Светлая тема' : 'Тёмная тема'}
            onClick={() => pickTheme(dark ? 'light' : 'dark')}
          >
            {dark ? <Sun size={15} /> : <Moon size={15} />}
          </button>
          <WindowButtons />
        </header>

        <section className="setup-pane" key={step}>
          {step === 'welcome' && relation === 'fresh' && (
            <>
              <div className="setup-hero">
                <div className="setup-logo">
                  <Logo size={44} />
                </div>
                <h1>Добро пожаловать в Nocta</h1>
                <p>Музыкальный плеер без рекламы. Установка займёт меньше минуты.</p>
              </div>
              <ul className="setup-features">
                {FEATURES.map(([icon, title, text]) => (
                  <li key={title}>
                    <span>{icon}</span>
                    <div>
                      <strong>{title}</strong>
                      <small>{text}</small>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}

          {step === 'welcome' && relation !== 'fresh' && (
            <>
              <div className="setup-hero">
                <div className="setup-logo">
                  <Logo size={44} />
                </div>
                <h1>
                  {relation === 'update'
                    ? 'Доступно обновление Nocta'
                    : relation === 'downgrade'
                      ? 'Установлена более новая версия'
                      : 'Nocta уже установлена'}
                </h1>
                <p>
                  {relation === 'update'
                    ? `На компьютере стоит версия ${info.existingVersion}. Можно обновить до ${info.version} или удалить программу.`
                    : relation === 'downgrade'
                      ? `Сейчас установлена ${info.existingVersion}, а этот установщик содержит ${info.version}.`
                      : `На компьютере уже стоит актуальная версия ${info.existingVersion}.`}
                </p>
              </div>

              <div className="setup-status-card">
                <div className="setup-status-badges">
                  <span className="setup-badge">Установлена {info.existingVersion}</span>
                  {relation !== 'same' && <span className="setup-badge is-accent">Установщик {info.version}</span>}
                </div>
                {info.existingDir && (
                  <small className="setup-status-path" title={info.existingDir}>
                    {info.existingDir}
                  </small>
                )}
              </div>

              <div className="setup-choices">
                <button type="button" className="setup-choice is-primary" onClick={() => go('options')}>
                  <span className="setup-choice-icon">
                    {relation === 'update' ? <ArrowUpCircle size={19} /> : <RotateCw size={19} />}
                  </span>
                  <span className="setup-choice-text">
                    <strong>
                      {relation === 'update'
                        ? `Обновить до ${info.version}`
                        : relation === 'downgrade'
                          ? `Переустановить версию ${info.version}`
                          : 'Переустановить Nocta'}
                    </strong>
                    <small>Плейлисты, любимые треки и настройки сохранятся</small>
                  </span>
                  <ChevronRight size={16} className="setup-choice-arrow" />
                </button>

                <button type="button" className="setup-choice is-danger" onClick={onUninstall}>
                  <span className="setup-choice-icon">
                    <Trash2 size={18} />
                  </span>
                  <span className="setup-choice-text">
                    <strong>Удалить Nocta</strong>
                    <small>Убрать программу и ярлыки с компьютера</small>
                  </span>
                  <ChevronRight size={16} className="setup-choice-arrow" />
                </button>
              </div>
            </>
          )}

          {step === 'theme' && (
            <>
              <h1>Выберите оформление</h1>
              <p>
                {keepsOwnTheme
                  ? 'В программе уже выбрана другая тема. Она останется, если здесь ничего не нажимать.'
                  : 'Позже можно поменять в настройках. Там есть ещё 8 тем и своя.'}
              </p>
              <div className="setup-themes" role="radiogroup" aria-label="Оформление">
                {THEME_CHOICES.map(([id, label, Icon]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={theme === id}
                    className={`setup-theme-card theme-${id} ${theme === id ? 'is-active' : ''}`}
                    onClick={() => pickTheme(id)}
                  >
                    <span className="setup-preview">
                      <i />
                      <b />
                      <em />
                    </span>
                    <span className="setup-theme-label">
                      <Icon size={15} />
                      {label}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}

          {step === 'options' && (
            <>
              <h1>
                {action === 'update'
                  ? 'Параметры обновления'
                  : action === 'reinstall'
                    ? 'Параметры переустановки'
                    : 'Куда установить'}
              </h1>
              <p>
                {action === 'update'
                  ? `Версия ${info.existingVersion} будет обновлена до ${info.version}, плейлисты и настройки останутся.`
                  : action === 'reinstall'
                    ? `Файлы версии ${info.existingVersion} будут заменены на ${info.version}, данные и настройки останутся.`
                    : `Понадобится ${formatSize(info.sizeBytes)}${info.freeBytes ? `, свободно ${formatSize(info.freeBytes)}` : ''}.`}
              </p>
              <div className="setup-path">
                <span title={options.dir}>{options.dir}</span>
                <button
                  type="button"
                  className="btn"
                  onClick={async () => {
                    const dir = await window.noctaSetup.chooseDir(options.dir)
                    if (dir) set({ dir })
                  }}
                >
                  <FolderOpen size={15} />
                  Изменить
                </button>
              </div>
              <div className="setup-options">
                <Option checked={options.desktop} title="Ярлык на рабочем столе" onChange={(desktop) => set({ desktop })} />
                <Option checked={options.startMenu} title="Ярлык в меню «Пуск»" onChange={(startMenu) => set({ startMenu })} />
                <Option
                  checked={options.startOnBoot}
                  title="Запускать вместе с Windows"
                  onChange={(startOnBoot) => set({ startOnBoot })}
                />
              </div>
              {info.legacyInstalled && <p className="setup-note">Прошлая версия будет удалена, данные сохранятся.</p>}
              {!enoughSpace && <p className="setup-error">На диске недостаточно места.</p>}
            </>
          )}

          {step === 'install' && (
            <div className="setup-center">
              <h1>{error ? 'Установка остановилась' : progressTitle}</h1>
              {error ? (
                <p className="setup-error" role="alert">
                  <CircleAlert size={16} />
                  {error}
                </p>
              ) : (
                <>
                  <div
                    className="setup-progress"
                    role="progressbar"
                    aria-valuenow={percent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <i style={{ transform: `scaleX(${percent / 100})` }} />
                  </div>
                  <small className="setup-file">{progress?.file ?? 'Подготовка…'}</small>
                </>
              )}
            </div>
          )}

          {step === 'done' && (
            <div className="setup-center">
              <div className="setup-check">
                <Check size={34} strokeWidth={2.6} />
              </div>
              <h1>{doneTitle}</h1>
              <p>Приятного прослушивания.</p>
              <div className="setup-options setup-options-narrow">
                <Option checked={launch} title="Запустить Nocta" onChange={setLaunch} />
              </div>
            </div>
          )}
        </section>

        <footer className="setup-actions">
          <span />
          {step === 'theme' && (
            <button type="button" className="btn" onClick={() => go('welcome')}>
              Назад
            </button>
          )}
          {step === 'options' && (
            <button type="button" className="btn" onClick={() => go(relation === 'fresh' ? 'theme' : 'welcome')}>
              Назад
            </button>
          )}
          {step === 'welcome' && relation === 'fresh' && (
            <button type="button" className="btn btn-primary" onClick={() => go('theme')}>
              Продолжить
            </button>
          )}
          {step === 'welcome' && relation !== 'fresh' && (
            <>
              <button type="button" className="btn" onClick={() => window.noctaSetup.close()}>
                Закрыть
              </button>
              <button type="button" className="btn btn-primary" onClick={() => go('options')}>
                {relation === 'update' ? 'Обновить' : 'Переустановить'}
              </button>
            </>
          )}
          {step === 'theme' && (
            <button type="button" className="btn btn-primary" onClick={() => go('options')}>
              Продолжить
            </button>
          )}
          {step === 'options' && (
            <button type="button" className="btn btn-primary" disabled={!enoughSpace} onClick={startInstall}>
              {actionLabel}
            </button>
          )}
          {step === 'install' && error && (
            <>
              <button type="button" className="btn" onClick={() => go('options')}>
                Назад
              </button>
              <button type="button" className="btn btn-primary" onClick={startInstall}>
                Повторить
              </button>
            </>
          )}
          {step === 'done' && (
            <button type="button" className="btn btn-primary" onClick={() => window.noctaSetup.finish(launch)}>
              Готово
            </button>
          )}
        </footer>
      </main>
    </div>
  )
}

function Uninstall({
  targetDir,
  version,
  onBack,
  onReset
}: {
  targetDir?: string
  version?: string | null
  onBack?(): void
  onReset?(): Promise<void>
}) {
  const [removeData, setRemoveData] = useState(false)
  const [state, setState] = useState<'ask' | 'busy' | 'done'>('ask')
  const [error, setError] = useState('')
  const embedded = Boolean(targetDir && onBack)

  const run = async () => {
    setState('busy')
    setError('')
    try {
      await window.noctaSetup.uninstall(removeData, targetDir)
      setState('done')
    } catch (e) {
      setError((e as Error).message)
      setState('ask')
    }
  }

  return (
    <div className="setup setup-solo">
      <header className="setup-top">
        <span />
        <WindowButtons />
      </header>
      <section className="setup-pane setup-center">
        <div className="setup-logo">
          {state === 'done' ? <Check size={36} strokeWidth={2.6} /> : <Trash2 size={32} />}
        </div>
        <h1>{state === 'done' ? 'Nocta удалена' : version ? `Удалить Nocta ${version}?` : 'Удалить Nocta?'}</h1>
        <p>
          {state === 'done'
            ? embedded
              ? 'Программа и ярлыки удалены с компьютера.'
              : 'Файлы программы будут стёрты через пару секунд.'
            : 'Программа и ярлыки будут удалены с компьютера.'}
        </p>
        {state !== 'done' && (
          <div className="setup-options setup-options-narrow">
            <Option
              checked={removeData}
              title="Удалить и мои данные"
              hint="Плейлисты, любимое и настройки"
              onChange={setRemoveData}
            />
          </div>
        )}
        {error && (
          <p className="setup-error" role="alert">
            <CircleAlert size={16} />
            {error}
          </p>
        )}
      </section>
      <footer className="setup-actions">
        <span />
        {state === 'done' ? (
          <>
            {onReset && (
              <button type="button" className="btn" onClick={() => void onReset()}>
                Установить заново
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={() => window.noctaSetup.finish(false)}>
              Закрыть
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn" disabled={state === 'busy'} onClick={() => (onBack ? onBack() : window.noctaSetup.close())}>
              {onBack ? 'Назад' : 'Отмена'}
            </button>
            <button type="button" className="btn btn-danger" disabled={state === 'busy'} onClick={run}>
              {state === 'busy' ? 'Удаляем…' : 'Удалить'}
            </button>
          </>
        )}
      </footer>
    </div>
  )
}
