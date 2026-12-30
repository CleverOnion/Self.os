import assert from 'node:assert/strict'
import test from 'node:test'
import { createInbox } from '../src/inbox.js'

const key = 'self.os.inbox.v1'

function memoryStorage() {
  const data = new Map()
  return {
    getItem: name => data.get(name) ?? null,
    setItem: (name, value) => data.set(name, String(value))
  }
}

test('首次打开收件箱时列表为空', () => {
  assert.deepEqual(createInbox(memoryStorage()).list(), [])
})

test('手动输入去除首尾空白，重载后保留记录且最新在前', () => {
  const storage = memoryStorage()
  const inbox = createInbox(storage)
  inbox.add('  第一行\n  第二行  ')
  inbox.add('新想法')

  const items = inbox.list()
  assert.deepEqual(items.map(item => item.text), ['新想法', '第一行\n  第二行'])
  for (const item of items) {
    assert.match(item.id, /\S/)
    assert.equal(item.source, 'manual')
    assert.equal(item.status, 'pending')
    assert.ok(Number.isFinite(Date.parse(item.createdAt)))
  }
  assert.notEqual(items[0].id, items[1].id)
  assert.deepEqual(JSON.parse(storage.getItem(key)), items)
  assert.deepEqual(createInbox(storage).list(), items)
})

test('拒绝空白输入且保留已有记录', () => {
  const storage = memoryStorage()
  const inbox = createInbox(storage)
  inbox.add('已有想法')
  const original = storage.getItem(key)
  assert.throws(() => inbox.add(' \t\n　'))
  assert.equal(storage.getItem(key), original)
})

test('写入失败时向调用方报错，列表与存储均保持原样', () => {
  const storage = memoryStorage()
  createInbox(storage).add('已有想法')
  const original = storage.getItem(key)
  const failure = new Error('容量不足')
  const inbox = createInbox({
    getItem: storage.getItem,
    setItem() { throw failure }
  })
  assert.throws(() => inbox.add('未保存'), failure)
  assert.deepEqual(inbox.list(), JSON.parse(original))
  assert.equal(storage.getItem(key), original)
})

test('同文不同 ID 按单条归档，重载和新增后仍能按原顺序恢复', () => {
  const storage = memoryStorage()
  const inbox = createInbox(storage)
  const first = inbox.add('同一想法')
  const second = inbox.add('同一想法')
  inbox.archive(first.id)
  const reopened = createInbox(storage)
  assert.deepEqual(reopened.list(), [second])
  assert.deepEqual(reopened.list('archived'), [{ ...first, status: 'archived' }])
  const third = reopened.add('后来新增')
  createInbox(storage).restore(first.id)
  assert.deepEqual(inbox.list(), [third, second, first])
  assert.deepEqual(inbox.list('archived'), [])
})

test('未知 ID、未知状态和写入失败不会改写已有条目', () => {
  const storage = memoryStorage()
  const inbox = createInbox(storage)
  const item = inbox.add('原文')
  const original = storage.getItem(key)
  assert.throws(() => inbox.archive('不存在'), /找不到/)
  assert.throws(() => inbox.restore('不存在'), /找不到/)
  assert.equal(storage.getItem(key), original)
  const invalid = JSON.stringify([{ ...item, status: 'other' }])
  storage.setItem(key, invalid)
  assert.throws(() => inbox.archive(item.id), /损坏/)
  assert.equal(storage.getItem(key), invalid)
  storage.setItem(key, original)
  storage.setItem = () => { throw new Error('空间不足') }
  assert.throws(() => inbox.archive(item.id), /空间不足/)
  assert.equal(storage.getItem(key), original)
})

for (const raw of ['{', '', 'null', '{}', '[null]', '[{"text":"缺少字段"}]']) {
  test(`损坏数据 ${JSON.stringify(raw)} 读取和新增均报错且不覆盖原值`, () => {
    const storage = memoryStorage()
    const inbox = createInbox(storage)
    storage.setItem(key, raw)
    assert.throws(() => inbox.list())
    assert.throws(() => inbox.add('新想法'))
    assert.equal(storage.getItem(key), raw)
  })
}
