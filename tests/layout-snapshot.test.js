import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorld, indexWorld } from '../src/world.js'
import { captureLayout, restoreLayout } from '../src/layout-snapshot.js'

function moveRoom(world, id, x, z) {
  const room = world.rooms.find(item => item.id === id)
  assert.ok(room, `missing room ${id}`)
  room.x = x
  room.z = z
  return room
}

function getRoom(world, id) {
  return world.rooms.find(item => item.id === id)
}

function setSnapshotRoom(snapshot, id, patch) {
  const entry = snapshot.rooms.find(item => item.id === id)
  assert.ok(entry, `missing snapshot room ${id}`)
  Object.assign(entry, patch)
  return entry
}

test('captureLayout outputs version 1 JSON with only id, x, z for movable rooms', () => {
  const world = createWorld()
  const before = JSON.stringify(world)
  const snapshot = captureLayout(world)

  assert.equal(JSON.stringify(world), before)
  assert.deepEqual(Object.keys(snapshot).sort(), ['rooms', 'version'])
  assert.equal(snapshot.version, 1)
  assert.equal(snapshot.rooms.length, 4)

  const movableIds = world.bridges.map(bridge => bridge.fromId).sort()
  assert.deepEqual(snapshot.rooms.map(room => room.id).sort(), movableIds)
  for (const entry of snapshot.rooms) {
    assert.deepEqual(Object.keys(entry).sort(), ['id', 'x', 'z'])
    const room = getRoom(world, entry.id)
    assert.equal(entry.x, room.x)
    assert.equal(entry.z, room.z)
  }
  assert.equal(snapshot.rooms.some(room => room.id === 'room-meeting'), false)
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot)), snapshot)
})

test('restoreLayout matches rooms by ID across JSON roundtrip, reordering, and renaming', () => {
  const source = createWorld()
  const targets = {
    'room-research': [-9.25, -7.5],
    'room-design': [8.4, -6.1],
    'room-dev': [-11.5, 9.2],
    'room-lab': [10.8, 8.75]
  }
  for (const [id, [x, z]] of Object.entries(targets)) {
    moveRoom(source, id, x, z)
  }

  const snapshot = JSON.parse(JSON.stringify(captureLayout(source)))
  snapshot.rooms = [snapshot.rooms[2], snapshot.rooms[0], snapshot.rooms[3], snapshot.rooms[1]]

  const target = createWorld()
  target.rooms = [target.rooms[4], target.rooms[3], target.rooms[1], target.rooms[0], target.rooms[2]]
  target.stations.reverse()
  target.objects.reverse()
  target.agents.reverse()
  target.bridges.reverse()
  getRoom(target, 'room-research').name = '新研究室'
  getRoom(target, 'room-design').name = '新设计室'
  getRoom(target, 'room-dev').name = '新开发室'
  getRoom(target, 'room-lab').name = '新实验室'
  target.agents[0].name = '新芽'

  const targetBefore = JSON.stringify(target)
  const snapshotBefore = JSON.stringify(snapshot)
  const restored = restoreLayout(target, snapshot)

  assert.equal(JSON.stringify(target), targetBefore)
  assert.equal(JSON.stringify(snapshot), snapshotBefore)
  assert.deepEqual(restored.rooms.map(room => room.id), target.rooms.map(room => room.id))

  const index = indexWorld(restored)
  for (const [id, [x, z]] of Object.entries(targets)) {
    assert.equal(index.rooms.get(id).x, x)
    assert.equal(index.rooms.get(id).z, z)
  }
  assert.equal(index.rooms.get('room-research').name, '新研究室')
  assert.equal(index.hub.x, 0)
  assert.equal(index.hub.z, 0)
  assert.equal(index.hub.yaw, 0)
})

test('source world, snapshot, and restored world stay fully isolated', () => {
  const source = createWorld()
  moveRoom(source, 'room-research', -7.2, -6.3)
  const snapshot = captureLayout(source)
  const snapshotAfterCapture = JSON.stringify(snapshot)

  moveRoom(source, 'room-research', -12.1, -10.4)
  source.bridges[0].gate.x = 9.9
  assert.equal(JSON.stringify(snapshot), snapshotAfterCapture)

  const base = createWorld()
  const baseBefore = JSON.stringify(base)
  const restored = restoreLayout(base, snapshot)

  assert.equal(getRoom(restored, 'room-research').x, -7.2)
  assert.equal(getRoom(restored, 'room-research').z, -6.3)
  assert.deepEqual(restored.stations, base.stations)
  assert.deepEqual(restored.objects, base.objects)
  assert.deepEqual(restored.agents, base.agents)
  assert.deepEqual(restored.bridges, base.bridges)

  const restoredRoom = getRoom(restored, 'room-research')
  const baseRoom = getRoom(base, 'room-research')
  assert.equal(restoredRoom.name, baseRoom.name)
  assert.equal(restoredRoom.theme, baseRoom.theme)
  assert.equal(restoredRoom.yaw, baseRoom.yaw)
  assert.equal(restoredRoom.wall, baseRoom.wall)
  assert.equal(restoredRoom.accent, baseRoom.accent)

  restoredRoom.x = -13
  restored.agents[0].name = '改名'
  restored.stations[0].x = 3
  restored.objects[0].width = 4
  restored.bridges[0].gate.x = 5

  assert.equal(JSON.stringify(base), baseBefore)
  assert.equal(JSON.stringify(snapshot), snapshotAfterCapture)
  assert.equal(getRoom(source, 'room-research').x, -12.1)
})

test('restoreLayout rejects unsupported versions, malformed shapes, and invalid room IDs without mutating inputs', () => {
  const cases = [
    ['null snapshot', () => null, /snapshot|object/i],
    ['array snapshot', () => [], /snapshot|object/i],
    ['string snapshot', () => '{}', /snapshot|object/i],
    ['date snapshot', () => new Date(), /snapshot|object/i],
    ['version 2', s => ({ ...s, version: 2 }), /version/i],
    ['version 0', s => ({ ...s, version: 0 }), /version/i],
    ['string version', s => ({ ...s, version: '1' }), /version/i],
    ['object version with null toString', s => ({ ...s, version: JSON.parse('{"toString":null}') }), /version/i],
    ['null-prototype object version', s => ({ ...s, version: Object.create(null) }), /version/i],
    ['missing version', s => ({ rooms: s.rooms }), /version/i],
    ['extra top-level key', s => ({ ...s, extra: true }), /extra/i],
    ['rooms not array', s => ({ ...s, rooms: {} }), /rooms/i],
    ['missing rooms', s => ({ version: 1 }), /rooms/i],
    ['sparse rooms array', s => {
      const rooms = s.rooms.slice()
      delete rooms[1]
      return { ...s, rooms }
    }, /rooms\[1\]|object/i],
    ['null room entry', s => { s.rooms[0] = null; return s }, /rooms\[0\]|object/i],
    ['array room entry', s => { s.rooms[0] = ['room-research', -5, -4]; return s }, /rooms\[0\]|object/i],
    ['extra room field', s => { setSnapshotRoom(s, 'room-research', { name: '研究室' }); return s }, /name|extra/i],
    ['missing x field', s => { delete s.rooms[0].x; return s }, /room-research|x/i],
    ['missing z field', s => { delete s.rooms[0].z; return s }, /room-research|z/i],
    ['missing id field', s => { delete s.rooms[0].id; return s }, /id/i],
    ['non-string id', s => { s.rooms[0].id = 123; return s }, /id/i],
    ['missing room-lab', s => ({ ...s, rooms: s.rooms.filter(r => r.id !== 'room-lab') }), /room-lab/i],
    ['duplicate room-research', s => { s.rooms.push({ ...s.rooms[0] }); return s }, /duplicate.*room-research/i],
    ['duplicate replacing room-lab', s => {
      const lab = s.rooms.find(r => r.id === 'room-lab')
      lab.id = 'room-research'
      return s
    }, /duplicate.*room-research/i],
    ['unknown room', s => {
      s.rooms.push({ id: 'room-library', x: -5, z: -4 })
      return s
    }, /unknown.*room-library/i],
    ['unknown room replacing room-research', s => {
      setSnapshotRoom(s, 'room-research', { id: 'room-library' })
      return s
    }, /unknown.*room-library/i],
    ['meeting room included', s => {
      s.rooms.push({ id: 'room-meeting', x: 0, z: 0 })
      return s
    }, /room-meeting/i],
    ['meeting room replacing room-dev', s => {
      setSnapshotRoom(s, 'room-dev', { id: 'room-meeting' })
      return s
    }, /room-meeting/i]
  ]

  for (const [label, makeBad, pattern] of cases) {
    const world = createWorld()
    const snapshot = makeBad(captureLayout(world))
    const worldBefore = JSON.stringify(world)
    const snapshotBefore = snapshot && typeof snapshot === 'object' ? JSON.stringify(snapshot) : undefined

    assert.throws(() => restoreLayout(world, snapshot), pattern, label)
    assert.equal(JSON.stringify(world), worldBefore, `${label} mutated world`)
    if (snapshotBefore !== undefined) {
      assert.equal(JSON.stringify(snapshot), snapshotBefore, `${label} mutated snapshot`)
    }
  }
})

test('restoreLayout enforces coordinate types, finiteness, and bounds with boundary inclusive', () => {
  const world = createWorld()
  const boundsSnapshot = captureLayout(world)
  setSnapshotRoom(boundsSnapshot, 'room-research', { x: -14, z: -12 })
  setSnapshotRoom(boundsSnapshot, 'room-design', { x: 14, z: -12 })
  setSnapshotRoom(boundsSnapshot, 'room-dev', { x: -14, z: 12 })
  setSnapshotRoom(boundsSnapshot, 'room-lab', { x: 14, z: 12 })

  const atBounds = restoreLayout(world, boundsSnapshot)
  const index = indexWorld(atBounds)
  assert.deepEqual([index.rooms.get('room-research').x, index.rooms.get('room-research').z], [-14, -12])
  assert.deepEqual([index.rooms.get('room-design').x, index.rooms.get('room-design').z], [14, -12])
  assert.deepEqual([index.rooms.get('room-dev').x, index.rooms.get('room-dev').z], [-14, 12])
  assert.deepEqual([index.rooms.get('room-lab').x, index.rooms.get('room-lab').z], [14, 12])

  const invalidCoords = [
    ['string x', { x: '-5.48' }],
    ['string z', { z: '4.53' }],
    ['NaN x', { x: NaN }],
    ['Infinity z', { z: Infinity }],
    ['-Infinity x', { x: -Infinity }],
    ['null x', { x: null }],
    ['boolean z', { z: true }],
    ['x below -14', { x: -14.01 }],
    ['x above 14', { x: 14.01 }],
    ['z below -12', { z: -12.01 }],
    ['z above 12', { z: 12.01 }]
  ]

  for (const [label, patch] of invalidCoords) {
    const target = createWorld()
    const snapshot = captureLayout(target)
    setSnapshotRoom(snapshot, 'room-research', { x: -9, z: -8 })
    setSnapshotRoom(snapshot, 'room-dev', patch)
    const before = JSON.stringify(target)

    assert.throws(() => restoreLayout(target, snapshot), /room-dev/, label)
    assert.equal(JSON.stringify(target), before, `${label} partially mutated world`)
  }
})

test('captureLayout and restoreLayout allow valid cross-quadrant and axis positions', () => {
  const axisWorld = createWorld()
  moveRoom(axisWorld, 'room-research', 0, -7.8)
  moveRoom(axisWorld, 'room-design', 6.5, -4.29)
  moveRoom(axisWorld, 'room-lab', 0, 8.2)
  const axisBefore = JSON.stringify(axisWorld)
  const axisSnapshot = JSON.parse(JSON.stringify(captureLayout(axisWorld)))
  assert.equal(JSON.stringify(axisWorld), axisBefore)

  const target = createWorld()
  const targetBefore = JSON.stringify(target)
  const restoredAxis = restoreLayout(target, axisSnapshot)
  assert.equal(JSON.stringify(target), targetBefore)
  assert.equal(getRoom(restoredAxis, 'room-research').x, 0)
  assert.equal(getRoom(restoredAxis, 'room-research').z, -7.8)
  assert.equal(getRoom(restoredAxis, 'room-design').x, 6.5)
  assert.equal(getRoom(restoredAxis, 'room-lab').x, 0)
  assert.equal(getRoom(restoredAxis, 'room-lab').z, 8.2)

  const swappedWorld = createWorld()
  moveRoom(swappedWorld, 'room-research', 5.48, -4.29)
  moveRoom(swappedWorld, 'room-design', -5.48, -4.29)
  const swappedSnapshot = JSON.parse(JSON.stringify(captureLayout(swappedWorld)))
  const restoredSwapped = restoreLayout(createWorld(), swappedSnapshot)
  assert.deepEqual(
    [getRoom(restoredSwapped, 'room-research').x, getRoom(restoredSwapped, 'room-research').z],
    [5.48, -4.29]
  )
  assert.deepEqual(
    [getRoom(restoredSwapped, 'room-design').x, getRoom(restoredSwapped, 'room-design').z],
    [-5.48, -4.29]
  )
})

test('restoring the same snapshot repeatedly is idempotent', () => {
  const world = createWorld()
  const snapshot = captureLayout(world)
  setSnapshotRoom(snapshot, 'room-research', { x: -8.5, z: -7.25 })
  setSnapshotRoom(snapshot, 'room-lab', { x: 9.75, z: 6.5 })

  const once = restoreLayout(world, snapshot)
  const twice = restoreLayout(world, snapshot)
  const chained = restoreLayout(once, snapshot)

  assert.deepEqual(twice, once)
  assert.deepEqual(chained, once)
  assert.deepEqual(
    [once.rooms.length, once.stations.length, once.agents.length, once.objects.length, once.bridges.length],
    [5, 6, 6, 7, 4]
  )
})

test('captureLayout and restoreLayout reject invalid worlds', () => {
  const badWorld = createWorld()
  badWorld.version = 2
  const validSnapshot = captureLayout(createWorld())

  assert.throws(() => captureLayout(badWorld), /version/i)
  assert.throws(() => restoreLayout(badWorld, validSnapshot), /version/i)
})

test('restoreLayout handles tiny non-colliding coordinates and repeated restore without underflow', () => {
  const source = createWorld()
  moveRoom(source, 'room-research', -1e-200, -9.2)
  const snapshot = JSON.parse(JSON.stringify(captureLayout(source)))

  const first = restoreLayout(createWorld(), snapshot)
  const second = restoreLayout(first, snapshot)

  assert.equal(getRoom(first, 'room-research').x, -1e-200)
  assert.equal(getRoom(first, 'room-research').z, -9.2)
  assert.deepEqual(second, first)
})

test('restoreLayout validates the resulting layout instead of stale target coordinates', () => {
  const originalSnapshot = captureLayout(createWorld())
  const hubCollisionSnapshot = captureLayout(createWorld())
  setSnapshotRoom(hubCollisionSnapshot, 'room-research', { x: 0, z: -2.5 })
  const roomCollisionSnapshot = captureLayout(createWorld())
  setSnapshotRoom(roomCollisionSnapshot, 'room-research', { x: 5.48, z: -4.29 })

  const collidingTarget = createWorld()
  moveRoom(collidingTarget, 'room-research', 0, -2.5)
  const targetBefore = JSON.stringify(collidingTarget)

  assert.throws(() => restoreLayout(collidingTarget, hubCollisionSnapshot), /room-research/)
  assert.throws(() => restoreLayout(collidingTarget, roomCollisionSnapshot), /room-research/)
  assert.equal(JSON.stringify(collidingTarget), targetBefore)

  const recovered = restoreLayout(collidingTarget, originalSnapshot)
  assert.equal(getRoom(recovered, 'room-research').x, -5.48)
  assert.equal(getRoom(recovered, 'room-research').z, -4.29)
  assert.equal(JSON.stringify(collidingTarget), targetBefore)
})

test('captureLayout and restoreLayout reject out-of-bounds, room overlaps, and hub collisions without mutating inputs', () => {
  const invalidCases = [
    ['x below -14', -14.01, -4.29],
    ['x above 14', 14.01, -4.29],
    ['z below -12', -5.48, -12.01],
    ['z above 12', -5.48, 12.01],
    ['overlap with room-design', 5.48, -4.29],
    ['overlap with central hub', 0, -2.5],
    ['same-quadrant overlap with central hub', -2.5, -2.5],
    ['rotated corner hitting central hub', 0, -5],
    ['zero clearance overlap with hub', 0, -4.29]
  ]

  for (const [label, x, z] of invalidCases) {
    const world = createWorld()
    moveRoom(world, 'room-research', x, z)
    const worldBefore = JSON.stringify(world)

    assert.throws(() => captureLayout(world), /room-research/, `captureLayout: ${label}`)
    assert.equal(JSON.stringify(world), worldBefore, `captureLayout mutated world for ${label}`)

    const target = createWorld()
    const snapshot = captureLayout(target)
    setSnapshotRoom(snapshot, 'room-research', { x, z })
    const targetBefore = JSON.stringify(target)
    const snapshotBefore = JSON.stringify(snapshot)

    assert.throws(() => restoreLayout(target, snapshot), /room-research/, `restoreLayout: ${label}`)
    assert.equal(JSON.stringify(target), targetBefore, `restoreLayout mutated target for ${label}`)
    assert.equal(JSON.stringify(snapshot), snapshotBefore, `restoreLayout mutated snapshot for ${label}`)
  }
})

test('captureLayout and restoreLayout support an extra workshop room with JSON roundtrip and collision checks', () => {
  const makeWorkshopWorld = (x = 0, z = -8.2) => {
    const world = createWorld()
    world.rooms.push({
      id: 'room-workshop',
      theme: 'workshop',
      name: '木工坊',
      x,
      z,
      yaw: 0,
      width: 4.4,
      depth: 3.2,
      wallSide: 'right',
      wall: 0xf4d4bd,
      accent: 0xc97b52
    })
    world.bridges.push({
      id: 'bridge-workshop',
      fromId: 'room-workshop',
      toId: 'room-meeting',
      gate: { x: -1.32, z: 1.576 },
      approach: { x: -1.32, z: 0.995 }
    })
    return world
  }

  const world = makeWorkshopWorld(0, -8.2)
  const snapshot = JSON.parse(JSON.stringify(captureLayout(world)))
  assert.equal(snapshot.version, 1)
  assert.equal(snapshot.rooms.length, 5)
  assert.ok(snapshot.rooms.some(room => room.id === 'room-workshop' && room.x === 0 && room.z === -8.2))
  assert.equal(snapshot.rooms.some(room => room.id === 'room-meeting'), false)

  setSnapshotRoom(snapshot, 'room-workshop', { x: 11, z: 0 })
  const base = makeWorkshopWorld(0, -8.2)
  const baseBefore = JSON.stringify(base)
  const restored = restoreLayout(base, snapshot)
  assert.equal(JSON.stringify(base), baseBefore)
  assert.deepEqual(
    [getRoom(restored, 'room-workshop').x, getRoom(restored, 'room-workshop').z],
    [11, 0]
  )
  assert.deepEqual(restoreLayout(restored, snapshot), restored)

  const colliding = makeWorkshopWorld(-5.48, -4.29)
  const collidingBefore = JSON.stringify(colliding)
  assert.throws(() => captureLayout(colliding), /room-workshop/)
  assert.equal(JSON.stringify(colliding), collidingBefore)

  const badSnapshot = captureLayout(base)
  setSnapshotRoom(badSnapshot, 'room-workshop', { x: 0, z: -2.5 })
  assert.throws(() => restoreLayout(base, badSnapshot), /room-workshop/)
  assert.equal(JSON.stringify(base), baseBefore)
})

test('restoreLayout reports version field for non-coercible symbol version', () => {
  const world = createWorld()
  const snapshot = captureLayout(world)
  snapshot.version = Symbol('1')
  const worldBefore = JSON.stringify(world)

  assert.throws(() => restoreLayout(world, snapshot), /version/i)
  assert.equal(JSON.stringify(world), worldBefore)
})
