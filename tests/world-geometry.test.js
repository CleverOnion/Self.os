import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorld, indexWorld, applyLayout } from '../src/world.js'
import {
  DEFAULT_ROOM_WIDTH,
  DEFAULT_ROOM_DEPTH,
  DEFAULT_HUB_RADIUS,
  DEFAULT_CLEARANCE,
  WORLD_BOUNDS,
  roomFootprint,
  roomsDistance,
  roomsCollide,
  validateWorldLayout,
  resolveRoomPosition,
  computeBridgeAnchor
} from '../src/world-geometry.js'

function approx(actual, expected, tol = 1e-6, message) {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    message ?? `Expected ${actual} to be within ${tol} of ${expected}`
  )
}

function addWorkshop(world, overrides = {}) {
  const room = {
    id: 'room-workshop',
    theme: 'workshop',
    name: '工坊',
    x: 0,
    z: -7.8,
    yaw: 0,
    wall: 0xf5d6a7,
    accent: 0xd9822b,
    width: 4.4,
    depth: 3.2,
    wallSide: 'right',
    ...overrides
  }
  world.rooms.push(room)
  world.bridges.push({
    id: 'bridge-workshop',
    fromId: room.id,
    toId: 'room-meeting',
    gate: { x: -1.32, z: 1.576 },
    approach: { x: -1.32, z: 0.995 }
  })
  return room
}

test('exports expected geometry defaults and frozen world bounds', () => {
  assert.equal(DEFAULT_ROOM_WIDTH, 5.59)
  assert.equal(DEFAULT_ROOM_DEPTH, 3.9)
  assert.equal(DEFAULT_HUB_RADIUS, 2.67)
  assert.equal(DEFAULT_CLEARANCE, 0.2)
  assert.deepEqual(WORLD_BOUNDS, { maxX: 14, maxZ: 12 })
  assert.equal(Object.isFrozen(WORLD_BOUNDS), true)
})

test('roomFootprint extracts circle and obb footprints and validates inputs', () => {
  const hubFp = roomFootprint({ id: 'room-meeting', theme: 'meeting', x: 0, z: 0, yaw: 0 })
  assert.deepEqual(hubFp, { kind: 'circle', id: 'room-meeting', x: 0, z: 0, radius: 2.67 })

  const customHub = roomFootprint({ id: 'room-meeting', theme: 'meeting', x: 1, z: -2, yaw: 0, radius: 3.1 })
  assert.deepEqual(customHub, { kind: 'circle', id: 'room-meeting', x: 1, z: -2, radius: 3.1 })

  const islandFp = roomFootprint({ id: 'room-dev', theme: 'dev', x: -5, z: 4, yaw: 0.36 })
  assert.deepEqual(islandFp, {
    kind: 'obb',
    id: 'room-dev',
    x: -5,
    z: 4,
    yaw: 0.36,
    halfW: 5.59 / 2,
    halfD: 3.9 / 2
  })

  const customIsland = roomFootprint({ id: 'room-workshop', theme: 'workshop', x: 0, z: -7, yaw: 0, width: 4.4, depth: 3.2 })
  assert.deepEqual(customIsland, {
    kind: 'obb',
    id: 'room-workshop',
    x: 0,
    z: -7,
    yaw: 0,
    halfW: 2.2,
    halfD: 1.6
  })

  for (const bad of [
    null,
    undefined,
    { id: 'r', theme: 'dev', x: NaN, z: 0, yaw: 0 },
    { id: 'r', theme: 'dev', x: 0, z: Infinity, yaw: 0 },
    { id: 'r', theme: 'dev', x: 0, z: 0, yaw: NaN },
    { id: 'r', theme: 'dev', x: 0, z: 0, yaw: 0, width: 0 },
    { id: 'r', theme: 'dev', x: 0, z: 0, yaw: 0, width: null },
    { id: 'r', theme: 'dev', x: 0, z: 0, yaw: 0, depth: -2 },
    { id: 'r', theme: 'meeting', x: 0, z: 0, radius: 0 },
    { id: 'r', theme: 'meeting', x: 0, z: 0, radius: null },
    { id: 'r', theme: 'meeting', x: '0', z: 0 }
  ]) {
    assert.throws(() => roomFootprint(bad))
  }
})

test('roomsDistance and roomsCollide are exact for circle-circle, obb-obb, rotated obb, and obb-circle', () => {
  const c1 = { id: 'c1', theme: 'meeting', x: 0, z: 0, radius: 2 }
  const c2 = { id: 'c2', theme: 'meeting', x: 4.2, z: 0, radius: 2 }
  approx(roomsDistance(c1, c2), 0.2)
  assert.equal(roomsCollide(c1, c2, 0.2), false)
  assert.equal(roomsCollide(c1, c2, 0.2001), true)
  assert.equal(roomsCollide(roomFootprint(c1), roomFootprint(c2), 0.2), false)
  assert.equal(roomsDistance(c1, { ...c2, x: 3 }), 0)

  const a = { id: 'a', theme: 'dev', x: 0, z: 0, yaw: 0, width: 4, depth: 2 }
  const bTouch = { id: 'b', theme: 'dev', x: 4, z: 0, yaw: 0, width: 4, depth: 2 }
  const bGap = { id: 'b', theme: 'dev', x: 4.2, z: 0, yaw: 0, width: 4, depth: 2 }
  const bOverlap = { id: 'b', theme: 'dev', x: 3.5, z: 0, yaw: 0, width: 4, depth: 2 }
  approx(roomsDistance(a, bOverlap), 0)
  approx(roomsDistance(a, bTouch), 0)
  approx(roomsDistance(a, bGap), 0.2)
  assert.equal(roomsCollide(a, bGap, 0.2), false)
  assert.equal(roomsCollide(a, bGap, 0.21), true)
  assert.equal(roomsCollide(a, bOverlap, 0), false)
  assert.equal(roomsCollide(a, bOverlap, 0.01), true)

  // Rotated square at PI/4 has vertex at (sqrt(2), 0) for width=depth=2
  const r45 = { id: 'r45', theme: 'dev', x: 0, z: 0, yaw: Math.PI / 4, width: 2, depth: 2 }
  const sideBox = { id: 'side', theme: 'dev', x: Math.SQRT2 + 1.2, z: 0, yaw: 0, width: 2, depth: 2 }
  approx(roomsDistance(r45, sideBox), 0.2)
  assert.equal(roomsCollide(r45, sideBox, 0.2), false)
  assert.equal(roomsCollide(r45, sideBox, 0.25), true)
  assert.equal(roomsDistance(r45, { ...sideBox, x: Math.SQRT2 + 0.9 }), 0)

  // Three.js Y-rotation sign check: positive yaw=+0.36 rotates local +X (3,0) toward -Z
  const rotPos = { id: 'rp', theme: 'dev', x: 0, z: 0, yaw: 0.36, width: 4, depth: 2 }
  const targetNegZ = {
    id: 'tnz',
    theme: 'meeting',
    x: 3 * Math.cos(0.36) + 1 * Math.sin(0.36),
    z: -3 * Math.sin(0.36) + 1 * Math.cos(0.36),
    radius: 0.5
  }
  // Center is at local (3, 1), 1.0 unit outward from corner (2, 1)
  approx(roomsDistance(rotPos, targetNegZ), 1.0 - 0.5)
  assert.equal(roomsCollide(rotPos, targetNegZ, 0.5), false)
  assert.equal(roomsCollide(rotPos, targetNegZ, 0.51), true)

  // OBB vs Circle along face and corner
  const hub = { id: 'hub', theme: 'meeting', x: 0, z: 0, radius: 2.67 }
  const east = { id: 'e', theme: 'dev', x: 4.87, z: 0, yaw: 0, width: 4, depth: 2 }
  approx(roomsDistance(east, hub), 0.2)
  assert.equal(roomsCollide(east, hub, 0.2), false)
  assert.equal(roomsCollide(hub, east, 0.201), true)

  for (const badClearance of [-0.01, NaN, Infinity, '0.2', null]) {
    assert.throws(() => roomsCollide(a, bGap, badClearance))
  }
})

test('validateWorldLayout accepts all built-in desktop, portrait, WS-02, and drag-bound layouts', () => {
  const desktop = createWorld()
  const before = JSON.stringify(desktop)
  assert.deepEqual(validateWorldLayout(desktop), { valid: true, conflicts: [] })
  assert.equal(JSON.stringify(desktop), before)

  const portrait = createWorld()
  applyLayout(indexWorld(portrait), true)
  assert.deepEqual(validateWorldLayout(portrait), { valid: true, conflicts: [] })

  const samples = [
    [[-7, -5], [6, -5.2], [-6.1, 5.9], [5.9, 5.4]],
    [[-4, -8], [4, -8], [-4, 8], [4, 8]],
    [[-5.04, -3.25], [5.04, -3.25], [-5.04, 3.25], [5.04, 3.25]],
    [[-3.45, -5.45], [3.45, -5.45], [-3.45, 5.45], [3.45, 5.45]]
  ]
  for (const layout of samples) {
    const w = createWorld()
    applyLayout(indexWorld(w), false, layout)
    assert.deepEqual(validateWorldLayout(w), { valid: true, conflicts: [] })
  }
})

test('validateWorldLayout detects out-of-bounds and overlaps for dynamic workshop room', () => {
  const wOk = createWorld()
  addWorkshop(wOk, { x: 0, z: -7.8 })
  const before = JSON.stringify(wOk)
  assert.deepEqual(validateWorldLayout(wOk), { valid: true, conflicts: [] })
  assert.equal(JSON.stringify(wOk), before)

  const wOverlap = createWorld()
  addWorkshop(wOverlap, { x: -5.48, z: -4.29 })
  const overlapRes = validateWorldLayout(wOverlap)
  assert.equal(overlapRes.valid, false)
  assert.ok(overlapRes.conflicts.some(c =>
    c.type === 'overlap' &&
    new Set([c.roomId, c.otherId]).has('room-research') &&
    new Set([c.roomId, c.otherId]).has('room-workshop')
  ))

  const wOut = createWorld()
  wOut.rooms.find(r => r.id === 'room-research').x = -14.01
  wOut.rooms.find(r => r.id === 'room-design').z = -12.01
  const outRes = validateWorldLayout(wOut)
  assert.equal(outRes.valid, false)
  assert.deepEqual(outRes.conflicts.filter(c => c.type === 'out-of-bounds'), [
    { type: 'out-of-bounds', roomId: 'room-research' },
    { type: 'out-of-bounds', roomId: 'room-design' }
  ])

  const wBoundary = createWorld()
  wBoundary.rooms.find(r => r.id === 'room-research').x = -14
  wBoundary.rooms.find(r => r.id === 'room-research').z = -12
  assert.deepEqual(validateWorldLayout(wBoundary), { valid: true, conflicts: [] })

  assert.throws(() => validateWorldLayout(createWorld(), { bounds: { maxX: 0, maxZ: 12 } }))
  assert.throws(() => validateWorldLayout(createWorld(), { bounds: { maxX: 14, maxZ: -1 } }))
  assert.throws(() => validateWorldLayout(createWorld(), { clearance: -0.1 }))
})

test('resolveRoomPosition moves freely across quadrants, clamps bounds, prevents overlaps, and slides cleanly', () => {
  const w = createWorld()
  const before = JSON.stringify(w)

  // Free cross-quadrant move
  const free = resolveRoomPosition(w, 'room-research', { x: 0, z: -8 })
  assert.deepEqual(free, { x: 0, z: -8, moved: true, blocked: false, clamped: false, collidesWith: [] })

  // Free move clamped to world bounds
  const clamped = resolveRoomPosition(w, 'room-research', { x: -20, z: -15 })
  assert.deepEqual(clamped, { x: -14, z: -12, moved: true, blocked: false, clamped: true, collidesWith: [] })

  // Collision with another room (room-design)
  const hitRoom = resolveRoomPosition(w, 'room-research', { x: 5.48, z: -4.29 })
  assert.equal(hitRoom.blocked, true)
  assert.ok(hitRoom.collidesWith.includes('room-design'))
  const wHitRoom = structuredClone(w)
  Object.assign(wHitRoom.rooms.find(r => r.id === 'room-research'), { x: hitRoom.x, z: hitRoom.z })
  assert.equal(validateWorldLayout(wHitRoom).valid, true)

  // Collision with central hub
  const hitHub = resolveRoomPosition(w, 'room-research', { x: 0, z: 0 })
  assert.equal(hitHub.blocked, true)
  assert.ok(hitHub.collidesWith.includes('room-meeting'))
  const wHitHub = structuredClone(w)
  Object.assign(wHitHub.rooms.find(r => r.id === 'room-research'), { x: hitHub.x, z: hitHub.z })
  assert.equal(validateWorldLayout(wHitHub).valid, true)

  // Slide test: place room-design directly north of room-research and push diagonally into it
  const slideWorld = createWorld()
  slideWorld.rooms.find(r => r.id === 'room-research').yaw = 0
  slideWorld.rooms.find(r => r.id === 'room-research').x = -5
  slideWorld.rooms.find(r => r.id === 'room-research').z = -7
  slideWorld.rooms.find(r => r.id === 'room-design').yaw = 0
  slideWorld.rooms.find(r => r.id === 'room-design').x = -5
  slideWorld.rooms.find(r => r.id === 'room-design').z = -11.5
  // room-research wants to go to (-1, -11.5): straight line hits design, Z hits design, X slides cleanly to (-1, -7)!
  const slid = resolveRoomPosition(slideWorld, 'room-research', { x: -1, z: -11.5 })
  assert.equal(slid.blocked, true)
  assert.equal(slid.moved, true)
  assert.deepEqual(slid.collidesWith, ['room-design'])
  approx(slid.x, -1, 1e-4)
  approx(slid.z, -7, 1e-4)
  const wSlid = structuredClone(slideWorld)
  Object.assign(wSlid.rooms.find(r => r.id === 'room-research'), { x: slid.x, z: slid.z })
  assert.equal(validateWorldLayout(wSlid).valid, true)

  // Completely blocked: surrounded by tight walls, cannot advance
  const boxWorld = createWorld()
  const targetRoom = boxWorld.rooms.find(r => r.id === 'room-research')
  Object.assign(targetRoom, { x: -10, z: -9, yaw: 0, width: 2.4, depth: 2.2 })
  Object.assign(boxWorld.rooms.find(r => r.id === 'room-design'), { x: -7.4, z: -9, yaw: 0, width: 2.4, depth: 2.2 })
  Object.assign(boxWorld.rooms.find(r => r.id === 'room-dev'), { x: -10, z: -6.6, yaw: 0, width: 2.4, depth: 2.2 })
  // Target is diagonally into both tight obstacles so straight, X, and Z cannot advance
  const stuck = resolveRoomPosition(boxWorld, 'room-research', { x: -8.0, z: -7.0 })
  assert.equal(stuck.blocked, true)
  assert.equal(stuck.moved, false)
  assert.equal(stuck.x, -10)
  assert.equal(stuck.z, -9)
  assert.deepEqual(stuck.collidesWith, ['room-design', 'room-dev'])

  // Original position already invalid: keep original without amplifying conflict
  const broken = createWorld()
  Object.assign(broken.rooms.find(r => r.id === 'room-research'), { x: 0, z: 0 })
  const kept = resolveRoomPosition(broken, 'room-research', { x: 5.48, z: -4.29 })
  assert.equal(kept.blocked, true)
  assert.equal(kept.moved, false)
  assert.equal(kept.x, 0)
  assert.equal(kept.z, 0)
  assert.ok(kept.collidesWith.includes('room-design'))

  // Invalid inputs throw
  assert.throws(() => resolveRoomPosition(w, 'room-meeting', { x: 1, z: 1 }))
  assert.throws(() => resolveRoomPosition(w, 'missing', { x: 1, z: 1 }))
  assert.throws(() => resolveRoomPosition(w, 'room-research', { x: NaN, z: 0 }))
  assert.throws(() => resolveRoomPosition(w, 'room-research', { x: 0, z: Infinity }))
  assert.throws(() => resolveRoomPosition(w, 'room-research', null))

  // Source world was never mutated
  assert.equal(JSON.stringify(w), before)
})

test('computeBridgeAnchor matches built-in 4 bridges, switches open sides across quadrants, and avoids NaN', () => {
  const w = createWorld()
  const idx = indexWorld(w)
  const expectedSides = {
    'room-research': 'front',
    'room-design': 'front',
    'room-dev': 'right',
    'room-lab': 'left'
  }
  for (const [id, side] of Object.entries(expectedSides)) {
    const room = idx.rooms.get(id)
    const bridge = idx.bridges.get(id)
    const anchor = computeBridgeAnchor(room, idx.hub)
    assert.equal(anchor.side, side, `${id} side`)
    approx(anchor.gate.x, bridge.gate.x, 1e-6, `${id} gate.x`)
    approx(anchor.gate.z, bridge.gate.z, 1e-6, `${id} gate.z`)
    approx(anchor.approach.x, bridge.approach.x, 1e-6, `${id} approach.x`)
    approx(anchor.approach.z, bridge.approach.z, 1e-6, `${id} approach.z`)
    approx(Math.hypot(anchor.hubEnd.x - idx.hub.x, anchor.hubEnd.z - idx.hub.z), 2.53, 1e-6, `${id} hubEnd radius`)
  }

  // Cross-quadrant moves never pick back or walled side
  const research = idx.rooms.get('room-research')
  assert.equal(computeBridgeAnchor({ ...research, x: -5.48, z: 4.53 }, idx.hub).side, 'right')
  assert.equal(computeBridgeAnchor({ ...research, x: 0, z: -7.8 }, idx.hub).side, 'front')
  for (const pos of [[-5.48, -4.29], [5.48, -4.29], [-5.48, 4.53], [5.48, 4.53], [0, -7.8], [0, 7.8]]) {
    const resAnchor = computeBridgeAnchor({ ...research, x: pos[0], z: pos[1] }, idx.hub)
    assert.ok(['front', 'right'].includes(resAnchor.side))
    const designAnchor = computeBridgeAnchor({ ...idx.rooms.get('room-design'), x: pos[0], z: pos[1] }, idx.hub)
    assert.ok(['front', 'left'].includes(designAnchor.side))
  }

  // Custom room size uses proportional anchor
  const customRoom = {
    id: 'room-workshop',
    theme: 'workshop',
    x: 0,
    z: -7.8,
    yaw: 0,
    width: 4.4,
    depth: 3.2,
    wallSide: 'right'
  }
  const customAnchor = computeBridgeAnchor(customRoom, idx.hub)
  assert.equal(customAnchor.side, 'front')
  approx(customAnchor.gate.x, -Math.min(1.65, 2.2 * 0.6), 1e-6)
  approx(customAnchor.gate.z, 1.6 - 0.024, 1e-6)
  approx(customAnchor.approach.x, customAnchor.gate.x, 1e-6)
  approx(customAnchor.approach.z, 1.6 - 0.605, 1e-6)

  // World gate coinciding with hub center must not produce NaN
  const coincidentRoom = {
    id: 'room-workshop',
    theme: 'workshop',
    x: 0,
    z: -(1.6 - 0.024),
    yaw: 0,
    width: 4.4,
    depth: 3.2,
    wallSide: 'right'
  }
  // Place gate exactly on hub center
  const offsetGate = computeBridgeAnchor(coincidentRoom, {
    ...idx.hub,
    x: -Math.min(1.65, 2.2 * 0.6),
    z: 0
  })
  assert.ok(Number.isFinite(offsetGate.hubEnd.x) && Number.isFinite(offsetGate.hubEnd.z))
  approx(offsetGate.hubEnd.x, -Math.min(1.65, 2.2 * 0.6), 1e-6)
  approx(offsetGate.hubEnd.z, 2.53, 1e-6)

  // Invalid inputs throw
  assert.throws(() => computeBridgeAnchor(idx.hub, idx.hub))
  assert.throws(() => computeBridgeAnchor(research, research))
  assert.throws(() => computeBridgeAnchor({ ...research, wallSide: 'back' }, idx.hub))
  assert.throws(() => computeBridgeAnchor({ ...research, yaw: NaN }, idx.hub))
})
