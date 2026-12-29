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
