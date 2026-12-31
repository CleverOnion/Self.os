import { indexWorld, isProtectedRoomId } from './world.js'
import {
  DEFAULT_ROOM_WIDTH,
  DEFAULT_ROOM_DEPTH,
  WORLD_BOUNDS,
  validateWorldLayout,
  computeBridgeAnchor
} from './world-geometry.js'
import {
  getAssetSpec,
  isCatalogAsset,
  validateCatalogObject,
  validateRoomObjects
} from './asset-catalog.js'

export const MAX_CUSTOM_ROOMS = 6
export const MAX_ROOM_OBJECTS = 12
export const MAX_HISTORY = 50

const PROTECTED_AGENT_IDS = new Set([
  'agent-core',
  'agent-yaya',
  'agent-pudding',
  'agent-grape',
  'agent-orange',
  'agent-whale',
  'agent-spark'
])
const VALID_AVATAR_ACCESSORIES = new Set(['halo', 'antenna', 'ears', 'none'])

const PRESET_ROOM_SLOTS = [
  { x: 0, z: -7.8 },
  { x: 0, z: 7.8 },
  { x: -10.5, z: 0 },
  { x: 10.5, z: 0 },
  { x: -10.5, z: -7.8 },
  { x: 10.5, z: -7.8 },
  { x: -10.5, z: 7.8 },
  { x: 10.5, z: 7.8 },
  { x: 0, z: -11.2 },
  { x: 0, z: 11.2 },
  { x: -12.5, z: -4.2 },
  { x: 12.5, z: -4.2 },
  { x: -12.5, z: 4.2 },
  { x: 12.5, z: 4.2 }
]

const FLOOR_MARGIN = 0.15
const WALL_MARGIN = 0.2
const WALL_Z_DEFAULT_OFFSET = 0.27
const FLOOR_SCAN_STEP = 0.35
const WALL_SCAN_STEP = 0.15
const WALL_PREFERRED_GAP = 0.1
const FRONT_DOOR_HALF_WIDTH = 0.9
const FRONT_DOOR_DEPTH = 1.1
const EPS = 1e-9

const ID_PATTERN = /^[a-z][a-z0-9-]*$/
const OPTIONAL_OBJECT_KEYS = [
  'label',
  'description',
  'yaw',
  'width',
  'depth',
  'height',
  'scale',
  'screen',
  'art',
  'color',
  'accent',
  'binding'
]

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function round4(value) {
  return Math.round(value * 10000) / 10000
}

function collectIds(world) {
  const ids = new Set()
  for (const key of ['rooms', 'stations', 'agents', 'objects', 'bridges']) {
    for (const record of world[key]) {
      if (record && typeof record.id === 'string') ids.add(record.id)
    }
  }
  return ids
}

function allocateUniqueId(ids, prefix) {
  for (let n = 1; ; n++) {
    const candidate = prefix + n
    if (!ids.has(candidate)) return candidate
  }
}

function allocateRoomName(world) {
  const names = new Set(world.rooms.map(r => r.name))
  for (let n = 1; ; n++) {
    const candidate = '工坊 ' + n
    if (!names.has(candidate)) return candidate
  }
}

function buildRangeSamples(maxAbs, step) {
  if (maxAbs < -EPS) return []
  if (maxAbs <= EPS) return [0]
  const samples = []
  for (let v = -maxAbs; v <= maxAbs + EPS; v += step) {
    const clamped = Math.max(-maxAbs, Math.min(maxAbs, v))
    const rounded = round4(clamped)
    const value = Math.abs(rounded) <= maxAbs + EPS ? rounded : clamped
    if (samples.length === 0 || Math.abs(value - samples[samples.length - 1]) > 1e-5) {
      samples.push(value)
    }
  }
  const end = Math.abs(round4(maxAbs)) <= maxAbs + EPS ? round4(maxAbs) : maxAbs
  if (samples.length === 0 || Math.abs(end - samples[samples.length - 1]) > 1e-5) {
    samples.push(end)
  }
  return samples
}

function projectedHalfExtents(width, depth, yaw) {
  const halfW = width / 2
  const halfD = depth / 2
  const c = Math.abs(Math.cos(yaw))
  const s = Math.abs(Math.sin(yaw))
  return {
    halfW: halfW * c + halfD * s,
    halfD: halfW * s + halfD * c
  }
}

function extractLayoutOptions(options) {
  const layoutOpts = {}
  if (options.bounds !== undefined) layoutOpts.bounds = options.bounds
  if (options.clearance !== undefined) layoutOpts.clearance = options.clearance
  return layoutOpts
}

function enrichStations(world, index, roomId) {
  return world.stations
    .filter(station => station.roomId === roomId)
    .map(station => {
      const desk = index.desks.get(station.id)
      return desk ? { ...station, deskWidth: desk.width } : { ...station }
    })
}

function buildBridgeRecord(room, hub, existingIds) {
  const anchor = computeBridgeAnchor(room, hub)
  const preferredId = 'bridge-' + room.id
  const bridgeId = existingIds.has(preferredId)
    ? allocateUniqueId(existingIds, 'bridge-')
    : preferredId
  return {
    id: bridgeId,
    fromId: room.id,
    toId: hub.id,
    gate: { x: anchor.gate.x, z: anchor.gate.z },
    approach: { x: anchor.approach.x, z: anchor.approach.z }
  }
}

function toSerializableObject(spec, validated) {
  const result = {
    id: validated.id,
    kind: validated.kind,
    roomId: validated.roomId,
    x: validated.x,
    y: validated.y,
    z: validated.z
  }
  for (const key of OPTIONAL_OBJECT_KEYS) {
    if (spec[key] !== undefined && validated[key] !== undefined) {
      result[key] = validated[key]
    }
  }
  return result
}

function isEmergentRoom(room) {
  return room?.emergent === true || (typeof room?.ownerAgentId === 'string' && room.ownerAgentId.length > 0)
}

function countCustomEntities(world) {
  let customRoomCount = 0
  let customObjectCount = 0
  for (const room of world.rooms) {
    if (!isProtectedRoomId(room.id, world) && !isEmergentRoom(room)) customRoomCount++
  }
  for (const item of world.objects) {
    if (isCatalogAsset(item.kind)) customObjectCount++
  }
  return { customRoomCount, customObjectCount }
}

function redistributeSeats(agents) {
  const count = agents.length
  if (count === 0) return
  for (let i = 0; i < count; i++) {
    const raw = -Math.PI / 2 + (Math.PI * 2 * i) / count
    agents[i].seat = round4(Math.atan2(Math.sin(raw), Math.cos(raw)))
    agents[i].delay = round4(Math.min(0.54, i * 0.08))
  }
}

export function addEmergentAgent(world, params = {}, options = {}) {
  const fail = (reason, message) => ({
    ok: false,
    reason,
    error: message,
    message,
    world: structuredClone(world)
  })
  if (!isPlainObject(params)) return fail('invalid-agent', '成员参数不合法')
  if (!isPlainObject(options)) return fail('invalid-options', '构建选项不合法')

  const currentIndex = indexWorld(world)
  const layoutOpts = extractLayoutOptions(options)
  const ids = collectIds(world)

  const id = params.id
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    return fail('invalid-agent', '成员标识格式无效')
  }
  if (ids.has(id)) {
    return fail('duplicate-id', '成员标识已存在')
  }

  const name = typeof params.name === 'string' ? params.name.trim() : ''
  if (name.length < 1 || name.length > 40) {
    return fail('invalid-agent', '成员名称长度需在 1 到 40 字之间')
  }

  const role = typeof params.role === 'string' && params.role.trim().length > 0
    ? params.role.trim()
    : '专业成员'
  const desc = typeof params.desc === 'string' && params.desc.trim().length > 0
    ? params.desc.trim()
    : '按需涌现的协作伙伴，负责专项任务与线索处理。'
  const task = typeof params.task === 'string' && params.task.trim().length > 0
    ? params.task.trim()
    : '正在工位待命'
  const color = Number.isFinite(params.color) ? params.color : 0x5c85b5
  const accessory = VALID_AVATAR_ACCESSORIES.has(params.accessory) ? params.accessory : 'antenna'
  const createWorkshop = params.createWorkshop !== false
  const slug = id.startsWith('agent-') ? id.slice('agent-'.length) : id

  const next = structuredClone(world)
  const nextIds = collectIds(next)
  nextIds.add(id)

  let workshop = null
  let bridge = null
  let fallbackUsed = false
  let targetRoomId = null
  const wsInput = isPlainObject(params.workshop) ? params.workshop : null

  if (createWorkshop) {
    const roomId = wsInput && typeof wsInput.roomId === 'string' && ID_PATTERN.test(wsInput.roomId) && !nextIds.has(wsInput.roomId)
      ? wsInput.roomId
      : (nextIds.has('room-' + slug) ? allocateUniqueId(nextIds, 'room-em-') : 'room-' + slug)
    nextIds.add(roomId)

    const roomName = (typeof params.workshopName === 'string' && params.workshopName.trim().length > 0)
      ? params.workshopName.trim()
      : (wsInput && typeof wsInput.name === 'string' && wsInput.name.trim().length > 0
        ? wsInput.name.trim()
        : name + '工坊')

    const width = Number.isFinite(wsInput?.width) ? wsInput.width : 4.4
    const depth = Number.isFinite(wsInput?.depth) ? wsInput.depth : 3.2
    const yaw = Number.isFinite(wsInput?.yaw) ? wsInput.yaw : 0
    const wallSide = wsInput?.wallSide === 'left' || wsInput?.wallSide === 'right' ? wsInput.wallSide : 'right'
    const wall = Number.isFinite(wsInput?.wall) ? wsInput.wall : 0xdde5ef
    const accent = Number.isFinite(wsInput?.accent) ? wsInput.accent : color

    const hasExactCoords = wsInput && Number.isFinite(wsInput.x) && Number.isFinite(wsInput.z)
    let pos = null
    if (hasExactCoords) {
      const candidateRoom = {
        id: roomId,
        theme: 'workshop',
        name: roomName,
        x: wsInput.x,
        z: wsInput.z,
        yaw,
        width,
        depth,
        wallSide,
        wall,
        accent,
        emergent: true,
        ownerAgentId: id
      }
      const candidateBridge = buildBridgeRecord(candidateRoom, currentIndex.hub, nextIds)
      const probe = structuredClone(next)
      probe.rooms.push(candidateRoom)
      probe.bridges.push(candidateBridge)
      try {
        indexWorld(probe)
        if (validateWorldLayout(probe, layoutOpts).valid) {
          pos = { x: wsInput.x, z: wsInput.z }
        }
      } catch {
        pos = null
      }
      if (!pos) fallbackUsed = true
    }

    if (!pos) {
      try {
        pos = findOpenRoomSlot(next, { width, depth, yaw, wallSide, theme: 'workshop' }, layoutOpts)
      } catch {
        return fail('invalid-workshop', '工坊参数不合法')
      }
      if (!pos) {
        return fail('no-space', '空间已满，无法新建工坊')
      }
    }

    workshop = {
      id: roomId,
      theme: 'workshop',
      name: roomName,
      x: pos.x,
      z: pos.z,
      yaw,
      width,
      depth,
      wallSide,
      wall,
      accent,
      emergent: true,
      ownerAgentId: id
    }
    bridge = buildBridgeRecord(workshop, currentIndex.hub, nextIds)
    nextIds.add(bridge.id)
    next.rooms.push(workshop)
    next.bridges.push(bridge)
    targetRoomId = workshop.id
  } else {
    targetRoomId = params.roomId
    if (typeof targetRoomId !== 'string' || !currentIndex.rooms.has(targetRoomId) || targetRoomId === currentIndex.hub.id) {
      return fail('invalid-room', '目标工坊不存在或不可分配')
    }
  }

  const stationId = wsInput && typeof wsInput.stationId === 'string' && ID_PATTERN.test(wsInput.stationId) && !nextIds.has(wsInput.stationId)
    ? wsInput.stationId
    : (nextIds.has('station-' + slug) ? allocateUniqueId(nextIds, 'station-em-') : 'station-' + slug)
  nextIds.add(stationId)

  const deskId = wsInput && typeof wsInput.deskId === 'string' && ID_PATTERN.test(wsInput.deskId) && !nextIds.has(wsInput.deskId)
    ? wsInput.deskId
    : (nextIds.has('desk-' + slug) ? allocateUniqueId(nextIds, 'desk-em-') : 'desk-' + slug)
  nextIds.add(deskId)

  const station = {
    id: stationId,
    roomId: targetRoomId,
    x: 0,
    z: -0.74,
    standX: 0,
    standZ: 1.06,
    yaw: 0
  }
  const desk = {
    id: deskId,
    kind: 'desk',
    stationId,
    width: 2.2,
    screen: 4,
    accent: color
  }
  const agent = {
    id,
    stationId,
    name,
    role,
    origin: 'emergent',
    avatar: { accessory },
    color,
    seat: -Math.PI / 2,
    delay: 0,
    task,
    desc
  }

  next.stations.push(station)
  next.objects.push(desk)
  next.agents.push(agent)
  redistributeSeats(next.agents)

  try {
    indexWorld(next)
  } catch (err) {
    return fail('invalid-world', err?.message || '涌现成员校验失败')
  }
  const layoutCheck = validateWorldLayout(next, layoutOpts)
  if (!layoutCheck.valid) {
    return fail('invalid-placement', '工坊位置越界或与其他房间重叠')
  }

  return {
    ok: true,
    world: next,
    agent: structuredClone(agent),
    workshop: workshop ? structuredClone(workshop) : null,
    bridge: bridge ? structuredClone(bridge) : null,
    station: structuredClone(station),
    desk: structuredClone(desk),
    fallbackUsed
  }
}

export function removeEmergentAgent(world, agentId) {
  const fail = (reason, message) => ({
    ok: false,
    reason,
    error: message,
    message,
    world: structuredClone(world)
  })
  if (typeof agentId !== 'string' || agentId.length === 0) {
    return fail('not-found', '未找到指定成员')
  }
  const agent = world.agents.find(a => a.id === agentId)
  if (!agent) {
    return fail('not-found', '未找到指定成员')
  }
  if (PROTECTED_AGENT_IDS.has(agentId) || agent.origin === 'core' || agent.origin === 'seed') {
    return fail('protected', '内置核心或种子成员受保护，无法移除')
  }

  const next = structuredClone(world)
  const station = next.stations.find(s => s.id === agent.stationId)
  const roomId = station?.roomId ?? null

  next.agents = next.agents.filter(a => a.id !== agentId)
  const removedStationId = station?.id ?? null
  let removedDeskId = null
  if (removedStationId) {
    next.stations = next.stations.filter(s => s.id !== removedStationId)
    const desk = next.objects.find(o => o.kind === 'desk' && o.stationId === removedStationId)
    removedDeskId = desk?.id ?? null
    next.objects = next.objects.filter(o => !(o.kind === 'desk' && o.stationId === removedStationId))
  }

  let removedRoomId = null
  let removedBridgeId = null
  if (roomId) {
    const room = next.rooms.find(r => r.id === roomId)
    const isEmergentOwnerRoom = room && !isProtectedRoomId(room.id, next)
      && (room.emergent === true || room.ownerAgentId === agentId)
    if (isEmergentOwnerRoom) {
      const hasOtherStations = next.stations.some(s => s.roomId === roomId)
      const hasCustomObjects = next.objects.some(o => o.roomId === roomId && isCatalogAsset(o.kind))
      if (!hasOtherStations && !hasCustomObjects) {
        removedRoomId = roomId
        const bridge = next.bridges.find(b => b.fromId === roomId)
        removedBridgeId = bridge?.id ?? null
        next.rooms = next.rooms.filter(r => r.id !== roomId)
        next.bridges = next.bridges.filter(b => b.fromId !== roomId)
      }
    }
  }

  redistributeSeats(next.agents)
  indexWorld(next)

  return {
    ok: true,
    world: next,
    removedAgentId: agentId,
    removedStationId,
    removedDeskId,
    removedRoomId,
    removedBridgeId
  }
}

function validateNonNegativeInt(value, name) {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error('Invalid builder option: ' + name)
  }
  return value
}

export function findOpenRoomSlot(world, roomSpec = {}, options = {}) {
  const index = indexWorld(world)
  if (!isPlainObject(roomSpec)) throw new Error('Invalid roomSpec: must be a plain object')
  if (!isPlainObject(options)) throw new Error('Invalid options: must be a plain object')

  const width = roomSpec.width ?? 4.4
  const depth = roomSpec.depth ?? 3.2
  const yaw = roomSpec.yaw ?? 0
  const wallSide = roomSpec.wallSide ?? 'right'
  const theme = roomSpec.theme ?? 'workshop'
  const bounds = options.bounds ?? WORLD_BOUNDS
  const step = options.step ?? 1.0
  if (!Number.isFinite(step) || step <= 0) throw new Error('Invalid options: step')

  const layoutOpts = extractLayoutOptions(options)
  const ids = collectIds(world)
  const tempId = allocateUniqueId(ids, 'room-slot-')
  ids.add(tempId)

  const candidateRoom = {
    id: tempId,
    theme,
    name: tempId,
    x: 0,
    z: 0,
    yaw,
    width,
    depth,
    wallSide
  }
  const candidateBridge = buildBridgeRecord(candidateRoom, index.hub, ids)
  const candidateWorld = {
    ...world,
    rooms: [...world.rooms, candidateRoom],
    bridges: [...world.bridges, candidateBridge]
  }

  // Validate roomSpec parameters and options eagerly before scanning positions.
  validateWorldLayout(candidateWorld, layoutOpts)

  const tryPoint = (x, z) => {
    candidateRoom.x = x
    candidateRoom.z = z
    const check = validateWorldLayout(candidateWorld, layoutOpts)
    return check.valid ? { x, z } : null
  }

  for (const preset of PRESET_ROOM_SLOTS) {
    const found = tryPoint(preset.x, preset.z)
    if (found) return found
  }

  const zs = buildRangeSamples(bounds.maxZ, step)
  const xs = buildRangeSamples(bounds.maxX, step)
  for (const z of zs) {
    for (const x of xs) {
      const found = tryPoint(x, z)
      if (found) return found
    }
  }

  return null
}

export function findOpenObjectSlot(room, existingObjects = [], stations = [], kind, overrides = {}) {
  if (!isPlainObject(room) || room.theme === 'meeting') {
    throw new Error('Invalid asset: room must be a non-meeting room object')
  }
  if (!Array.isArray(existingObjects)) throw new Error('Invalid existingObjects: must be an array')
  if (!Array.isArray(stations)) throw new Error('Invalid stations: must be an array')
  if (!isPlainObject(overrides)) throw new Error('Invalid overrides: must be a plain object')

  const spec = getAssetSpec(kind)
  if (!spec) throw new Error('Invalid asset: unknown asset kind')

  const roomW = room.width === undefined ? DEFAULT_ROOM_WIDTH : room.width
  const roomD = room.depth === undefined ? DEFAULT_ROOM_DEPTH : room.depth
  if (!Number.isFinite(roomW) || roomW <= 0) throw new Error('Invalid asset: room width')
  if (!Number.isFinite(roomD) || roomD <= 0) throw new Error('Invalid asset: room depth')

  const existingInRoom = existingObjects.filter(
    item =>
      isPlainObject(item)
      && isCatalogAsset(item.kind)
      && (item.roomId === undefined || room.id === undefined || item.roomId === room.id)
  )

  const usedIds = new Set(existingObjects.filter(o => o && typeof o.id === 'string').map(o => o.id))
  const tempId = allocateUniqueId(usedIds, 'obj-slot-')

  if (spec.mount === 'wall') {
    const width = overrides.width === undefined ? spec.defaultWidth : overrides.width
    const height = overrides.height === undefined ? (spec.defaultHeight ?? spec.height) : overrides.height
    const y = overrides.y === undefined ? spec.defaultY : overrides.y
    const z = overrides.z === undefined ? -(roomD / 2 - WALL_Z_DEFAULT_OFFSET) : overrides.z
    const probe = { ...overrides, id: tempId, kind, roomId: room.id, x: 0, y, z }
    const validatedProbe = validateCatalogObject(probe, room)
    const maxAbsX = roomW / 2 - WALL_MARGIN - width / 2
    if (maxAbsX < -EPS) return null

    const wallObjects = existingInRoom
      .map(item => validateCatalogObject(item, room))
      .filter(item => item.mount === 'wall')

    const xs = buildRangeSamples(maxAbsX, WALL_SCAN_STEP)
    const overlapsAny = (x, gap) => {
      for (const other of wallObjects) {
        const yGap = Math.abs(validatedProbe.y - other.y) - (height + other.height) / 2
        if (yGap >= -EPS) continue
        const xGap = Math.abs(x - other.x) - (width + other.width) / 2
        if (xGap < gap - 1e-6) return true
      }
      return false
    }

    for (const gap of [WALL_PREFERRED_GAP, 0]) {
      for (const x of xs) {
        if (overlapsAny(x, gap)) continue
        try {
          const validated = validateCatalogObject(
            { ...overrides, id: tempId, kind, roomId: room.id, x, y, z },
            room
          )
          return { x: validated.x, y: validated.y, z: validated.z }
        } catch {
          // Skip invalid rounded boundary candidate.
        }
      }
    }
    return null
  }

  const width = overrides.width === undefined ? spec.defaultWidth : overrides.width
  const depth = overrides.depth === undefined ? spec.defaultDepth : overrides.depth
  const scale = overrides.scale === undefined ? (spec.defaultScale ?? 1) : overrides.scale
  const yaw = overrides.yaw === undefined ? 0 : overrides.yaw
  const footW = spec.kind === 'plant' ? spec.defaultWidth * scale : width
  const footD = spec.kind === 'plant' ? spec.defaultDepth * scale : depth
  const { halfW, halfD } = projectedHalfExtents(footW, footD, yaw)
  const maxAbsX = roomW / 2 - FLOOR_MARGIN - halfW
  const maxAbsZ = roomD / 2 - FLOOR_MARGIN - halfD
  if (maxAbsX < -EPS || maxAbsZ < -EPS) return null

  const xs = buildRangeSamples(maxAbsX, FLOOR_SCAN_STEP)
  const zs = buildRangeSamples(maxAbsZ, FLOOR_SCAN_STEP)
  const primary = []
  const fallback = []
  for (const z of zs) {
    for (const x of xs) {
      if (Math.abs(x) < FRONT_DOOR_HALF_WIDTH && z > roomD / 2 - FRONT_DOOR_DEPTH) {
        fallback.push({ x, z })
      } else {
        primary.push({ x, z })
      }
    }
  }

  const testList = [...primary, ...fallback]
  for (const point of testList) {
    const candidate = { ...overrides, id: tempId, kind, roomId: room.id, x: point.x, y: 0, z: point.z }
    let validated
    try {
      validated = validateCatalogObject(candidate, room)
    } catch {
      continue
    }
    const check = validateRoomObjects(room, [...existingInRoom, candidate], stations)
    if (check.valid) {
      return { x: validated.x, y: 0, z: validated.z }
    }
  }
  return null
}

export function createBuildSession(initialWorld, options = {}) {
  indexWorld(initialWorld)
  if (!isPlainObject(options)) throw new Error('Invalid builder options')

  const maxCustomRooms = validateNonNegativeInt(
    options.maxCustomRooms ?? MAX_CUSTOM_ROOMS,
    'maxCustomRooms'
  )
  const maxRoomObjects = validateNonNegativeInt(
    options.maxRoomObjects ?? MAX_ROOM_OBJECTS,
    'maxRoomObjects'
  )
  const maxHistory = validateNonNegativeInt(
    options.maxHistory ?? MAX_HISTORY,
    'maxHistory'
  )
  const layoutOpts = extractLayoutOptions(options)

  let current = structuredClone(initialWorld)
  let undoStack = []
  let redoStack = []

  function pushHistory(prevWorld) {
    if (maxHistory > 0) {
      undoStack.push(structuredClone(prevWorld))
      if (undoStack.length > maxHistory) {
        undoStack.splice(0, undoStack.length - maxHistory)
      }
    }
    redoStack = []
  }

  function getState() {
    const { customRoomCount, customObjectCount } = countCustomEntities(current)
    return {
      world: structuredClone(current),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      undoCount: undoStack.length,
      redoCount: redoStack.length,
      customRoomCount,
      customObjectCount
    }
  }

  function syncWorld(externalWorld) {
    indexWorld(externalWorld)
    const layoutCheck = validateWorldLayout(externalWorld, layoutOpts)
    if (!layoutCheck.valid) {
      throw new Error('Invalid world layout: ' + JSON.stringify(layoutCheck.conflicts))
    }
    current = structuredClone(externalWorld)
    return getState()
  }

  function addRoom(spec = {}) {
    if (!isPlainObject(spec)) {
      return { ok: false, reason: 'invalid-room', message: '房间参数不合法' }
    }
    const { customRoomCount } = countCustomEntities(current)
    if (customRoomCount >= maxCustomRooms) {
      return {
        ok: false,
        reason: 'limit-reached',
        message: '自定义房间数量已达上限（' + maxCustomRooms + ' 间）'
      }
    }

    const theme = spec.theme ?? 'workshop'
    if (theme === 'meeting') {
      return { ok: false, reason: 'invalid-room', message: '不能新增会议室' }
    }

    const ids = collectIds(current)
    let id
    if (spec.id !== undefined) {
      if (typeof spec.id !== 'string' || !ID_PATTERN.test(spec.id) || ids.has(spec.id)) {
        return { ok: false, reason: 'invalid-room', message: '房间标识无效或已存在' }
      }
      id = spec.id
    } else {
      id = allocateUniqueId(ids, 'room-custom-')
    }

    let name
    if (spec.name !== undefined) {
      if (typeof spec.name !== 'string') {
        return { ok: false, reason: 'invalid-room', message: '房间名称必须是文字' }
      }
      const trimmed = spec.name.trim()
      if (trimmed.length < 1 || trimmed.length > 40) {
        return { ok: false, reason: 'invalid-room', message: '房间名称长度需在 1 到 40 字之间' }
      }
      name = trimmed
    } else {
      name = allocateRoomName(current)
    }

    const width = spec.width ?? 4.4
    const depth = spec.depth ?? 3.2
    const yaw = spec.yaw ?? 0
    const wallSide = spec.wallSide ?? 'right'
    const wall = spec.wall ?? 0xdde5ef
    const accent = spec.accent ?? 0x5c85b5

    let pos
    const hasCoords = spec.x !== undefined || spec.z !== undefined
    if (hasCoords) {
      if (!Number.isFinite(spec.x) || !Number.isFinite(spec.z)) {
        return { ok: false, reason: 'invalid-placement', message: '房间坐标不合法' }
      }
      pos = { x: spec.x, z: spec.z }
    } else {
      try {
        pos = findOpenRoomSlot(current, { width, depth, yaw, wallSide, theme }, layoutOpts)
      } catch {
        return { ok: false, reason: 'invalid-room', message: '房间参数不合法' }
      }
      if (!pos) {
        return {
          ok: false,
          reason: 'no-space',
          message: '空间已满，请先调整房间布局留出空位'
        }
      }
    }

    const room = { id, theme, name, x: pos.x, z: pos.z, yaw, width, depth, wallSide, wall, accent }
    const currentIndex = indexWorld(current)
    ids.add(id)
    let bridge
    try {
      bridge = buildBridgeRecord(room, currentIndex.hub, ids)
    } catch {
      return { ok: false, reason: 'invalid-room', message: '房间参数不合法，无法生成连桥' }
    }

    const next = structuredClone(current)
    next.rooms.push(structuredClone(room))
    next.bridges.push(structuredClone(bridge))

    try {
      indexWorld(next)
    } catch {
      return { ok: false, reason: 'invalid-room', message: '房间参数不合法，无法添加' }
    }
    const layoutCheck = validateWorldLayout(next, layoutOpts)
    if (!layoutCheck.valid) {
      return { ok: false, reason: 'invalid-placement', message: '该位置越界或与其他房间重叠' }
    }

    pushHistory(current)
    current = next
    return {
      ok: true,
      world: structuredClone(current),
      room: structuredClone(room),
      bridge: structuredClone(bridge),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0
    }
  }

  function removeRoom(roomId) {
    if (typeof roomId === 'string' && isProtectedRoomId(roomId, current)) {
      return { ok: false, reason: 'protected', message: '内置核心房间受保护，无法删除' }
    }
    if (typeof roomId !== 'string' || !current.rooms.some(r => r.id === roomId)) {
      return { ok: false, reason: 'not-found', message: '未找到指定房间' }
    }

    const next = structuredClone(current)
    const removedObjectIds = next.objects
      .filter(obj => obj.roomId === roomId)
      .map(obj => obj.id)

    next.rooms = next.rooms.filter(r => r.id !== roomId)
    next.bridges = next.bridges.filter(b => b.fromId !== roomId)
    next.objects = next.objects.filter(obj => obj.roomId !== roomId)

    try {
      indexWorld(next)
    } catch {
      return { ok: false, reason: 'protected', message: '该房间仍有关联内容，无法删除' }
    }

    pushHistory(current)
    current = next
    return {
      ok: true,
      world: structuredClone(current),
      removedRoomId: roomId,
      removedObjectIds,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0
    }
  }

  function addObject(spec) {
    if (!isPlainObject(spec)) {
      return { ok: false, reason: 'invalid-asset', message: '物件参数不合法' }
    }
    const currentIndex = indexWorld(current)
    if (
      typeof spec.roomId !== 'string'
      || !currentIndex.rooms.has(spec.roomId)
      || spec.roomId === currentIndex.hub.id
    ) {
      return { ok: false, reason: 'invalid-room', message: '无法向该房间放置物件' }
    }
    const assetSpec = getAssetSpec(spec.kind)
    if (!assetSpec) {
      return { ok: false, reason: 'invalid-asset', message: '未知的物件类型' }
    }

    const room = currentIndex.rooms.get(spec.roomId)
    const existingRoomObjects = currentIndex.roomObjects.get(spec.roomId)
    if (existingRoomObjects.length >= maxRoomObjects) {
      return {
        ok: false,
        reason: 'limit-reached',
        message: '该房间物件数量已达上限（' + maxRoomObjects + ' 件）'
      }
    }

    const ids = collectIds(current)
    let id
    if (spec.id !== undefined) {
      if (typeof spec.id !== 'string' || !ID_PATTERN.test(spec.id) || ids.has(spec.id)) {
        return { ok: false, reason: 'invalid-asset', message: '物件标识无效或已存在' }
      }
      id = spec.id
    } else {
      id = allocateUniqueId(ids, 'obj-custom-')
    }

    const stations = enrichStations(current, currentIndex, spec.roomId)
    const overrides = {}
    for (const key of OPTIONAL_OBJECT_KEYS) {
      if (spec[key] !== undefined) overrides[key] = spec[key]
    }
    if (assetSpec.mount === 'wall') {
      if (spec.y !== undefined) overrides.y = spec.y
      if (spec.z !== undefined) overrides.z = spec.z
    }

    const hasExplicitCoords = assetSpec.mount === 'wall'
      ? spec.x !== undefined
      : (spec.x !== undefined || spec.z !== undefined)

    let candidate
    if (hasExplicitCoords) {
      candidate = { ...overrides, id, kind: spec.kind, roomId: spec.roomId, x: spec.x }
      if (spec.y !== undefined) candidate.y = spec.y
      if (spec.z !== undefined) candidate.z = spec.z
    } else {
      let slot
      try {
        slot = findOpenObjectSlot(room, existingRoomObjects, stations, spec.kind, overrides)
      } catch {
        return { ok: false, reason: 'invalid-placement', message: '物件参数不合法' }
      }
      if (!slot) {
        return { ok: false, reason: 'no-space', message: '该房间空间已满，无法放置更多物件' }
      }
      candidate = { ...overrides, id, kind: spec.kind, roomId: spec.roomId, ...slot }
    }

    let validated
    try {
      validated = validateCatalogObject(candidate, room)
    } catch {
      return { ok: false, reason: 'invalid-placement', message: '物件位置越界或参数不合法' }
    }

    const objCheck = validateRoomObjects(room, [...existingRoomObjects, candidate], stations)
    if (!objCheck.valid) {
      return { ok: false, reason: 'invalid-placement', message: '物件位置与已有物品或工位桌重叠' }
    }

    const stored = toSerializableObject(spec, validated)
    const next = structuredClone(current)
    next.objects.push(stored)
    try {
      indexWorld(next)
    } catch {
      return { ok: false, reason: 'invalid-placement', message: '物件校验失败，无法添加' }
    }

    pushHistory(current)
    current = next
    return {
      ok: true,
      world: structuredClone(current),
      object: structuredClone(stored),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0
    }
  }

  function removeObject(objectId) {
    if (typeof objectId !== 'string') {
      return { ok: false, reason: 'not-found', message: '未找到指定物件' }
    }
    const target = current.objects.find(obj => obj.id === objectId)
    if (!target) {
      return { ok: false, reason: 'not-found', message: '未找到指定物件' }
    }
    if (!isCatalogAsset(target.kind)) {
      return { ok: false, reason: 'protected', message: '内置核心物件受保护，无法删除' }
    }

    const next = structuredClone(current)
    next.objects = next.objects.filter(obj => obj.id !== objectId)
    indexWorld(next)

    pushHistory(current)
    current = next
    return {
      ok: true,
      world: structuredClone(current),
      removedObjectId: objectId,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0
    }
  }

  function undo() {
    if (undoStack.length === 0) {
      return { ok: false, reason: 'empty', canUndo: false, canRedo: redoStack.length > 0 }
    }
    if (maxHistory > 0) {
      redoStack.push(structuredClone(current))
      if (redoStack.length > maxHistory) {
        redoStack.splice(0, redoStack.length - maxHistory)
      }
    }
    current = undoStack.pop()
    return {
      ok: true,
      world: structuredClone(current),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0
    }
  }

  function redo() {
    if (redoStack.length === 0) {
      return { ok: false, reason: 'empty', canUndo: undoStack.length > 0, canRedo: false }
    }
    undoStack.push(structuredClone(current))
    current = redoStack.pop()
    return {
      ok: true,
      world: structuredClone(current),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0
    }
  }

  function addEmergentAgentInSession(params = {}) {
    const result = addEmergentAgent(current, params, layoutOpts)
    if (!result.ok) {
      return {
        ...result,
        canUndo: undoStack.length > 0,
        canRedo: redoStack.length > 0
      }
    }
    pushHistory(current)
    current = result.world
    return {
      ...result,
      world: structuredClone(current),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0
    }
  }

  function removeEmergentAgentInSession(agentId) {
    const result = removeEmergentAgent(current, agentId)
    if (!result.ok) {
      return {
        ...result,
        canUndo: undoStack.length > 0,
        canRedo: redoStack.length > 0
      }
    }
    pushHistory(current)
    current = result.world
    return {
      ...result,
      world: structuredClone(current),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0
    }
  }

  return {
    getState,
    syncWorld,
    addRoom,
    removeRoom,
    addObject,
    removeObject,
    addEmergentAgent: addEmergentAgentInSession,
    removeEmergentAgent: removeEmergentAgentInSession,
    undo,
    redo
  }
}
