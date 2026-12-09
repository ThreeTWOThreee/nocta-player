import { Check, Copy, Download, KeyRound, Link2, LogIn, LogOut, MonitorSmartphone, RefreshCw, ShieldAlert, Upload, UserPlus, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatLoginCode } from '../../../shared/sync'
import { useAccount } from '../store/account'
import { shortKey, useFriends } from '../store/friends'
import { useLibrary } from '../store/library'
import { useSettings } from '../store/settings'
import { copyLink } from '../lib/profileLink'
import { toast } from '../store/ui'

/** Флаг «только что создали аккаунт в этой сессии»: сразу показываем блок сохранения ключа восстановления. */
let showCreatedKeyNotice = false

function downloadKeyFile(key: string): void {
  const blob = new Blob(
    [
      'Nocta — ключ восстановления аккаунта\n',
      'Сохраните этот файл в надёжном месте (облако, флешка). Никому не передавайте.\n',
      'При переустановке Windows войдите через Настройки → Аккаунт → «У меня есть ключ восстановления»:\n\n',
      key,
      '\n'
    ],
    { type: 'text/plain;charset=utf-8' }
  )
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'nocta-recovery-key.txt'
  a.click()
  URL.revokeObjectURL(url)
}

function useCountdown(until: number | undefined): string {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!until) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [until])
  if (!until) return ''
  const left = Math.max(0, Math.round((until - now) / 1000))
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
}

/** Нет аккаунта: создать новый или войти в существующий кодом с другого устройства или ключом восстановления. */
export function LoginPanel({ compact }: { compact?: boolean }) {
  const enable = useFriends((s) => s.enable)
  const { login, startLogin, cancelLogin, loginWithKey } = useAccount()
  const [mode, setMode] = useState<'choose' | 'key'>('choose')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const left = useCountdown(login?.expires)

  // Ушли со страницы, не дождавшись: временный ключ и объявление больше не нужны.
  useEffect(() => () => useAccount.getState().cancelLogin(), [])

  if (login) {
    return (
      <div className="login-panel">
        <MonitorSmartphone size={28} aria-hidden="true" />
        <h3>Код для входа</h3>
        <p className="login-code" aria-label={`Код ${login.code.split('').join(' ')}`}>
          {formatLoginCode(login.code)}
        </p>
        <ol className="login-steps">
          <li>Откройте Nocta там, где вы уже вошли.</li>
          <li>Настройки → Аккаунт → «Подключить устройство».</li>
          <li>Введите этот код и подтвердите.</li>
        </ol>
        <p className="muted login-wait">
          <span className="spinner" aria-hidden="true" />
          Ждём подтверждения · код действует {left}
        </p>
        <button type="button" className="btn" onClick={cancelLogin}>
          <X size={15} />
          Отмена
        </button>
      </div>
    )
  }

  if (mode === 'key') {
    return (
      <div className="login-panel">
        <KeyRound size={28} aria-hidden="true" />
        <h3>Вход по ключу восстановления</h3>
        <p className="muted">Ключ начинается с nsec1. Его можно скопировать на другом устройстве: Настройки → Аккаунт.</p>
        <textarea
          className="login-key"
          value={key}
          rows={3}
          spellCheck={false}
          autoComplete="off"
          aria-label="Ключ восстановления"
          placeholder="nsec1…"
          onChange={(e) => setKey(e.target.value)}
        />
        <div className="login-actions">
          <button type="button" className="btn" onClick={() => setMode('choose')}>
            Назад
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !key.trim()}
            onClick={async () => {
              setBusy(true)
              if (await loginWithKey(key)) setKey('')
              setBusy(false)
            }}
          >
            <LogIn size={15} />
            Войти
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className={`login-panel ${compact ? 'is-compact' : ''}`}>
      {!compact && (
        <>
          <UserPlus size={28} aria-hidden="true" />
          <h3>Аккаунт Nocta</h3>
          <p className="muted">
            Друзья, совместное прослушивание и одинаковые лайки, плейлисты и профиль на компьютере и телефоне. Без почты и пароля: аккаунт это ключ на ваших устройствах.
          </p>
        </>
      )}
      <div className="login-actions">
        <button type="button" className="btn btn-primary" onClick={() => void startLogin()}>
          <LogIn size={15} />
          Войти в аккаунт
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            showCreatedKeyNotice = true
            void enable()
          }}
        >
          <UserPlus size={15} />
          Создать новый
        </button>
      </div>
      <button type="button" className="btn-link" onClick={() => setMode('key')}>
        У меня есть ключ восстановления
      </button>
    </div>
  )
}

function syncText(sync: ReturnType<typeof useAccount.getState>['sync']): string {
  if (sync.state === 'busy') return 'Синхронизируем…'
  if (sync.state === 'error') return 'Не всё дошло: ретрансляторы не ответили. Повторим сами'
  if (!sync.at) return 'Ещё не синхронизировано'
  return `Всё совпадает · ${new Date(sync.at).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}`
}

/** Есть аккаунт: синхронизация, подключение устройства, ключ восстановления и выход. */
export function AccountPanel() {
  const me = useFriends((s) => s.me)
  const profile = useFriends((s) => s.profile)
  const link = useFriends((s) => s.link)
  const { sync, device } = useAccount()
  const [code, setCode] = useState('')
  const [found, setFound] = useState<{ pubkey: string; device: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [key, setKey] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [wipe, setWipe] = useState(false)
  const [freshKey, setFreshKey] = useState<string | null>(null)

  useEffect(() => {
    if (!showCreatedKeyNotice) return
    showCreatedKeyNotice = false
    void window.nocta.accountRecoveryKey().then((k) => setFreshKey(k)).catch(() => {})
  }, [])

  if (!me) return null
  const name = profile?.name || (profile?.nick ? `@${profile.nick}` : 'Имя не задано')

  const find = async () => {
    setBusy(true)
    try {
      setFound(await window.nocta.accountFindDevice(code))
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const approve = async () => {
    if (!found) return
    setBusy(true)
    try {
      await window.nocta.accountApproveDevice(found.pubkey)
      toast(`Готово: ${found.device} входит в аккаунт`)
      setFound(null)
      setCode('')
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="account-panel">
      {freshKey && (
        <div className="account-backup-banner" role="alert">
          <div className="account-backup-head">
            <ShieldAlert size={18} />
            <strong>Обязательно сохраните ключ восстановления</strong>
          </div>
          <p className="muted">
            Если переустановить Windows без этого ключа (и без входа на телефоне), аккаунт восстановить не получится. Сохраните файл в надёжном месте:
          </p>
          <code className="account-backup-code">{freshKey}</code>
          <div className="login-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                downloadKeyFile(freshKey)
                toast('Файл nocta-recovery-key.txt сохранён')
              }}
            >
              <Download size={15} />
              Сохранить в файл
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void navigator.clipboard.writeText(freshKey)
                toast('Ключ скопирован')
              }}
            >
              <Copy size={15} />
              Скопировать
            </button>
            <button type="button" className="btn" onClick={() => setFreshKey(null)}>
              Я сохранил
            </button>
          </div>
        </div>
      )}
      <div className="account-row">
        <div>
          <strong>{name}</strong>
          <small>
            Ключ {shortKey(me)} · {device}
          </small>
        </div>
        {link && (
          <button type="button" className="btn" onClick={() => void copyLink(link)}>
            <Link2 size={15} aria-hidden="true" />
            Скопировать ссылку на профиль
          </button>
        )}
      </div>

      <div className="account-row">
        <div>
          <strong>Синхронизация</strong>
          <small>Лайки, плейлисты, история, подписки, статистика активности, друзья и профиль. {syncText(sync)}</small>
        </div>
        <button type="button" className="btn" disabled={sync.state === 'busy'} onClick={() => void window.nocta.syncNow()}>
          <RefreshCw size={15} className={sync.state === 'busy' ? 'spin' : ''} />
          Сейчас
        </button>
      </div>

      <div className="account-row account-row-column">
        <div>
          <strong>Подключить устройство</strong>
          <small>На новом устройстве нажмите «Войти в аккаунт» и введите сюда код с его экрана.</small>
        </div>
        {found ? (
          <div className="account-confirm">
            <span>
              Войти в аккаунт на устройстве <strong>{found.device}</strong>? Оно получит ваших друзей, лайки и плейлисты.
            </span>
            <div className="login-actions">
              <button type="button" className="btn" onClick={() => setFound(null)}>
                Отмена
              </button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void approve()}>
                <Check size={15} />
                Подключить
              </button>
            </div>
          </div>
        ) : (
          <form
            className="account-code"
            onSubmit={(e) => {
              e.preventDefault()
              void find()
            }}
          >
            <input value={code} placeholder="XXXXX-XXXXX" aria-label="Код нового устройства" maxLength={14} autoComplete="off" onChange={(e) => setCode(e.target.value.toUpperCase())} />
            <button type="submit" className="btn btn-primary" disabled={busy || code.replace(/[\s-]/g, '').length < 10}>
              {busy ? 'Ищем…' : 'Найти'}
            </button>
          </form>
        )}
      </div>

      <div className="account-row account-row-column">
        <div>
          <strong>Ключ восстановления</strong>
          <small>Вход без второго устройства. Кто знает ключ, тот входит в аккаунт: не отправляйте его никому.</small>
        </div>
        {key ? (
          <div className="account-key">
            <code>{key}</code>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void navigator.clipboard.writeText(key)
                setCopied(true)
                window.setTimeout(() => setCopied(false), 1500)
              }}
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? 'Скопировано' : 'Скопировать'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                downloadKeyFile(key)
                toast('Файл ключа сохранён')
              }}
            >
              <Download size={15} />
              В файл
            </button>
            <button type="button" className="btn" onClick={() => setKey(null)}>
              Скрыть
            </button>
          </div>
        ) : (
          <button type="button" className="btn" onClick={async () => setKey(await window.nocta.accountRecoveryKey())}>
            <KeyRound size={15} />
            Показать
          </button>
        )}
      </div>

      <div className="account-row account-row-column">
        <div>
          <strong>Полный бэкап аккаунта и медиатеки</strong>
          <small>Один файл с ключом восстановления, всеми плейлистами, лайками, статистикой и настройками — на случай переустановки Windows.</small>
        </div>
        <div className="login-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={async () => {
              try {
                const saved = await window.nocta.exportFullBackup()
                if (saved) toast('Полный бэкап сохранён — храните файл в надёжном месте')
              } catch (e) {
                toast((e as Error).message, 'error')
              }
            }}
          >
            <Download size={15} />
            Сохранить полный бэкап
          </button>
          <button
            type="button"
            className="btn"
            onClick={async () => {
              try {
                if (await window.nocta.importBackup()) {
                  await Promise.all([useLibrary.getState().load(), useSettings.getState().load(), useFriends.getState().init()])
                  toast('Данные восстановлены из резервной копии')
                }
              } catch (e) {
                toast((e as Error).message, 'error')
              }
            }}
          >
            <Upload size={15} />
            Восстановить из файла
          </button>
        </div>
      </div>

      <div className="account-row account-row-column">
        {leaving ? (
          <div className="account-confirm">
            <span>
              <strong>Выйти из аккаунта?</strong> Друзья и переписка на этом устройстве удалятся. Вернуться можно кодом с другого устройства или ключом восстановления: без них аккаунт пропадёт навсегда.
            </span>
            <label className="account-wipe">
              <input type="checkbox" checked={wipe} onChange={(e) => setWipe(e.target.checked)} />
              Стереть с устройства и медиатеку с профилем
            </label>
            <div className="login-actions">
              <button type="button" className="btn" onClick={() => setLeaving(false)}>
                Отмена
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  await useLibrary.getState().flush().catch(() => {})
                  await window.nocta.accountLogout(wipe).catch((e) => {
                    toast((e as Error).message, 'error')
                    setBusy(false)
                  })
                }}
              >
                <LogOut size={15} />
                Выйти
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn btn-danger-quiet" onClick={() => setLeaving(true)}>
            <LogOut size={15} />
            Выйти из аккаунта
          </button>
        )}
      </div>
    </div>
  )
}

/** Раздел настроек «Аккаунт». */
export function AccountSection() {
  const enabled = useFriends((s) => s.enabled)
  const ready = useFriends((s) => s.ready)
  if (!ready) return null
  return enabled ? <AccountPanel /> : <LoginPanel />
}
