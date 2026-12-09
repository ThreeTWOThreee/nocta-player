import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyListPatch,
  docHash,
  liveValues,
  listPatch,
  loginCode,
  mergeDocs,
  mergeMaps,
  observe,
  observeDoc,
  parseLoginCode,
  splitChunks,
  TOMBSTONE_MS,
  type SyncMap
} from '../src/shared/sync.ts'

const t = (id: string, title = id) => ({ id, title })
const items = (...list: { id: string; title: string }[]) => list.map((x) => [x.id, x] as [string, typeof x])
const keyOf = (x: { id: string }) => x.id

test('observe: новое получает время, порядок списка сохраняется', () => {
  const map = observe({}, items(t('a'), t('b'), t('c')), 1000)
  assert.deepEqual(liveValues(map).map(keyOf), ['a', 'b', 'c'])
  assert.equal(map.a.at, 1000)
})

test('observe: неизменённое не трогается, правка и удаление получают новое время', () => {
  const first = observe({}, items(t('a'), t('b')), 1000)
  const second = observe(first, items(t('a', 'новое имя')), 2000)
  assert.equal(second.a.at, 2000)
  assert.equal(second.a.since, first.a.since, 'правка не двигает элемент в списке')
  assert.equal(second.b.del, 1)
  assert.equal(second.b.at, 2000)
  const third = observe(second, items(t('a', 'новое имя')), 3000)
  assert.equal(third.a, second.a)
  assert.equal(third.b, second.b)
})

test('слияние: лайк на телефоне и снятие лайка на компьютере, побеждает позднее', () => {
  const base = observe({}, items(t('x')), 1000)
  const phone = observe(base, items(t('x'), t('y')), 2000) // лайкнул y
  const pc = observe(base, [], 3000) // снял x
  const merged = mergeMaps(phone, pc, 3000)
  assert.deepEqual(liveValues(merged).map(keyOf), ['y'])
  // Слияние симметрично: оба устройства придут к одному.
  assert.equal(docHash({ l: mergeMaps(pc, phone, 3000) }), docHash({ l: merged }))
})

test('слияние: первое объединение двух медиатек это объединение', () => {
  const a = observe({}, items(t('1'), t('2')), 1000)
  const b = observe({}, items(t('2'), t('3')), 1500)
  assert.deepEqual(liveValues(mergeMaps(a, b, 2000)).map(keyOf).sort(), ['1', '2', '3'])
})

test('слияние: старые метки удаления забываются', () => {
  const map: SyncMap<unknown> = { gone: { h: '', at: 0, since: 0, del: 1 } }
  assert.deepEqual(mergeMaps(map, {}, TOMBSTONE_MS + 1), {})
})

test('правка списка: свежее добавление в окне не теряется, удалённое уходит, новое встаёт по месту', () => {
  const journal = mergeMaps(observe({}, items(t('a'), t('b')), 1000), observe({}, items(t('c')), 5000), 5000)
  const patch = listPatch(journal, items(t('a'), t('b')))
  assert.deepEqual(patch.put.map(keyOf), ['c'])
  // В окне за это время лайкнули d: журнал о нём не знает, он остаётся первым.
  const result = applyListPatch([t('d'), t('a'), t('b')], patch, keyOf)
  assert.deepEqual(result.map(keyOf), ['d', 'c', 'a', 'b'])
  const removal = listPatch(observe(journal, items(t('a'), t('c')), 6000), items(t('a'), t('b'), t('c')))
  assert.deepEqual(removal.remove, ['b'])
})

test('документ: наблюдение и слияние по словарям', () => {
  const doc = observeDoc({}, { likes: items(t('a')), playlists: items(t('p')) }, 1000)
  const other = observeDoc({}, { likes: items(t('b')) }, 2000)
  const merged = mergeDocs(doc, other, 2000)
  assert.deepEqual(Object.keys(merged).sort(), ['likes', 'playlists'])
  assert.notEqual(docHash(doc), docHash(merged))
  assert.equal(docHash(merged), docHash(mergeDocs(other, doc, 2000)))
})

test('история: повторное прослушивание старого трека поднимает его наверх на всех устройствах', () => {
  const reorder = new Set(['history'])
  const first = observeDoc({}, { history: items(t('b'), t('a')) }, 1000, reorder)
  assert.deepEqual(liveValues(first.history).map(keyOf), ['b', 'a'])

  // Пользователь снова включил старый трек «a» — он встал первым в локальной истории.
  const replayed = observeDoc(first, { history: items(t('a'), t('b')) }, 2000, reorder)
  assert.deepEqual(liveValues(replayed.history).map(keyOf), ['a', 'b'])
  assert.notEqual(docHash(first), docHash(replayed))

  // На втором устройстве объединение и патч тоже ставят «a» первым.
  const merged = mergeDocs(first, replayed, 2000)
  assert.deepEqual(liveValues(merged.history).map(keyOf), ['a', 'b'])
  const patch = listPatch(merged.history, items(t('b'), t('a')))
  const applied = applyListPatch([t('b'), t('a')], patch, keyOf)
  assert.deepEqual(applied.map(keyOf), ['a', 'b'])
})

test('части: текст режется и собирается обратно', () => {
  const text = 'x'.repeat(70_001)
  const parts = splitChunks(text)
  assert.equal(parts.length, 3)
  assert.equal(parts.join(''), text)
  assert.deepEqual(splitChunks(''), [''])
})

test('код входа: 10 знаков, ввод терпит регистр, дефис и похожие буквы', () => {
  const pubkey = 'f'.repeat(64)
  const code = loginCode(pubkey)
  assert.equal(code.length, 10)
  assert.equal(code, 'ZZZZZZZZZZ')
  const other = loginCode('0123456789abcdef'.repeat(4))
  assert.equal(parseLoginCode(`${other.slice(0, 5).toLowerCase()}-${other.slice(5)}`), other)
  assert.equal(parseLoginCode('o1234-56789'), '0123456789')
  assert.equal(parseLoginCode('слишком коротко'), null)
  assert.equal(parseLoginCode('0123456789U'), null)
})
