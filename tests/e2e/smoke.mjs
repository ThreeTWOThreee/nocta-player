// Сквозная проверка настоящего приложения: запуск, поиск, звук, импорт, настройки, перезапуск.
// Звук выключен на выходе, сигнал проверяется по спектру внутри Web Audio.
// Запуск: npm run build && node tests/e2e/smoke.mjs [папка-для-скриншотов]
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'
import { encodeFrame, FrameReader } from '../../src/main/discord.ts'

const ROOT = path.resolve(import.meta.dirname, '../..')
const SHOTS = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'nocta-shots'))
const DATA = mkdtempSync(path.join(tmpdir(), 'nocta-e2e-'))
const FIXTURES = mkdtempSync(path.join(tmpdir(), 'nocta-fixtures-'))
mkdirSync(SHOTS, { recursive: true })

const results = []
const pageErrors = []
let activePage = null
let activeApp = null

/** Окно, которое почти не рисует, ломает клики, анимации и снимки без вины кода: так выглядит прогон без работающего экрана. */
async function windowHealth() {
  const state = await activeApp
    ?.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      return w && { visible: w.isVisible(), focused: w.isFocused() }
    })
    .catch(() => null)
  const frames = await activePage
    ?.evaluate(
      () =>
        new Promise((resolve) => {
          let count = 0
          let running = true
          const tick = () => {
            count++
            if (running) requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
          setTimeout(() => {
            running = false
            resolve(count)
          }, 1500)
        })
    )
    .catch(() => null)
  if (!state || frames == null) return 'окно: нет данных, программа уже закрыта'
  const fps = Math.round(frames / 1.5)
  const report = `окно: видимо ${state.visible}, фокус ${state.focused}, кадров в секунду ${fps}`
  return fps < 10 ? `${report}. СРЕДА: окно почти не рисует, прогон недействителен, проверьте экран и блокировку` : report
}

async function check(name, fn) {
  const started = Date.now()
  try {
    const detail = await fn()
    results.push({ name, ok: true })
    console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''} (${Date.now() - started} мс)`)
  } catch (e) {
    results.push({ name, ok: false })
    console.log(`  FAIL ${name}: ${e.message.split('\n')[0]}`)
    const where = await activePage?.locator('.titlebar-title').innerText({ timeout: 2000 }).catch(() => 'нет окна')
    const toasts = await activePage?.locator('.toast').allInnerTexts().catch(() => [])
    console.log(`       экран: ${where}; сообщения: ${toasts?.join(' | ') || 'нет'}`)
    console.log(`       ${await windowHealth()}`)
    await activePage?.screenshot({ path: path.join(SHOTS, `fail-${results.length}.png`), timeout: 10000 }).catch(() => {})
  }
}

function wav(seconds, freq) {
  const rate = 22050
  const samples = rate * seconds
  const buf = Buffer.alloc(44 + samples * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + samples * 2, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) {
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 12000), 44 + i * 2)
  }
  return buf
}

// Отдельный номер канала: настоящий Discord на машине тест не трогает.
const DISCORD_INSTANCE = '7'
const DISCORD_TEST_ID = '1000000000000000000'
const discord = { frames: [], connected: false }

const discordServer = createServer((socket) => {
  const reader = new FrameReader()
  socket.on('error', () => {})
  socket.on('data', (chunk) => {
    for (const frame of reader.push(chunk)) {
      discord.frames.push(frame)
      if (frame.op === 0) {
        discord.connected = true
        socket.write(encodeFrame(1, { cmd: 'DISPATCH', evt: 'READY', data: {} }))
      }
    }
  })
})

/** Последняя команда статуса: { activity } при игре, {} когда статус убран. */
const lastPresence = () => discord.frames.filter((f) => f.data.cmd === 'SET_ACTIVITY').at(-1)?.data.args

async function presenceBecomes(check, label) {
  for (let i = 0; i < 100; i++) {
    const args = lastPresence()
    if (args && check(args)) return args
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`${label}: в канале ${JSON.stringify(lastPresence())?.slice(0, 200)}`)
}

async function launch() {
  const app = await electron.launch({
    args: [ROOT, `--user-data-dir=${DATA}`],
    cwd: ROOT,
    env: { ...process.env, NOCTA_DISCORD_APP_ID: DISCORD_TEST_ID, DISCORD_INSTANCE_ID: DISCORD_INSTANCE },
    timeout: 30000
  })
  const page = await app.firstWindow()
  activePage = page
  activeApp = app
  page.on('pageerror', (e) => pageErrors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && pageErrors.push(m.text()))
  await page.waitForSelector('.rail', { timeout: 20000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setAudioMuted(true))
  return { app, page }
}

const seconds = (text) => text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)

async function positionOf(page) {
  return seconds(await page.locator('.progress-times span').first().innerText())
}

/** Есть ли сигнал в графе: столбики визуализатора выше минимальной высоты. */
async function signalLevel(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('.visualizer')
    if (!canvas?.width) return 0
    const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
    let top = height
    for (let y = 0; y < height && top === height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] > 0) {
          top = y
          break
        }
      }
    }
    return height ? (height - top) / height : 0
  })
}

async function waitForPlayback(page, label) {
  await page.waitForFunction(
    () => document.querySelector('.play-btn')?.getAttribute('aria-label') === 'Пауза',
    undefined,
    { timeout: 30000 }
  )
  const before = await positionOf(page)
  await page.waitForTimeout(3200)
  const after = await positionOf(page)
  if (after <= before) throw new Error(`${label}: позиция стоит на ${after} с`)
  let level = 0
  for (let i = 0; i < 12 && level < 0.03; i++) {
    level = await signalLevel(page)
    await page.waitForTimeout(150)
  }
  if (level < 0.03) throw new Error(`${label}: в графе тишина`)
  return `${before}→${after} с, сигнал ${(level * 100).toFixed(0)}%`
}

async function seekMiddle(page) {
  await page.locator('.progress .slider').evaluate((el) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    set.call(el, String(Number(el.max) / 2))
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
  })
}

const badge = async (page) => (await page.locator('.player-badges').innerText()).replace(/\n/g, ' ')

function luminance([r, g, b]) {
  const f = (v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

async function main() {
  console.log(`Данные: ${DATA}\nСкриншоты: ${SHOTS}`)
  await new Promise((resolve) => discordServer.listen(`\\\\.\\pipe\\discord-ipc-${DISCORD_INSTANCE}`, resolve))
  let { app, page } = await launch()
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const nav = async (label) => {
    // Разделы, кроме главных, спрятаны под «Ещё» (с 0.13).
    const inRail = page.locator('nav.rail').getByRole('button', { name: label, exact: true })
    if (await inRail.count()) await inRail.click()
    else {
      await page.locator('nav.rail').getByRole('button', { name: 'Ещё', exact: true }).click()
      await page.locator('.more-pop, .more-sheet').getByRole('button', { name: label, exact: true }).click()
    }
    await page.waitForTimeout(380)
  }
  const setSettings = (patch) => page.evaluate((p) => window.nocta.setSettings(p), patch)
  const searchAndPlay = async (sectionName, query) => {
    await nav('Поиск')
    await page.locator('.search-bar input').fill('')
    await page.locator('.search-bar input').fill(query)
    const section = page.locator('.section').filter({ has: page.locator('h2', { hasText: sectionName }) }).first()
    await section.locator('.card-button').first().waitFor({ timeout: 25000 })
    await section.locator('.card-button').first().click()
    await nav('Плеер')
    await page.waitForTimeout(800)
  }

  await check('Discord: без трека виден статус Nocta', async () => {
    const { activity } = await presenceBecomes((a) => a.activity?.details === 'Nocta', 'статус без трека')
    if (activity.state !== 'Ничего не играет' || activity.assets) throw new Error(JSON.stringify(activity))
  })

  await check('главная: холодный старт показывает микс и подборки', async () => {
    await page.waitForSelector('.mix-hero', { timeout: 30000 })
    await page.waitForSelector('.section .card', { timeout: 25000 })
    await page.waitForTimeout(1500)
    await shot('01-home')
    const hint = await page.locator('.mix-hero p').innerText()
    if (!hint.includes('популярное')) throw new Error(hint)
    const sectionTitles = () => page.locator('.section-head h2').allInnerTexts()
    if (!(await sectionTitles()).some((t) => t.includes('Популярно в России'))) {
      // Лента Apple отвечает не всегда: главная сама пробует снова при следующем открытии.
      await nav('Поиск')
      await nav('Главная')
      await page.locator('.section-head h2', { hasText: 'Популярно в России' }).waitFor({ timeout: 30000 })
      await page.waitForSelector('.section .card', { timeout: 25000 })
    }
    const titles = await sectionTitles()
    if (titles.some((t) => /SoundCloud|Audius/.test(t))) throw new Error(`западные тренды на главной: ${titles}`)
    const cards = await page.locator('.card').allInnerTexts()
    const russian = cards.filter((t) => /[а-яё]/i.test(t)).length
    if (russian < cards.length / 2) throw new Error(`на русском ${russian} из ${cards.length}`)
    return `${cards.length} карточек, на русском ${russian}`
  })

  await check('чарт России: трек с главной находит звук и играет', async () => {
    const section = page.locator('.section').filter({ has: page.locator('h2', { hasText: 'Популярно в России' }) })
    await section.locator('.card-button').first().click()
    await nav('Плеер')
    const detail = await waitForPlayback(page, 'чарт России')
    return `«${await page.locator('.player-heading h1').innerText()}»; ${detail}; ${await badge(page)}`
  })

  await page.keyboard.press('KeyM')

  await check('поиск: результаты из всех источников', async () => {
    await nav('Поиск')
    await page.locator('.search-bar input').fill('lil peep star shopping')
    await page.waitForSelector('.section .card', { timeout: 25000 })
    await page.waitForTimeout(1500)
    await shot('02-search')
    const sections = await page.locator('.section-head h2').allInnerTexts()
    for (const name of ['SoundCloud', 'Audius', 'Deezer', 'Apple Music']) {
      if (!sections.some((s) => s.includes(name))) throw new Error(`нет ${name}: ${sections}`)
    }
    return [...new Set(sections.map((s) => s.split('\n')[0]))].join(', ')
  })

  await check('SoundCloud: полный трек играет через HLS с эквалайзером', async () => {
    await searchAndPlay('SoundCloud', 'lil peep star shopping')
    const detail = await waitForPlayback(page, 'SoundCloud')
    const text = await badge(page)
    if (!text.includes('SoundCloud') || text.includes('30 сек')) throw new Error(text)
    await shot('03-player-soundcloud')
    return `${detail}; ${text}`
  })

  await check('SoundCloud: перемотка в HLS', async () => {
    const before = await positionOf(page)
    await seekMiddle(page)
    await page.waitForTimeout(2500)
    const after = await positionOf(page)
    if (after <= before + 5) throw new Error(`${before} → ${after}`)
    return `${before} → ${after} с`
  })

  await check('комментарии SoundCloud: загружаются у звучащей версии, клик по моменту перематывает', async () => {
    await page.getByRole('button', { name: 'Комментарии', exact: true }).click()
    const panel = page.locator('section[aria-label="Комментарии"]')
    await panel.getByText('SoundCloud · только чтение').waitFor({ timeout: 10000 })
    const at = panel.locator('.comment .comment-at').first()
    await at.waitFor({ timeout: 15000 })
    const count = await panel.locator('.comment').count()
    const target = seconds(await at.innerText())
    await at.click()
    let pos = await positionOf(page)
    for (let i = 0; i < 20 && Math.abs(pos - target) > 4; i++) {
      await page.waitForTimeout(500)
      pos = await positionOf(page)
    }
    if (Math.abs(pos - target) > 4) throw new Error(`клик по ${target} с, позиция ${pos} с`)
    await shot('03c-comments')
    await page.getByRole('button', { name: 'Комментарии', exact: true }).click()
    return `${count} комментариев, переход на ${target} с`
  })

  await check('Discord: статус играющего трека, перемотка, пауза и выключение', async () => {
    const title = await page.locator('.player-heading h1').innerText()
    // Шаг сам перематывает на середину: прошлый шаг уводит позицию к первому комментарию, а он бывает на 0:00.
    // Шкала в статусе должна отразить перемотку, а кадр может задержаться на 4 секунды.
    await seekMiddle(page)
    const elapsedOf = (a) => (Date.now() - a.activity.timestamps.start) / 1000
    const shown = await presenceBecomes(
      (a) => a.activity?.details === title && a.activity.timestamps && elapsedOf(a) > 30,
      'статус с треком и перемоткой'
    )
    const handshake = discord.frames.find((f) => f.op === 0)
    if (handshake.data.client_id !== DISCORD_TEST_ID || handshake.data.v !== 1) throw new Error('неверное рукопожатие')
    const { activity } = shown
    if (activity.type !== 2 || !activity.state) throw new Error(JSON.stringify(activity))
    if (!activity.assets?.large_image?.startsWith('https://')) throw new Error('нет обложки')
    const elapsed = elapsedOf(shown)

    await page.locator('.play-btn').first().click()
    const onPause = await presenceBecomes(
      (a) => a.activity?.details === title && a.activity.state.startsWith('На паузе'),
      'статус на паузе'
    )
    if (onPause.activity.timestamps) throw new Error('на паузе бежит шкала времени')
    await page.locator('.play-btn').first().click()
    await presenceBecomes((a) => a.activity?.timestamps && !a.activity.state.startsWith('На паузе'), 'статус после паузы')
    await setSettings({ discordPresence: false })
    await presenceBecomes((a) => !a.activity, 'настройка убирает статус')
    await setSettings({ discordPresence: true })
    await presenceBecomes((a) => a.activity?.details === title, 'статус после включения')
    return `«${activity.details}» — ${activity.state}, позиция ${Math.round(elapsed)} с`
  })

  await check('Discord: переключение трека не показывает паузу', async () => {
    const seen = discord.frames.length
    const heading = () => page.locator('.player-heading h1').innerText()
    const titleBefore = await heading()
    const posBefore = await positionOf(page)
    await page.keyboard.press('Control+ArrowRight')
    // Сразу после нажатия экран ещё показывает прошлый трек и его позицию: «позиция пошла» без смены трека
    // засчитывалась раньше времени, и следующий шаг заставал новый трек ещё в загрузке.
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(250)
      if ((await heading()) !== titleBefore || (await positionOf(page)) < posBefore - 1) break
    }
    for (let i = 0; i < 60 && (await positionOf(page)) < 2; i++) await page.waitForTimeout(500)
    if ((await positionOf(page)) < 2) throw new Error('следующий трек не заиграл за 30 секунд')
    await page.waitForTimeout(4500)
    const frames = discord.frames.slice(seen).filter((f) => f.data.cmd === 'SET_ACTIVITY')
    const paused = frames.filter((f) => f.data.args.activity?.state.startsWith('На паузе'))
    if (!frames.length || paused.length) throw new Error(`кадров ${frames.length}, из них на паузе ${paused.length}`)
    return `кадров ${frames.length}`
  })

  await check('активность: играющий трек попадает во вкладку, пауза и сон не считаются', async () => {
    const title = await page.locator('.player-heading h1').innerText()
    const week = () => page.evaluate(() => window.nocta.activity())
    // Трек засчитывается, когда он играет, а не грузится: ждём, пока сводка его увидит, а не проверяем наугад.
    for (let i = 0; i < 30 && !(await week()).tracks.some((t) => t.track.title === title); i++) await page.waitForTimeout(500)
    await nav('Профиль')
    await page.getByRole('tab', { name: 'Активность' }).click()
    await page.locator('.activity-track').first().waitFor({ timeout: 5000 })
    await page.waitForTimeout(500)
    await shot('03a-activity')
    const rows = await page.locator('.activity-track').allInnerTexts()
    if (!rows.some((r) => r.includes(title))) throw new Error(`нет «${title}» в ${rows.slice(0, 3)}`)
    if ((await page.locator('.activity-tile').count()) !== 3) throw new Error('нет трёх плиток')
    if ((await page.locator('.activity-day').count()) !== 7) throw new Error('в графике не 7 дней')

    const before = await week()
    await page.waitForTimeout(2500)
    const playing = await week()
    if (playing.listenSec < before.listenSec + 2) throw new Error(`играет, а счёт ${before.listenSec} → ${playing.listenSec}`)
    await page.locator('.play-btn').first().click()
    await page.waitForTimeout(300)
    const paused = await week()
    await page.waitForTimeout(2000)
    if ((await week()).listenSec !== paused.listenSec) throw new Error('пауза засчитывается')
    await page.locator('.play-btn').first().click()

    // Фокус и простой зависят от того, кто сидит за компьютером: для проверки их задаёт сам тест.
    const pretend = (idle) =>
      app.evaluate(({ BrowserWindow, powerMonitor }, seconds) => {
        BrowserWindow.getAllWindows()[0].isFocused = () => true
        powerMonitor.getSystemIdleTime = () => seconds
      }, idle)
    await pretend(0)
    const start = await week()
    await page.waitForTimeout(2000)
    const focused = await week()
    if (focused.screenSec < start.screenSec + 1.5) throw new Error(`экранное время ${start.screenSec} → ${focused.screenSec}`)
    await pretend(600)
    const idle = await week()
    await page.waitForTimeout(2000)
    if ((await week()).screenSec !== idle.screenSec) throw new Error('простой засчитывается')
    await app.evaluate(({ BrowserWindow, powerMonitor }) => {
      delete BrowserWindow.getAllWindows()[0].isFocused
      delete powerMonitor.getSystemIdleTime
    })
    return `прослушано ${Math.round(focused.listenSec)} с, экранное ${Math.round(focused.screenSec)} с`
  })

  await check('приватный режим: статус убран, счёт и история стоят, значок снимает режим', async () => {
    const week = () => page.evaluate(() => window.nocta.activity())
    const library = () =>
      page.evaluate(async () => {
        await new Promise((r) => setTimeout(r, 700))
        const { plays, history } = await window.nocta.loadLibrary()
        return `${plays?.length ?? 0}/${JSON.stringify(history.map((t) => t.id))}`
      })
    await nav('Настройки')
    await page.locator('.settings-nav button').filter({ hasText: 'Приватность' }).click()
    await page.getByRole('switch', { name: /^Приватный режим/ }).click()
    await presenceBecomes((a) => !a.activity, 'приватный режим убирает статус')
    const badge = page.getByRole('button', { name: 'Выключить приватный режим' })
    await badge.waitFor({ timeout: 3000 })
    await shot('03c-private')

    const stored = await library()
    const before = await week()
    await page.keyboard.press('Control+ArrowRight')
    await page.waitForTimeout(3000)
    if ((await week()).listenSec !== before.listenSec) throw new Error('статистика пишется в приватном режиме')
    if ((await library()) !== stored) throw new Error('история пишется в приватном режиме')

    await badge.click()
    await presenceBecomes((a) => a.activity?.state, 'статус после приватного режима')
    await page.waitForFunction(() => document.querySelector('.play-btn')?.getAttribute('aria-label') === 'Пауза', undefined, {
      timeout: 30000
    })
    const resumed = await week()
    await page.waitForTimeout(2500)
    if ((await week()).listenSec <= resumed.listenSec) throw new Error('счёт не вернулся')
    await nav('Плеер')
  })

  await check('выбор источника: версия меняется, выбор запоминается, авто возвращает', async () => {
    const before = await positionOf(page)
    await page.locator('.source-switch').click()
    await page.waitForSelector('.source-option:not(:first-child)', { timeout: 20000 })
    await page.waitForTimeout(600)
    await shot('03b-sources')
    const names = await page.locator('.source-option strong').allInnerTexts()
    for (const name of ['Автоматически', 'SoundCloud', 'Deezer']) {
      if (!names.includes(name)) throw new Error(`нет ${name}: ${names}`)
    }

    await page.locator('.source-option').filter({ hasText: 'Deezer' }).first().click()
    await page.waitForFunction(() => document.querySelector('.player-badges')?.textContent.includes('Deezer'), undefined, {
      timeout: 15000
    })
    if (!(await badge(page)).includes('30 сек')) throw new Error(`значок: ${await badge(page)}`)
    await waitForPlayback(page, 'Deezer')
    const saved = await page.locator('.source-option.is-active strong').innerText()
    if (saved !== 'Deezer') throw new Error(`отмечен ${saved}`)

    await page.locator('.source-option').filter({ hasText: 'Автоматически' }).click()
    await page.waitForFunction(() => document.querySelector('.player-badges')?.textContent.includes('SoundCloud'), undefined, {
      timeout: 15000
    })
    await page.waitForFunction(() => !document.querySelector('.player-badges')?.textContent.includes('30 сек'))
    await page.locator('.source-switch').click()
    return `было ${before} с; ${names.length - 1} версий: ${[...new Set(names.slice(1))].join(', ')}`
  })

  await check('Audius: полный трек из поиска играет', async () => {
    const res = await (await fetch('https://api.audius.co/v1/tracks/trending?app_name=NoctaPlayer&limit=1')).json()
    await searchAndPlay('Audius', res.data[0].title)
    await page.waitForTimeout(400)
    const detail = await waitForPlayback(page, 'Audius')
    await page.waitForTimeout(600)
    await shot('04-player-full')
    if (await page.locator('.player-badges .chip-warn').count()) throw new Error('показан как превью')
    return detail
  })

  await check('статистика: прослушивания на сервисе в поиске и на странице плеера', async () => {
    // Трек Audius из прошлого шага ещё играет: цифры берутся у той версии, что звучит.
    const stats = page.locator('.player-badges .source-stats')
    await stats.waitFor({ timeout: 15000 })
    const hint = await stats.locator('.source-stat').first().getAttribute('title')
    if (!/прослушивани\S* на Audius$/.test(hint ?? '')) throw new Error(`подсказка в плеере: ${hint}`)
    await nav('Поиск')
    await page.locator('.search-bar input').fill('')
    await page.locator('.search-bar input').fill('Lil Peep Star Shopping')
    const section = page.locator('.section').filter({ has: page.locator('h2', { hasText: 'SoundCloud' }) }).first()
    const badge = section.locator('.card-plays').first()
    await badge.waitFor({ timeout: 25000 })
    const card = await badge.getAttribute('title')
    if (!/прослушивани\S* на SoundCloud$/.test(card ?? '')) throw new Error(`подсказка в поиске: ${card}`)
    await shot('04c-plays')
    await nav('Плеер')
    return `плеер: ${hint}; поиск: ${card}`
  })

  await check('тексты: приходят для известной песни', async () => {
    const lyrics = await page.evaluate(() =>
      window.nocta.lyrics({ title: 'Star Shopping', artist: 'Lil Peep', durationMs: 142000 })
    )
    if (!lyrics.synced?.length && !lyrics.plain) throw new Error('пусто')
    return `${lyrics.synced?.length ?? 0} строк с таймкодами, источник ${lyrics.source}`
  })

  await check('живой текст: строка крупнее, клик перематывает, ручная прокрутка не сбивается', async () => {
    // Свои строки-заглушки: проверяется поведение панели, а не источник текстов. Дальше тексты в смоуке не нужны.
    const lines = Array.from({ length: 30 }, (_, i) => ({ timeSec: i * 3, text: i === 7 ? '' : `Строка проверки ${i + 1}` }))
    await app.evaluate(({ ipcMain }, value) => {
      ipcMain.removeHandler('nocta:lyrics')
      ipcMain.handle('nocta:lyrics', async () => ({ ok: true, value: { synced: value, source: 'Проверка' } }))
    }, lines)
    await page.getByRole('button', { name: 'Текст песни' }).click()
    const box = page.locator('.lyrics-synced')
    await box.locator('button.is-active').waitFor({ timeout: 10000 })
    const activeIndex = () =>
      page.evaluate(() => [...document.querySelectorAll('.lyrics-synced button')].findIndex((b) => b.classList.contains('is-active')))
    /** Где звучащая строка: доля высоты окна текста, вне 0..1 значит не видна. */
    const activePlace = () =>
      page.evaluate(() => {
        const list = document.querySelector('.lyrics-synced')
        const line = list?.querySelector('button.is-active')
        if (!list || !line) return -1
        const a = list.getBoundingClientRect()
        const b = line.getBoundingClientRect()
        return (b.top + b.height / 2 - a.top) / a.height
      })

    await page.waitForTimeout(900)
    // Строки меняются каждые 3 с, а звучащая растёт 700 мс: замер посреди роста показал бы промежуточный размер.
    // Ждём, пока она дорастёт; если не дорастёт вовсе, проверка ниже это поймает.
    await page
      .waitForFunction(
        () => {
          const line = document.querySelector('.lyrics-synced button.is-active')
          return line && new DOMMatrix(getComputedStyle(line).transform).a >= 0.99
        },
        undefined,
        { timeout: 3000 }
      )
      .catch(() => {})
    const scale = (selector) => box.locator(selector).first().evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a)
    const big = await scale('button.is-active')
    const small = await scale('button:not(.is-active)')
    if (big < 0.99 || small > 0.95) throw new Error(`размер: звучащая ${big}, остальные ${small}`)

    await box.locator('button').nth(20).click()
    await page.waitForFunction(
      () => {
        const i = [...document.querySelectorAll('.lyrics-synced button')].findIndex((b) => b.classList.contains('is-active'))
        return i >= 20 && i <= 21
      },
      undefined,
      { timeout: 8000 }
    )
    const jumped = await positionOf(page)
    if (jumped < 60 || jumped > 66) throw new Error(`после клика позиция ${jumped} с, ждали 60`)
    await page.waitForTimeout(1200)
    const place = await activePlace()
    if (place < 0.15 || place > 0.65) throw new Error(`строка после клика на ${place.toFixed(2)} высоты`)
    await shot('04b-lyrics-live')

    await box.hover()
    await page.mouse.wheel(0, -4000)
    await page.waitForTimeout(500)
    const parked = await box.evaluate((el) => el.scrollTop)
    const from = await activeIndex()
    await page.waitForFunction((i) => [...document.querySelectorAll('.lyrics-synced button')].findIndex((b) => b.classList.contains('is-active')) > i, from, {
      timeout: 6000
    })
    const after = await box.evaluate((el) => el.scrollTop)
    if (Math.abs(after - parked) > 2) throw new Error(`ручную прокрутку сбило: ${parked} → ${after}`)
    await page.waitForFunction(
      () => {
        const list = document.querySelector('.lyrics-synced')
        const line = list?.querySelector('button.is-active')
        if (!list || !line) return false
        const a = list.getBoundingClientRect()
        const b = line.getBoundingClientRect()
        return b.top >= a.top && b.bottom <= a.bottom
      },
      undefined,
      { timeout: 12000 }
    )
    // Режим текста: кроме текста только обложка справа, название, перемотка, кнопки и выход. Статистики и источника нет.
    const layout = await page.evaluate(() => {
      const cover = document.querySelector('.lyrics-side .player-cover')?.getBoundingClientRect()
      const text = document.querySelector('.lyrics-synced')?.getBoundingClientRect()
      return {
        coverRight: Boolean(cover && text && cover.left > text.right - 1),
        coverWidth: cover?.width ?? 0,
        extras: ['.player-badges', '.source-stats', '.player-extras', '.queue-list', '.visualizer'].filter((sel) => document.querySelector(sel))
      }
    })
    if (!layout.coverRight || layout.coverWidth < 240 || layout.extras.length) throw new Error(`режим текста: ${JSON.stringify(layout)}`)
    await page.getByRole('button', { name: 'Выйти из режима текста' }).click()
    await page.locator('.player-badges').waitFor({ timeout: 5000 })
    return `клик → ${jumped} с, строка на ${(place * 100).toFixed(0)}% высоты, после паузы текст вернулся сам, обложка ${Math.round(layout.coverWidth)} px справа`
  })

  await check('эквалайзер и эффекты открываются, звук не пропадает', async () => {
    await page.getByRole('button', { name: 'Звук и эквалайзер' }).first().click()
    await page.getByRole('button', { name: 'Рок', exact: true }).click()
    await page.waitForTimeout(800)
    await shot('05-eq')
    const level = await signalLevel(page)
    if (level < 0.03) throw new Error('тишина после включения EQ')
    await page.keyboard.press('Escape')
    return `сигнал ${(level * 100).toFixed(0)}%`
  })

  await check('импорт: понятные ответы для неподдерживаемых ссылок', async () => {
    await nav('Медиатека')
    await page.locator('.library-actions .btn-primary').first().click()
    const answers = []
    for (const link of [
      'https://music.yandex.ru/users/music-blog/playlists/1',
      'https://vk.com/music/playlist/1_1',
      'https://music.amazon.com/playlists/B0TEST',
      'https://example.com/page'
    ]) {
      await page.locator('.modal input').first().fill(link)
      await page.locator('.modal').getByRole('button', { name: 'Импортировать' }).click()
      await page.waitForSelector('.form-error', { timeout: 8000 })
      answers.push((await page.locator('.form-error').innerText()).slice(0, 30))
      await page.waitForTimeout(150)
    }
    await shot('06-import-error')
    if (answers.length !== 4) throw new Error('не все ссылки дали ответ')
    return answers.join(' | ')
  })

  await check('импорт: текстовый список', async () => {
    await page.getByRole('tab', { name: 'Текст' }).click()
    await page.getByLabel('Название плейлиста').fill('Смоук-тест')
    await page.getByLabel('Список треков').fill('Lil Peep - Star Shopping\nDaft Punk - Get Lucky\nЗаведомо Несуществующий - Трек Которого Нет 12345')
    await page.getByRole('button', { name: 'Создать плейлист' }).click()
    await page.waitForSelector('.collection-head', { timeout: 8000 })
    await page.waitForTimeout(400)
    await shot('07-playlist')
    return `${await page.locator('.track-row').count()} трека`
  })

  await check('импортированный трек находит звук сам', async () => {
    await page.locator('.track-row').first().click()
    await nav('Плеер')
    const detail = await waitForPlayback(page, 'импорт')
    return `${detail}; ${await badge(page)}`
  })

  await check('Spotify: плейлист по ссылке из строки поиска, трек играет', async () => {
    await nav('Поиск')
    await page.locator('.search-bar input').fill('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')
    await page.locator('.link-hint').getByRole('button', { name: 'Импортировать' }).click()
    await page.waitForSelector('.collection-head', { timeout: 20000 })
    const rows = await page.locator('.track-row').count()
    if (rows < 30) throw new Error(`всего ${rows} треков`)
    await page.waitForTimeout(1800)
    await shot('07c-spotify')
    await page.locator('.collection-actions .btn-primary').click()
    await nav('Плеер')
    const detail = await waitForPlayback(page, 'Spotify')
    return `«${await page.locator('.player-heading h1').innerText()}», ${rows} треков; ${detail}; ${await badge(page)}`
  })

  await check('Spotify: альбом, трек и предупреждение о лимите 100', async () => {
    const r = await page.evaluate(async () => ({
      album: await window.nocta.importUrl('https://open.spotify.com/album/4m2880jivSbbyEGAKfITCa'),
      track: await window.nocta.importUrl('https://open.spotify.com/track/11dFghVXANMlKmJXsNCbNl'),
      big: await window.nocta.importUrl('https://open.spotify.com/playlist/37i9dQZF1DX4sWSpwq3LiO')
    }))
    const album = r.album.playlists[0]
    const track = r.track.playlists[0]
    if (album.tracks.length !== 13 || !album.cover) throw new Error(`альбом: ${album.tracks.length}`)
    if (track.tracks[0].title !== 'Cut To The Feeling' || !track.tracks[0].artist) throw new Error(JSON.stringify(track.tracks[0]))
    if (!r.big.playlists[0].warning?.includes('100')) throw new Error('нет предупреждения о лимите')
    return `«${album.name}» ${album.tracks.length}, «${track.tracks[0].title}» — ${track.tracks[0].artist}`
  })

  await check('Spotify: закрытый плейлист объясняет, что делать', async () => {
    const message = await page.evaluate(() =>
      window.nocta.importUrl('https://open.spotify.com/playlist/0000000000000000000000').then(
        () => '',
        (e) => e.message
      )
    )
    if (!message.includes('Ctrl+A')) throw new Error(message || 'ошибки нет')
    return message
  })

  await check('Spotify: скопированные треки становятся плейлистом', async () => {
    const r = await page.evaluate(async () => {
      const progress = []
      const stop = window.nocta.onImportProgress((p) => progress.push(p))
      const { playlists } = await window.nocta.importUrl('https://open.spotify.com/album/4m2880jivSbbyEGAKfITCa')
      const source = playlists[0].tracks.slice(0, 5)
      const pasted = source.map((t) => `${t.link}?si=abc`).join('\r\n')
      const fromText = await window.nocta.importText(pasted, 'Закрытый')
      stop()
      return { links: source.map((t) => t.link), titles: source.map((t) => t.title), fromText, progress }
    })
    const list = r.fromText.playlists[0]
    if (list.name !== 'Закрытый') throw new Error(`название: ${list.name}`)
    if (list.tracks.map((t) => t.title).join() !== r.titles.join()) throw new Error('порядок или состав треков не совпал')
    if (list.tracks.some((t) => !t.artist || !t.durationMs)) throw new Error('у трека нет исполнителя или длительности')
    const last = r.progress[r.progress.length - 1]
    if (last?.done !== 5 || last.total !== 5) throw new Error(`прогресс: ${JSON.stringify(last)}`)

    await nav('Поиск')
    await page.locator('.search-bar input').fill(r.links.join('\n'))
    await page.locator('.link-hint').getByRole('button', { name: 'Импортировать' }).click()
    await page.waitForSelector('.collection-head', { timeout: 20000 })
    const rows = await page.locator('.track-row').count()
    if (rows !== 5) throw new Error(`из строки поиска ${rows} треков`)
    return `${rows} треков из текста и из строки поиска`
  })

  await check('SoundCloud: импорт профиля и плейлиста по ссылке', async () => {
    const r = await page.evaluate(async () => ({
      user: await window.nocta.importUrl('https://soundcloud.com/lil_peep'),
      likes: await window.nocta.importUrl('https://soundcloud.com/lil_peep/likes'),
      set: await window.nocta.importUrl('https://soundcloud.com/hihihilollollol100/sets/dlya-xard-vorka')
    }))
    const set = r.set.playlists[0]
    const profile = r.user.playlists[0].tracks
    const likes = r.likes.playlists[0].tracks
    if (!profile.length || !likes.length) throw new Error(`профиль ${profile.length}, лайки ${likes.length}`)
    if (set.tracks.length < 30 || set.tracks.some((t) => !t.title)) throw new Error(`плейлист: ${set.tracks.length}`)
    const open = profile.filter((t) => t.source === 'soundcloud').length
    return `профиль ${profile.length} (без DRM ${open}), лайки ${likes.length}, плейлист ${set.tracks.length}`
  })

  await check('Spotify: ремастеры классики находят звук', async () => {
    const r = await page.evaluate(async () => {
      const { playlists } = await window.nocta.importUrl('https://open.spotify.com/playlist/37i9dQZF1DWXRqgorJj26U')
      const remasters = playlists[0].tracks.filter((t) => /remaster/i.test(t.title)).slice(0, 8)
      const results = await Promise.all(remasters.map((t) => window.nocta.resolve(t).then((x) => x.quality, () => 'нет')))
      return { total: remasters.length, missing: results.filter((q) => q === 'нет').length }
    })
    if (r.total < 4 || r.missing > 1) throw new Error(`${r.missing} из ${r.total} не найдены`)
    return `найдено ${r.total - r.missing} из ${r.total}`
  })

  await check('импорт: плейлист Deezer по ссылке', async () => {
    const r = await page.evaluate(() => window.nocta.importUrl('https://www.deezer.com/playlist/3155776842'))
    const p = r.playlists[0]
    if (!p.tracks.length) throw new Error('нет треков')
    return `«${p.name}», ${p.tracks.length} треков`
  })

  await check('импорт: альбом Apple Music по ссылке', async () => {
    const r = await page.evaluate(() =>
      window.nocta.importUrl('https://music.apple.com/us/album/come-over-when-youre-sober-pt-1/1709756917')
    )
    return `«${r.playlists[0].name}», ${r.playlists[0].tracks.length} треков`
  })

  await check('импорт: плейлист Audius по ссылке', async () => {
    const res = await (await fetch('https://api.audius.co/v1/playlists/trending?app_name=NoctaPlayer&limit=5')).json()
    const permalink = res.data?.find((p) => p.permalink)?.permalink
    if (!permalink) throw new Error('API не вернул ссылку на плейлист')
    const r = await page.evaluate((url) => window.nocta.importUrl(url), `https://audius.co${permalink}`)
    if (!r.playlists[0].tracks.length) throw new Error('нет треков')
    return `«${r.playlists[0].name}», ${r.playlists[0].tracks.length} треков`
  })

  await check('обложки: мёртвый узел обходится через зеркало', async () => {
    const res = await (await fetch('https://api.audius.co/v1/tracks/trending?app_name=NoctaPlayer&limit=1')).json()
    const art = res.data[0].artwork
    const { pathname } = new URL(art['480x480'])
    const hosts = ['dead-node.invalid', ...art.mirrors.map((m) => new URL(m).host)].join(',')
    const status = await page.evaluate(async ([p, h]) => {
      const r = await fetch(`nocta://art${p}?h=${h}`)
      return [r.status, (await r.blob()).size]
    }, [pathname, hosts])
    if (status[0] !== 200 || status[1] < 1000) throw new Error(status.join())
    return `${status[1]} байт`
  })

  await check('обложки подтягиваются к импортированному плейлисту', async () => {
    await nav('Медиатека')
    await page.locator('.playlist-card').filter({ hasText: 'Смоук-тест' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.track-row .track-cover img').length >= 2, undefined, {
      timeout: 15000
    })
    await page.waitForTimeout(700)
    await shot('07b-playlist-covers')
    return `${await page.locator('.track-row .track-cover img').count()} из 3`
  })

  await check('несуществующий трек: честная ошибка', async () => {
    await page.locator('.track-row').nth(2).click()
    await page.waitForSelector('.toast-error', { timeout: 15000 })
    const text = await page.locator('.toast-error').first().innerText()
    if (!text.includes('не найден')) throw new Error(text)
    return text
  })

  await check('похожие треки и страницы исполнителей', async () => {
    const result = await page.evaluate(async () => {
      const similar = await window.nocta.similar({ id: 'x', source: 'external', artist: 'Lil Peep', title: 'x' })
      const sections = await window.nocta.search('Lil Peep')
      const deezer = sections.find((s) => s.source === 'deezer')
      const sc = sections.find((s) => s.source === 'soundcloud')
      const a = await window.nocta.artistProfile({ name: deezer.artists[0].name, source: 'deezer', id: deezer.artists[0].sourceId })
      const b = await window.nocta.artistProfile({ name: sc.artists[0].name, source: 'soundcloud', id: sc.artists[0].sourceId })
      const related = await window.nocta.similar(sc.tracks[0])
      return [similar.length, a.tracks.length, b.tracks.length, related.length]
    })
    if (result.some((n) => !n)) throw new Error(result.join())
    return `Deezer похожих ${result[0]}, у исполнителя ${result[1]}; SoundCloud ${result[2]}, похожих ${result[3]}`
  })

  await check('превью Deezer: поток через протокол слышен в графе', async () => {
    await setSettings({ findFullVersion: false })
    await searchAndPlay('Deezer', 'daft punk get lucky')
    const detail = await waitForPlayback(page, 'Deezer preview')
    if (!(await page.locator('.player-badges .chip-warn').count())) throw new Error('нет отметки 30 сек')
    return `${detail}; ${await badge(page)}`
  })

  await check('превью Apple Music: M4A через протокол слышен в графе', async () => {
    await searchAndPlay('Apple Music', 'daft punk get lucky')
    const detail = await waitForPlayback(page, 'Apple preview')
    if (!(await page.locator('.player-badges .chip-warn').count())) throw new Error('нет отметки 30 сек')
    await setSettings({ findFullVersion: true })
    return `${detail}; ${await badge(page)}`
  })

  await check('локальный файл: импорт и Range', async () => {
    const file = path.join(FIXTURES, 'Тестовая группа - Тестовый тон.wav')
    writeFileSync(file, wav(20, 440))
    const r = await page.evaluate((p) => window.nocta.importFiles([p]), file)
    const track = r.playlists[0].tracks[0]
    if (track.artist !== 'Тестовая группа') throw new Error(`исполнитель: ${track.artist}`)
    const res = await page.evaluate(async (t) => {
      const stream = await window.nocta.resolve(t)
      return { stream, status: (await fetch(stream.url, { headers: { range: 'bytes=100-199' } })).status }
    }, track)
    if (res.status !== 206) throw new Error(`Range вернул ${res.status}`)
    return `${res.stream.via}, ${res.stream.quality}, Range 206`
  })

  await check('безопасность: nocta:// отдаёт только аудио', async () => {
    const statuses = await page.evaluate(async () => {
      const blocked = await fetch(`nocta://file/x?p=${encodeURIComponent('C:\\Windows\\win.ini')}`)
      const plain = await fetch(`nocta://remote/x?u=${encodeURIComponent('http://example.com/')}`)
      const art = await fetch('nocta://art/secret.txt?h=example.com')
      return [blocked.status, plain.status, art.status]
    })
    if (statuses.join() !== '403,403,403') throw new Error(statuses.join())
    return statuses.join(', ')
  })

  await check('рекомендации: микс строится по вкусу', async () => {
    const lib = await page.evaluate(() => window.nocta.loadLibrary())
    await nav('Главная')
    await page.locator('.mix-hero').getByRole('button', { name: 'Обновить' }).click()
    await page.waitForFunction(() => document.querySelector('.mix-hero p')?.textContent.includes('Учтено'), undefined, {
      timeout: 40000
    })
    await page.waitForTimeout(1200)
    await shot('11-home-mix')
    const hint = await page.locator('.mix-hero p').innerText()
    const saved = await page.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 700))
      return (await window.nocta.loadLibrary()).mix
    })
    if (!saved || saved.cold || saved.tracks.length < 8) throw new Error(`микс: ${saved?.tracks.length}, cold ${saved?.cold}`)
    const artists = saved.tracks.map((t) => t.artist)
    const byArtist = {}
    for (const a of artists) byArtist[a] = (byArtist[a] ?? 0) + 1
    if (Math.max(...Object.values(byArtist)) > 2) throw new Error('больше двух треков одного исполнителя')
    return `${hint}; истории ${lib.plays?.length ?? 0}; пример: ${saved.tracks.slice(0, 3).map((t) => `${t.artist} — ${t.title}`).join('; ')}`
  })

  await check('рекомендации: прослушивания записываются', async () => {
    const plays = await page.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 600))
      return (await window.nocta.loadLibrary()).plays ?? []
    })
    if (plays.length < 3 || plays.some((p) => !(p.fraction >= 0 && p.fraction <= 1))) throw new Error(JSON.stringify(plays.slice(0, 3)))
    return `${plays.length} событий`
  })

  await check('настройки: разделы, поиск и строка-переключатель', async () => {
    await nav('Настройки')
    await page.waitForSelector('.settings-nav')
    await page.waitForTimeout(400)
    await shot('08-settings')
    const icons = await page
      .locator('.settings-nav .settings-icon')
      .evaluateAll((list) => list.map((el) => getComputedStyle(el).backgroundColor))
    if (!icons.length || icons.some((c) => c !== 'rgba(0, 0, 0, 0)')) throw new Error(`значки с заливкой: ${icons}`)
    const sections = await page.locator('.settings-nav button').allInnerTexts()
    for (const name of sections) {
      await page.locator('.settings-nav button').filter({ hasText: name }).click()
      await page.waitForFunction((n) => document.querySelector('.settings-title')?.textContent === n, name, { timeout: 3000 })
    }
    await page.locator('.settings-nav button').filter({ hasText: 'Источники' }).click()
    await page.waitForTimeout(350)
    await shot('08b-settings-sources')

    await page.getByLabel('Поиск настроек').fill('кроссфейд')
    await page.waitForTimeout(250)
    const rows = await page.locator('.setting-row').count()
    if (rows !== 1) throw new Error(`поиск дал ${rows} строк`)
    await page.getByLabel('Поиск настроек').fill('')

    await page.locator('.settings-nav button').filter({ hasText: 'Система' }).click()
    const row = page.getByRole('switch', { name: /Поверх всех окон/ })
    await row.click()
    // Запись настроек занимает пару миллисекунд, запас нужен на случай редких кадров.
    let pinned = false
    for (let i = 0; i < 30 && !pinned; i++) {
      await page.waitForTimeout(100)
      pinned = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop())
    }
    const checked = await row.getAttribute('aria-checked')
    await row.click()
    if (checked !== 'true') throw new Error('клик по строке не сработал')
    if (!pinned) throw new Error('переключатель включён, а окно не встало поверх других')
    return sections.join(', ')
  })

  await check('настройки: раздел Приватность без входа', async () => {
    const system = await page.locator('.settings-pane').innerText()
    if (system.includes('Discord')) throw new Error('Discord остался в «Системе»')
    await page.locator('.settings-nav button').filter({ hasText: 'Приватность' }).click()
    await page.waitForTimeout(350)
    await shot('08c-settings-privacy')
    const text = await page.locator('.settings-pane').innerText()
    for (const part of ['Приватный режим', 'Статус в Discord', 'Вести статистику', 'Удалить статистику', 'Показывать, что я в сети', 'Находить меня по нику']) {
      if (!text.includes(part)) throw new Error(`нет «${part}»`)
    }
    await page.getByLabel('Поиск настроек').fill('приватный')
    await page.waitForTimeout(250)
    if (!(await page.getByRole('switch', { name: /^Приватный режим/ }).count())) throw new Error('поиск не находит')
    await page.getByLabel('Поиск настроек').fill('')
  })

  await check('темы: все применяются, текст читается', async () => {
    await page.locator('.settings-nav button').filter({ hasText: 'Оформление' }).click()
    await page.waitForTimeout(300)
    await shot('09-themes')
    const cards = await page.getByRole('radio').filter({ has: page.locator('.theme-preview') }).allInnerTexts()
    const report = []
    for (const name of cards.map((n) => n.trim())) {
      await page.getByRole('radio', { name, exact: true }).click()
      await page.waitForTimeout(760)
      const info = await page.evaluate(() => {
        const box = document.createElement('div')
        document.body.append(box)
        const read = (v) => {
          box.style.color = `var(${v})`
          return getComputedStyle(box).color.match(/\d+/g).slice(0, 3).map(Number)
        }
        const colors = { bg: read('--bg'), text: read('--text'), text2: read('--text-2'), text3: read('--text-3') }
        box.remove()
        return { theme: document.documentElement.dataset.theme, kind: document.documentElement.dataset.kind, ...colors }
      })
      const worst = Math.min(contrast(info.bg, info.text), contrast(info.bg, info.text2), contrast(info.bg, info.text3))
      if (worst < 4.5) throw new Error(`${name}: контраст ${worst.toFixed(2)}`)
      report.push(`${info.theme}/${worst.toFixed(1)}`)
    }
    await page.getByRole('radio', { name: 'Роза', exact: true }).click()
    await page.waitForTimeout(760)
    await shot('09b-theme-rose')
    await nav('Плеер')
    await page.waitForTimeout(500)
    await shot('10-player-light')
    await nav('Настройки')
    await page.getByRole('radio', { name: 'Ночь', exact: true }).click()
    await page.waitForTimeout(760)
    return report.join(' ')
  })

  await check('заголовок: быстрая смена темы и сохранение', async () => {
    await page.getByRole('button', { name: 'Светлая тема' }).click()
    await page.waitForTimeout(760)
    const kind = await page.evaluate(() => document.documentElement.dataset.kind)
    const saved = await page.evaluate(() => window.nocta.getSettings())
    await page.getByRole('button', { name: 'Тёмная тема' }).click()
    await page.waitForTimeout(760)
    if (kind !== 'light' || saved.theme !== 'light') throw new Error(`${kind} ${saved.theme}`)
    return 'день ↔ ночь'
  })

  await check('Swell сохраняется, выбор по волне и серия шагов не меняют воспроизведение', async () => {
    await page.getByRole('radio', { name: /^Swell/ }).click()
    await page.waitForSelector('html[data-ui="swell"]:not(.theme-reveal)')
    try {
      if ((await page.evaluate(() => window.nocta.getSettings())).uiStyle !== 'swell') throw new Error('Swell не сохранился')
      await nav('Главная')
      const range = page.getByRole('slider', { name: 'Трек в миксе' })
      await range.waitFor()
      const before = await page.locator('.mini-title').allTextContents()
      const count = Number(await range.getAttribute('max'))
      if (count > 1) {
        await range.press('End')
        if (Number(await range.inputValue()) !== count) throw new Error('End не выбрал последний трек')
        await page.getByRole('button', { name: 'Дальше в миксе' }).evaluate(button => {
          for (let i = 0; i < 4; i++) button.click()
        })
        if (Number(await range.inputValue()) !== 1 + (3 % count)) throw new Error('Потеряны быстрые нажатия')
      }
      if (String(before) !== String(await page.locator('.mini-title').allTextContents())) throw new Error('Выбор сменил трек')
      await shot('09-swell')
    } finally {
      await nav('Настройки')
      await page.locator('.settings-nav button').filter({ hasText: 'Оформление' }).click()
      await page.getByRole('radio', { name: /^Original/ }).click()
      await page.waitForSelector('html[data-ui="original"]:not(.theme-reveal)')
    }
  })

  await check('Kinetic сохраняется, перелистывание обложек микса работает без смены воспроизведения', async () => {
    await page.getByRole('radio', { name: /^Kinetic/ }).click()
    await page.waitForSelector('html[data-ui="kinetic"]:not(.theme-reveal)')
    try {
      if ((await page.evaluate(() => window.nocta.getSettings())).uiStyle !== 'kinetic') throw new Error('Kinetic не сохранился')
      await nav('Главная')
      const ring = page.locator('.kinetic-ring')
      await ring.waitFor()
      const index = page.locator('.kinetic-index')
      const initial = await index.innerText()
      const nowPlaying = () => page.locator('.mini-title').allTextContents()
      const before = await nowPlaying()
      await ring.press('ArrowRight')
      if (Number(initial.split('/')[1]) > 1 && initial === await index.innerText()) throw new Error('выбор не изменился')
      await ring.press('ArrowLeft')
      if (Number(initial.split('/')[1]) > 1) {
        await ring.dragTo(ring, { sourcePosition: { x: 150, y: 60 }, targetPosition: { x: 60, y: 60 } })
        if (initial === await index.innerText()) throw new Error('свайп не сменил обложку')
        await ring.press('ArrowLeft')
        if (initial !== await index.innerText()) throw new Error('свайп перескочил через трек')
      }
      if (String(before) !== String(await nowPlaying())) throw new Error('выбор сам запустил трек')
      await shot('09-kinetic')
      await nav('Поиск')
      const view = page.locator('.catalog-view')
      await view.getByRole('button', { name: 'Обложки' }).click()
      await page.waitForSelector('.catalog-view [aria-label="Обложки"][aria-pressed="true"]')
      await nav('Медиатека')
      await page.getByRole('tab', { name: /^Плейлисты/ }).click()
      if (await view.getByRole('button', { name: 'Обложки' }).getAttribute('aria-pressed') !== 'true') {
        throw new Error('вид каталога не перенёсся из поиска')
      }
      await view.getByRole('button', { name: 'Список' }).click()
      await page.waitForSelector('.page.catalog-list')
      await nav('Настройки')
      const categories = page.locator('.settings-nav')
      await categories.getByRole('button', { name: 'Звук', exact: true }).click()
      await page.waitForFunction(() => {
        const selected = document.querySelector('.settings-nav .is-active')?.getBoundingClientRect()
        const marker = document.querySelector('.settings-nav .kinetic-tab-marker')?.getBoundingClientRect()
        return selected && marker && Math.abs(selected.top - marker.top) < 1 && Math.abs(selected.height - marker.height) < 1
      })
    } finally {
      await nav('Настройки')
      await page.locator('.settings-nav button').filter({ hasText: 'Оформление' }).click()
      await page.getByRole('radio', { name: /^Original/ }).click()
      await page.waitForSelector('html[data-ui="original"]:not(.theme-reveal)')
    }
  })

  await check('интерфейс Nebula: включается, все разделы на панели, поиск из выреза, возврат в Original', async () => {
    await page.getByRole('radio', { name: /^Nebula/ }).click()
    await page.waitForTimeout(760)
    const ui = await page.evaluate(() => document.documentElement.dataset.ui)
    const saved = await page.evaluate(() => window.nocta.getSettings())
    if (ui !== 'nebula' || saved.uiStyle !== 'nebula') throw new Error(`метка ${ui}, в настройках ${saved.uiStyle}`)
    for (const label of ['Главная', 'Плеер', 'Поиск', 'Медиатека', 'Подписки', 'Друзья', 'Комнаты', 'Профиль', 'Настройки']) {
      if (!(await page.locator(`.nebula-rail [aria-label="${label}"]`).count())) throw new Error(`на панели нет раздела «${label}»`)
    }
    const nebulaVersion = await page.locator('.nebula-brand small').innerText()
    if (!/^v\d/.test(nebulaVersion)) throw new Error(`версия на панели: «${nebulaVersion}»`)
    await page.locator('.nebula-rail [aria-label="Главная"]').click()
    await page.locator('.flow-hero h1').waitFor({ timeout: 5000 })
    if (!(await page.locator('.nb-figure-line path').first().getAttribute('d'))?.startsWith('M')) throw new Error('у дымчатой петли нет формы')
    await page.waitForTimeout(500)
    await shot('09c-nebula-home')
    await page.locator('.nb-search').click()
    const input = page.locator('.search-bar input')
    await input.waitFor({ timeout: 5000 })
    if (!(await input.evaluate((el) => el === document.activeElement))) throw new Error('после выреза поле поиска не в фокусе')
    await page.locator('.nebula-rail [aria-label="Настройки"]').click()
    await page.locator('.settings-nav button').filter({ hasText: 'Оформление' }).click()
    await page.getByRole('radio', { name: /^Original/ }).click()
    await page.waitForTimeout(760)
    if (await page.locator('.nebula-rail').count()) throw new Error('после возврата осталась панель Nebula')
    if ((await page.evaluate(() => window.nocta.getSettings())).uiStyle !== 'original') throw new Error('Original не сохранился')
    return `Nebula ↔ Original, ${nebulaVersion}`
  })

  await check('интерфейс Aura: небо, капсула со всеми разделами, орбита на главной, версия, возврат в Original', async () => {
    await page.getByRole('radio', { name: /^Aura/ }).click()
    await page.waitForTimeout(760)
    const ui = await page.evaluate(() => document.documentElement.dataset.ui)
    const saved = await page.evaluate(() => window.nocta.getSettings())
    if (ui !== 'aura' || saved.uiStyle !== 'aura') throw new Error(`метка ${ui}, в настройках ${saved.uiStyle}`)
    for (const label of ['Главная', 'Плеер', 'Поиск', 'Медиатека', 'Подписки', 'Друзья', 'Комнаты', 'Профиль', 'Настройки']) {
      if (!(await page.locator(`.aura-dock [aria-label="${label}"]`).count())) throw new Error(`в капсуле нет раздела «${label}»`)
    }
    if (!(await page.locator('.aura-sky').count())) throw new Error('нет неба')
    const version = await page.locator('.titlebar-brand small').innerText()
    if (!/^v\d/.test(version)) throw new Error(`версия в заголовке: «${version}»`)
    await page.locator('.aura-dock [aria-label="Главная"]').click()
    await page.locator('.aura-hero h1').waitFor({ timeout: 5000 })
    await page.waitForTimeout(500)
    const sky = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--aura-1').trim())
    if (!/^\d+, \d+, \d+$/.test(sky)) throw new Error(`цвета неба: «${sky}»`)
    await shot('09d-aura-home')
    await page.locator('.aura-dock [aria-label="Настройки"]').click()
    await page.locator('.settings-nav button').filter({ hasText: 'Оформление' }).click()
    await page.getByRole('radio', { name: /^Original/ }).click()
    await page.waitForTimeout(760)
    if (await page.locator('.aura-dock, .aura-sky').count()) throw new Error('после возврата остались капсула или небо Aura')
    if (await page.evaluate(() => document.documentElement.style.getPropertyValue('--aura-1'))) throw new Error('цвета неба остались на корне')
    if ((await page.evaluate(() => window.nocta.getSettings())).uiStyle !== 'original') throw new Error('Original не сохранился')
    return `Aura ↔ Original, небо ${sky}, ${version}`
  })

  await check('вид плеера: в минимальном есть повтор и перемешивание, выбранный вид помнится', async () => {
    const settingsLayout = async () => (await page.evaluate(() => window.nocta.getSettings())).playerLayout
    await page.getByRole('radiogroup', { name: 'Вид плеера' }).getByRole('radio', { name: 'Минимальный' }).click()
    await nav('Плеер')
    const lean = page.locator('.player-lean')
    await lean.waitFor({ timeout: 5000 })
    for (const name of [/^Повтор/, /^Перемеша/]) {
      if (!(await lean.getByRole('button', { name }).count())) throw new Error(`в минимальном плеере нет кнопки ${name}`)
      if (!(await page.locator('.mini, .player-page').getByRole('button', { name }).count())) throw new Error(`нет кнопки ${name}`)
    }
    await lean.getByRole('button', { name: 'Больше кнопок' }).click()
    await page.locator('.transport-card').waitFor({ timeout: 5000 })
    await nav('Главная')
    await nav('Плеер')
    if (!(await page.locator('.transport-card').count())) throw new Error('после ухода со страницы плеер снова минимальный')
    if ((await settingsLayout()) !== 'full') throw new Error('полный вид не сохранился в настройках')
    await page.getByRole('button', { name: 'Меньше кнопок' }).click()
    await lean.waitFor({ timeout: 5000 })
    if ((await settingsLayout()) !== 'minimal') throw new Error('минимальный вид не сохранился в настройках')
    await lean.getByRole('button', { name: 'Больше кнопок' }).click()
    await page.locator('.transport-card').waitFor({ timeout: 5000 })
    await nav('Настройки')
    await page.locator('.settings-nav button').filter({ hasText: 'Оформление' }).click()
    return 'повтор и перемешивание на месте, вид помнится между страницами'
  })

  await check('интерфейсы Liquid и Verse: вкладки капсулой снизу, оглавление словами и краски обложки, возврат в Original', async () => {
    await page.getByRole('radio', { name: /^Liquid/ }).click()
    await page.waitForTimeout(760)
    for (const label of ['Главная', 'Плеер', 'Поиск', 'Медиатека', 'Ещё']) {
      if (!(await page.locator(`.liquid-tabs [aria-label="${label}"]`).count())) throw new Error(`в капсуле Liquid нет «${label}»`)
    }
    const tabs = await page.locator('.liquid-tabs').boundingBox()
    const height = await page.evaluate(() => window.innerHeight)
    if (!tabs || tabs.y + tabs.height < height - 40) throw new Error('вкладки Liquid не внизу окна')
    await page.locator('.liquid-tabs [aria-label="Главная"]').click()
    await page.locator('.liquid-hero h1').waitFor({ timeout: 5000 })
    await page.waitForTimeout(500)
    await shot('09e-liquid-home')
    await page.locator('.liquid-tabs [aria-label="Ещё"]').click()
    await page.locator('.more-pop').getByRole('button', { name: 'Настройки', exact: true }).click()
    await page.locator('.settings-nav button').filter({ hasText: 'Оформление' }).click()
    await page.getByRole('radio', { name: /^Verse/ }).click()
    await page.waitForTimeout(760)
    for (const label of ['Главная', 'Плеер', 'Поиск', 'Медиатека', 'Друзья', 'Профиль', 'Настройки']) {
      const word = (await page.locator(`.verse-rail [aria-label="${label}"] .rail-label`).innerText().catch(() => '')).trim()
      if (!word) throw new Error(`в оглавлении Verse нет слова «${label}»`)
    }
    await nav('Главная')
    await page.locator('.verse-hero .verse-line').first().waitFor({ timeout: 5000 })
    const lines = await page.locator('.verse-hero .verse-line').count()
    // Играет трек с обложкой: краски берутся из неё и подменяют цвета темы.
    await page.waitForFunction(() => document.documentElement.dataset.verseInk === 'on', null, { timeout: 5000 })
    const paper = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim())
    await page.waitForTimeout(1200)
    await shot('09f-verse-home')
    await nav('Настройки')
    await page.locator('.settings-nav button').filter({ hasText: 'Оформление' }).click()
    await page.getByRole('radio', { name: /^Original/ }).click()
    await page.waitForTimeout(760)
    if (await page.locator('.liquid-tabs, .verse-rail, .verse-hero').count()) throw new Error('после возврата остались части Liquid или Verse')
    if (await page.evaluate(() => document.documentElement.dataset.verseInk)) throw new Error('после возврата остались краски Verse')
    return `Liquid → Verse (${lines} названий строкой, бумага ${paper}) → Original`
  })

  await check('дизлайк: трек переключается, попадает в «Не нравится» и возвращается', async () => {
    await nav('Плеер')
    const before = await page.locator('.player-heading h1').innerText()
    await page.getByRole('button', { name: 'Не нравится', exact: true }).first().click()
    await page.waitForTimeout(1200)
    const disliked = await page.evaluate(async () => (await window.nocta.loadLibrary()).disliked ?? [])
    if (!disliked.some((t) => t.title === before)) throw new Error(`«${before}» не сохранился в «Не нравится»`)
    await nav('Медиатека')
    await page.getByRole('tab', { name: /Любимое/ }).click()
    const row = page.locator('.disliked-row').filter({ hasText: before })
    await row.waitFor({ timeout: 5000 })
    await row.getByRole('button', { name: 'Вернуть' }).click()
    await row.waitFor({ state: 'detached', timeout: 5000 })
    return `«${before}» скрыт и возвращён`
  })

  await check('анимации: выключаются настройкой', async () => {
    const running = () => page.evaluate(() => document.getAnimations().length)
    await setSettings({ motion: 'off' })
    await page.evaluate(() => window.location.reload())
    await page.waitForSelector('.rail')
    await page.waitForTimeout(800)
    const mode = await page.evaluate(() => document.documentElement.dataset.motion)
    await nav('Главная')
    const during = await running()
    await setSettings({ motion: 'smooth' })
    await page.evaluate(() => window.location.reload())
    await page.waitForSelector('.rail')
    await page.waitForTimeout(500)
    if (mode !== 'off' || during > 1) throw new Error(`${mode}, анимаций ${during}`)
    return `режим ${mode}, анимаций ${during}`
  })

  await check('баг заголовка: окно не прокручивается ни кодом, ни фокусом, ни масштабом', async () => {
    await nav('Настройки')
    await page.locator('.settings-nav button').filter({ hasText: 'О программе' }).click()
    await page.waitForTimeout(300)
    const size = (w, h) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setSize(...s), [w, h])
    const measure = () =>
      page.evaluate(() => {
        const a = document.querySelector('.app')
        a.scrollTop = 200
        a.scrollLeft = 200
        document.documentElement.scrollTop = 200
        document.querySelector('.settings-nav button:last-child').scrollIntoView()
        const bar = document.querySelector('.titlebar').getBoundingClientRect()
        const actions = document.querySelector('.titlebar-actions').getBoundingClientRect()
        const title = document.querySelector('.titlebar-title').getBoundingClientRect()
        return { top: bar.top, right: actions.right, title: title.width, width: innerWidth, scroll: a.scrollTop + a.scrollLeft }
      })
    for (const [w, h, scale] of [[960, 640, 100], [1500, 950, 130], [1000, 700, 80], [1240, 820, 100]]) {
      await size(w, h)
      await page.evaluate((f) => window.nocta.setZoom(f), scale / 100)
      await page.waitForTimeout(250)
      const m = await measure()
      if (m.top !== 0 || m.scroll !== 0 || Math.abs(m.right - m.width) > 1 || !m.title) {
        throw new Error(`${w}x${h} ${scale}%: ${JSON.stringify(m)}`)
      }
    }
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      w.minimize()
      w.setSize(1100, 760)
      w.restore()
    })
    await page.waitForTimeout(300)
    const m = await measure()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1240, 820))
    if (m.top !== 0 || m.scroll !== 0) throw new Error(JSON.stringify(m))
    return 'сдвиг 0 на всех размерах и масштабах'
  })

  await check('мини-панель: повтор и перемешивание работают', async () => {
    await nav('Главная')
    const mini = page.locator('.mini')
    await mini.waitFor({ timeout: 10000 })
    await mini.getByRole('button', { name: 'Повтор выключен' }).click()
    await mini.getByRole('button', { name: 'Повтор очереди' }).waitFor({ timeout: 3000 })
    await mini.getByRole('button', { name: 'Повтор очереди' }).click()
    await mini.getByRole('button', { name: 'Повтор трека' }).click()
    await mini.getByRole('button', { name: 'Повтор выключен' }).waitFor({ timeout: 3000 })
    await mini.getByRole('button', { name: 'Перемешать' }).click()
    await mini.getByRole('button', { name: 'Перемешивание включено' }).click()
    await mini.getByRole('button', { name: 'Перемешать' }).waitFor({ timeout: 3000 })
    return 'оба переключателя отвечают'
  })

  await check('профиль исполнителя: открывается из мини-панели, есть топ Spotify, альбомы и подписка', async () => {
    await page.evaluate(() => window.nocta.search('Lil Peep'))
    await nav('Поиск')
    await page.locator('.search-bar input').fill('Lil Peep Star Shopping')
    await page.locator('.card .artist-link').first().waitFor({ timeout: 20000 })
    await page.locator('.card .card-button').first().click()
    await page.locator('.mini .artist-link').first().waitFor({ timeout: 20000 })
    const name = await page.locator('.mini .artist-link').first().innerText()
    await page.locator('.mini .artist-link').first().click()
    await page.getByRole('button', { name: 'Подписаться' }).waitFor({ timeout: 30000 })
    await page.getByRole('heading', { name: 'Топ на Spotify' }).waitFor({ timeout: 30000 })
    const top = await page.locator('.section', { hasText: 'Топ на Spotify' }).locator('.track-row').count()
    const albums = await page.locator('.section', { hasText: 'Альбомы и синглы' }).locator('.playlist-card').count()
    if (top < 5 || !albums) throw new Error(`топ ${top}, альбомов ${albums}`)
    await page.getByRole('button', { name: 'Подписаться' }).click()
    await page.getByRole('button', { name: 'Отписаться' }).waitFor({ timeout: 3000 })
    return `${name}: топ ${top}, альбомов ${albums}`
  })

  await check('альбом исполнителя открывается и сохраняется в медиатеку', async () => {
    await page.locator('.section', { hasText: 'Альбомы и синглы' }).locator('.playlist-card').first().click()
    await page.getByRole('button', { name: 'В медиатеку' }).waitFor({ timeout: 25000 })
    const rows = await page.locator('.track-row').count()
    if (!rows) throw new Error('в альбоме нет треков')
    await page.getByRole('button', { name: 'В медиатеку' }).click()
    await page.getByRole('button', { name: 'В медиатеке' }).waitFor({ timeout: 3000 })
    return `треков ${rows}`
  })

  await check('назад: кнопка в заголовке и Alt+стрелка возвращают по шагам', async () => {
    const title = () => page.locator('.titlebar-title').innerText()
    await page.getByRole('button', { name: 'Назад', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.titlebar-title').textContent === 'Исполнитель')
    await page.keyboard.press('Alt+ArrowLeft')
    await page.waitForFunction(() => document.querySelector('.titlebar-title').textContent !== 'Исполнитель')
    return `вернулись на «${await title()}»`
  })

  await check('подписки: исполнитель в списке, новинки загружаются', async () => {
    await nav('Подписки')
    await page.locator('.artist-card').first().waitFor({ timeout: 5000 })
    await page.getByRole('tab', { name: 'Новинки' }).click()
    await page.waitForSelector('.playlist-card, .empty', { timeout: 40000 })
    const empty = await page.locator('.empty strong').allInnerTexts()
    if (empty.some((t) => t.includes('не загрузились'))) throw new Error(empty.join())
    return `релизов ${await page.locator('.playlist-card').count()}`
  })

  await check('главная: вкладки «Часто слушаю» и «Топ плейлистов»', async () => {
    await nav('Главная')
    await page.getByRole('tab', { name: 'Часто слушаю' }).click()
    await page.waitForSelector('.track-row, .empty', { timeout: 5000 })
    await page.getByRole('tab', { name: 'Топ плейлистов' }).click()
    await page.getByRole('button', { name: 'SoundCloud', exact: true }).waitFor({ timeout: 45000 })
    const filters = await page.locator('.filter-row button').allInnerTexts()
    // Общего топа людей Nocta без сервера нет: только топы сервисов.
    if (filters.includes('Nocta')) throw new Error('остался топ сервера Nocta')
    for (const wanted of ['Apple Music', 'SoundCloud', 'Spotify']) {
      if (!filters.includes(wanted)) throw new Error(filters.join())
    }
    await page.getByRole('button', { name: 'Apple Music', exact: true }).click()
    await page.locator('.playlist-card').first().click()
    await page.getByRole('button', { name: 'В медиатеку' }).waitFor({ timeout: 25000 })
    const rows = await page.locator('.track-row').count()
    if (!rows) throw new Error('плейлист Apple пуст')
    await page.getByRole('button', { name: 'Назад', exact: true }).click()
    await page.getByRole('tab', { name: 'Для вас' }).click()
    return `${filters.join(', ')}, в плейлисте Apple ${rows}`
  })

  await check('лайки: карточка «Любимые треки» открывает страницу', async () => {
    await nav('Плеер')
    const like = page.locator('.player-art-actions').getByRole('button', { name: 'В любимые' })
    if (await like.count()) await like.click()
    await nav('Медиатека')
    await page.getByRole('tab', { name: /Плейлисты/ }).click()
    await page.getByRole('button', { name: /Любимые треки/ }).click()
    await page.waitForFunction(() => document.querySelector('.titlebar-title').textContent === 'Любимые треки')
    const rows = await page.locator('.track-row').count()
    if (!rows) throw new Error('лайкнутых нет')
    return `треков ${rows}`
  })

  await check('микс: «Обновить» заметно меняет подборку', async () => {
    await nav('Главная')
    const titles = () => page.evaluate(async () => JSON.parse(JSON.stringify((await window.nocta.loadLibrary()).mix?.tracks.map((t) => t.id) ?? [])))
    const button = page.getByRole('button', { name: 'Обновить' }).first()
    await button.waitFor({ timeout: 45000 })
    await page.waitForFunction(() => ![...document.querySelectorAll('.mix-hero .btn')].some((b) => b.textContent.includes('Подбираем')), null, { timeout: 60000 })
    await button.click()
    await page.getByRole('button', { name: 'Подбираем…' }).waitFor({ timeout: 5000 })
    await page.waitForFunction(() => ![...document.querySelectorAll('.mix-hero .btn')].some((b) => b.textContent.includes('Подбираем')), null, { timeout: 60000 })
    await page.waitForTimeout(800)
    const first = await titles()
    await button.click()
    await page.getByRole('button', { name: 'Подбираем…' }).waitFor({ timeout: 5000 })
    await page.waitForFunction(() => ![...document.querySelectorAll('.mix-hero .btn')].some((b) => b.textContent.includes('Подбираем')), null, { timeout: 60000 })
    await page.waitForTimeout(800)
    const second = await titles()
    const repeated = second.filter((id) => first.includes(id)).length
    if (!second.length || repeated > second.length / 2) throw new Error(`повторов ${repeated} из ${second.length}`)
    return `повторов ${repeated} из ${second.length}`
  })

  await check('масштаб: ползунок применяется при отпускании и не убегает', async () => {
    await nav('Настройки')
    await page.locator('.settings-nav button', { hasText: 'Оформление' }).click()
    const slider = page.locator('input[aria-label="Масштаб интерфейса"]')
    await slider.scrollIntoViewIfNeeded()
    const box = await slider.boundingBox()
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + box.width * 0.4, y)
    await page.mouse.down()
    const zoomDuring = []
    for (let i = 1; i <= 6; i++) {
      await page.mouse.move(box.x + box.width * (0.4 + i * 0.05), y)
      await page.waitForTimeout(60)
      zoomDuring.push(await page.evaluate(() => devicePixelRatio))
    }
    await page.mouse.up()
    await page.waitForTimeout(300)
    const value = Number(await slider.inputValue())
    const saved = await page.evaluate(() => window.nocta.getSettings().then((s) => s.uiScale))
    const after = await page.evaluate(() => devicePixelRatio)
    await page.evaluate(() => window.nocta.setSettings({ uiScale: 100 }))
    await page.evaluate(() => window.location.reload())
    await page.waitForSelector('.rail')
    if (new Set(zoomDuring).size !== 1) throw new Error(`масштаб менялся на ходу: ${zoomDuring}`)
    if (value !== saved || value < 110 || value > 120 || Math.abs(after - value / 100) > 0.01) throw new Error(`${value} ${saved} ${after}`)
    return `${value}%, применён при отпускании`
  })

  await check('анимации: работают, даже если выключены в Windows', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const duration = () => page.evaluate(() => getComputedStyle(document.querySelector('.rail-btn')).transitionDuration)
    const forced = await duration()
    await setSettings({ motion: 'system' })
    await page.evaluate(() => window.location.reload())
    await page.waitForSelector('.rail')
    const system = await duration()
    await setSettings({ motion: 'smooth' })
    await page.evaluate(() => window.location.reload())
    await page.waitForSelector('.rail')
    await page.emulateMedia({ reducedMotion: null })
    if (forced === '0.001s' || !system.startsWith('0.001')) throw new Error(`${forced} ${system}`)
    return `плавные ${forced}, как в Windows ${system}`
  })

  await check('источники: плашка просит перезапуск, а выключенный сервис не получает запросов', async () => {
    // Настоящий перезапуск закрыл бы окно теста. Подмена обязательно снимается: иначе app.close() дальше ждал бы вечно.
    await app.evaluate(({ app }) => {
      globalThis.__relaunched = 0
      globalThis.__realApp = { relaunch: app.relaunch, quit: app.quit }
      app.relaunch = () => globalThis.__relaunched++
      app.quit = () => {}
    })
    await nav('Настройки')
    await page.locator('.settings-nav button', { hasText: 'Источники' }).click()
    const before = await page.evaluate(() => window.nocta.getSettings().then((s) => s.sources))
    await page.getByRole('switch', { name: 'Apple Music' }).click()
    await page.locator('.restart-bar').waitFor({ timeout: 3000 })
    await page.getByRole('switch', { name: 'Apple Music' }).click()
    await page.locator('.restart-bar').waitFor({ state: 'detached', timeout: 3000 })
    await page.getByRole('switch', { name: 'Apple Music' }).click()
    await page.getByRole('switch', { name: 'Deezer' }).click()
    await page.locator('.restart-bar').getByRole('button', { name: 'Перезапустить' }).click()
    await page.waitForFunction(() => !document.querySelector('.restart-bar button').disabled || document.querySelector('.restart-bar button').textContent.includes('Перезапускаем'))
    const relaunched = await app.evaluate(({ app }) => {
      app.relaunch = globalThis.__realApp.relaunch
      app.quit = globalThis.__realApp.quit
      return globalThis.__relaunched
    })
    const blocked = await page.evaluate(() =>
      window.nocta.importUrl('https://www.deezer.com/album/302127').then(() => '', (e) => e.message)
    )
    const feed = await page.evaluate(() => window.nocta.home())
    await page.evaluate((s) => window.nocta.setSettings({ sources: s }), before)
    await page.evaluate(() => window.location.reload())
    await page.waitForSelector('.rail')
    if (relaunched !== 1) throw new Error(`перезапусков ${relaunched}`)
    if (!blocked.includes('выключен')) throw new Error(blocked)
    if (feed.chartSource !== 'soundcloud' || !feed.chart.length) throw new Error(`${feed.chartSource} ${feed.chart.length}`)
    return `импорт Deezer: «${blocked}»; русская подборка из SoundCloud, треков ${feed.chart.length}`
  })

  await check('данные переживают перезапуск', async () => {
    await page.waitForTimeout(800)
    await app.close()
    ;({ app, page } = await launch())
    const lib = await page.evaluate(() => window.nocta.loadLibrary())
    if (!lib.playlists.some((p) => p.name === 'Смоук-тест')) throw new Error('плейлист потерян')
    if (!lib.history.length) throw new Error('история потеряна')
    await page.waitForSelector('.mini', { timeout: 10000 })
    return `плейлистов ${lib.playlists.length}, истории ${lib.history.length}, очередь восстановлена`
  })

  await check('приватный режим: после перезапуска статус в Discord не появляется', async () => {
    await setSettings({ privateMode: true })
    await presenceBecomes((a) => !a.activity, 'статус убран перед перезапуском')
    await app.close()
    const seen = discord.frames.length
    ;({ app, page } = await launch())
    await page.getByRole('button', { name: 'Выключить приватный режим' }).waitFor({ timeout: 8000 })
    await page.waitForTimeout(5000)
    const shown = discord.frames.slice(seen).filter((f) => f.data.args?.activity)
    if (shown.length) throw new Error(`кадров со статусом: ${shown.length}`)
    await page.getByRole('button', { name: 'Выключить приватный режим' }).click()
    await presenceBecomes((a) => a.activity, 'статус после выключения режима')
  })

  await check('кроссфейд: следующий трек стартует до конца текущего', async () => {
    const a = path.join(FIXTURES, 'Группа - Первый.wav')
    const b = path.join(FIXTURES, 'Группа - Второй.wav')
    writeFileSync(a, wav(9, 330))
    writeFileSync(b, wav(9, 550))
    const lib = await page.evaluate(() => window.nocta.loadLibrary())
    const parsed = await page.evaluate((files) => window.nocta.importFiles(files), [a, b])
    const now = Date.now()
    lib.playlists.unshift({ id: 'fade', name: 'Кроссфейд', tracks: parsed.playlists[0].tracks, createdAt: now, updatedAt: now })
    await page.evaluate((data) => window.nocta.saveLibrary(data), lib)
    await page.evaluate(() => window.nocta.setSettings({ crossfadeSec: 3 }))
    await app.close()
    ;({ app, page } = await launch())
    await page.keyboard.press('KeyM')
    await page.getByRole('button', { name: 'Медиатека', exact: true }).first().click()
    await page.waitForTimeout(400)
    await page.locator('.playlist-card').filter({ hasText: 'Кроссфейд' }).click()
    await page.waitForTimeout(400)
    await page.locator('.track-row').first().click()
    await page.getByRole('button', { name: 'Плеер', exact: true }).first().click()
    await page.waitForFunction(() => document.querySelector('.player-heading h1')?.textContent === 'Первый', undefined, {
      timeout: 10000
    })
    const firstSeen = Date.now()
    await page.waitForFunction(() => document.querySelector('.player-heading h1')?.textContent === 'Второй', undefined, {
      timeout: 12000
    })
    const switchedAfter = (Date.now() - firstSeen) / 1000
    // Трек длится 9 с, без кроссфейда переключение было бы не раньше конца.
    if (switchedAfter > 7.5) throw new Error(`переключился только через ${switchedAfter.toFixed(1)} с`)
    const startedAt = await positionOf(page)
    await page.waitForTimeout(1500)
    const position = await positionOf(page)
    const button = await page.locator('.play-btn').getAttribute('aria-label')
    if (button !== 'Пауза' || position <= startedAt) throw new Error(`${button}, ${startedAt}→${position}`)
    await page.evaluate(() => window.nocta.setSettings({ crossfadeSec: 0 }))
    return `переключился через ${switchedAfter.toFixed(1)} с из 9, играет дальше: ${position} с`
  })

  await check('трей: кнопка закрытия прячет окно, приложение живёт', async () => {
    await page.evaluate(() => window.nocta.setSettings({ closeToTray: true }))
    await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
    await page.waitForTimeout(500)
    const visible = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())
    if (visible) throw new Error('окно осталось на экране')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show())
    await page.evaluate(() => window.nocta.setSettings({ closeToTray: false }))
    return 'окно скрыто'
  })

  await app.close()

  const failed = results.filter((r) => !r.ok)
  console.log(`\nИтог: ${results.length - failed.length}/${results.length}`)
  const unique = [...new Set(pageErrors)]
  if (unique.length) console.log(`Ошибки страницы (${unique.length}):\n${unique.slice(0, 12).join('\n')}`)
  rmSync(DATA, { recursive: true, force: true })
  rmSync(FIXTURES, { recursive: true, force: true })
  process.exit(failed.length ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(2)
})
