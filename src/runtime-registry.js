import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createWorld } from './world.js'
import {
  SEED_CAPABILITIES,
  isCapabilitySubset,
  isValidId,
  listCapabilities,
  normalizeCapabilities,
  parseTaskCapability
} from './capability-registry.js'

const VERSION = 1
const SET_CAPS_KEYS = new Set(['agentId', 'capabilities'])
const REGISTER_KEYS = new Set(['id', 'name', 'role', 'desc', 'stationId', 'capabilities', 'parentAgentId'])
const RETIRE_KEYS = new Set(['agentId'])
const VALID_ORIGINS = new Set(['seed', 'emergent'])
const VALID_STATUSES = new Set(['active', 'retired'])
const AGENT_RECORD_KEYS = new Set([
  'id', 'name', 'role', 'desc', 'stationId', 'origin',
  'parentAgentId', 'capabilities', 'status', 'createdAt', 'updatedAt'
])

function checksum(state) {
  return createHash('sha256').update(JSON.stringify(state)).digest('hex')
}

function hasOnlyKeys(obj, allowed) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return false
  }
  return true
}

function extractTaskExecutors(capabilities) {
  const result = []
  for (const cap of capabilities) {
    const parsed = parseTaskCapability(cap)
    if (parsed) result.push(parsed.executorId)
  }
  return result
}

function createSeedState(world, now) {
  const ts = now()
  return {
    version: VERSION,
    revision: 0,
    agents: world.agents.map(agent => ({
      id: agent.id,
      name: agent.name,
      role: agent.role,
      desc: agent.desc ?? '',
      stationId: agent.stationId ?? null,
      origin: 'seed',
      parentAgentId: null,
      capabilities: [...(SEED_CAPABILITIES[agent.id] ?? [])],
      status: 'active',
      createdAt: ts,
      updatedAt: ts
    }))
  }
}

function validateAgentRecord(record, seenIds, validStations) {
  if (!hasOnlyKeys(record, AGENT_RECORD_KEYS)) return false
  if (!isValidId(record.id) || seenIds.has(record.id)) return false
  if (typeof record.name !== 'string' || !record.name.trim() || record.name.trim().length > 40) return false
  if (typeof record.role !== 'string' || !record.role.trim() || record.role.trim().length > 40) return false
  if (typeof record.desc !== 'string' || record.desc.length > 200) return false
  if (record.stationId !== null && (typeof record.stationId !== 'string' || !validStations.has(record.stationId))) {
    return false
  }
  if (!VALID_ORIGINS.has(record.origin)) return false
  if (record.parentAgentId !== null && typeof record.parentAgentId !== 'string') return false
  if (!VALID_STATUSES.has(record.status)) return false
  const caps = normalizeCapabilities(record.capabilities)
  if (!caps.ok) return false
  if (record.status === 'retired' && record.capabilities.length > 0) return false
  if (typeof record.createdAt !== 'string' || typeof record.updatedAt !== 'string') return false
  seenIds.add(record.id)
  return true
}

function restore(file, world, now, validStations) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return createSeedState(world, now)
    throw error
  }
  const parsed = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Error('Invalid runtime registry')
  }
  const { digest, ...state } = parsed
  if (
    state.version !== VERSION ||
    digest !== checksum(state) ||
    !Number.isSafeInteger(state.revision) ||
    state.revision < 0 ||
    !Array.isArray(state.agents)
  ) {
    throw Error('Invalid runtime registry')
  }
  const seenIds = new Set()
  for (const record of state.agents) {
    if (!validateAgentRecord(record, seenIds, validStations)) {
      throw Error('Invalid agent record')
    }
  }
  return state
}

export function createRuntimeRegistry({ file, world = createWorld(), now = () => new Date().toISOString() }) {
  const validStations = new Set(world.stations.map(s => s.id))
  let state
  let storageError = null

  try {
    state = restore(file, world, now, validStations)
  } catch {
    state = createSeedState(world, now)
    storageError = '运行时注册表读取或校验失败，已回退为初始种子配置并保护原文件。'
  }

  function snapshot() {
    return {
      version: VERSION,
      revision: state.revision,
      storageBlocked: storageError !== null,
      error: storageError,
      capabilities: listCapabilities(),
      agents: structuredClone(state.agents)
    }
  }

  function commit(next) {
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file + '.tmp', JSON.stringify({ ...next, digest: checksum(next) }), { flush: true })
      renameSync(file + '.tmp', file)
      state = next
      return { ok: true }
    } catch {
      storageError = '运行时注册表写入失败，已停止写入。请检查存储后重启服务。'
      return { ok: false, status: 500, error: storageError, snapshot: snapshot() }
    }
  }

  function getAgent(agentId) {
    const found = state.agents.find(a => a.id === agentId)
    return found ? structuredClone(found) : null
  }

  function hasCapability(agentId, capId) {
    const found = state.agents.find(a => a.id === agentId)
    return Boolean(found && found.status === 'active' && found.capabilities.includes(capId))
  }

  function listTaskBindings() {
    const bindings = []
    for (const agent of state.agents) {
      if (agent.status !== 'active') continue
      for (const cap of agent.capabilities) {
        const parsed = parseTaskCapability(cap)
        if (parsed) {
          bindings.push({ agentId: agent.id, executorId: parsed.executorId })
        }
      }
    }
    return bindings
  }

  function setAgentCapabilities(payload) {
    if (storageError) return { ok: false, status: 409, error: storageError }
    if (!hasOnlyKeys(payload, SET_CAPS_KEYS) || typeof payload.agentId !== 'string' || !payload.agentId) {
      return { ok: false, status: 400, error: '无效的能力绑定参数。' }
    }
    const normalized = normalizeCapabilities(payload.capabilities)
    if (!normalized.ok) {
      return { ok: false, status: 400, error: normalized.error }
    }
    const idx = state.agents.findIndex(a => a.id === payload.agentId)
    if (idx === -1) return { ok: false, status: 404, error: '未找到指定成员。' }
    const target = state.agents[idx]
    if (target.status !== 'active') {
      return { ok: false, status: 409, error: '已退休成员不可变更能力。' }
    }
    if (target.parentAgentId) {
      const parent = state.agents.find(a => a.id === target.parentAgentId)
      if (!parent || parent.status !== 'active') {
        return { ok: false, status: 403, error: '父级成员不存在或已退休，无法变更子成员能力。' }
      }
      if (!isCapabilitySubset(normalized.capabilities, parent.capabilities)) {
        return { ok: false, status: 403, error: '新成员权限不得超过父级已授权能力子集。' }
      }
    }

    const oldExecs = extractTaskExecutors(target.capabilities)
    const newExecs = extractTaskExecutors(normalized.capabilities)
    const oldSet = new Set(oldExecs)
    const newSet = new Set(newExecs)
    const removedTaskExecutors = oldExecs.filter(id => !newSet.has(id))
    const addedTaskExecutors = newExecs.filter(id => !oldSet.has(id))

    const changed =
      target.capabilities.length !== normalized.capabilities.length ||
      target.capabilities.some((cap, i) => cap !== normalized.capabilities[i])
    if (!changed) {
      return {
        ok: true,
        status: 200,
        agent: structuredClone(target),
        removedTaskExecutors: [],
        addedTaskExecutors: [],
        snapshot: snapshot()
      }
    }

    const updated = { ...target, capabilities: normalized.capabilities, updatedAt: now() }
    const nextAgents = state.agents.slice()
    nextAgents[idx] = updated
    const saved = commit({ ...state, revision: state.revision + 1, agents: nextAgents })
    if (!saved.ok) return saved
    return {
      ok: true,
      status: 200,
      agent: structuredClone(updated),
      removedTaskExecutors,
      addedTaskExecutors,
      snapshot: snapshot()
    }
  }

  function registerAgent(payload) {
    if (storageError) return { ok: false, status: 409, error: storageError }
    if (!hasOnlyKeys(payload, REGISTER_KEYS)) {
      return { ok: false, status: 400, error: '无效的成员注册参数。' }
    }
    if (!isValidId(payload.id)) {
      return { ok: false, status: 400, error: '成员 ID 格式无效。' }
    }
    if (state.agents.some(a => a.id === payload.id)) {
      return { ok: false, status: 409, error: '成员 ID 已存在。' }
    }
    if (typeof payload.name !== 'string') {
      return { ok: false, status: 400, error: '成员名称必须为文本。' }
    }
    const name = payload.name.trim()
    if (!name || name.length > 40) {
      return { ok: false, status: 400, error: '成员名称长度需在 1 到 40 字之间。' }
    }
    if (typeof payload.role !== 'string') {
      return { ok: false, status: 400, error: '成员角色必须为文本。' }
    }
    const role = payload.role.trim()
    if (!role || role.length > 40) {
      return { ok: false, status: 400, error: '成员角色长度需在 1 到 40 字之间。' }
    }
    let desc = ''
    if (payload.desc !== undefined) {
      if (typeof payload.desc !== 'string') {
        return { ok: false, status: 400, error: '成员描述必须为文本。' }
      }
      desc = payload.desc.trim()
      if (desc.length > 200) {
        return { ok: false, status: 400, error: '成员描述长度不可超过 200 字。' }
      }
    }

    const normalized = normalizeCapabilities(payload.capabilities)
    if (!normalized.ok) {
      return { ok: false, status: 400, error: normalized.error }
    }

    let parentAgentId = null
    if (payload.parentAgentId !== undefined && payload.parentAgentId !== null) {
      if (typeof payload.parentAgentId !== 'string' || !payload.parentAgentId) {
        return { ok: false, status: 400, error: '父级成员 ID 无效。' }
      }
      const parent = state.agents.find(a => a.id === payload.parentAgentId)
      if (!parent || parent.status !== 'active') {
        return { ok: false, status: 403, error: '父级成员不存在或已退休。' }
      }
      if (!isCapabilitySubset(normalized.capabilities, parent.capabilities)) {
        return { ok: false, status: 403, error: '新成员权限不得超过父级已授权能力子集。' }
      }
      parentAgentId = parent.id
    }

    let stationId = null
    if (payload.stationId !== undefined && payload.stationId !== null) {
      if (typeof payload.stationId !== 'string' || !payload.stationId) {
        return { ok: false, status: 400, error: '工位 ID 无效。' }
      }
      if (!validStations.has(payload.stationId)) {
        return { ok: false, status: 400, error: '指定工位不存在。' }
      }
      if (state.agents.some(a => a.status === 'active' && a.stationId === payload.stationId)) {
        return { ok: false, status: 409, error: '指定工位已被活跃成员占用。' }
      }
      stationId = payload.stationId
    }

    const ts = now()
    const created = {
      id: payload.id,
      name,
      role,
      desc,
      stationId,
      origin: 'emergent',
      parentAgentId,
      capabilities: normalized.capabilities,
      status: 'active',
      createdAt: ts,
      updatedAt: ts
    }
    const saved = commit({ ...state, revision: state.revision + 1, agents: [...state.agents, created] })
    if (!saved.ok) return saved
    return {
      ok: true,
      status: 200,
      agent: structuredClone(created),
      snapshot: snapshot()
    }
  }

  function retireAgent(payload) {
    if (storageError) return { ok: false, status: 409, error: storageError }
    if (!hasOnlyKeys(payload, RETIRE_KEYS) || typeof payload.agentId !== 'string' || !payload.agentId) {
      return { ok: false, status: 400, error: '无效的成员退休参数。' }
    }
    const idx = state.agents.findIndex(a => a.id === payload.agentId)
    if (idx === -1) return { ok: false, status: 404, error: '未找到指定成员。' }
    const target = state.agents[idx]
    if (target.origin !== 'emergent') {
      return { ok: false, status: 403, error: '内置种子成员不可移除。' }
    }
    if (target.status === 'retired') {
      return { ok: false, status: 409, error: '该成员已退休。' }
    }

    const removedTaskExecutors = extractTaskExecutors(target.capabilities)
    const updated = { ...target, capabilities: [], status: 'retired', updatedAt: now() }
    const nextAgents = state.agents.slice()
    nextAgents[idx] = updated
    const saved = commit({ ...state, revision: state.revision + 1, agents: nextAgents })
    if (!saved.ok) return saved
    return {
      ok: true,
      status: 200,
      agent: structuredClone(updated),
      removedTaskExecutors,
      snapshot: snapshot()
    }
  }

  return {
    snapshot,
    getAgent,
    hasCapability,
    listTaskBindings,
    setAgentCapabilities,
    registerAgent,
    retireAgent
  }
}
