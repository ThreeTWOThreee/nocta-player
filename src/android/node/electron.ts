/**
 * Замена модуля electron для Node.js на Android. Главный процесс Nocta (src/main) собирается с ней
 * без изменений: окно здесь это WebView, IPC идёт через bridge, протокол nocta:// слушает 127.0.0.1.
 * То, чего на телефоне нет (трей, меню, автозапуск), ничего не делает.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { ANDROID_MEDIA_PORT, mediaPath } from '../../shared/media.ts'
import { ask, dataDir, onWindow, toWindow } from './bridge'
import { httpFetch, needsHttpFetch } from './httpFetch'
import { decodeWire, encodeWire } from '../wire'

declare const __NOCTA_VERSION__: string

type Handler = (event: unknown, ...args: unknown[]) => unknown

// ---------- окно ----------

const windowEvents = new EventEmitter()
let focused = true
let dark = true

onWindow('focus', (value) => {
  const next = value === true
  if (next === focused) return
  focused = next
  windowEvents.emit(next ? 'focus' : 'blur')
})
onWindow('theme', (value) => {
  const next = value === true
  if (next === dark) return
  dark = next
  nativeTheme.emit('updated')
})

const noop = () => {}

const webContents = {
  send: (channel: string, payload?: unknown) => toWindow(channel, encodeWire(payload)),
  on: noop,
  once: noop,
  setWindowOpenHandler: noop,
  getURL: () => 'app://nocta',
  isDestroyed: () => false
}

const windowMethods: Record<string, unknown> = {
  webContents,
  on: (event: string, cb: () => void) => (event === 'focus' || event === 'blur' ? windowEvents.on(event, cb) : undefined),
  once: noop,
  isFocused: () => focused,
  isMaximized: () => false,
  isMinimized: () => false,
  isAlwaysOnTop: () => false,
  isVisible: () => true,
  isDestroyed: () => false,
  getNormalBounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
  getBounds: () => ({ x: 0, y: 0, width: 0, height: 0 })
}

let mainWindow: unknown = null

export class BrowserWindow {
  constructor() {
    mainWindow = new Proxy(this, {
      get: (_t, key: string) => (key in windowMethods ? windowMethods[key] : noop)
    })
    return mainWindow as BrowserWindow
  }
  static getAllWindows = () => (mainWindow ? [mainWindow] : [])
  static getFocusedWindow = () => (focused ? mainWindow : null)
}

// ---------- приложение ----------

const appEvents = new EventEmitter()

export const app = {
  isPackaged: true,
  getPath: (name: string) => {
    if (name === 'temp') return os.tmpdir()
    if (name === 'home' || name === 'music' || name === 'downloads' || name === 'documents') return '/storage/emulated/0'
    return dataDir()
  },
  getVersion: () => __NOCTA_VERSION__,
  getName: () => 'Nocta',
  on: (event: string, cb: (...args: unknown[]) => void) => appEvents.on(event, cb),
  once: (event: string, cb: (...args: unknown[]) => void) => appEvents.once(event, cb),
  whenReady: () => Promise.resolve(),
  isReady: () => true,
  requestSingleInstanceLock: () => true,
  setAppUserModelId: noop,
  disableHardwareAcceleration: noop,
  // Ключи Chromium на телефоне не к чему применять: окно там WebView.
  commandLine: { appendSwitch: noop },
  setLoginItemSettings: noop,
  quit: noop,
  exit: noop,
  /** Node на телефоне запускается один раз за жизнь процесса, поэтому перезапуск делает Android. */
  relaunch: () => toWindow('android-restart', null)
}

export const nativeTheme = Object.assign(new EventEmitter(), {
  get shouldUseDarkColors() {
    return dark
  }
})

export const powerMonitor = Object.assign(new EventEmitter(), { getSystemIdleTime: () => 0 })

export const Menu = { setApplicationMenu: noop, buildFromTemplate: () => ({}) }

export class Tray {
  on = noop
  setToolTip = noop
  setContextMenu = noop
  destroy = noop
}

const image = { resize: () => image, isEmpty: () => true }
export const nativeImage = { createFromPath: () => image, createEmpty: () => image }

export const session = {
  defaultSession: {
    setProxy: async () => {},
    forceReloadProxyConfig: async () => {},
    clearHostResolverCache: async () => {},
    closeAllConnections: async () => {},
    setPermissionRequestHandler: noop,
    setPermissionCheckHandler: noop
  }
}

export const globalShortcut = {
  register: () => false,
  unregister: noop,
  unregisterAll: noop,
  isRegistered: () => false
}

export const shell = {
  openExternal: async (url: string) => toWindow('android-open', url),
  showItemInFolder: noop,
  writeShortcutLink: () => false
}

// ---------- уведомления ----------

let nextNote = 1
const notes = new Map<number, EventEmitter>()
onWindow('notify-click', (id) => {
  notes.get(id as number)?.emit('click')
})

export class Notification extends EventEmitter {
  static isSupported = () => true
  private readonly id = nextNote++
  constructor(private readonly opts: { title: string; body?: string }) {
    super()
  }
  show(): void {
    notes.set(this.id, this)
    if (notes.size > 50) notes.delete(notes.keys().next().value!)
    toWindow('android-notify', { id: this.id, title: this.opts.title, body: this.opts.body ?? '' })
  }
  close = noop
}

// ---------- IPC ----------

const handlers = new Map<string, Handler>()
const listeners = new Map<string, Handler[]>()

export const ipcMain = {
  handle: (channel: string, fn: Handler) => handlers.set(channel, fn),
  on: (channel: string, fn: Handler) => listeners.set(channel, [...(listeners.get(channel) ?? []), fn]),
  removeHandler: (channel: string) => handlers.delete(channel)
}

onWindow('invoke', async (id, name, args) => {
  const fn = handlers.get(`nocta:${name}`)
  let result: unknown
  try {
    const decoded = (decodeWire(args) as unknown[]) ?? []
    result = fn ? await fn({}, ...decoded) : { ok: false, error: `Нет действия ${name}` }
  } catch (e) {
    result = { ok: false, error: `Внутренняя ошибка: ${(e as Error).message}` }
  }
  toWindow('reply', { id, result: encodeWire(result) })
})

onWindow('send', (channel, args) => {
  const decoded = (decodeWire(args) as unknown[]) ?? []
  for (const fn of listeners.get(channel as string) ?? []) {
    try {
      fn({}, ...decoded)
    } catch (e) {
      process.emit('uncaughtException', e as Error)
    }
  }
})

// ---------- диалоги ----------

const IMPORTS_DIR = () => path.join(dataDir(), 'imports')

interface PickedFile {
  name: string
  data: string
}

async function openDialog(_win: unknown, opts: { properties?: string[]; filters?: { extensions: string[] }[]; title?: string }) {
  const props = opts.properties ?? []
  if (props.includes('openDirectory')) {
    const folder = await ask<string | null>('folder', { title: opts.title })
    return { canceled: !folder, filePaths: folder ? [folder] : [] }
  }
  const files = await ask<PickedFile[] | null>('open', {
    title: opts.title,
    multiple: props.includes('multiSelections'),
    extensions: opts.filters?.flatMap((f) => f.extensions) ?? []
  })
  if (!files?.length) return { canceled: true, filePaths: [] }
  // Старые выбранные файлы больше не нужны: импорт читает их сразу.
  await fs.promises.rm(IMPORTS_DIR(), { recursive: true, force: true })
  await fs.promises.mkdir(IMPORTS_DIR(), { recursive: true })
  const filePaths = await Promise.all(
    files.map(async (f, i) => {
      const file = path.join(IMPORTS_DIR(), `${i}-${path.basename(f.name).replace(/[^\p{L}\p{N}._ -]/gu, '_')}`)
      await fs.promises.writeFile(file, Buffer.from(f.data, 'base64'))
      return file
    })
  )
  return { canceled: false, filePaths }
}

/**
 * Окно сохранения Android выдаёт адрес документа, а не путь. Программа пишет файл во временную папку,
 * и, когда он перестал расти, байты уходят в выбранный документ.
 */
async function saveDialog(_win: unknown, opts: { defaultPath?: string; title?: string }) {
  const name = path.basename(opts.defaultPath ?? 'nocta.json')
  const target = await ask<string | null>('save', { name, title: opts.title })
  if (!target) return { canceled: true }
  const dir = path.join(os.tmpdir(), 'nocta-save')
  await fs.promises.mkdir(dir, { recursive: true })
  const file = path.join(dir, `${Date.now()}-${name}`)
  void commitWhenWritten(file, target)
  return { canceled: false, filePath: file }
}

async function commitWhenWritten(file: string, target: string): Promise<void> {
  let last = -1
  for (let i = 0; i < 200; i++) {
    await new Promise((r) => setTimeout(r, 150))
    const size = await fs.promises.stat(file).then((s) => s.size, () => -1)
    if (size >= 0 && size === last) {
      const data = await fs.promises.readFile(file)
      toWindow('android-save', { target, data: data.toString('base64') })
      await fs.promises.rm(file, { force: true })
      return
    }
    last = size
  }
}

export const dialog = {
  showOpenDialog: openDialog,
  showSaveDialog: saveDialog,
  showMessageBox: async () => ({ response: 0, checkboxChecked: false }),
  showErrorBox: noop
}

// ---------- сеть и протокол ----------

// На iPhone встроенный fetch не работает совсем (нет WebAssembly, см. httpFetch.ts), на Android работает он.
const fetchImpl = needsHttpFetch() ? httpFetch : (input: string | URL | Request, init?: RequestInit) => fetch(input, init)
export const net = { fetch: (input: string | URL | Request, init?: RequestInit) => fetchImpl(input, init) }

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': '*' }

interface ProtocolRequest {
  url: string
  method: string
  headers: Headers
  signal: AbortSignal
}

/** Токен этого запуска присылает окно. Пока его нет, сервер не отвечает никому. */
let mediaToken: string | null = null
onWindow('media-token', (value) => {
  mediaToken = typeof value === 'string' ? value : null
})

export const protocol = {
  registerSchemesAsPrivileged: noop,
  /** Тот же обработчик, что nocta:// на Windows: http://127.0.0.1:порт/токен/remote/stream?u=… становится nocta://remote/stream?u=… */
  handle: (_scheme: string, handler: (req: ProtocolRequest) => Promise<Response>) => {
    const server = http.createServer(async (req, res) => {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS).end()
        return
      }
      // Порт виден всем программам телефона и страницам в браузере: без токена это чтение файлов и открытый прокси.
      const pathname = mediaPath(req.url ?? '/', mediaToken)
      if (!pathname) {
        res.writeHead(403, CORS).end()
        return
      }
      const abort = new AbortController()
      res.on('close', () => !res.writableFinished && abort.abort())
      const headers = new Headers()
      if (typeof req.headers.range === 'string') headers.set('range', req.headers.range)
      try {
        const response = await handler({ url: `nocta:/${pathname}`, method: req.method ?? 'GET', headers, signal: abort.signal })
        const out: Record<string, string> = { ...CORS }
        response.headers.forEach((value, key) => (out[key] = value))
        res.writeHead(response.status, out)
        if (!response.body || req.method === 'HEAD') {
          res.end()
          return
        }
        Readable.fromWeb(response.body as import('node:stream/web').ReadableStream).on('error', () => res.destroy()).pipe(res)
      } catch {
        if (!res.headersSent) res.writeHead(502, CORS)
        res.end()
      }
    })
    server.on('error', (e) => process.emit('uncaughtException', e))
    server.listen(ANDROID_MEDIA_PORT, '127.0.0.1')
  }
}

// ---------- шифрование ключей ----------

/**
 * Ключ лежит в личной папке приложения, куда Android не пускает другие программы.
 * Это слабее, чем DPAPI на Windows, но ключи хотя бы не лежат на диске открытым текстом.
 */
function vaultKey(): Buffer {
  const file = path.join(dataDir(), '.vault-key')
  try {
    const key = fs.readFileSync(file)
    if (key.length === 32) return key
  } catch {
    // Ключа ещё нет.
  }
  const key = randomBytes(32)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, key, { mode: 0o600 })
  return key
}

export const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (text: string): Buffer => {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', vaultKey(), iv)
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), body])
  },
  decryptString: (data: Buffer): string => {
    const decipher = createDecipheriv('aes-256-gcm', vaultKey(), data.subarray(0, 12))
    decipher.setAuthTag(data.subarray(12, 28))
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')
  }
}

export const webFrame = { setZoomFactor: noop }
export const contextBridge = { exposeInMainWorld: noop }
export const ipcRenderer = { invoke: async () => null, on: noop, send: noop, removeListener: noop }
export const webUtils = { getPathForFile: () => '' }

export default {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  net,
  powerMonitor,
  protocol,
  safeStorage,
  session,
  shell,
  Tray
}
