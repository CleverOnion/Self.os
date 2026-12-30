import assert from 'node:assert/strict'
import test from 'node:test'
import { bindInbox } from '../src/inbox-view.js'

function memoryStorage() {
  const data = new Map()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value)
  }
}

// Node 没有页面 DOM，只替代表单和列表节点，保存和读取走真实收件箱。
function openInbox(getStorage) {
  const draft = { value: '' }
  const form = new EventTarget()
  form.elements = { idea: draft }
  const message = { textContent: '' }
  function element() {
    return Object.assign(new EventTarget(), {
      setAttribute(name, value) { this[name] = String(value) },
      focus() { this.focused = true },
      append(child) { this.lastChild = child },
      click() { this.dispatchEvent(new Event('click')) }
    })
  }
  const filters = ['pending', 'archived'].map(value => Object.assign(element(), { value }))
  const list = {
    ownerDocument: {
      querySelectorAll: () => filters,
      createElement() {
        return Object.defineProperty(element(), 'textContent', {
          set(value) { this.firstChild = { textContent: value } }
        })
      }
    },
    replaceChildren(...rows) { this.rows = rows },
    texts() { return this.rows.map(row => row.firstChild.textContent) }
  }
  const refresh = bindInbox(form, list, message, getStorage)
  refresh()
  function submit() {
    const event = new Event('submit', { cancelable: true })
    form.dispatchEvent(event)
    assert.ok(event.defaultPrevented)
  }
  return { draft, list, message, submit, refresh, filters }
}

test('保存后清空草稿，重新打开仍按原文展示多行和特殊字符，最新在前', () => {
  const storage = memoryStorage()
  const view = openInbox(() => storage)
  assert.deepEqual(view.list.rows, [])
  assert.ok(view.message.textContent)
  view.draft.value = '旧想法'
  view.submit()
  const text = '<b>想法</b> & "原文"\n第二行'
  view.draft.value = '  ' + text + '  '
  view.submit()
  assert.equal(view.draft.value, '')
  assert.deepEqual(view.list.texts(), [text, '旧想法'])

  const reopened = openInbox(() => storage)
  assert.deepEqual(reopened.list.texts(), [text, '旧想法'])
  assert.match(reopened.list.rows[0].lastChild.firstChild.textContent, /手动.*待处理/)
})

test('写入失败保留草稿和已有想法，重新打开后可直接重试', () => {
  const storage = memoryStorage()
  const view = openInbox(() => storage)
  view.draft.value = '已保存'
  view.submit()
  const write = storage.setItem
  storage.setItem = () => { throw new Error('容量不足') }
  view.draft.value = '  还没保存  '
  view.submit()
  assert.match(view.message.textContent, /未能保存|保存失败/)
  assert.deepEqual(view.list.texts(), ['已保存'])
  storage.setItem = write
  view.refresh()
  assert.equal(view.draft.value, '  还没保存  ')
  view.submit()
  assert.deepEqual(view.list.texts(), ['还没保存', '已保存'])
})

test('空白输入给出提示，不清除输入或添加记录', () => {
  const storage = memoryStorage()
  const view = openInbox(() => storage)
  view.draft.value = ' \n　'
  view.submit()
  assert.match(view.message.textContent, /输入|空白|不能为空/)
  assert.equal(view.draft.value, ' \n　')
  assert.deepEqual(view.list.rows, [])
})

test('浏览器拒绝访问本地存储时提示读取失败，提交后仍保留草稿', () => {
  const view = openInbox(() => { throw new Error('拒绝访问') })
  assert.match(view.message.textContent, /读取/)
  view.draft.value = '草稿'
  view.submit()
  assert.equal(view.draft.value, '草稿')
  assert.match(view.message.textContent, /未能保存|保存失败/)
})

test('归档与恢复可切换列表，重新打开默认待处理，操作保留草稿', () => {
  const storage = memoryStorage()
  const view = openInbox(() => storage)
  const [pending, archived] = view.filters
  view.draft.value = '可找回'
  view.submit()
  view.draft.value = '未保存'
  assert.equal(pending['aria-pressed'], 'true')
  view.list.rows[0].lastChild.lastChild.click()
  assert.deepEqual(view.list.texts(), [])
  assert.ok(pending.focused)
  archived.click()
  assert.deepEqual(view.list.texts(), ['可找回'])
  assert.match(view.list.rows[0].lastChild.firstChild.textContent, /已归档/)
  view.refresh()
  assert.deepEqual(view.list.texts(), [])
  archived.click()
  view.list.rows[0].lastChild.lastChild.click()
  assert.deepEqual(view.list.texts(), [])
  pending.click()
  assert.deepEqual(view.list.texts(), ['可找回'])
  assert.equal(view.draft.value, '未保存')
})

test('归档写入失败时保留可重试的按钮和当前条目', () => {
  const storage = memoryStorage()
  const view = openInbox(() => storage)
  view.draft.value = '不能丢失'
  view.submit()
  const write = storage.setItem
  storage.setItem = () => { throw new Error('拒绝写入') }
  const button = view.list.rows[0].lastChild.lastChild
  button.click()
  assert.match(view.message.textContent, /归档失败/)
  assert.deepEqual(view.list.texts(), ['不能丢失'])
  storage.setItem = write
  button.click()
  assert.deepEqual(view.list.texts(), [])
})
