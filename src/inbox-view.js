import { createInbox } from './inbox.js'

export function bindInbox(form, list, message, getStorage = () => window.localStorage) {
  const draft = form.elements.idea
  const doc = list.ownerDocument

  function refresh() {
    let items
    try {
      items = createInbox(getStorage()).list()
    } catch {
      list.replaceChildren()
      message.textContent = '无法读取收件箱，请检查浏览器的本地存储。'
      return
    }
    message.textContent = items.length ? '' : '还没有想法，写下第一条吧。'
    list.replaceChildren(...items.map(item => {
      const row = doc.createElement('li')
      row.textContent = item.text
      const meta = doc.createElement('small')
      meta.textContent = '手动录入 · 待处理 · ' + new Date(item.createdAt).toLocaleString('zh-CN')
      row.append(meta)
      return row
    }))
  }

  form.addEventListener('submit', event => {
    event.preventDefault()
    if (!draft.value.trim()) {
      message.textContent = '请先输入想法。'
      return
    }
    try {
      createInbox(getStorage()).add(draft.value)
    } catch {
      message.textContent = '保存失败，草稿仍在输入框中。请检查浏览器的本地存储后重试。'
      return
    }
    draft.value = ''
    refresh()
  })

  return refresh
}
