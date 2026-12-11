import { net } from 'electron'
import { failureText, isDown, reportDown, reportUp, retryDelayMs } from './outage'

export const USER_AGENT = 'Nocta/0.1 (desktop music player)'
const DEFAULT_TIMEOUT_MS = 15000
/** Источник, который могут блокировать, не должен задерживать запуск трека надолго. */
export const SOURCE_TIMEOUT_MS = 7000
/** Лента Apple часто не отвечает с первого раза, поэтому её разовый сбой отказом не считается. */
const GUARDED = new Set(['Audius', 'Deezer', 'YouTube Music'])

/** Ошибка с текстом, который можно показать пользователю как есть. */
export class SourceError extends Error {}

let failureLog: (text: string) => void = () => {}
const logged = new Set<string>()

/** Куда писать настоящую причину отказа сети: главный процесс направляет её в errors.log. */
export function onNetFailure(log: (text: string) => void): void {
  failureLog = log
}

/**
 * Человеку причина не нужна, а в журнале без неё «нет соединения» не отличить от сбоя сертификата или DNS.
 * Пишется один раз на источник за запуск: заблокированный сервис иначе заполнил бы журнал.
 */
export function unavailable(label: string, cause?: unknown): SourceError {
  if (cause !== undefined && !logged.has(label)) {
    logged.add(label)
    failureLog(`${label}: ${failureText(cause)}`)
  }
  return new SourceError(`${label}: нет соединения. Проверьте интернет.`)
}

export async function getJson<T>(
  url: string,
  label: string,
  opts: {
    method?: 'GET' | 'POST'
    body?: string
    headers?: Record<string, string>
    timeoutMs?: number
    allow404?: boolean
    busyRetries?: number
  } = {},
  attempt = 0
): Promise<T | null> {
  const guarded = GUARDED.has(label)
  if (guarded && isDown(label)) throw unavailable(label)
  let res: Response
  try {
    res = await net.fetch(url, {
      method: opts.method ?? 'GET',
      body: opts.body,
      headers: {
        'user-agent': USER_AGENT,
        accept: 'application/json',
        ...(opts.body ? { 'content-type': 'application/json' } : {}),
        ...opts.headers
      },
      signal: AbortSignal.timeout(opts.timeoutMs ?? (guarded ? SOURCE_TIMEOUT_MS : DEFAULT_TIMEOUT_MS))
    })
  } catch (e) {
    if (guarded) reportDown(label)
    throw unavailable(label, e)
  }
  if (guarded) reportUp(label)
  if (res.status === 503 && attempt < (opts.busyRetries ?? 0)) {
    res.body?.cancel().catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs(res.headers.get('retry-after'), attempt)))
    return getJson<T>(url, label, opts, attempt + 1)
  }
  if (res.status === 404 && opts.allow404) return null
  if (res.status === 429) throw new SourceError(`${label}: слишком много запросов, попробуйте через минуту.`)
  if (!res.ok) throw new SourceError(`${label}: сервер ответил ошибкой ${res.status}.`)
  try {
    return (await res.json()) as T
  } catch {
    throw new SourceError(`${label}: сервер прислал непонятный ответ.`)
  }
}

/** Разворачивает короткие ссылки (например, link.deezer.com) в полный адрес. */
export async function followRedirects(url: string): Promise<string> {
  try {
    const res = await net.fetch(url, {
      headers: { 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(10000)
    })
    res.body?.cancel().catch(() => {})
    return res.url || url
  } catch {
    return url
  }
}
