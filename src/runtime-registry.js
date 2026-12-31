import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createMinimalWorld, createWorld } from './world.js'
import {
  CAPABILITY_CATALOG,
  CORE_CAPABILITIES,
  SEED_CAPABILITIES,
  isCapabilitySubset,
  isValidId,
  listCapabilities,
  normalizeCapabilities,
  parseTaskCapability
} from './capability-registry.js'

const VERSION = 1
const SET_CAPS_KEYS = new Set(['agentId', 'capabilities'])
const REGISTER_KEYS = new Set([
  'id', 'name', 'role', 'desc', 'stationId', 'capabilities', 'parentAgentId', 'avatar', 'workshop'
])
const RETIRE_KEYS = new Set(['agentId'])
const VALID_ORIGINS = new Set(['core', 'seed', 'emergent'])
const VALID_STATUSES = new Set(['active', 'retired'])
const VALID_ACCESSORIES = new Set(['halo', 'antenna', 'ears', 'none'])
const VALID_WALL_SIDES = new Set(['left', 'right'])
const AVATAR_KEYS = new Set(['color', 'accessory'])
const WORKSHOP_KEYS = new Set([
  'roomId', 'name', 'x', 'z', 'yaw', 'width', 'depth', 'wallSide', 'wall', 'accent', 'stationId', 'deskId'
])
const AGENT_RECORD_KEYS = new Set([
  'id', 'name', 'role', 'desc', 'stationId', 'origin',
  'parentAgentId', 'capabilities', 'status', 'createdAt', 'updatedAt',
  'avatar', 'workshop'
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

function validateAvatar(avatar) {
  if (avatar === undefined || avatar === null) return { ok: true, value: undefined }
  if (!hasOnlyKeys(avatar, AVATAR_KEYS)) return { ok: false, error: '无效的 avatar 配置。' }
  const out = {}
  if (avatar.color !== undefined) {
    if (!Number.isInteger(avatar.color) || avatar.color < 0 || avatar.color > 0xffffff) {
      return { ok: false, error: 'avatar.color 必须是 0 到 0xffffff 的整数。' }
    }
    out.color = avatar.color
  }
  if (avatar.accessory !== undefined) {
    if (typeof avatar.accessory !== 'string' || !VALID_ACCESSORIES.has(avatar.accessory)) {
      return { ok: false, error: 'avatar.accessory 取值无效。' }
    }
    out.accessory = avatar.accessory
  }
  return { ok: true, value: out }
}

function validateWorkshop(ws) {
  if (ws === undefined || ws === null) return { ok: true, value: undefined }
  if (!hasOnlyKeys(ws, WORKSHOP_KEYS)) return { ok: false, error: '无效的 workshop 配置。' }
  if (!isValidId(ws.roomId) || !isValidId(ws.stationId) || !isValidId(ws.deskId)) {
    return { ok: false, error: 'workshop 的 ID 格式无效。' }
  }
  if (typeof ws.name !== 'string' || !ws.name.trim() || ws.name.trim().length > 40) {
    return { ok: false, error: 'workshop.name 长度需在 1 到 40 字之间。' }
  }
  if (!Number.isFinite(ws.x) || Math.abs(ws.x) > 40 || !Number.isFinite(ws.z) || Math.abs(ws.z) > 40) {
    return { ok: false, error: 'workshop 坐标超出允许范围。' }
  }
  if (!Number.isFinite(ws.yaw) || Math.abs(ws.yaw) > Math.PI * 2) {
    return { ok: false, error: 'workshop.yaw 无效。' }
  }
  if (!Number.isFinite(ws.width) || ws.width < 2.4 || ws.width > 8) {
    return { ok: false, error: 'workshop.width 超出允许范围。' }
  }
  if (!Number.isFinite(ws.depth) || ws.depth < 2.2 || ws.depth > 6) {
    return { ok: false, error: 'workshop.depth 超出允许范围。' }
  }
  if (ws.wallSide !== undefined && !VALID_WALL_SIDES.has(ws.wallSide)) {
    return { ok: false, error: 'workshop.wallSide 无效。' }
  }
  if (!Number.isInteger(ws.wall) || ws.wall < 0 || ws.wall > 0xffffff) {
    return { ok: false, error: 'workshop.wall 无效。' }
  }
  if (!Number.isInteger(ws.accent) || ws.accent < 0 || ws.accent > 0xffffff) {
    return { ok: false, error: 'workshop.accent 无效。' }
  }
  const value = {
    roomId: ws.roomId,
    name: ws.name.trim(),
    x: ws.x,
    z: ws.z,
    yaw: ws.yaw,
    width: ws.width,
    depth: ws.depth,
    wall: ws.wall,
    accent: ws.accent,
    stationId: ws.stationId,
    deskId: ws.deskId
  }
  if (ws.wallSide !== undefined) value.wallSide = ws.wallSide
  return { ok: true, value }
}

function createSeedState(world, now, { includeCore = false, includeSkills = false } = {}) {
  const ts = now()
  const agents = []
  if (includeCore) {
    const coreWorld = createMinimalWorld()
    const coreAgent = coreWorld.agents[0]
    if (coreAgent) {
      agents.push({
        id: coreAgent.id,
        name: coreAgent.name,
        role: coreAgent.role,
        desc: coreAgent.desc ?? '',
        stationId: coreAgent.stationId ?? null,
        origin: 'core',
        parentAgentId: null,
        capabilities: includeSkills ? [...CORE_CAPABILITIES] : CAPABILITY_CATALOG.map(c => c.id),
        status: 'active',
        avatar: { color: coreAgent.color, accessory: coreAgent.avatar?.accessory ?? 'halo' },
        createdAt: ts,
        updatedAt: ts
      })
    }
  }
  for (const agent of world.agents) {
    agents.push({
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
    })
  }
  return {
    version: VERSION,
    revision: 0,
    agents
  }
}

function validateAgentRecord(record, seenIds, validStations, includeSkills) {
  if (!hasOnlyKeys(record, AGENT_RECORD_KEYS)) return false
  if (!isValidId(record.id) || seenIds.has(record.id)) return false
  if (typeof record.name !== 'string' || !record.name.trim() || record.name.trim().length > 40) return false
  if (typeof record.role !== 'string' || !record.role.trim() || record.role.trim().length > 40) return false
  if (typeof record.desc !== 'string' || record.desc.length > 200) return false
  if (!VALID_ORIGINS.has(record.origin)) return false
  if (record.stationId !== null) {
    if (typeof record.stationId !== 'string') return false
    if (record.origin === 'emergent') {
      if (!isValidId(record.stationId)) return false
    } else if (!validStations.has(record.stationId)) {
      return false
    }
  }
  if (record.parentAgentId !== null && typeof record.parentAgentId !== 'string') return false
  if (!VALID_STATUSES.has(record.status)) return false
  const caps = normalizeCapabilities(record.capabilities, { includeSkills })
  if (!caps.ok) return false
  if (record.status === 'retired' && record.capabilities.length > 0) return false
  if (record.avatar !== undefined && !validateAvatar(record.avatar).ok) return false
  if (record.workshop !== undefined && !validateWorkshop(record.workshop).ok) return false
  if (typeof record.createdAt !== 'string' || typeof record.updatedAt !== 'string') return false
  seenIds.add(record.id)
  return true
}

function restore(file, world, now, validStations, options) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return createSeedState(world, now, options)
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
    if (!validateAgentRecord(record, seenIds, validStations, options.includeSkills)) {
      throw Error('Invalid agent record')
    }
  }
  return state
}

export function createRuntimeRegistry({
  file,
  world = createWorld(),
  now = () => new Date().toISOString(),
  includeCore = false,
  includeSkills = false
}) {
  const validStations = new Set([
    ...world.stations.map(s => s.id),
    ...createMinimalWorld().stations.map(s => s.id)
  ])
  const seedOptions = { includeCore, includeSkills }
  let state
  let storageError = null

  try {
    state = restore(file, world, now, validStations, seedOptions)
  } catch {
    state = createSeedState(world, now, seedOptions)
    storageError = '运行时注册表读取或校验失败，已回退为初始种子配置并保护原文件。'
  }

  function snapshot() {
    return {
      version: VERSION,
      revision: state.revision,
      storageBlocked: storageError !== null,
      error: storageError,
      capabilities: listCapabilities({ includeSkills }),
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
    const normalized = normalizeCapabilities(payload.capabilities, { includeSkills })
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

    const normalized = normalizeCapabilities(payload.capabilities, { includeSkills })
    if (!normalized.ok) {
      return { ok: false, status: 400, error: normalized.error }
    }

    const avatarCheck = validateAvatar(payload.avatar)
    if (!avatarCheck.ok) return { ok: false, status: 400, error: avatarCheck.error }
    const workshopCheck = validateWorkshop(payload.workshop)
    if (!workshopCheck.ok) return { ok: false, status: 400, error: workshopCheck.error }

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
      if (typeof payload.stationId !== 'string' || !payload.stationId || !isValidId(payload.stationId)) {
        return { ok: false, status: 400, error: '工位 ID 无效。' }
      }
      const matchesWorkshop = workshopCheck.value?.stationId === payload.stationId
      if (!includeCore && !matchesWorkshop && !validStations.has(payload.stationId)) {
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
    if (avatarCheck.value !== undefined) created.avatar = avatarCheck.value
    if (workshopCheck.value !== undefined) created.workshop = workshopCheck.value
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
      return { ok: false, status: 403, error: '内置核心或种子成员不可移除。' }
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
