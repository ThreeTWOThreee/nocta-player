import { deflateRawSync, inflateRawSync } from 'node:zlib'
import * as nip44 from 'nostr-tools/nip44'
import { finalizeEvent, type Event } from 'nostr-tools/pure'
import type { FriendEntry, FriendRequestEntry, LibraryData, LibraryPatch, LocalProfile, SyncStatus } from '../shared/types'
import {
  docHash,
  emptyPatch,
  fingerprint,
  listPatch,
  liveValues,
  mergeDocs,
  observeDoc,
  splitChunks,
  type SyncDoc
} from '../shared/sync'
import { activityLog, mergeActivity } from './activity'
import { applyFriendsSync, friendsSyncItems } from './friends'
import { currentPubkey, deviceId, secretKey } from './friends/identity'
import { ownProfile, replaceOwnProfile } from './friends/profile'
import { publishOwn, queryOwn, watchOwn } from './friends/relay'
import { JsonFile } from './store'

/**
 * Синхронизация устройств одного аккаунта через те же ретрансляторы, что у друзей. Каждый документ лежит
 * адресуемыми событиями 30078: оглавление и части, всё зашифровано NIP-44 самому себе. Прочитать может только
 * владелец ключа, ретранслятор видит лишь, что у ключа есть документы Nocta.
 */
const KIND = 30078
/** Документ галереи (до 18.11.2026) больше не читается и не пишется: галерею удалили. */
const DOCS = ['library', 'friends', 'profile', 'activity'] as const
type DocName = (typeof DOCS)[number]
const PREFIX = 'nocta-sync'
/** Почти мгновенная отправка правок: короткая пауза только чтобы склеить серию кликов. */
const LOCAL_DELAY_MS = 500
/** Другое устройство опубликовало: прочитать сразу. */
const REMOTE_DELAY_MS = 200
/** Страховочная сверка, если подписка на ретрансляторе оборвалась. */
const PERIOD_MS = 60_000
const FIRST_DELAY_MS = 600
/** Сколько последних треков истории синхронизируется между устройствами. */
const SYNC_HISTORY_LIMIT = 100
/** Если окно не подтвердило правку за это время (например, ещё загружалось), отправляем её повторно. */
const PATCH_RESEND_MS = 3500
const REORDER_HEAD_KEYS = new Set(['history'])
/** Предел картинок в одном документе, знаков data: около 1,5 МБ, это примерно 50 частей. */
const IMAGES_MAX = 2_000_000

interface Saved {
  v: 1
  /** Номер последней правки, отправленной окну: пока окно её не сохранило, медиатека не сверяется. */
  rev: number
  docs: Partial<Record<DocName, SyncDoc>>
  /** Отпечаток документа на ретрансляторах, который уже учтён. */
  remote: Partial<Record<DocName, string>>
}

interface Hooks {
  /** Медиатека, как её последний раз сохранило окно. null: окно ещё не готово. */
  library(): LibraryData | null
  sendLibrary(patch: LibraryPatch): void
  status(status: SyncStatus): void
  /** Профиль заменён пришедшим: друзьям новый профиль, окну новое состояние. */
  profileReplaced(profile: LocalProfile): void
}

const file = new JsonFile<Saved>('sync.json')
let saved: Saved = { v: 1, rev: 0, docs: {}, remote: {} }
let hooks: Hooks | null = null
let status: SyncStatus = { on: false, state: 'idle' }
let timer: NodeJS.Timeout | null = null
let period: NodeJS.Timeout | null = null
let running: Promise<void> | null = null
let again = false
let syncGeneration = 0
let watching: { close(): void } | null = null
let lastCreated = 0
/** Правка медиатеки, уже отправленная окну в этом запуске, и когда именно её отправили. */
let sentRev = 0
let sentAt = 0
/** Изменения друзей/сессии приходят часто: синхронизация запускается только если синхронизируемые списки правда другие. */
let friendsSignature = ''
let librarySignature = ''
/** Какие документы изменились локально или пришли с другого устройства: пусто = сверять все. */
let dirtyDocs = new Set<DocName>()
let fullSyncNeeded = false

const nowSec = () => {
  // Адресуемое событие с тем же временем ретранслятор может не принять: время только растёт.
  lastCreated = Math.max(Math.floor(Date.now() / 1000), lastCreated + 1)
  return lastCreated
}

function setStatus(next: Partial<SyncStatus>): void {
  status = { ...status, ...next }
  hooks?.status(status)
}

export const syncStatus = (): SyncStatus => status

function conversation(): Uint8Array {
  return nip44.getConversationKey(secretKey(), currentPubkey()!)
}

const seal = (payload: unknown) => nip44.encrypt(JSON.stringify(payload), conversation())

function open<T>(event: Event): T | null {
  try {
    return JSON.parse(nip44.decrypt(event.content, conversation())) as T
  } catch {
    return null
  }
}

const dTag = (event: Event) => event.tags.find((t) => t[0] === 'd')?.[1] ?? ''

interface Manifest {
  h: string
  n: number
  dev: string
  at: number
}

function newestBy(events: Event[]): Map<string, Event> {
  const out = new Map<string, Event>()
  for (const e of events) {
    const d = dTag(e)
    const old = out.get(d)
    if (!old || e.created_at > old.created_at || (e.created_at === old.created_at && e.id < old.id)) out.set(d, e)
  }
  return out
}

/** Документ с ретрансляторов. doc нет, если этот отпечаток уже учтён. null: документа ещё нет нигде. */
async function fetchDoc(name: DocName): Promise<{ hash: string; doc?: SyncDoc } | null> {
  const me = currentPubkey()!
  const heads = await queryOwn({ kinds: [KIND], authors: [me], '#d': [`${PREFIX}/${name}`] }, 2500)
  const head = newestBy(heads).get(`${PREFIX}/${name}`)
  const manifest = head ? open<Manifest>(head) : null
  if (!manifest || typeof manifest.h !== 'string' || !Number.isInteger(manifest.n) || manifest.n < 1 || manifest.n > 400) return null
  if (manifest.h === saved.remote[name]) return { hash: manifest.h }
  const tags = Array.from({ length: manifest.n }, (_, i) => `${PREFIX}/${name}/${i}`)
  const parts = await queryOwn({ kinds: [KIND], authors: [me], '#d': tags }, 4500)
  const pieces: string[] = []
  for (const event of parts) {
    const part = open<{ h: string; i: number; p: string }>(event)
    if (part?.h === manifest.h && Number.isInteger(part.i) && part.i >= 0 && part.i < manifest.n) pieces[part.i] = part.p
  }
  // Части приходят не одновременно: другое устройство могло ещё публиковать. Попробуем в следующий раз.
  if (pieces.filter((p) => typeof p === 'string').length !== manifest.n) throw new Error('документ на ретрансляторах ещё не целый')
  const doc = JSON.parse(inflateRawSync(Buffer.from(pieces.join(''), 'base64')).toString('utf8')) as SyncDoc
  return { hash: manifest.h, doc }
}

async function publishDoc(name: DocName, doc: SyncDoc, hash: string): Promise<void> {
  const sk = secretKey()
  const packed = deflateRawSync(Buffer.from(JSON.stringify(doc), 'utf8')).toString('base64')
  const pieces = splitChunks(packed)
  const sign = (d: string, content: string) => finalizeEvent({ kind: KIND, created_at: nowSec(), tags: [['d', d]], content }, sk)
  // Сначала части (пачками по 4 для скорости), потом оглавление: читающий не увидит оглавление без частей.
  for (let start = 0; start < pieces.length; start += 4) {
    const batch = pieces.slice(start, start + 4).map((p, offset) => {
      const i = start + offset
      return publishOwn(sign(`${PREFIX}/${name}/${i}`, seal({ h: hash, i, p })))
    })
    const results = await Promise.all(batch)
    if (results.some((accepted) => !accepted)) throw new Error('ретрансляторы не приняли')
  }
  const manifest: Manifest = { h: hash, n: pieces.length, dev: deviceId(), at: Date.now() }
  if (!(await publishOwn(sign(`${PREFIX}/${name}`, seal(manifest))))) throw new Error('ретрансляторы не приняли')
}

type Items = Record<string, [string, unknown][]>

function libraryItemsOf(lib: LibraryData): Items {
  return {
    likes: lib.liked.map((t) => [t.id, t]),
    playlists: lib.playlists.map((p) => [p.id, p]),
    followed: (lib.followed ?? []).map((a) => [a.key, a]),
    disliked: (lib.disliked ?? []).map((t) => [t.id, t]),
    history: (lib.history ?? []).slice(0, SYNC_HISTORY_LIMIT).map((t) => [t.id, t])
  }
}

function librarySig(lib: LibraryData | null): string {
  if (!lib) return ''
  return fingerprint({
    liked: lib.liked,
    playlists: lib.playlists,
    followed: lib.followed ?? [],
    disliked: lib.disliked ?? [],
    history: (lib.history ?? []).slice(0, SYNC_HISTORY_LIMIT),
    syncRev: lib.syncRev ?? 0
  })
}

/** Что лежит на устройстве сейчас. null: сверять пока нельзя. */
function localItems(name: DocName): Items | null {
  if (name === 'library') {
    const lib = hooks?.library()
    if (!lib) return null
    const items = libraryItemsOf(lib)
    // Окно ещё не сохранило нашу прошлую правку: его данные устарели, сверка приняла бы пришедшее за удалённое.
    if ((lib.syncRev ?? 0) < saved.rev) {
      // Если окно ещё загружалось или пропустило IPC, через пару секунд отправим правку заново, а не зависнем навсегда.
      const stale = sentRev !== saved.rev || Date.now() - sentAt > PATCH_RESEND_MS
      if (stale && saved.docs.library) {
        if (!sendLibraryPatch(saved.docs.library, items, saved.rev)) {
          // Списки уже совпадают с журналом (например, окно сохранилось без syncRev): разблокируем сверку.
          saved.rev = lib.syncRev ?? 0
          return items
        }
      }
      return null
    }
    return items
  }
  if (name === 'friends') return friendsSyncItems()
  if (name === 'activity') {
    const days = Object.entries(activityLog().days)
    return { days }
  }
  const full = ownProfile()
  // Огромные аватар и баннер не синхронизируются: сотни событий подряд ретрансляторы не примут.
  const heavy = (full.avatar?.length ?? 0) + (full.banner?.length ?? 0) > IMAGES_MAX
  const profile = heavy ? { ...full, avatar: undefined, banner: undefined } : full
  // Пустой профиль нового устройства не должен затереть настоящий.
  const blank = !profile.name && !profile.nick && !profile.avatar && !profile.bio
  return { me: blank ? [] : [['me', profile]] }
}

/** false, если менять в окне нечего. */
function sendLibraryPatch(doc: SyncDoc, items: Items, rev: number): boolean {
  const patch = {
    liked: listPatch(doc.likes ?? {}, items.likes),
    playlists: listPatch(doc.playlists ?? {}, items.playlists),
    followed: listPatch(doc.followed ?? {}, items.followed),
    disliked: listPatch(doc.disliked ?? {}, items.disliked),
    history: listPatch(doc.history ?? {}, items.history)
  }
  const historyLive = liveValues(doc.history ?? {}) as { id?: string }[]
  const historyMoved =
    historyLive.length === items.history.length &&
    historyLive.some((t, i) => t?.id !== items.history[i]?.[0])
  if (Object.values(patch).every(emptyPatch) && !historyMoved) return false
  sentRev = rev
  sentAt = Date.now()
  hooks?.sendLibrary({ rev, ...patch } as LibraryPatch)
  return true
}

/** Окно готово принимать правки: если патч ждал загрузки окна, отдаём его немедленно. */
export function deliverPendingLibrary(): void {
  const lib = hooks?.library()
  if (!lib || !saved.docs.library || (lib.syncRev ?? 0) >= saved.rev) return
  sendLibraryPatch(saved.docs.library, libraryItemsOf(lib), saved.rev)
}

async function applyLocal(name: DocName, doc: SyncDoc, items: Items): Promise<void> {
  if (name === 'library') {
    if (sendLibraryPatch(doc, items, saved.rev + 1)) saved.rev++
    return
  }
  if (name === 'friends') {
    const changed = ['friends', 'incoming', 'outgoing'].some((list) => !emptyPatch(listPatch(doc[list] ?? {}, items[list] ?? [])))
    if (!changed) return
    applyFriendsSync({
      friends: liveValues(doc.friends ?? {}) as FriendEntry[],
      incoming: liveValues(doc.incoming ?? {}) as FriendRequestEntry[],
      outgoing: liveValues(doc.outgoing ?? {}) as FriendRequestEntry[]
    })
    friendsSignature = JSON.stringify(friendsSyncItems())
    return
  }
  if (name === 'activity') {
    const days: Record<string, unknown> = {}
    for (const [date, entry] of Object.entries(doc.days ?? {})) {
      if (!entry.del && entry.v) days[date] = entry.v
    }
    if (Object.keys(days).length) await mergeActivity({ days })
    return
  }
  const patch = listPatch(doc.me ?? {}, items.me ?? [])
  // Удаление профиля с другого устройства не применяется: стереть себя синхронизацией нельзя.
  if (!patch.put.length) return
  const value = patch.put[0]
  const next = await replaceOwnProfile(value as Partial<LocalProfile>)
  hooks?.profileReplaced(next)
}

function ensureWatch(): void {
  const me = currentPubkey()
  if (!me || !status.on || watching) return
  const startedAt = Math.max(0, Math.floor(Date.now() / 1000) - 60)
  watching = watchOwn({ kinds: [KIND], authors: [me], '#d': DOCS.map((d) => `${PREFIX}/${d}`), since: startedAt }, (event) => {
    const manifest = open<Manifest>(event)
    if (!manifest || manifest.dev === deviceId()) return
    const tag = dTag(event)
    const name = tag.startsWith(`${PREFIX}/`) ? (tag.slice(PREFIX.length + 1) as DocName) : null
    if (name && DOCS.includes(name)) dirtyDocs.add(name)
    else fullSyncNeeded = true
    schedule(REMOTE_DELAY_MS)
  })
}

async function cycle(): Promise<void> {
  const gen = syncGeneration
  if (!currentPubkey()) return
  ensureWatch()
  const targets: DocName[] = fullSyncNeeded || dirtyDocs.size === 0 ? [...DOCS] : [...dirtyDocs]
  dirtyDocs = new Set()
  fullSyncNeeded = false
  setStatus({ state: 'busy' })
  const failed: string[] = []
  for (const name of targets) {
    if (gen !== syncGeneration || !currentPubkey()) return
    try {
      const items = localItems(name)
      if (!items) continue
      const now = Date.now()
      let doc = observeDoc(saved.docs[name] ?? {}, items, now, name === 'library' ? REORDER_HEAD_KEYS : undefined)
      const remote = await fetchDoc(name)
      if (gen !== syncGeneration || !currentPubkey()) return
      if (remote?.doc) doc = mergeDocs(doc, remote.doc, now)
      await applyLocal(name, doc, items)
      if (gen !== syncGeneration || !currentPubkey()) return
      saved.docs[name] = doc
      const hash = docHash(doc)
      if (remote?.hash !== hash) await publishDoc(name, doc, hash)
      if (gen !== syncGeneration || !currentPubkey()) return
      saved.remote[name] = hash
    } catch (e) {
      if (gen !== syncGeneration || !currentPubkey()) return
      dirtyDocs.add(name)
      failed.push(`${name}: ${(e as Error).message}`)
    }
  }
  if (gen !== syncGeneration || !currentPubkey()) return
  await file.write(saved)
  setStatus(failed.length ? { state: 'error', error: failed.join('; ') } : { state: 'idle', at: Date.now(), error: undefined })
}

function run(): void {
  if (running) {
    again = true
    return
  }
  running = cycle()
    .catch(() => {})
    .finally(() => {
      running = null
      if (again) {
        again = false
        schedule(LOCAL_DELAY_MS)
      }
    })
}

function schedule(delay = LOCAL_DELAY_MS): void {
  if (!status.on) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    run()
  }, delay)
}

export function initSync(next: Hooks): void {
  hooks = next
  const stored = file.read()
  if (stored?.v === 1) saved = { ...saved, ...stored }
}

/** Аккаунт есть и ретрансляторы подключены: начать. Повторный вызов ничего не делает. */
export function startSync(): void {
  const me = currentPubkey()
  if (!me || status.on) return
  setStatus({ on: true, state: 'idle' })
  fullSyncNeeded = true
  schedule(FIRST_DELAY_MS)
  period = setInterval(() => {
    fullSyncNeeded = true
    schedule(0)
  }, PERIOD_MS)
  ensureWatch()
  friendsSignature = JSON.stringify(friendsSyncItems())
  librarySignature = librarySig(hooks?.library() ?? null)
}

export function stopSync(): void {
  syncGeneration++
  again = false
  if (timer) clearTimeout(timer)
  if (period) clearInterval(period)
  timer = period = null
  watching?.close()
  watching = null
  dirtyDocs.clear()
  fullSyncNeeded = false
  setStatus({ on: false, state: 'idle' })
}

/** «Синхронизировать сейчас» в настройках. */
export function syncNow(): void {
  fullSyncNeeded = true
  schedule(0)
}

export function libraryChanged(): void {
  if (!status.on) return
  const sig = librarySig(hooks?.library() ?? null)
  if (sig && sig === librarySignature) return
  librarySignature = sig
  dirtyDocs.add('library')
  schedule(LOCAL_DELAY_MS)
}

export function friendsChanged(): void {
  if (!status.on) return
  const signature = JSON.stringify(friendsSyncItems())
  if (signature === friendsSignature) return
  friendsSignature = signature
  dirtyDocs.add('friends')
  schedule(LOCAL_DELAY_MS)
}

export const profileChanged = (): void => {
  if (!status.on) return
  dirtyDocs.add('profile')
  schedule(LOCAL_DELAY_MS)
}

/** Выход из аккаунта: журнал стирается, на новом аккаунте он был бы чужим. */
export async function forgetSync(): Promise<void> {
  stopSync()
  if (running) await running.catch(() => {})
  saved = { v: 1, rev: 0, docs: {}, remote: {} }
  librarySignature = ''
  friendsSignature = ''
  await file.write(saved)
}
