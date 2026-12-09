/**
 * Синхронизация устройств одного аккаунта без сервера. Каждый документ это набор словарей «ключ → запись»,
 * у записи время изменения: при слиянии побеждает более позднее, удаление тоже запись (метка без значения).
 * Здесь только чистые функции, сеть и файлы в src/main/sync.ts.
 */

export interface SyncEntry<T> {
  /** Значение, у удалённой записи его нет. */
  v?: T
  /** Отпечаток значения: по нему видно, что запись изменилась на этом устройстве. */
  h: string
  /** Время последнего изменения. */
  at: number
  /** Когда запись появилась: по нему порядок в списке, правка значения его не меняет. */
  since: number
  del?: 1
}

export type SyncMap<T> = Record<string, SyncEntry<T>>

/** Удаление помнится столько: устройство, которое не включали дольше, вернёт удалённое. */
export const TOMBSTONE_MS = 180 * 86_400_000

/** Отпечаток FNV-1a по строке JSON: криптография здесь не нужна, нужно заметить правку. */
export function fingerprint(value: unknown): string {
  const text = JSON.stringify(value) ?? ''
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0
  }
  return `${a.toString(36)}${b.toString(36)}${text.length.toString(36)}`
}

/**
 * Сверяет журнал с тем, что сейчас лежит на устройстве. Новое и изменённое получает время now,
 * исчезнувшее помечается удалённым. Порядок списка сохраняется через since: первый элемент самый новый.
 * reorderHead: если первый элемент списка уже был в журнале ниже, поднять его наверх (для истории прослушиваний).
 */
export function observe<T>(map: SyncMap<T>, items: [string, T][], now: number, opts?: { reorderHead?: boolean }): SyncMap<T> {
  const out: SyncMap<T> = {}
  const present = new Set<string>()
  let maxSince = -Infinity
  if (opts?.reorderHead) {
    for (const entry of Object.values(map)) {
      if (!entry.del && entry.since > maxSince) maxSince = entry.since
    }
  }
  items.forEach(([key, value], index) => {
    if (present.has(key)) return
    present.add(key)
    const h = fingerprint(value)
    const old = map[key]
    if (old && !old.del && old.h === h) {
      if (opts?.reorderHead && index === 0 && old.since < maxSince) {
        const nextSince = Math.max(now, maxSince + 1)
        out[key] = { v: value, h, at: nextSince, since: nextSince }
      } else {
        out[key] = old
      }
    } else {
      const baseSince = opts?.reorderHead && index === 0 && maxSince >= now ? maxSince + 1 : now - index
      out[key] = { v: value, h, at: now, since: old && !old.del ? old.since : baseSince }
    }
  })
  for (const [key, old] of Object.entries(map)) {
    if (present.has(key)) continue
    out[key] = old.del ? old : { h: '', at: now, since: old.since, del: 1 }
  }
  return out
}

function newer<T>(a: SyncEntry<T>, b: SyncEntry<T>): SyncEntry<T> {
  if (a.at !== b.at) return a.at > b.at ? a : b
  // Одно время на двух устройствах: решает отпечаток, чтобы оба выбрали одно и то же.
  if (Boolean(a.del) !== Boolean(b.del)) return a.del ? b : a
  return a.h >= b.h ? a : b
}

export function mergeMaps<T>(a: SyncMap<T>, b: SyncMap<T>, now: number): SyncMap<T> {
  const out: SyncMap<T> = {}
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[key]
    const y = b[key]
    const pick = x && y ? newer(x, y) : (x ?? y)!
    // Удаление помнится не вечно, иначе журнал рос бы без конца.
    if (pick.del && now - pick.at > TOMBSTONE_MS) continue
    // Порядок: элемент появился, когда его впервые увидело любое из устройств.
    const since = x && y && !x.del && !y.del ? Math.max(x.since, y.since) : pick.since
    out[key] = since === pick.since ? pick : { ...pick, since }
  }
  return out
}

/** Живые значения, самые новые первыми. */
export function liveValues<T>(map: SyncMap<T>): T[] {
  return Object.values(map)
    .filter((e) => !e.del && e.v !== undefined)
    .sort((a, b) => b.since - a.since)
    .map((e) => e.v!)
}

export type SyncDoc = Record<string, SyncMap<unknown>>

export function observeDoc(
  doc: SyncDoc,
  current: Record<string, [string, unknown][]>,
  now: number,
  reorderHeadKeys?: ReadonlySet<string>
): SyncDoc {
  const out: SyncDoc = {}
  for (const [name, items] of Object.entries(current)) {
    out[name] = observe(doc[name] ?? {}, items, now, reorderHeadKeys?.has(name) ? { reorderHead: true } : undefined)
  }
  return out
}

export function mergeDocs(a: SyncDoc, b: SyncDoc, now: number): SyncDoc {
  const out: SyncDoc = {}
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) out[name] = mergeMaps(a[name] ?? {}, b[name] ?? {}, now)
  return out
}

/** Отпечаток документа целиком: опубликованное с тем же отпечатком публиковать снова незачем. */
export function docHash(doc: SyncDoc): string {
  const flat = Object.keys(doc)
    .sort()
    .map((name) => [name, Object.keys(doc[name]).sort().map((k) => [k, doc[name][k].h, doc[name][k].at, doc[name][k].del ?? 0])])
  return fingerprint(flat)
}

/** Что поменять на устройстве, чтобы список стал как в журнале: добавить или заменить, убрать, и порядок. */
export interface ListPatch<T> {
  put: T[]
  remove: string[]
  /** Ключ → since: по нему окно ставит элементы по местам. */
  order: Record<string, number>
}

export function listPatch<T>(map: SyncMap<T>, current: [string, T][]): ListPatch<T> {
  const have = new Map(current)
  const put: T[] = []
  const remove: string[] = []
  const order: Record<string, number> = {}
  for (const [key, entry] of Object.entries(map)) {
    if (entry.del || entry.v === undefined) {
      if (have.has(key)) remove.push(key)
      continue
    }
    order[key] = entry.since
    if (!have.has(key) || fingerprint(have.get(key)) !== entry.h) put.push(entry.v)
  }
  return { put, remove, order }
}

export const emptyPatch = <T>(p: ListPatch<T>) => !p.put.length && !p.remove.length

/** Применяет правку к списку на устройстве: то, чего правка не касается, остаётся на месте. */
export function applyListPatch<T>(list: T[], patch: ListPatch<T>, keyOf: (item: T) => string): T[] {
  const gone = new Set(patch.remove)
  const fresh = new Map(patch.put.map((item) => [keyOf(item), item]))
  const kept = list.filter((item) => !gone.has(keyOf(item))).map((item) => fresh.get(keyOf(item)) ?? item)
  const known = new Set(kept.map(keyOf))
  const added = patch.put.filter((item) => !known.has(keyOf(item)))
  const all = [...kept, ...added]
  // Без порядка от журнала элемент остаётся, где был: свежая правка окна новее синхронизации.
  const rank = (item: T, i: number) => patch.order[keyOf(item)] ?? Number.MAX_SAFE_INTEGER - i
  return all
    .map((item, i) => ({ item, r: rank(item, i) }))
    .sort((x, y) => y.r - x.r)
    .map((x) => x.item)
}

/** Части документа: JSON сжимается и режется так, чтобы зашифрованная часть влезла в событие ретранслятора. */
export const CHUNK_CHARS = 30_000

export function splitChunks(text: string, size = CHUNK_CHARS): string[] {
  const out: string[] = []
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size))
  return out.length ? out : ['']
}

/** Код входа: первые 50 бит временного ключа нового устройства, 10 знаков без похожих букв. */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const LOGIN_CODE_LENGTH = 10

export function loginCode(pubkeyHex: string): string {
  let bits = ''
  for (const ch of pubkeyHex.slice(0, 13)) bits += parseInt(ch, 16).toString(2).padStart(4, '0')
  let code = ''
  for (let i = 0; i < LOGIN_CODE_LENGTH; i++) code += CODE_ALPHABET[parseInt(bits.slice(i * 5, i * 5 + 5), 2)]
  return code
}

/** Код, как его ввёл человек: регистр, пробелы, дефисы и похожие буквы не важны. null, если это не код. */
export function parseLoginCode(input: string): string | null {
  const clean = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/U/g, 'V')
  if (clean.length !== LOGIN_CODE_LENGTH || [...clean].some((c) => !CODE_ALPHABET.includes(c))) return null
  return clean
}

export const formatLoginCode = (code: string) => `${code.slice(0, 5)}-${code.slice(5)}`
