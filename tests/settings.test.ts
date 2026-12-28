import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeSettings } from '../src/shared/settings.ts'
import { DEFAULT_CUSTOM_THEME } from '../src/shared/themes.ts'
import { DEFAULT_SETTINGS } from '../src/shared/types.ts'

test('пустой файл настроек даёт настройки по умолчанию', () => {
  assert.deepEqual(mergeSettings(null), DEFAULT_SETTINGS)
  assert.deepEqual(mergeSettings({}), DEFAULT_SETTINGS)
})

test('сохранённые значения остаются', () => {
  const s = mergeSettings({ theme: 'forest', uiScale: 110, closeToTray: true, folders: ['C:\\Music'], playerLayout: 'minimal' })
  assert.equal(s.theme, 'forest')
  assert.equal(s.uiScale, 110)
  assert.equal(s.closeToTray, true)
  assert.deepEqual(s.folders, ['C:\\Music'])
  assert.equal(s.playerLayout, 'minimal')
})

test('настройки убранных функций не переносятся: прокси, автонастройка доступа, ключ YouTube', () => {
  const old = { proxyMode: 'builtin', proxyUrl: 'socks5://127.0.0.1:1080', proxyOnlyBlocked: true, autoAccess: true, youtubeApiKey: 'secret' }
  const s = mergeSettings(old as never) as unknown as Record<string, unknown>
  for (const key of Object.keys(old)) assert.equal(key in s, false, key)
})

test('старая настройка «меньше анимаций» становится «анимации выключены»', () => {
  assert.equal(mergeSettings({ reduceMotion: true } as never).motion, 'off')
  assert.equal('reduceMotion' in mergeSettings({ reduceMotion: true } as never), false)
})

test('значение чужого типа заменяется стандартным: испорченный файл не роняет окно', () => {
  const s = mergeSettings({
    speed: 'fast',
    uiScale: null,
    folders: 'C:\\',
    closeToTray: 'yes',
    eqGains: 'abc',
    sources: 'all',
    accent: 12
  } as never)
  assert.equal(s.speed, 1)
  assert.equal(s.uiScale, 100)
  assert.deepEqual(s.folders, [])
  assert.equal(s.closeToTray, false)
  assert.deepEqual(s.eqGains, DEFAULT_SETTINGS.eqGains)
  assert.deepEqual(s.sources, DEFAULT_SETTINGS.sources)
  assert.equal(s.accent, '#ffffff')
})

test('числа приводятся к допустимым пределам', () => {
  const s = mergeSettings({ uiScale: 5000, speed: -3, crossfadeSec: 900, reverb: 7 })
  assert.equal(s.uiScale, 130)
  assert.equal(s.speed, 0.5)
  assert.equal(s.crossfadeSec, 12)
  assert.equal(s.reverb, 1)
  assert.equal(mergeSettings({ speed: Number.NaN }).speed, 1)
})

test('варианты выбора: неизвестное значение заменяется стандартным', () => {
  const s = mergeSettings({ theme: 'neon', motion: 'crazy', playerLayout: 'tiny', activityAudience: 'everyone', playlistInvites: 'maybe' } as never)
  assert.equal(s.theme, 'dark')
  assert.equal(s.motion, 'smooth')
  assert.equal(s.playerLayout, 'full')
  assert.equal(s.activityAudience, 'nobody')
  assert.equal(s.playlistInvites, 'allow')
})

test('интерфейс: по умолчанию Original, Nebula и Aura сохраняются, неизвестный заменяется на Original', () => {
  assert.equal(mergeSettings({}).uiStyle, 'original')
  assert.equal(mergeSettings({ uiStyle: 'nebula' }).uiStyle, 'nebula')
  assert.equal(mergeSettings({ uiStyle: 'aura' }).uiStyle, 'aura')
  assert.equal(mergeSettings({ uiStyle: 'liquid' }).uiStyle, 'liquid')
  assert.equal(mergeSettings({ uiStyle: 'vinyl' }).uiStyle, 'vinyl')
  assert.equal(mergeSettings({ uiStyle: 'swell' }).uiStyle, 'swell')
  assert.equal(mergeSettings({ uiStyle: 'kinetic' }).uiStyle, 'kinetic')
  assert.equal(mergeSettings({ uiStyle: 'bloom' } as never).uiStyle, 'eclipse')
  assert.equal(mergeSettings({ uiStyle: 'studio' } as never).uiStyle, 'eclipse')
  // Verse заменён обратно на Vinyl, старые экспериментальные темы мигрируют в Eclipse.
  assert.equal(mergeSettings({ uiStyle: 'verse' } as never).uiStyle, 'vinyl')
  assert.equal(mergeSettings({ uiStyle: 'kino' } as never).uiStyle, 'eclipse')
  assert.equal(mergeSettings({ uiStyle: 'aurora' } as never).uiStyle, 'original')
  assert.equal(mergeSettings({ uiStyle: 1 } as never).uiStyle, 'original')
})

test('своя тема: принимаются только цвета #rrggbb', () => {
  const good = { bg: '#101010', surface: '#202020', text: '#fafafa' }
  assert.deepEqual(mergeSettings({ theme: 'custom', customTheme: good }).customTheme, good)
  assert.equal(mergeSettings({ theme: 'custom', customTheme: good }).theme, 'custom')
  assert.deepEqual(mergeSettings({ customTheme: 'red' } as never).customTheme, DEFAULT_CUSTOM_THEME)
})

test('источники: неизвестные отбрасываются, новые включены по умолчанию', () => {
  const s = mergeSettings({ sources: { soundcloud: false, vk: true }, sourceScope: { deezer: 'feed', vk: 'feed', apple: 'x' }, searchExclude: ['audius', 'vk', 'audius'] } as never)
  assert.equal(s.sources.soundcloud, false)
  assert.equal(s.sources.yandex, true)
  assert.equal(s.sources.youtube, true)
  assert.equal(s.sources.apple, true)
  assert.equal('vk' in s.sources, false)
  assert.deepEqual(s.sourceScope, { deezer: 'feed' })
  assert.deepEqual(s.searchExclude, ['audius'])
})

test('папки и полосы эквалайзера: только строки и числа', () => {
  const s = mergeSettings({ folders: ['C:\\A', 5, '', 'C:\\A'], eqGains: [1, 2, 3, 4, 5, 6, 7, 8, 9, '10'] } as never)
  assert.deepEqual(s.folders, ['C:\\A'])
  assert.deepEqual(s.eqGains, DEFAULT_SETTINGS.eqGains)
  assert.deepEqual(mergeSettings({ eqGains: [1, 2, 3, 4, 5, 6, 7, 8, 9, 99] }).eqGains, [1, 2, 3, 4, 5, 6, 7, 8, 9, 12])
})

test('Kinetic помнит вид каталога и расположение очереди, игнорирует некорректные значения', () => {
  const saved = mergeSettings({ uiStyle: 'kinetic', kineticList: false, kineticSplit: false })
  assert.equal(saved.kineticList, false)
  assert.equal(saved.kineticSplit, false)
  assert.equal(mergeSettings({ kineticList: 'false' }).kineticList, true)
  assert.equal(mergeSettings({}).kineticSplit, true)
})

test('видимость фона сохраняется и ограничена для старых и повреждённых настроек', () => {
  assert.equal(mergeSettings({}).wallpaperOpacity, 32)
  assert.equal(mergeSettings({ wallpaperOpacity: 40 }).wallpaperOpacity, 40)
  assert.equal(mergeSettings({ wallpaperOpacity: -10 }).wallpaperOpacity, 5)
  assert.equal(mergeSettings({ wallpaperOpacity: 100 }).wallpaperOpacity, 65)
})

test('настройки интерфейсов: размеры в пределах, выбор только из списка', () => {
  const s = mergeSettings({ islandScale: 400, auraDockScale: 10, liquidTint: 'neon', vinylRpm: '78', miniIsland: 'да', testPlayerMode: true } as never)
  assert.equal(s.islandScale, 150)
  assert.equal(s.auraDockScale, 80)
  assert.equal(s.liquidTint, 'clear')
  assert.equal(s.vinylRpm, '33')
  assert.equal(s.miniIsland, false)
  assert.equal(s.testPlayerMode, true)
  const d = mergeSettings({})
  assert.deepEqual([d.miniIsland, d.islandScale, d.auraDockScale, d.auraPulse, d.vinylRpm, d.testPlayerMode], [false, 100, 100, true, '33', false])
  // Поле Verse больше не попадает в настройки.
  assert.ok(!('verseRecolor' in mergeSettings({ verseRecolor: false } as never)))
})
