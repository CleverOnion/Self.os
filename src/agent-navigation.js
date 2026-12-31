import { indexWorld } from './world.js'
import { isCatalogAsset, validateCatalogObject } from './asset-catalog.js'
import {
  DEFAULT_ROOM_WIDTH,
  DEFAULT_ROOM_DEPTH,
  computeBridgeAnchor
} from './world-geometry.js'

export const AGENT_STATES = Object.freeze({
  WORKING: 'working',
  WALKING: 'walking',
  MEETING: 'meeting',
  INSPECTING: 'inspecting'
})

export const WALK_SPEED = 2.8
export const HUB_WALK_RADIUS = 2.12

const DEDUPE_EPS = 1e-4
const ANGLE_EPS = 1e-6
const MIN_DURATION = 0.25
const SEAT_RADIUS = 1.51
const ROOM_CENTER_Z = 0.72
const ROOM_SAFE_MARGIN = 0.55
const FLOOR_OBJECT_OFFSET_Z = 0.75
const WALL_OBJECT_OFFSET_Z = 1.05
const DISMISS_STAGGER_BASE = 0.56
const TURN_RATE = 12
const MAX_HUB_ARC_STEP = Math.PI / 10
const MIN_HUB_ARC_SEGMENTS = 3

function assertCheck(ok, message) {
  if (!ok) throw new Error('Invalid navigation: ' + message)
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function normalizeAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle))
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function cloneWorld(world) {
  assertCheck(isPlainObject(world), 'world')
  return structuredClone(world)
}

function clonePoint(p) {
  return { x: p.x, z: p.z }
}

function clonePath(path) {
  if (!path) return null
  return {
    agentId: path.agentId,
    destination: { ...path.destination },
    targetRoomId: path.targetRoomId,
    targetObjectId: path.targetObjectId,
    targetState: path.targetState,
    points: path.points.map(clonePoint),
    length: path.length,
    duration: path.duration,
    endYaw: path.endYaw
  }
}

export function roomLocalToWorld(room, lx, lz) {
  assertCheck(isPlainObject(room), 'room')
  assertCheck(
    Number.isFinite(room.x) && Number.isFinite(room.z) && Number.isFinite(room.yaw),
    'room pose'
  )
  assertCheck(Number.isFinite(lx) && Number.isFinite(lz), 'local coordinates')
  const c = Math.cos(room.yaw)
  const s = Math.sin(room.yaw)
  return {
    x: room.x + lx * c + lz * s,
    z: room.z - lx * s + lz * c
  }
}

function worldToRoomLocal(room, wx, wz) {
  const dx = wx - room.x
  const dz = wz - room.z
  const c = Math.cos(room.yaw)
  const s = Math.sin(room.yaw)
  return {
    x: dx * c - dz * s,
    z: dx * s + dz * c
  }
}

function roomDimensions(room) {
  const width = room.width !== undefined ? room.width : DEFAULT_ROOM_WIDTH
  const depth = room.depth !== undefined ? room.depth : DEFAULT_ROOM_DEPTH
  return { halfW: width / 2, halfD: depth / 2 }
}

function stationStandWorld(room, station) {
  return roomLocalToWorld(room, station.x + station.standX, station.z + station.standZ)
}

function hubRingPointAlong(hub, targetPoint) {
  const dx = targetPoint.x - hub.x
  const dz = targetPoint.z - hub.z
  const len = Math.hypot(dx, dz)
  const dirX = len > ANGLE_EPS ? dx / len : 0
  const dirZ = len > ANGLE_EPS ? dz / len : 1
  return {
    x: hub.x + dirX * HUB_WALK_RADIUS,
    z: hub.z + dirZ * HUB_WALK_RADIUS
  }
}

export function computeRoomEntryPoints(room, hub) {
  const anchor = computeBridgeAnchor(room, hub)
  const gate = clonePoint(anchor.worldGate)
  const approach = roomLocalToWorld(room, anchor.approach.x, anchor.approach.z)
  const hubEnd = clonePoint(anchor.hubEnd)
  const hubRing = hubRingPointAlong(hub, hubEnd)
  const center = roomLocalToWorld(room, 0, ROOM_CENTER_Z)
  return { gate, approach, hubEnd, hubRing, center }
}

function buildHubArcPoints(hub, fromPoint, toPoint) {
  const dx1 = fromPoint.x - hub.x
  const dz1 = fromPoint.z - hub.z
  const dx2 = toPoint.x - hub.x
  const dz2 = toPoint.z - hub.z
  const hasFrom = Math.hypot(dx1, dz1) > ANGLE_EPS
  const hasTo = Math.hypot(dx2, dz2) > ANGLE_EPS

  let startAngle = 0
  let endAngle = 0
  if (hasFrom && hasTo) {
    startAngle = Math.atan2(dx1, dz1)
    endAngle = Math.atan2(dx2, dz2)
  } else if (hasFrom) {
    startAngle = Math.atan2(dx1, dz1)
    endAngle = startAngle
  } else if (hasTo) {
    startAngle = Math.atan2(dx2, dz2)
    endAngle = startAngle
  }

  const delta = normalizeAngle(endAngle - startAngle)
  const segments = Math.max(MIN_HUB_ARC_SEGMENTS, Math.ceil(Math.abs(delta) / MAX_HUB_ARC_STEP))
  const points = []
  for (let i = 0; i <= segments; i++) {
    const angle = startAngle + (delta * i) / segments
    points.push({
      x: hub.x + Math.sin(angle) * HUB_WALK_RADIUS,
      z: hub.z + Math.cos(angle) * HUB_WALK_RADIUS
    })
  }
  return points
}

function dedupePoints(rawPoints) {
  const points = []
  for (const pt of rawPoints) {
    if (!pt) continue
    if (points.length === 0) {
      points.push(clonePoint(pt))
      continue
    }
    const last = points[points.length - 1]
    if (Math.hypot(pt.x - last.x, pt.z - last.z) >= DEDUPE_EPS) {
      points.push(clonePoint(pt))
    }
  }
  return points
}

function polylineLength(points) {
  let total = 0
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z)
  }
  return total
}

function samplePolyline(points, distance, fallbackYaw) {
  if (points.length === 0) {
    return { x: 0, z: 0, yaw: fallbackYaw }
  }
  if (points.length === 1) {
    return { x: points[0].x, z: points[0].z, yaw: fallbackYaw }
  }
  let remaining = Math.max(0, distance)
  let lastYaw = fallbackYaw
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]
    const next = points[i]
    const dx = next.x - prev.x
    const dz = next.z - prev.z
    const segLen = Math.hypot(dx, dz)
    if (segLen < ANGLE_EPS) continue
    lastYaw = Math.atan2(dx, dz)
    if (remaining <= segLen) {
      const t = remaining / segLen
      return {
        x: prev.x + dx * t,
        z: prev.z + dz * t,
        yaw: lastYaw
      }
    }
    remaining -= segLen
  }
  const end = points[points.length - 1]
  return { x: end.x, z: end.z, yaw: lastYaw }
}

function resolveObjectStop(index, objectId) {
  assertCheck(typeof objectId === 'string' && index.objects.has(objectId), 'unknown objectId ' + objectId)
  const raw = index.objects.get(objectId)
  assertCheck(isCatalogAsset(raw.kind), 'object is not a catalog asset ' + objectId)
  const room = index.rooms.get(raw.roomId)
  assertCheck(room && room.id !== index.hub.id, 'invalid object room ' + objectId)

  const norm = validateCatalogObject(raw, room)
  const { halfW, halfD } = roomDimensions(room)
  const maxX = Math.max(0, halfW - ROOM_SAFE_MARGIN)
  const maxZ = Math.max(0, halfD - ROOM_SAFE_MARGIN)
  const offsetZ = norm.mount === 'wall' ? WALL_OBJECT_OFFSET_Z : FLOOR_OBJECT_OFFSET_Z

  const lx = clamp(norm.x, -maxX, maxX)
  const lz = norm.mount === 'wall'
    ? Math.min(maxZ, clamp(norm.z + offsetZ, -maxZ, maxZ))
    : clamp(norm.z + offsetZ, -maxZ, maxZ)

  const objWorld = roomLocalToWorld(room, norm.x, norm.z)
  const targetPoint = roomLocalToWorld(room, lx, lz)
  const dx = objWorld.x - targetPoint.x
  const dz = objWorld.z - targetPoint.z
  const endYaw = Math.hypot(dx, dz) > ANGLE_EPS
    ? Math.atan2(dx, dz)
    : normalizeAngle(room.yaw + Math.PI)

  return {
    targetRoomId: room.id,
    targetObjectId: norm.id,
    targetState: AGENT_STATES.INSPECTING,
    targetPoint,
    endYaw,
    roomName: room.name,
    objectLabel: norm.label
  }
}

function resolveDestination(index, agent, destination) {
  assertCheck(isPlainObject(destination), 'destination')
  const { kind } = destination

  if (kind === 'home') {
    const station = index.stations.get(agent.stationId)
    const homeRoom = index.rooms.get(station.roomId)
    return {
      destination: { kind: 'home' },
      targetRoomId: homeRoom.id,
      targetObjectId: null,
      targetState: AGENT_STATES.WORKING,
      targetPoint: stationStandWorld(homeRoom, station),
      endYaw: normalizeAngle(homeRoom.yaw + station.yaw)
    }
  }

  if (kind === 'meeting') {
    const targetPoint = {
      x: SEAT_RADIUS * Math.sin(agent.seat),
      z: SEAT_RADIUS * Math.cos(agent.seat)
    }
    return {
      destination: { kind: 'meeting' },
      targetRoomId: index.hub.id,
      targetObjectId: null,
      targetState: AGENT_STATES.MEETING,
      targetPoint,
      endYaw: Math.atan2(-targetPoint.x, -targetPoint.z)
    }
  }

  if (kind === 'room') {
    const { roomId } = destination
    assertCheck(
      typeof roomId === 'string' && index.rooms.has(roomId) && roomId !== index.hub.id,
      'invalid roomId ' + roomId
    )
    const targetRoom = index.rooms.get(roomId)
    const entry = computeRoomEntryPoints(targetRoom, index.hub)
    return {
      destination: { kind: 'room', roomId },
      targetRoomId: targetRoom.id,
      targetObjectId: null,
      targetState: AGENT_STATES.INSPECTING,
      targetPoint: entry.center,
      endYaw: normalizeAngle(targetRoom.yaw + Math.PI)
    }
  }

  if (kind === 'object') {
    const stop = resolveObjectStop(index, destination.objectId)
    return {
      destination: { kind: 'object', objectId: stop.targetObjectId },
      targetRoomId: stop.targetRoomId,
      targetObjectId: stop.targetObjectId,
      targetState: stop.targetState,
      targetPoint: stop.targetPoint,
      endYaw: stop.endYaw
    }
  }

  assertCheck(false, 'unknown destination kind ' + kind)
}

export function planAgentPath(world, agentId, destination, fromPose = null) {
  const index = indexWorld(world)
  assertCheck(typeof agentId === 'string' && index.agents.has(agentId), 'unknown agentId ' + agentId)

  const agent = index.agents.get(agentId)
  const homeStation = index.stations.get(agent.stationId)
  const homeRoom = index.rooms.get(homeStation.roomId)
  const hub = index.hub

  let startRoomId = homeRoom.id
  let startPoint = stationStandWorld(homeRoom, homeStation)
  if (fromPose !== null && fromPose !== undefined) {
    assertCheck(isPlainObject(fromPose), 'fromPose')
    assertCheck(Number.isFinite(fromPose.x) && Number.isFinite(fromPose.z), 'fromPose coordinates')
    if (fromPose.roomId !== undefined && fromPose.roomId !== null) {
      assertCheck(
        typeof fromPose.roomId === 'string' && index.rooms.has(fromPose.roomId),
        'fromPose roomId ' + fromPose.roomId
      )
      startRoomId = fromPose.roomId
    }
    startPoint = { x: fromPose.x, z: fromPose.z }
  }

  const resolved = resolveDestination(index, agent, destination)
  const { targetRoomId, targetObjectId, targetState, targetPoint, endYaw } = resolved

  const rawPoints = []
  // A bridge or ring position also resolves to the hub. Approach seats radially.
  if (startRoomId === targetRoomId && startRoomId !== hub.id) {
    rawPoints.push(startPoint, targetPoint)
  } else {
    const srcEntry = startRoomId !== hub.id
      ? computeRoomEntryPoints(index.rooms.get(startRoomId), hub)
      : null
    const dstEntry = targetRoomId !== hub.id
      ? computeRoomEntryPoints(index.rooms.get(targetRoomId), hub)
      : null

    rawPoints.push(startPoint)
    if (srcEntry) {
      rawPoints.push(srcEntry.approach, srcEntry.gate, srcEntry.hubEnd, srcEntry.hubRing)
    }

    const arcFrom = srcEntry ? srcEntry.hubRing : startPoint
    const arcTo = dstEntry ? dstEntry.hubRing : targetPoint
    rawPoints.push(...buildHubArcPoints(hub, arcFrom, arcTo))

    if (dstEntry) {
      rawPoints.push(dstEntry.hubRing, dstEntry.hubEnd, dstEntry.gate, dstEntry.approach)
    }
    rawPoints.push(targetPoint)
  }

  const points = dedupePoints(rawPoints)
  const length = polylineLength(points)
  const duration = Math.max(MIN_DURATION, length / WALK_SPEED)

  return {
    agentId,
    destination: resolved.destination,
    targetRoomId,
    targetObjectId,
    targetState,
    points,
    length,
    duration,
    endYaw
  }
}

function inferRoomIdForPose(index, x, z) {
  for (const room of index.rooms.values()) {
    if (room.id === index.hub.id) continue
    const local = worldToRoomLocal(room, x, z)
    const { halfW, halfD } = roomDimensions(room)
    if (Math.abs(local.x) <= halfW && Math.abs(local.z) <= halfD) {
      return room.id
    }
  }
  return index.hub.id
}

function describeStatus(index, agent, destination, walking) {
  if (!destination || destination.kind === 'home') {
    return walking ? '正在返回工位' : (agent.task || '正在工位工作')
  }
  if (destination.kind === 'meeting') {
    return walking ? '正在前往会议室' : '正在参加圆桌会议'
  }
  if (destination.kind === 'room') {
    const room = index.rooms.get(destination.roomId)
    const roomName = room ? room.name : destination.roomId
    return walking ? `正在前往「${roomName}」` : `正在查看「${roomName}」`
  }
  if (destination.kind === 'object') {
    const obj = index.objects.get(destination.objectId)
    if (!obj) return walking ? '正在前往目标' : '正在查看目标'
    const room = index.rooms.get(obj.roomId)
    const roomName = room ? room.name : obj.roomId
    const label = obj.label || (validateCatalogObject(obj, room).label)
    return walking ? `正在前往「${roomName}」查看${label}` : `正在查看「${roomName}」的${label}`
  }
  return agent.task || '正在工位工作'
}

function isDestinationValid(index, destination) {
  if (!destination || typeof destination !== 'object') return false
  if (destination.kind === 'home' || destination.kind === 'meeting') return true
  if (destination.kind === 'room') {
    return typeof destination.roomId === 'string'
      && index.rooms.has(destination.roomId)
      && destination.roomId !== index.hub.id
  }
  if (destination.kind === 'object') {
    if (typeof destination.objectId !== 'string' || !index.objects.has(destination.objectId)) {
      return false
    }
    const obj = index.objects.get(destination.objectId)
    return isCatalogAsset(obj.kind) && index.rooms.has(obj.roomId) && obj.roomId !== index.hub.id
  }
  return false
}

function snapshotRecord(rec) {
  return {
    agentId: rec.agentId,
    state: rec.state,
    x: rec.x,
    z: rec.z,
    yaw: rec.yaw,
    currentRoomId: rec.currentRoomId,
    targetRoomId: rec.targetRoomId,
    targetObjectId: rec.targetObjectId,
    statusText: rec.statusText,
    moving: rec.state === AGENT_STATES.WALKING,
    destination: rec.destination ? { ...rec.destination } : null,
    progress: rec.progress,
    duration: rec.duration
  }
}

export function createAgentDirector(initialWorld) {
  let currentWorld = cloneWorld(initialWorld)
  let currentIndex = indexWorld(currentWorld)
  let meeting = false

  const records = new Map()
  for (const agent of currentIndex.agents.values()) {
    const station = currentIndex.stations.get(agent.stationId)
    const homeRoom = currentIndex.rooms.get(station.roomId)
    const pos = stationStandWorld(homeRoom, station)
    records.set(agent.id, {
      agentId: agent.id,
      state: AGENT_STATES.WORKING,
      x: pos.x,
      z: pos.z,
      yaw: normalizeAngle(homeRoom.yaw + station.yaw),
      currentRoomId: homeRoom.id,
      targetRoomId: homeRoom.id,
      targetObjectId: null,
      destination: { kind: 'home' },
      path: null,
      progress: 1,
      duration: 0,
      delay: 0,
      elapsed: 0,
      statusText: describeStatus(currentIndex, agent, { kind: 'home' }, false)
    })
  }

  function assignPath(rec, destination, delay = 0, fromRoomIdOverride = null) {
    const agent = currentIndex.agents.get(rec.agentId)
    const fromRoomId = fromRoomIdOverride !== null
      ? fromRoomIdOverride
      : (rec.state === AGENT_STATES.WALKING
        ? inferRoomIdForPose(currentIndex, rec.x, rec.z)
        : (currentIndex.rooms.has(rec.currentRoomId) ? rec.currentRoomId : currentIndex.hub.id))

    const path = planAgentPath(currentWorld, rec.agentId, destination, {
      x: rec.x,
      z: rec.z,
      roomId: fromRoomId
    })

    rec.state = AGENT_STATES.WALKING
    rec.destination = { ...path.destination }
    rec.path = path
    rec.targetRoomId = path.targetRoomId
    rec.targetObjectId = path.targetObjectId
    rec.progress = 0
    rec.duration = path.duration
    rec.delay = Math.max(0, delay)
    rec.elapsed = 0
    rec.statusText = describeStatus(currentIndex, agent, path.destination, true)
    return path
  }

  function getAgent(agentId) {
    if (typeof agentId !== 'string' || !records.has(agentId)) return null
    return snapshotRecord(records.get(agentId))
  }

  function listAgents() {
    return Array.from(records.values(), snapshotRecord)
  }

  function isSettled() {
    for (const rec of records.values()) {
      if (rec.state === AGENT_STATES.WALKING) return false
    }
    return true
  }

  function isMeeting() {
    return meeting
  }

  function pickVisitorAgent(roomId, objectId = null) {
    if (meeting) return null
    let first = null
    for (const rec of records.values()) {
      if (rec.state !== AGENT_STATES.WORKING || (!objectId && rec.currentRoomId === roomId)) continue
      if (rec.agentId === 'agent-yaya') return rec.agentId
      first ??= rec.agentId
    }
    return first
  }

  function dispatch(agentId, destination) {
    if (meeting) {
      return { ok: false, message: '会议进行中，请先结束会议再派遣成员' }
    }
    if (typeof agentId !== 'string' || !records.has(agentId)) {
      return { ok: false, message: '未找到指定成员' }
    }
    if (!isDestinationValid(currentIndex, destination)) {
      return { ok: false, message: destination.kind === 'room' ? '无法访问该房间' : '无法查看该物件' }
    }
    for (const other of records.values()) {
      if (other.destination.kind !== destination.kind) continue
      const sameStop = destination.kind === 'room'
        ? other.targetRoomId === destination.roomId
        : other.targetObjectId === destination.objectId
      if (sameStop) return { ok: false, message: '已有成员正在前往或查看该目标' }
    }
    const rec = records.get(agentId)
    try {
      const path = assignPath(rec, destination, 0)
      return { ok: true, agent: snapshotRecord(rec), path: clonePath(path) }
    } catch {
      return { ok: false, message: '无法规划路线，请重新选择目标' }
    }
  }

  function dispatchToRoom(agentId, roomId) {
    return dispatch(agentId, { kind: 'room', roomId })
  }

  function dispatchToObject(agentId, objectId) {
    return dispatch(agentId, { kind: 'object', objectId })
  }

  function recallAgent(agentId) {
    if (meeting) return { ok: false, message: '会议进行中，请先结束会议再召回成员' }
    if (typeof agentId !== 'string' || !records.has(agentId)) {
      return { ok: false, message: '未找到指定成员' }
    }
    const rec = records.get(agentId)
    const path = assignPath(rec, { kind: 'home' }, 0)
    return { ok: true, agent: snapshotRecord(rec), path: clonePath(path) }
  }

  function gatherMeeting() {
    meeting = true
    for (const rec of records.values()) {
      if (rec.state === AGENT_STATES.MEETING && rec.destination?.kind === 'meeting') {
        continue
      }
      const agent = currentIndex.agents.get(rec.agentId)
      assignPath(rec, { kind: 'meeting' }, agent.delay)
    }
    return { ok: true }
  }

  function dismissMeeting() {
    meeting = false
    for (const rec of records.values()) {
      if (rec.state === AGENT_STATES.WORKING && rec.destination?.kind === 'home') {
        continue
      }
      const agent = currentIndex.agents.get(rec.agentId)
      assignPath(rec, { kind: 'home' }, Math.max(0, DISMISS_STAGGER_BASE - agent.delay))
    }
    return { ok: true }
  }

  function step(dt) {
    const arrivals = []
    if (!Number.isFinite(dt) || dt <= 0) return arrivals
    for (const rec of records.values()) {
      if (rec.state !== AGENT_STATES.WALKING || !rec.path) continue

      const nextElapsed = rec.elapsed + dt
      if (nextElapsed <= rec.delay) {
        rec.elapsed = nextElapsed
        continue
      }

      const moveDt = nextElapsed - Math.max(rec.elapsed, rec.delay)
      rec.elapsed = nextElapsed

      const duration = rec.path.duration > 0 ? rec.path.duration : MIN_DURATION
      rec.progress = clamp(rec.progress + moveDt / duration, 0, 1)

      if (rec.progress >= 1) {
        const end = rec.path.points[rec.path.points.length - 1]
        const agent = currentIndex.agents.get(rec.agentId)
        rec.x = end.x
        rec.z = end.z
        rec.yaw = normalizeAngle(rec.path.endYaw)
        rec.state = rec.path.targetState
        rec.currentRoomId = rec.path.targetRoomId
        rec.targetRoomId = rec.path.targetRoomId
        rec.targetObjectId = rec.path.targetObjectId
        rec.path = null
        rec.progress = 1
        rec.duration = 0
        rec.delay = 0
        rec.elapsed = 0
        rec.statusText = describeStatus(currentIndex, agent, rec.destination, false)
        arrivals.push(rec.agentId)
        continue
      }

      const sample = samplePolyline(rec.path.points, rec.progress * rec.path.length, rec.path.endYaw)
      rec.x = sample.x
      rec.z = sample.z
      const diff = normalizeAngle(sample.yaw - rec.yaw)
      const alpha = Math.min(1, moveDt * TURN_RATE)
      rec.yaw = normalizeAngle(rec.yaw + diff * alpha)
    }
    return arrivals
  }

  function syncWorld(nextWorld) {
    const cloned = cloneWorld(nextWorld)
    const nextIndex = indexWorld(cloned)
    currentWorld = cloned
    currentIndex = nextIndex

    // Remove agents that no longer exist in the world
    for (const agentId of Array.from(records.keys())) {
      if (!currentIndex.agents.has(agentId)) {
        records.delete(agentId)
      }
    }

    // Initialize newly added agents at their home station
    for (const agent of currentIndex.agents.values()) {
      if (records.has(agent.id)) continue
      const station = currentIndex.stations.get(agent.stationId)
      const homeRoom = currentIndex.rooms.get(station.roomId)
      const pos = stationStandWorld(homeRoom, station)
      records.set(agent.id, {
        agentId: agent.id,
        state: AGENT_STATES.WORKING,
        x: pos.x,
        z: pos.z,
        yaw: normalizeAngle(homeRoom.yaw + station.yaw),
        currentRoomId: homeRoom.id,
        targetRoomId: homeRoom.id,
        targetObjectId: null,
        destination: { kind: 'home' },
        path: null,
        progress: 1,
        duration: 0,
        delay: 0,
        elapsed: 0,
        statusText: describeStatus(currentIndex, agent, { kind: 'home' }, false)
      })
    }

    for (const rec of records.values()) {
      const agent = currentIndex.agents.get(rec.agentId)
      if (!agent) continue

      const currentRoomExists = currentIndex.rooms.has(rec.currentRoomId)
      if (!currentRoomExists) {
        Object.assign(rec, hubRingPointAlong(currentIndex.hub, rec))
        rec.currentRoomId = currentIndex.hub.id
      }

      if (!isDestinationValid(currentIndex, rec.destination)) {
        const safeFromRoom = currentRoomExists
          ? inferRoomIdForPose(currentIndex, rec.x, rec.z)
          : currentIndex.hub.id
        assignPath(rec, { kind: 'home' }, 0, safeFromRoom)
        continue
      }

      if (rec.state !== AGENT_STATES.WALKING) {
        const resolved = resolveDestination(currentIndex, agent, rec.destination)
        rec.x = resolved.targetPoint.x
        rec.z = resolved.targetPoint.z
        rec.yaw = resolved.endYaw
        rec.currentRoomId = resolved.targetRoomId
        rec.targetRoomId = resolved.targetRoomId
        rec.targetObjectId = resolved.targetObjectId
        rec.destination = resolved.destination
        rec.statusText = describeStatus(currentIndex, agent, resolved.destination, false)
        continue
      }

      const safeFromRoom = inferRoomIdForPose(currentIndex, rec.x, rec.z)
      assignPath(rec, rec.destination, 0, safeFromRoom)
    }
  }

  return {
    getAgent,
    listAgents,
    isSettled,
    isMeeting,
    pickVisitorAgent,
    dispatchToRoom,
    dispatchToObject,
    recallAgent,
    gatherMeeting,
    dismissMeeting,
    step,
    syncWorld
  }
}
