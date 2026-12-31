const ID_PATTERN = /^[a-z][a-z0-9-]{1,40}$/
const TASK_PREFIX = 'task.runner:'

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value)) {
      deepFreeze(value[key])
    }
  }
  return value
}

export const CAPABILITY_CATALOG = deepFreeze([
  {
    id: 'memory.intake',
    kind: 'memory',
    mode: 'intake',
    label: '感知输入与授权',
    shortLabel: '感知',
    description: '接收授权来源的文本、链接、文件与收件箱条目。'
  },
  {
    id: 'memory.curate',
    kind: 'memory',
    mode: 'curate',
    label: '记忆策展与纠错',
    shortLabel: '记忆',
    description: '查看证据链、审阅冲突推断并传播事实纠错。'
  },
  {
    id: 'task.runner:maze-batch',
    kind: 'task.runner',
    executorId: 'maze-batch',
    label: '迷宫批量实验',
    shortLabel: '实验',
    description: '运行可暂停、可恢复的 1,050 组迷宫参数批量实验。'
  }
])

export const SEED_CAPABILITIES = deepFreeze({
  'agent-yaya': ['memory.intake'],
  'agent-pudding': ['memory.curate'],
  'agent-spark': ['task.runner:maze-batch'],
  'agent-grape': [],
  'agent-orange': [],
  'agent-whale': []
})

const CATALOG_INDEX = new Map(CAPABILITY_CATALOG.map((item, idx) => [item.id, idx]))

export function isValidId(id) {
  return typeof id === 'string' && ID_PATTERN.test(id)
}

export function listCapabilities() {
  return CAPABILITY_CATALOG.map(item => ({ ...item }))
}

export function isValidCapability(id) {
  return typeof id === 'string' && CATALOG_INDEX.has(id)
}

export function parseTaskCapability(id) {
  if (typeof id !== 'string' || !id.startsWith(TASK_PREFIX)) return null
  const executorId = id.slice(TASK_PREFIX.length)
  if (!isValidId(executorId)) return null
  return { executorId }
}

export function normalizeCapabilities(list) {
  if (!Array.isArray(list)) {
    return { ok: false, error: '能力列表必须是数组。' }
  }
  const seen = new Set()
  const items = []
  for (const raw of list) {
    if (typeof raw !== 'string' || !isValidCapability(raw)) {
      return { ok: false, error: '包含未授权或未知的能力标识。' }
    }
    if (seen.has(raw)) {
      return { ok: false, error: '能力列表包含重复项。' }
    }
    seen.add(raw)
    items.push(raw)
  }
  items.sort((a, b) => CATALOG_INDEX.get(a) - CATALOG_INDEX.get(b))
  return { ok: true, capabilities: items }
}

export function isCapabilitySubset(childCaps, parentCaps) {
  if (!Array.isArray(childCaps) || !Array.isArray(parentCaps)) return false
  const allowed = new Set(parentCaps)
  return childCaps.every(cap => typeof cap === 'string' && allowed.has(cap))
}
