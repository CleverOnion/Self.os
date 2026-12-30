import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorld, indexWorld } from '../src/world.js'
import { validateWorldLayout, computeBridgeAnchor, WORLD_BOUNDS } from '../src/world-geometry.js'
import { listAssets, validateCatalogObject, validateRoomObjects } from '../src/asset-catalog.js'
import {
  MAX_CUSTOM_ROOMS,
  MAX_ROOM_OBJECTS,
  MAX_HISTORY,
  findOpenRoomSlot,
  findOpenObjectSlot,
  createBuildSession
} from '../src/world-builder.js'

const PROTECTED_ROOMS = ['room-research', 'room-design', 'room-dev', 'room-lab', 'room-meeting']

function makeCustomRoomWithBridge(world, id, x, z, extra = {}) {
  const index = indexWorld(world)
  const room = {
    id,
    theme: 'workshop',
    name: id,
    x,
    z,
    yaw: 0,
    width: 4.4,
    depth: 3.2,
    wallSide: 'right',
    wall: 0xdde5ef,
    accent: 0x5c85b5,
    ...extra
  }
  const anchor = computeBridgeAnchor(room, index.hub)
  const bridge = {
    id: 'bridge-' + id,
    fromId: id,
    toId: index.hub.id,
    gate: { x: anchor.gate.x, z: anchor.gate.z },
    approach: { x: anchor.approach.x, z: anchor.approach.z }
  }
  return { room, bridge }
}

function enrichedStationsFor(world, roomId) {
  const index = indexWorld(world)
  return world.stations
    .filter(s => s.roomId === roomId)
    .map(s => ({ ...s, deskWidth: index.desks.get(s.id)?.width }))
}

test('exports expected builder constants', () => {
  assert.equal(MAX_CUSTOM_ROOMS, 6)
  assert.equal(MAX_ROOM_OBJECTS, 12)
  assert.equal(MAX_HISTORY, 50)
})

test('findOpenRoomSlot finds valid non-colliding slots across multiple additions without mutating world', () => {
  const world = createWorld()
  const before = structuredClone(world)

  const slots = []
  const working = structuredClone(world)
  for (let i = 1; i <= 5; i++) {
    const slot = findOpenRoomSlot(working, { width: 4.4, depth: 3.2, yaw: 0, wallSide: 'right' })
    assert.ok(slot, 'expected open slot #' + i)
    assert.equal(Number.isFinite(slot.x), true)
    assert.equal(Number.isFinite(slot.z), true)
    const { room, bridge } = makeCustomRoomWithBridge(working, 'room-slot-test-' + i, slot.x, slot.z)
    working.rooms.push(room)
    working.bridges.push(bridge)
    assert.equal(validateWorldLayout(working).valid, true)
    slots.push(slot)
  }

  assert.deepEqual(world, before)
  assert.equal(new Set(slots.map(s => `${s.x},${s.z}`)).size, slots.length)
})

test('findOpenRoomSlot falls back to grid scan when preset slots are blocked and returns null when full', () => {
  const world = createWorld()
  const tightSlot = findOpenRoomSlot(
    world,
    { width: 4.4, depth: 3.2 },
    { bounds: { maxX: 6.5, maxZ: 5.5 } }
  )
  assert.equal(tightSlot, null)

  // Block default upper preset (0, -7.8) and verify deterministic fallback works
  const blocked = structuredClone(world)
  const { room, bridge } = makeCustomRoomWithBridge(blocked, 'room-blocker', 0, -7.8, { width: 4.4, depth: 3.2 })
  blocked.rooms.push(room)
  blocked.bridges.push(bridge)
  const before = structuredClone(blocked)

  const next = findOpenRoomSlot(blocked, { width: 4.4, depth: 3.2 })
  assert.ok(next)
  assert.deepEqual(blocked, before)
  const check = makeCustomRoomWithBridge(blocked, 'room-next', next.x, next.z)
  blocked.rooms.push(check.room)
  blocked.bridges.push(check.bridge)
  assert.equal(validateWorldLayout(blocked).valid, true)

  // Verify invalid world throws
  assert.throws(() => findOpenRoomSlot({ version: 2 }, {}), /Invalid world/i)
  // Verify bounds still respected
  assert.equal(Math.abs(next.x) <= WORLD_BOUNDS.maxX && Math.abs(next.z) <= WORLD_BOUNDS.maxZ, true)
})

test('findOpenObjectSlot places floor and wall assets safely without overlapping desks or existing items', () => {
  const world = createWorld()
  const index = indexWorld(world)
  const devRoom = index.rooms.get('room-dev')
  const devStations = enrichedStationsFor(world, 'room-dev')
  const roomBefore = structuredClone(devRoom)
  const stationsBefore = structuredClone(devStations)

  // Floor items respect wide dev desk (3.34m): at most 4 workbenches (1.8x0.8) fit in front of it
  const placedFloor = []
  for (let i = 1; i <= 4; i++) {
    const slot = findOpenObjectSlot(devRoom, placedFloor, devStations, 'workbench')
    assert.ok(slot, 'expected floor slot #' + i)
    assert.equal(slot.y, 0)
    const obj = { id: 'obj-wb-' + i, kind: 'workbench', roomId: devRoom.id, ...slot }
    validateCatalogObject(obj, devRoom)
    placedFloor.push(obj)
    const check = validateRoomObjects(devRoom, placedFloor, devStations)
    assert.equal(check.valid, true, JSON.stringify(check.conflicts))
  }
  assert.equal(findOpenObjectSlot(devRoom, placedFloor, devStations, 'workbench'), null)
  assert.deepEqual(devRoom, roomBefore)
  assert.deepEqual(devStations, stationsBefore)

  // Prefer avoiding front center zone while space exists elsewhere
  const smallRoom = { id: 'room-custom-1', theme: 'workshop', x: 0, z: -7.8, yaw: 0, width: 4.4, depth: 3.2 }
  const firstSlot = findOpenObjectSlot(smallRoom, [], [], 'plant')
  assert.ok(firstSlot)
  const inFrontCenter = Math.abs(firstSlot.x) < 0.9 && firstSlot.z > smallRoom.depth / 2 - 1.1
  assert.equal(inFrontCenter, false)

  // Fill a tiny room until no floor slot remains
  const tinyRoom = { id: 'room-tiny', theme: 'workshop', x: 0, z: -7.8, yaw: 0, width: 2.5, depth: 2.3 }
  const tinyObjects = []
  let guard = 0
  while (guard++ < 30) {
    const slot = findOpenObjectSlot(tinyRoom, tinyObjects, [], 'workbench')
    if (!slot) break
    tinyObjects.push({ id: 'obj-tiny-' + guard, kind: 'workbench', roomId: tinyRoom.id, ...slot })
  }
  assert.ok(tinyObjects.length >= 1)
  assert.equal(findOpenObjectSlot(tinyRoom, tinyObjects, [], 'workbench'), null)

  // Wall items scan back wall and avoid horizontal x overlap
  const wallItems = []
  for (let i = 1; i <= 4; i++) {
    const slot = findOpenObjectSlot(devRoom, wallItems, devStations, 'poster')
    assert.ok(slot, 'expected wall slot #' + i)
    const obj = { id: 'obj-poster-' + i, kind: 'poster', roomId: devRoom.id, ...slot }
    const validated = validateCatalogObject(obj, devRoom)
    for (const prev of wallItems) {
      const gap = Math.abs(validated.x - prev.x) - (validated.width + prev.width) / 2
      assert.equal(gap >= -1e-6, true, 'wall items overlapped')
    }
    wallItems.push(validated)
  }
  assert.equal(findOpenObjectSlot(devRoom, wallItems, devStations, 'noticeboard'), null)

  // Accepts world.objects directly (ignores desk/board and other rooms)
  const withWorldObjects = findOpenObjectSlot(devRoom, world.objects, devStations, 'plant')
  assert.ok(withWorldObjects)

  // Rejects meeting room and unknown kinds
  assert.throws(() => findOpenObjectSlot(index.hub, [], [], 'plant'), /meeting|room/i)
  assert.throws(() => findOpenObjectSlot(devRoom, [], [], 'unknown-kind'), /kind|asset/i)
})

test('createBuildSession isolates initial and returned state and rejects invalid worlds', () => {
  assert.throws(() => createBuildSession({ version: 2 }), /Invalid world/i)

  const initial = createWorld()
  const session = createBuildSession(initial)
  initial.rooms[0].name = '外部篡改'
  const state = session.getState()
  assert.notEqual(state.world.rooms[0].name, '外部篡改')
  assert.equal(state.canUndo, false)
  assert.equal(state.canRedo, false)
  assert.equal(state.undoCount, 0)
  assert.equal(state.redoCount, 0)
  assert.equal(state.customRoomCount, 0)
  assert.equal(state.customObjectCount, 0)

  state.world.rooms[0].x = 999
  assert.notEqual(session.getState().world.rooms[0].x, 999)
})

test('addRoom allocates unique stable IDs, creates bridge, enforces limits, and protects built-in rooms', () => {
  const session = createBuildSession(createWorld(), { maxCustomRooms: 2 })

  const r1 = session.addRoom()
  assert.equal(r1.ok, true)
  assert.equal(r1.room.id, 'room-custom-1')
  assert.equal(r1.room.name, '工坊 1')
  assert.equal(r1.bridge.id, 'bridge-room-custom-1')
  assert.equal(r1.bridge.fromId, 'room-custom-1')
  assert.equal(r1.bridge.toId, 'room-meeting')
  assert.equal(r1.canUndo, true)
  assert.equal(r1.canRedo, false)
  assert.equal(validateWorldLayout(r1.world).valid, true)

  const r2 = session.addRoom({ name: '木工坊', width: 4.0, depth: 3.0 })
  assert.equal(r2.ok, true)
  assert.equal(r2.room.id, 'room-custom-2')
  assert.equal(r2.room.name, '木工坊')
  assert.equal(validateWorldLayout(r2.world).valid, true)

  // Over limit rejected without changing state
  const r3 = session.addRoom()
  assert.equal(r3.ok, false)
  assert.equal(session.getState().customRoomCount, 2)
  assert.equal(session.getState().undoCount, 2)

  // Built-in rooms cannot be deleted
  for (const id of PROTECTED_ROOMS) {
    const res = session.removeRoom(id)
    assert.equal(res.ok, false)
    assert.equal(res.reason, 'protected')
  }
  assert.equal(session.removeRoom('room-missing').ok, false)
  assert.equal(session.removeRoom('room-missing').reason, 'not-found')

  // Reject out-of-bounds / overlapping explicit positions
  const limited = createBuildSession(createWorld())
  const oob = limited.addRoom({ x: 99, z: 0 })
  assert.equal(oob.ok, false)
  assert.equal(limited.getState().undoCount, 0)

  const overlap = limited.addRoom({ x: 0, z: 0 })
  assert.equal(overlap.ok, false)
  assert.equal(limited.getState().undoCount, 0)

  // Tight bounds return no-space with required reason and message
  const full = createBuildSession(createWorld(), { bounds: { maxX: 6.5, maxZ: 5.5 } })
  const noSpace = full.addRoom()
  assert.equal(noSpace.ok, false)
  assert.equal(noSpace.reason, 'no-space')
  assert.equal(typeof noSpace.message, 'string')
  assert.ok(noSpace.message.length > 0)
  assert.equal(full.getState().undoCount, 0)
})

test('addRoom skips already occupied custom IDs and supports custom object placement and cascading removal', () => {
  const base = createWorld()
  const { room, bridge } = makeCustomRoomWithBridge(base, 'room-custom-1', 0, -7.8)
  base.rooms.push(room)
  base.bridges.push(bridge)

  const session = createBuildSession(base)
  const r2 = session.addRoom()
  assert.equal(r2.ok, true)
  assert.equal(r2.room.id, 'room-custom-2')

  // Add all 8 catalog kinds across built-in and custom rooms
  const kinds = listAssets().map(a => a.kind)
  const addedIds = []
  for (let i = 0; i < kinds.length; i++) {
    const targetRoomId = i < 4 ? 'room-custom-2' : 'room-research'
    const res = session.addObject({ roomId: targetRoomId, kind: kinds[i] })
    assert.equal(res.ok, true, `failed adding ${kinds[i]}: ${res.message}`)
    assert.equal(res.object.id, 'obj-custom-' + (i + 1))
    addedIds.push(res.object.id)
  }
  assert.equal(session.getState().customObjectCount, 8)

  // Removing room-custom-2 also removes its bridge and all 4 objects inside it
  const removed = session.removeRoom('room-custom-2')
  assert.equal(removed.ok, true)
  assert.equal(removed.removedRoomId, 'room-custom-2')
  assert.deepEqual(removed.removedObjectIds.sort(), addedIds.slice(0, 4).sort())
  assert.equal(removed.world.rooms.some(r => r.id === 'room-custom-2'), false)
  assert.equal(removed.world.bridges.some(b => b.fromId === 'room-custom-2'), false)
  assert.equal(removed.world.objects.some(o => o.roomId === 'room-custom-2'), false)
  assert.equal(session.getState().customObjectCount, 4)
})

test('addObject and removeObject enforce protection, room limits, desk collision, and invalid placements', () => {
  const session = createBuildSession(createWorld(), { maxRoomObjects: 2 })

  // Cannot place in meeting room or unknown room or unknown kind
  assert.equal(session.addObject({ roomId: 'room-meeting', kind: 'plant' }).ok, false)
  assert.equal(session.addObject({ roomId: 'room-none', kind: 'plant' }).ok, false)
  assert.equal(session.addObject({ roomId: 'room-dev', kind: 'desk' }).ok, false)

  // Explicit overlap with dev desk (center x=0.12, z=-0.77, width=3.34)
  const hitDesk = session.addObject({ roomId: 'room-dev', kind: 'workbench', x: 1.4, z: -0.77 })
  assert.equal(hitDesk.ok, false)
  assert.equal(hitDesk.reason, 'invalid-placement')
  assert.equal(session.getState().undoCount, 0)

  // Explicit out-of-bounds
  const oob = session.addObject({ roomId: 'room-dev', kind: 'plant', x: 9.9, z: 0 })
  assert.equal(oob.ok, false)
  assert.equal(oob.reason, 'invalid-placement')
  assert.equal(session.getState().undoCount, 0)

  // Add 2 objects to room-dev then hit limit
  const o1 = session.addObject({ roomId: 'room-dev', kind: 'plant' })
  const o2 = session.addObject({ roomId: 'room-dev', kind: 'poster' })
  assert.equal(o1.ok, true)
  assert.equal(o2.ok, true)
  const o3 = session.addObject({ roomId: 'room-dev', kind: 'lamp' })
  assert.equal(o3.ok, false)
  assert.equal(session.getState().customObjectCount, 2)

  // Protected built-in desk & board cannot be deleted
  const delDesk = session.removeObject('desk-dev-main')
  assert.equal(delDesk.ok, false)
  assert.equal(delDesk.reason, 'protected')
  const delBoard = session.removeObject('board-meeting')
  assert.equal(delBoard.ok, false)
  assert.equal(delBoard.reason, 'protected')
  const delMissing = session.removeObject('obj-none')
  assert.equal(delMissing.ok, false)
  assert.equal(delMissing.reason, 'not-found')

  // Can delete custom catalog object
  const delCustom = session.removeObject(o1.object.id)
  assert.equal(delCustom.ok, true)
  assert.equal(delCustom.removedObjectId, o1.object.id)
  assert.equal(session.getState().customObjectCount, 1)
})

test('addObject preserves optional binding including explicit null and isolates binding copies', () => {
  const session = createBuildSession(createWorld())
  const inputBinding = { app: 'notes' }
  const withBinding = session.addObject({
    roomId: 'room-dev',
    kind: 'terminal',
    binding: inputBinding
  })
  assert.equal(withBinding.ok, true)
  inputBinding.app = 'inbox'
  assert.deepEqual(withBinding.object.binding, { app: 'notes' })
  assert.deepEqual(
    session.getState().world.objects.find(o => o.id === withBinding.object.id).binding,
    { app: 'notes' }
  )

  const explicitNull = session.addObject({
    roomId: 'room-dev',
    kind: 'noticeboard',
    binding: null
  })
  assert.equal(explicitNull.ok, true)
  assert.equal(Object.hasOwn(explicitNull.object, 'binding'), true)
  assert.equal(explicitNull.object.binding, null)

  const omitted = session.addObject({
    roomId: 'room-dev',
    kind: 'plant'
  })
  assert.equal(omitted.ok, true)
  assert.equal(Object.hasOwn(omitted.object, 'binding'), false)

  const invalid = session.addObject({
    roomId: 'room-dev',
    kind: 'lamp',
    binding: { app: 'unknown' }
  })
  assert.equal(invalid.ok, false)
})

test('undo and redo restore full world snapshots, clear redo on new mutation, and enforce maxHistory', () => {
  const session = createBuildSession(createWorld(), { maxHistory: 3 })
  const s0 = session.getState().world

  assert.deepEqual(session.undo(), { ok: false, reason: 'empty', canUndo: false, canRedo: false })
  assert.deepEqual(session.redo(), { ok: false, reason: 'empty', canUndo: false, canRedo: false })

  const r1 = session.addRoom()
  const o1 = session.addObject({ roomId: r1.room.id, kind: 'workbench' })
  const o2 = session.addObject({ roomId: r1.room.id, kind: 'poster' })
  const del = session.removeObject(o1.object.id)
  assert.equal(r1.ok && o1.ok && o2.ok && del.ok, true)

  // maxHistory = 3 keeps only last 3 snapshots (s0 evicted)
  assert.equal(session.getState().undoCount, 3)

  const u1 = session.undo()
  assert.equal(u1.ok, true)
  assert.deepEqual(u1.world, o2.world)
  assert.equal(u1.canRedo, true)

  // Mutating returned undo world must not affect internal history
  u1.world.rooms[0].name = '被修改'
  const u2 = session.undo()
  assert.equal(u2.ok, true)
  assert.deepEqual(u2.world, o1.world)

  // Failed action must NOT clear redo stack
  const bad = session.removeRoom('room-meeting')
  assert.equal(bad.ok, false)
  assert.equal(session.getState().redoCount, 2)

  const re1 = session.redo()
  assert.equal(re1.ok, true)
  assert.deepEqual(re1.world, o2.world)

  // New successful action clears remaining redo stack
  const o3 = session.addObject({ roomId: r1.room.id, kind: 'lamp' })
  assert.equal(o3.ok, true)
  assert.equal(session.getState().canRedo, false)
  assert.equal(session.getState().redoCount, 0)

  // Check s0 is evicted from undo stack (only 3 undos available)
  assert.equal(session.undo().ok, true)
  assert.equal(session.undo().ok, true)
  assert.equal(session.undo().ok, true)
  assert.equal(session.undo().ok, false)
  assert.notDeepEqual(session.getState().world, s0)
})

test('syncWorld updates current world coordinates without clearing undo/redo history and rejects invalid worlds', () => {
  const session = createBuildSession(createWorld())
  const r1 = session.addRoom()
  assert.equal(r1.ok, true)
  assert.equal(session.getState().undoCount, 1)

  const moved = structuredClone(r1.world)
  const room = moved.rooms.find(r => r.id === r1.room.id)
  room.x = 0
  room.z = 8.0
  session.syncWorld(moved)

  const afterSync = session.getState()
  assert.equal(afterSync.world.rooms.find(r => r.id === r1.room.id).z, 8.0)
  assert.equal(afterSync.undoCount, 1)
  assert.equal(afterSync.canUndo, true)

  // Invalid external world throws and leaves state intact
  const colliding = structuredClone(moved)
  colliding.rooms.find(r => r.id === r1.room.id).x = 0
  colliding.rooms.find(r => r.id === r1.room.id).z = 0
  assert.throws(() => session.syncWorld(colliding))
  assert.equal(session.getState().world.rooms.find(r => r.id === r1.room.id).z, 8.0)
})
