const key = 'self.os.inbox.v1'

function isValidItem(item) {
  return item !== null &&
    typeof item.id === 'string' && item.id.trim() !== '' &&
    typeof item.text === 'string' && item.text.trim() !== '' &&
    item.source === 'manual' && ['pending', 'archived'].includes(item.status) &&
    typeof item.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt))
}

export function createInbox(storage) {
  function readAll() {
    const raw = storage.getItem(key)
    if (raw === null) return []

    const items = JSON.parse(raw)
    if (!Array.isArray(items) || !items.every(isValidItem)) {
      throw new Error('收件箱数据损坏')
    }
    return items
  }

  function list(status = 'pending') {
    return readAll().filter(item => item.status === status)
  }

  function updateStatus(id, status) {
    const items = readAll()
    const item = items.find(entry => entry.id === id)
    if (!item) throw new Error('找不到这条想法')
    if (item.status === status) return
    item.status = status
    storage.setItem(key, JSON.stringify(items))
  }

  function add(text) {
    const trimmed = text.trim()
    if (!trimmed) throw new Error('想法不能为空')

    const items = readAll()
    const item = {
      id: crypto.randomUUID(),
      text: trimmed,
      source: 'manual',
      status: 'pending',
      createdAt: new Date().toISOString()
    }
    storage.setItem(key, JSON.stringify([item, ...items]))
    return item
  }

  return {
    list, add,
    archive: id => updateStatus(id, 'archived'),
    restore: id => updateStatus(id, 'pending')
  }
}
