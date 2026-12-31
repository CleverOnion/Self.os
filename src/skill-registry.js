function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value)) {
      deepFreeze(value[key])
    }
  }
  return value
}

export const SKILL_CATALOG = deepFreeze([
  {
    id: 'skill.maze-batch',
    name: '迷宫批量实验',
    description: '运行可暂停、可恢复的 1,050 组迷宫参数批量实验。',
    category: 'run',
    capabilityId: 'task.runner:maze-batch',
    resumable: true,
    executorId: 'maze-batch',
    inputSchema: [],
    outputKind: 'metrics',
    requiresEngine: false
  },
  {
    id: 'skill.memory-query',
    name: '记忆检索摘要',
    description: '按关键词确定性检索本地共享记忆库并生成带出处的 Markdown 摘要。',
    category: 'memory',
    capabilityId: 'skill.memory-query',
    resumable: false,
    inputSchema: [
      {
        key: 'query',
        label: '检索关键词',
        type: 'text',
        required: true,
        maxLength: 120,
        placeholder: '例如：迷宫、奖励、探索率'
      },
      {
        key: 'includeStale',
        label: '包含已过期条目',
        type: 'select',
        options: [
          { value: 'no', label: '仅活跃条目' },
          { value: 'yes', label: '包含已过期' }
        ],
        defaultValue: 'no'
      }
    ],
    outputKind: 'markdown',
    requiresEngine: false
  },
  {
    id: 'skill.engine-prompt',
    name: '本地引擎推理',
    description: '调用受预算与白名单管控的本机推理引擎完成分析或起草。',
    category: 'engine',
    capabilityId: 'skill.engine-prompt',
    resumable: false,
    inputSchema: [
      {
        key: 'prompt',
        label: '任务说明',
        type: 'textarea',
        required: true,
        maxLength: 4000,
        placeholder: '描述想让本机推理引擎分析或起草的问题…'
      },
      {
        key: 'contextMode',
        label: '附加本地记忆事实',
        type: 'select',
        options: [
          { value: 'none', label: '不附加记忆' },
          { value: 'facts_only', label: '仅附加活跃事实标题（最多 5 条）' }
        ],
        defaultValue: 'none'
      }
    ],
    outputKind: 'markdown',
    requiresEngine: true
  }
])

const SKILL_BY_ID = new Map(SKILL_CATALOG.map(skill => [skill.id, skill]))
const SKILL_BY_CAP = new Map(SKILL_CATALOG.map(skill => [skill.capabilityId, skill.id]))

export function listSkills() {
  return structuredClone(SKILL_CATALOG)
}

export function getSkill(id) {
  if (typeof id !== 'string') return null
  const found = SKILL_BY_ID.get(id)
  return found ? structuredClone(found) : null
}

export function skillIdForCapability(capId) {
  if (typeof capId !== 'string') return null
  return SKILL_BY_CAP.get(capId) ?? null
}

export function capabilityForSkill(skillId) {
  if (typeof skillId !== 'string') return null
  return SKILL_BY_ID.get(skillId)?.capabilityId ?? null
}

export function validateSkillInputs(skill, inputs) {
  if (!skill || !Array.isArray(skill.inputSchema)) {
    return { ok: false, error: '无效的技能定义。' }
  }
  const raw = inputs === undefined ? {} : inputs
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '技能参数必须是对象。' }
  }
  const schemaByKey = new Map(skill.inputSchema.map(field => [field.key, field]))
  for (const key of Object.keys(raw)) {
    if (!schemaByKey.has(key)) {
      return { ok: false, error: '包含未允许的技能参数字段。' }
    }
  }
  const values = {}
  for (const field of skill.inputSchema) {
    const provided = raw[field.key]
    if (provided === undefined || provided === null) {
      if (field.required) {
        return { ok: false, error: `缺少必填参数：${field.label}。` }
      }
      if (field.defaultValue !== undefined) {
        values[field.key] = field.defaultValue
      }
      continue
    }
    if (typeof provided !== 'string') {
      return { ok: false, error: `参数「${field.label}」必须是文本。` }
    }
    if (field.type === 'select') {
      const allowed = new Set((field.options ?? []).map(opt => opt.value))
      if (!allowed.has(provided)) {
        return { ok: false, error: `参数「${field.label}」取值无效。` }
      }
      values[field.key] = provided
      continue
    }
    const trimmed = provided.replace(/\r\n?/g, '\n').trim()
    if (field.required && !trimmed) {
      return { ok: false, error: `参数「${field.label}」不能为空。` }
    }
    if (Number.isInteger(field.maxLength) && trimmed.length > field.maxLength) {
      return { ok: false, error: `参数「${field.label}」长度不能超过 ${field.maxLength} 字符。` }
    }
    values[field.key] = trimmed
  }
  return { ok: true, values }
}
