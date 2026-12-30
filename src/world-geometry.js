import { indexWorld } from './world.js'

export const DEFAULT_ROOM_WIDTH = 5.59
export const DEFAULT_ROOM_DEPTH = 3.9
export const DEFAULT_HUB_RADIUS = 2.67
export const DEFAULT_CLEARANCE = 0.2
export const WORLD_BOUNDS = Object.freeze({ maxX: 14, maxZ: 12 })

const EPS = 1e-9
const TIE_EPS = 1e-12
const BINARY_SEARCH_STEPS = 24

function assertCheck(ok, message) {
  if (!ok) throw new Error('Invalid geometry: ' + message)
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function assertClearance(clearance) {
  assertCheck(Number.isFinite(clearance) && clearance >= 0, 'clearance')
}

function assertBounds(bounds) {
  assertCheck(
    bounds !== null && typeof bounds === 'object'
      && Number.isFinite(bounds.maxX) && bounds.maxX > 0
      && Number.isFinite(bounds.maxZ) && bounds.maxZ > 0,
    'bounds'
  )
}

function inBounds(x, z, bounds) {
  return Math.abs(x) <= bounds.maxX && Math.abs(z) <= bounds.maxZ
}

// Match Three.js Object3D.rotation.y = yaw: local +X rotates toward world -Z.
function localToWorld(room, lx, lz) {
  const c = Math.cos(room.yaw)
  const s = Math.sin(room.yaw)
  return {
    x: room.x + lx * c + lz * s,
    z: room.z - lx * s + lz * c
  }
}

function worldToLocal(obb, wx, wz) {
  const dx = wx - obb.x
  const dz = wz - obb.z
  const c = Math.cos(obb.yaw)
  const s = Math.sin(obb.yaw)
  return {
    x: dx * c - dz * s,
    z: dx * s + dz * c
  }
}

function obbCorners(obb) {
  const { halfW, halfD } = obb
  return [
    localToWorld(obb, -halfW, -halfD),
    localToWorld(obb, halfW, -halfD),
    localToWorld(obb, halfW, halfD),
    localToWorld(obb, -halfW, halfD)
  ]
}

function obbAxes(obb) {
  const c = Math.cos(obb.yaw)
  const s = Math.sin(obb.yaw)
  return { ux: c, uz: -s, vx: s, vz: c }
}

function pointToObbDistance(px, pz, obb) {
  const local = worldToLocal(obb, px, pz)
  const cx = clamp(local.x, -obb.halfW, obb.halfW)
  const cz = clamp(local.z, -obb.halfD, obb.halfD)
  return Math.hypot(local.x - cx, local.z - cz)
}

function obbsIntersect(a, b) {
  const axA = obbAxes(a)
  const axB = obbAxes(b)
  const dx = b.x - a.x
  const dz = b.z - a.z
  const axes = [
    [axA.ux, axA.uz],
    [axA.vx, axA.vz],
    [axB.ux, axB.uz],
    [axB.vx, axB.vz]
  ]
  for (const [nx, nz] of axes) {
    const dist = Math.abs(dx * nx + dz * nz)
    const rA = a.halfW * Math.abs(axA.ux * nx + axA.uz * nz)
      + a.halfD * Math.abs(axA.vx * nx + axA.vz * nz)
    const rB = b.halfW * Math.abs(axB.ux * nx + axB.uz * nz)
      + b.halfD * Math.abs(axB.vx * nx + axB.vz * nz)
    if (dist > rA + rB) return false
  }
  return true
}

function validateFootprint(shape) {
  assertCheck(shape !== null && typeof shape === 'object', 'footprint')
  assertCheck(Number.isFinite(shape.x) && Number.isFinite(shape.z), 'footprint coordinates')
  if (shape.kind === 'circle') {
    assertCheck(Number.isFinite(shape.radius) && shape.radius > 0, 'circle radius')
    return shape
  }
  if (shape.kind === 'obb') {
    assertCheck(
      Number.isFinite(shape.yaw)
        && Number.isFinite(shape.halfW) && shape.halfW > 0
        && Number.isFinite(shape.halfD) && shape.halfD > 0,
      'obb dimensions'
    )
    return shape
  }
  return roomFootprint(shape)
}

export function roomFootprint(room) {
  assertCheck(room !== null && typeof room === 'object', 'room')
  assertCheck(Number.isFinite(room.x) && Number.isFinite(room.z), 'room coordinates')
  if (room.theme === 'meeting') {
    const radius = room.radius !== undefined ? room.radius : DEFAULT_HUB_RADIUS
    assertCheck(Number.isFinite(radius) && radius > 0, 'hub radius')
    return { kind: 'circle', id: room.id, x: room.x, z: room.z, radius }
  }
  assertCheck(Number.isFinite(room.yaw), 'room yaw')
  const width = room.width !== undefined ? room.width : DEFAULT_ROOM_WIDTH
  const depth = room.depth !== undefined ? room.depth : DEFAULT_ROOM_DEPTH
  assertCheck(Number.isFinite(width) && width > 0, 'room width')
  assertCheck(Number.isFinite(depth) && depth > 0, 'room depth')
  return {
    kind: 'obb',
    id: room.id,
    x: room.x,
    z: room.z,
    yaw: room.yaw,
    halfW: width / 2,
    halfD: depth / 2
  }
}

export function roomsDistance(a, b) {
  const fpA = validateFootprint(a)
  const fpB = validateFootprint(b)
  if (fpA.kind === 'circle' && fpB.kind === 'circle') {
    return Math.max(0, Math.hypot(fpB.x - fpA.x, fpB.z - fpA.z) - fpA.radius - fpB.radius)
  }
  if (fpA.kind === 'obb' && fpB.kind === 'circle') {
    return Math.max(0, pointToObbDistance(fpB.x, fpB.z, fpA) - fpB.radius)
  }
  if (fpA.kind === 'circle' && fpB.kind === 'obb') {
    return Math.max(0, pointToObbDistance(fpA.x, fpA.z, fpB) - fpA.radius)
  }
  if (obbsIntersect(fpA, fpB)) return 0
  let minDist = Infinity
  for (const corner of obbCorners(fpA)) {
    minDist = Math.min(minDist, pointToObbDistance(corner.x, corner.z, fpB))
  }
  for (const corner of obbCorners(fpB)) {
    minDist = Math.min(minDist, pointToObbDistance(corner.x, corner.z, fpA))
  }
  return minDist
}

export function roomsCollide(a, b, clearance = DEFAULT_CLEARANCE) {
  assertClearance(clearance)
  return roomsDistance(a, b) < clearance - EPS
}

export function validateWorldLayout(world, options = {}) {
  const index = indexWorld(world)
  const bounds = options.bounds ?? WORLD_BOUNDS
  const clearance = options.clearance ?? DEFAULT_CLEARANCE
  assertBounds(bounds)
  assertClearance(clearance)

  const conflicts = []
  const footprints = world.rooms.map(room => roomFootprint(room))
  for (const room of world.rooms) {
    if (room.id === index.hub.id) continue
    if (!inBounds(room.x, room.z, bounds)) {
      conflicts.push({ type: 'out-of-bounds', roomId: room.id })
    }
  }
  for (let i = 0; i < footprints.length; i++) {
    for (let j = i + 1; j < footprints.length; j++) {
      if (roomsCollide(footprints[i], footprints[j], clearance)) {
        conflicts.push({
          type: 'overlap',
          roomId: footprints[i].id,
          otherId: footprints[j].id
        })
      }
    }
  }
  return { valid: conflicts.length === 0, conflicts }
}

export function resolveRoomPosition(world, roomId, target, options = {}) {
  const index = indexWorld(world)
  assertCheck(typeof roomId === 'string' && index.rooms.has(roomId) && roomId !== index.hub.id, 'roomId')
  assertCheck(
    target !== null && typeof target === 'object'
      && Number.isFinite(target.x) && Number.isFinite(target.z),
    'target coordinates'
  )
  const bounds = options.bounds ?? WORLD_BOUNDS
  const clearance = options.clearance ?? DEFAULT_CLEARANCE
  assertBounds(bounds)
  assertClearance(clearance)

  const room = index.rooms.get(roomId)
  const baseFp = roomFootprint(room)
  const others = world.rooms
    .filter(item => item.id !== roomId)
    .map(item => roomFootprint(item))

  const collisionsAt = (x, z) => {
    const candidate = { ...baseFp, x, z }
    const hits = []
    for (const other of others) {
      if (roomsCollide(candidate, other, clearance)) {
        hits.push(other.id)
      }
    }
    return hits
  }

  const isSafe = (x, z) => inBounds(x, z, bounds) && collisionsAt(x, z).length === 0

  const origX = room.x
  const origZ = room.z
  const clampedX = clamp(target.x, -bounds.maxX, bounds.maxX)
  const clampedZ = clamp(target.z, -bounds.maxZ, bounds.maxZ)
  const clamped = clampedX !== target.x || clampedZ !== target.z

  const collidesWith = collisionsAt(clampedX, clampedZ)
  if (collidesWith.length === 0) {
    return {
      x: clampedX,
      z: clampedZ,
      moved: clampedX !== origX || clampedZ !== origZ,
      blocked: false,
      clamped,
      collidesWith: []
    }
  }

  if (!isSafe(origX, origZ)) {
    return {
      x: origX,
      z: origZ,
      moved: false,
      blocked: true,
      clamped,
      collidesWith
    }
  }

  const maxSafeOnSegment = (dx, dz) => {
    if (dx === 0 && dz === 0) return { x: origX, z: origZ }
    const endX = origX + dx
    const endZ = origZ + dz
    if (isSafe(endX, endZ)) return { x: endX, z: endZ }
    let lo = 0
    let hi = 1
    for (let i = 0; i < BINARY_SEARCH_STEPS; i++) {
      const mid = (lo + hi) / 2
      if (isSafe(origX + dx * mid, origZ + dz * mid)) {
        lo = mid
      } else {
        hi = mid
      }
    }
    if (lo === 0) return { x: origX, z: origZ }
    return { x: origX + dx * lo, z: origZ + dz * lo }
  }

  const candidates = [
    maxSafeOnSegment(clampedX - origX, clampedZ - origZ),
    maxSafeOnSegment(clampedX - origX, 0),
    maxSafeOnSegment(0, clampedZ - origZ)
  ]

  let bestX = origX
  let bestZ = origZ
  let bestDist = Math.hypot(origX - clampedX, origZ - clampedZ)

  for (const cand of candidates) {
    if (!isSafe(cand.x, cand.z)) continue
    const dist = Math.hypot(cand.x - clampedX, cand.z - clampedZ)
    if (dist < bestDist - TIE_EPS) {
      bestDist = dist
      bestX = cand.x
      bestZ = cand.z
    }
  }

  return {
    x: bestX,
    z: bestZ,
    moved: bestX !== origX || bestZ !== origZ,
    blocked: true,
    clamped,
    collidesWith
  }
}

export function computeBridgeAnchor(room, hub) {
  assertCheck(room !== null && typeof room === 'object' && room.theme !== 'meeting', 'bridge room')
  assertCheck(hub !== null && typeof hub === 'object' && hub.theme === 'meeting', 'bridge hub')

  const roomFp = roomFootprint(room)
  const hubFp = roomFootprint(hub)

  let wallSide
  if (room.wallSide !== undefined) {
    assertCheck(room.wallSide === 'left' || room.wallSide === 'right', 'wallSide')
    wallSide = room.wallSide
  } else {
    wallSide = room.theme === 'design' || room.theme === 'lab' ? 'right' : 'left'
  }

  const openSides = wallSide === 'left' ? ['front', 'right'] : ['front', 'left']
  const { halfW, halfD } = roomFp

  const sideAnchors = {
    front: () => {
      const gx = (wallSide === 'right' ? -1 : 1) * Math.min(1.65, halfW * 0.6)
      return {
        gate: { x: gx, z: halfD - 0.024 },
        approach: { x: gx, z: Math.max(0.4, halfD - 0.605) }
      }
    },
    right: () => ({
      gate: { x: halfW - 0.025, z: 0.115 },
      approach: { x: Math.max(0.4, halfW - 0.455), z: 0.58 }
    }),
    left: () => ({
      gate: { x: -(halfW - 0.025), z: 0.115 },
      approach: { x: -Math.max(0.4, halfW - 0.455), z: 0.58 }
    })
  }

  let best = null
  let bestDist = Infinity
  for (const side of openSides) {
    const { gate, approach } = sideAnchors[side]()
    const worldGate = localToWorld(roomFp, gate.x, gate.z)
    const dist = Math.hypot(worldGate.x - hubFp.x, worldGate.z - hubFp.z)
    if (dist < bestDist) {
      bestDist = dist
      best = { side, gate, approach, worldGate }
    }
  }

  const dx = best.worldGate.x - hubFp.x
  const dz = best.worldGate.z - hubFp.z
  const len = Math.hypot(dx, dz)
  const dirX = len > EPS ? dx / len : 0
  const dirZ = len > EPS ? dz / len : 1
  const hubEdge = Math.max(0.5, hubFp.radius - 0.14)
  const hubEnd = {
    x: hubFp.x + dirX * hubEdge,
    z: hubFp.z + dirZ * hubEdge
  }

  return {
    side: best.side,
    gate: best.gate,
    approach: best.approach,
    worldGate: best.worldGate,
    hubEnd
  }
}
