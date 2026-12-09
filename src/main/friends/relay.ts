import { SimplePool, useWebSocketImplementation } from 'nostr-tools/pool'
import { getPublicKey, type Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { EPHEMERAL_RELAYS, RELAYS, type FriendMessage } from '../../shared/friends'
import { JsonFile } from '../store'
import { SafeWebSocket } from './socket'
import { EPHEMERAL, openWrap, STORED, wrap } from './wire'

/**
 * Встроенный WebSocket Node вместе с nostr-tools уходит в бесконечную рекурсию, когда ретранслятор не отвечает:
 * onerror вызывает close(), а тот снова шлёт error. Это роняло бы главный процесс. Пакет ws так не делает,
 * но и у него есть своя ловушка, см. SafeWebSocket.
 */
useWebSocketImplementation(SafeWebSocket)

/** NIP-59 сдвигает время хранимой обёртки до двух суток назад, поэтому ящик читается с запасом. */
const BACKDATE_SEC = 2 * 86_400 + 600
const CURSOR_SAVE_MS = 60_000

export type Delivery = 'stored' | 'ephemeral'
type Handler = (from: string, message: FriendMessage) => void

/** Когда ящик читали в последний раз: после перезапуска хранимое за это время не теряется. */
const cursorFile = new JsonFile<{ since: number }>('friends-inbox.json')

let pool: SimplePool | null = null
let subscription: { close(): void } | null = null
let cursorTimer: NodeJS.Timeout | null = null
let secret: Uint8Array | null = null

const nowSec = () => Math.floor(Date.now() / 1000)
const allRelays = () => [...new Set([...RELAYS, ...EPHEMERAL_RELAYS])]

function saveCursor(): void {
  void cursorFile.write({ since: nowSec() })
}

export function startMailbox(sk: Uint8Array, onMessage: Handler): void {
  stopMailbox()
  secret = sk
  const saved = cursorFile.read()?.since
  const since = Math.max(0, (typeof saved === 'number' ? saved : nowSec()) - BACKDATE_SEC)
  pool = new SimplePool({ enablePing: true, enableReconnect: true })
  subscription = pool.subscribe(allRelays(), { kinds: [STORED, EPHEMERAL], '#p': [getPublicKey(sk)], since }, {
    onevent: (event) => {
      const opened = openWrap(event, sk)
      if (opened) onMessage(opened.from, opened.message)
    }
  })
  cursorTimer = setInterval(saveCursor, CURSOR_SAVE_MS)
}

export function stopMailbox(): void {
  if (cursorTimer) {
    clearInterval(cursorTimer)
    saveCursor()
  }
  cursorTimer = null
  subscription?.close()
  subscription = null
  pool?.destroy()
  pool = null
  secret = null
}

/** true, если сообщение принял хотя бы один ретранслятор. */
export async function sendViaRelays(to: string, message: FriendMessage, delivery: Delivery): Promise<boolean> {
  if (!pool || !secret) return false
  const event = wrap(message, secret, to, delivery === 'stored' ? STORED : EPHEMERAL)
  const results = await Promise.allSettled(pool.publish(delivery === 'stored' ? RELAYS : EPHEMERAL_RELAYS, event))
  return results.some((r) => r.status === 'fulfilled')
}

/** Открытое событие (запись каталога) на все ретрансляторы, которые его держат. */
export async function publishPublic(event: Event): Promise<boolean> {
  if (!pool) return false
  const results = await Promise.allSettled(pool.publish(EPHEMERAL_RELAYS, event))
  return results.some((r) => r.status === 'fulfilled')
}

export async function queryPublic(filter: Filter): Promise<Event[]> {
  if (!pool) return []
  return pool.querySync(EPHEMERAL_RELAYS, filter, { maxWait: 4000 })
}

/**
 * Свои хранимые события (синхронизация устройств): на все ретрансляторы.
 * Не ждём зависшие ретрансляторы по 10+ секунд: как только событие приняли минимум 2 ретранслятора
 * (или прошёл короткий запас после первого ответа / общий таймаут), возвращаем результат,
 * а остальные ретрансляторы дописываются в фоне.
 */
export async function publishOwn(event: Event, maxWait = 3500): Promise<number> {
  if (!pool) return 0
  const tasks = pool.publish(allRelays(), event)
  if (!tasks.length) return 0
  return new Promise<number>((resolve) => {
    let accepted = 0
    let settled = 0
    let done = false
    let grace: NodeJS.Timeout | null = null
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(hardTimer)
      if (grace) clearTimeout(grace)
      resolve(accepted)
    }
    const hardTimer = setTimeout(finish, maxWait)
    for (const p of tasks) {
      p.then(
        () => {
          accepted++
          settled++
          if (accepted >= 2 || settled === tasks.length) finish()
          else if (!grace) grace = setTimeout(finish, 900)
        },
        () => {
          settled++
          if (settled === tasks.length) finish()
        }
      )
    }
  })
}

export async function queryOwn(filter: Filter, maxWait = 2500): Promise<Event[]> {
  if (!pool) return []
  return pool.querySync(allRelays(), filter, { maxWait })
}

/** Подписка на свои события: другое устройство того же аккаунта что-то опубликовало. */
export function watchOwn(filter: Filter, onEvent: (event: Event) => void): { close(): void } | null {
  if (!pool) return null
  return pool.subscribe(allRelays(), filter, { onevent: onEvent })
}

/** Сколько ретрансляторов сейчас на связи: интерфейс по этому объясняет, почему друзья не видны. */
export function relaysOnline(): { online: number; total: number } {
  const status = pool?.listConnectionStatus() ?? new Map<string, boolean>()
  return { online: [...status.values()].filter(Boolean).length, total: allRelays().length }
}
