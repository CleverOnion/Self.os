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

export const EXTENDED_CAPABILITY_CATALOG = deepFreeze([
  ...CAPABILITY_CATALOG,
  {
    id: 'skill.memory-query',
    kind: 'skill',
    skillId: 'skill.memory-query',
    label: '记忆检索摘要',
    shortLabel: '检索',
    description: '按关键词确定性检索本地共享记忆库并生成 Markdown 摘要。'
  },
  {
    id: 'skill.engine-prompt',
    kind: 'skill',
    skillId: 'skill.engine-prompt',
    label: '本地引擎推理',
    shortLabel: '推理',
    description: '调用受预算与白名单管控的本机推理引擎完成分析或起草。'
  }
])

export const CORE_CAPABILITIES = deepFreeze(
  EXTENDED_CAPABILITY_CATALOG.map(item => item.id)
)

export const SEED_CAPABILITIES = deepFreeze({
  'agent-yaya': ['memory.intake'],
  'agent-pudding': ['memory.curate'],
  'agent-spark': ['task.runner:maze-batch'],
  'agent-grape': [],
  'agent-orange': [],
  'agent-whale': []
})

const CATALOG_INDEX = new Map(CAPABILITY_CATALOG.map((item, idx) => [item.id, idx]))
const EXTENDED_INDEX = new Map(EXTENDED_CAPABILITY_CATALOG.map((item, idx) => [item.id, idx]))

export function isValidId(id) {
  return typeof id === 'string' && ID_PATTERN.test(id)
}

export function listCapabilities({ includeSkills = false } = {}) {
  const source = includeSkills ? EXTENDED_CAPABILITY_CATALOG : CAPABILITY_CATALOG
  return source.map(item => ({ ...item }))
}

export function isValidCapability(id, { includeSkills = false } = {}) {
  const index = includeSkills ? EXTENDED_INDEX : CATALOG_INDEX
  return typeof id === 'string' && index.has(id)
}

export function parseTaskCapability(id) {
  if (typeof id !== 'string' || !id.startsWith(TASK_PREFIX)) return null
  const executorId = id.slice(TASK_PREFIX.length)
  if (!isValidId(executorId)) return null
  return { executorId }
}

export function normalizeCapabilities(list, { includeSkills = false } = {}) {
  if (!Array.isArray(list)) {
    return { ok: false, error: '能力列表必须是数组。' }
  }
  const index = includeSkills ? EXTENDED_INDEX : CATALOG_INDEX
  const seen = new Set()
  const items = []
  for (const raw of list) {
    if (typeof raw !== 'string' || !isValidCapability(raw, { includeSkills })) {
      return { ok: false, error: '包含未授权或未知的能力标识。' }
    }
    if (seen.has(raw)) {
      return { ok: false, error: '能力列表包含重复项。' }
    }
    seen.add(raw)
    items.push(raw)
  }
  items.sort((a, b) => index.get(a) - index.get(b))
  return { ok: true, capabilities: items }
}

export function isCapabilitySubset(childCaps, parentCaps) {
  if (!Array.isArray(childCaps) || !Array.isArray(parentCaps)) return false
  const allowed = new Set(parentCaps)
  return childCaps.every(cap => typeof cap === 'string' && allowed.has(cap))
}
