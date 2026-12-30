import { createInbox } from './inbox.js'

export function bindInbox(form, list, message, getStorage = () => window.localStorage) {
  const draft = form.elements.idea
  const doc = list.ownerDocument
  const filters = [...doc.querySelectorAll('#idea-filters button')]

  function render(status = 'pending') {
    const archived = status === 'archived'
    const action = archived ? '恢复' : '归档'
    const label = archived ? '已归档' : '待处理'
    const active = filters.find(button => button.value === status)
    for (const button of filters) button.setAttribute('aria-pressed', button === active)

    let items
    try {
      items = createInbox(getStorage()).list(status)
    } catch {
      list.replaceChildren()
      message.textContent = '无法读取收件箱，请检查浏览器的本地存储。'
      return
    }
    message.textContent = items.length ? '' : archived ? '还没有归档的想法。' : '暂无待处理的想法。'
    const buttons = []
    list.replaceChildren(...items.map((item, index) => {
      const row = doc.createElement('li')
      row.textContent = item.text
      const meta = doc.createElement('small')
      meta.textContent = '手动录入 · ' + label + ' · ' + new Date(item.createdAt).toLocaleString('zh-CN')
      const button = doc.createElement('button')
      button.type = 'button'
      button.textContent = action
      button.addEventListener('click', () => {
        try {
          const inbox = createInbox(getStorage())
          if (archived) inbox.restore(item.id)
          else inbox.archive(item.id)
        } catch {
          message.textContent = action + '失败，请重新打开收件箱或检查本地存储。'
          return
        }
        const remaining = render(status)
        const next = remaining?.[index] ?? remaining?.[index - 1] ?? active
        next.focus()
      })
      buttons.push(button)
      meta.append(button)
      row.append(meta)
      return row
    }))
    return buttons
  }

  for (const button of filters) {
    button.addEventListener('click', () => render(button.value))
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
    render()
  })

  return () => render()
}
