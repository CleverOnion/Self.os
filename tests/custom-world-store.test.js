import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorld, indexWorld } from '../src/world.js'
import { validateWorldLayout, computeBridgeAnchor } from '../src/world-geometry.js'
import {
  CUSTOM_WORLD_KEY,
  CUSTOM_WORLD_VERSION,
  extractCustomWorld,
  mergeCustomWorld,
  createCustomWorldStore
} from '../src/custom-world-store.js'

const DESKTOP_OLD = 'self-studio-3d-v2'
const DESKTOP_NEW = 'self.os.layout.v1.desktop'
const PORTRAIT_OLD = 'self-studio-3d-v2-p'
const PORTRAIT_NEW = 'self.os.layout.v1.portrait'
const INBOX_KEY = 'self.os.inbox.v1'

function createMemoryStorage(initial = {}, options = {}) {
  const data = new Map(Object.entries(initial))
  const reads = []
  const writes = []
  const forbidden = []
  const storage = {
    getItem(key) {
      reads.push(key)
      if (options.throwOnRead?.(key)) throw new Error('read-secret-error-token')
      if (options.rawGetItem) return options.rawGetItem(key, data)
      return data.has(key) ? data.get(key) : null
    },
    setItem(key, value) {
      writes.push({ key, value })
      if (options.throwOnWrite?.(key, value)) throw new Error('quota-secret-error-token')
      data.set(key, String(value))
    },
    removeItem(key) {
      forbidden.push(['removeItem', key])
      throw new Error('removeItem must never be called')
    },
    clear() {
      forbidden.push(['clear'])
      throw new Error('clear must never be called')
    }
  }
  return { storage, data, reads, writes, forbidden }
}

function makeWorldWithCustom() {
  const world = createWorld()
  const index = indexWorld(world)
  const room = {
    id: 'room-custom-1',
    theme: 'workshop',
    name: '工坊 1',
    x: 0,
    z: -7.8,
    yaw: 0,
    width: 4.4,
    depth: 3.2,
    wallSide: 'right',
    wall: 0xdde5ef,
    accent: 0x5c85b5
  }
  const anchor = computeBridgeAnchor(room, index.hub)
  world.rooms.push(room)
  world.bridges.push({
    id: 'bridge-room-custom-1',
    fromId: room.id,
    toId: index.hub.id,
    gate: { x: anchor.gate.x, z: anchor.gate.z },
    approach: { x: anchor.approach.x, z: anchor.approach.z }
  })
  world.objects.push(
    { id: 'obj-custom-1', kind: 'workbench', roomId: room.id, x: -0.9, y: 0, z: -0.4 },
    { id: 'obj-custom-2', kind: 'poster', roomId: room.id, x: 0, y: 2.02, z: -(room.depth / 2 - 0.27) },
    { id: 'obj-custom-3', kind: 'plant', roomId: 'room-research', x: -2.0, y: 0, z: 1.0 }
  )
  return world
}

function assertNoLeak(message) {
  assert.equal(typeof message, 'string')
  for (const secret of ['secret-error-token', 'Error:', 'SyntaxError', 'raw-archive-secret']) {
    assert.equal(message.includes(secret), false, 'message leaked ' + secret + ': ' + message)
  }
}

test('exports expected storage key and version constants', () => {
  assert.equal(CUSTOM_WORLD_KEY, 'self.os.world.custom.v1')
  assert.equal(CUSTOM_WORLD_VERSION, 1)
})

test('extractCustomWorld extracts only custom rooms and catalog objects cleanly', () => {
  const world = makeWorldWithCustom()
  const before = structuredClone(world)
  const payload = extractCustomWorld(world)

  assert.deepEqual(world, before)
  assert.deepEqual(Object.keys(payload).sort(), ['objects', 'rooms', 'version'])
  assert.equal(payload.version, 1)
  assert.equal(payload.rooms.length, 1)
  assert.equal(payload.rooms[0].id, 'room-custom-1')
  assert.equal(payload.objects.length, 3)

  // Deep clone isolation
  payload.rooms[0].name = '篡改'
  payload.objects[0].x = 123
  assert.equal(world.rooms.find(r => r.id === 'room-custom-1').name, '工坊 1')
  assert.equal(world.objects.find(o => o.id === 'obj-custom-1').x, -0.9)

  assert.throws(() => extractCustomWorld({ version: 2 }), /Invalid world/i)
})

test('mergeCustomWorld reconstructs bridges, validates integrity, and isolates inputs', () => {
  const base = createWorld()
  const payload = extractCustomWorld(makeWorldWithCustom())
  const baseBefore = structuredClone(base)
  const payloadBefore = structuredClone(payload)

  const merged = mergeCustomWorld(base, payload)
  assert.deepEqual(base, baseBefore)
  assert.deepEqual(payload, payloadBefore)
  assert.equal(merged.rooms.length, base.rooms.length + 1)
  assert.equal(merged.bridges.some(b => b.fromId === 'room-custom-1'), true)
  assert.equal(merged.objects.filter(o => o.id.startsWith('obj-custom-')).length, 3)
  assert.equal(validateWorldLayout(merged).valid, true)

  // Reject malformed payloads
  const badPayloads = [
    null,
    [],
    {},
    { version: 2, rooms: [], objects: [] },
    { version: 1, rooms: 'nope', objects: [] },
    { version: 1, rooms: [], objects: null },
    { version: 1, rooms: [], objects: [], extra: 1 },
    // Protected built-in room ID
    { version: 1, rooms: [{ id: 'room-research', theme: 'workshop', name: '伪造', x: 0, z: -7.8, yaw: 0 }], objects: [] },
    // Meeting room theme
    { version: 1, rooms: [{ id: 'room-extra-hub', theme: 'meeting', name: '伪会议室', x: 0, z: -7.8, yaw: 0 }], objects: [] },
    // Duplicate custom room ID
    {
      version: 1,
      rooms: [
        { id: 'room-dup', theme: 'workshop', name: 'A', x: 0, z: -7.8, yaw: 0, width: 4, depth: 3 },
        { id: 'room-dup', theme: 'workshop', name: 'B', x: 0, z: 7.8, yaw: 0, width: 4, depth: 3 }
      ],
      objects: []
    },
    // Overlapping custom room
    {
      version: 1,
      rooms: [{ id: 'room-hit', theme: 'workshop', name: '重叠', x: 0, z: 0, yaw: 0, width: 4, depth: 3 }],
      objects: []
    },
    // Out-of-bounds room
    {
      version: 1,
      rooms: [{ id: 'room-oob', theme: 'workshop', name: '越界', x: 30, z: 0, yaw: 0, width: 4, depth: 3 }],
      objects: []
    },
    // Non-catalog object kind (desk)
    { version: 1, rooms: [], objects: [{ id: 'obj-desk', kind: 'desk', stationId: 'station-dev-main', width: 2, screen: 1 }] },
    // Overlapping floor objects
    {
      version: 1,
      rooms: [],
      objects: [
        { id: 'obj-a', kind: 'workbench', roomId: 'room-research', x: 0, y: 0, z: 1.0 },
        { id: 'obj-b', kind: 'workbench', roomId: 'room-research', x: 0.2, y: 0, z: 1.0 }
      ]
    },
    // Overlapping wide dev desk (3.34m)
    {
      version: 1,
      rooms: [],
      objects: [{ id: 'obj-hit-desk', kind: 'workbench', roomId: 'room-dev', x: 1.4, y: 0, z: -0.77 }]
    },
    // Out-of-bounds wall object
    {
      version: 1,
      rooms: [],
      objects: [{ id: 'obj-oob-wall', kind: 'poster', roomId: 'room-research', x: 8, y: 2.0, z: -1.68 }]
    }
  ]

  for (const bad of badPayloads) {
    assert.throws(() => mergeCustomWorld(base, bad), undefined, 'should reject ' + JSON.stringify(bad))
  }
})

test('missing key returns empty source with zero writes and never touches other keys', () => {
  const otherKeys = {
    [DESKTOP_OLD]: '[[-5.48,-4.29],[5.48,-4.29],[-5.48,4.53],[5.48,4.53]]',
    [DESKTOP_NEW]: '{"version":1,"rooms":[]}',
    [PORTRAIT_OLD]: '[[-3.53,-7.45],[3.53,-7.45],[-3.53,7.45],[3.53,7.45]]',
    [PORTRAIT_NEW]: '{"version":1,"rooms":[]}',
    [INBOX_KEY]: '[{"id":"idea-1","text":"保留想法"}]'
  }
  const mem = createMemoryStorage(otherKeys)
  const store = createCustomWorldStore(() => mem.storage)
  const base = createWorld()
  const loaded = store.load(base)

  assert.equal(loaded.source, 'empty')
  assert.equal(loaded.canSave, true)
  assert.equal(loaded.protected, false)
  assert.equal(loaded.reason, null)
  assert.equal(loaded.message, '')
  assert.deepEqual(loaded.world, base)
  assert.notEqual(loaded.world, base)
  assert.deepEqual(mem.reads, [CUSTOM_WORLD_KEY])
  assert.equal(mem.writes.length, 0)
  assert.equal(mem.forbidden.length, 0)
  for (const [k, v] of Object.entries(otherKeys)) {
    assert.equal(mem.data.get(k), v)
  }
})

test('save and load roundtrip restores custom rooms, bridges, and objects accurately', () => {
  const mem = createMemoryStorage({ [INBOX_KEY]: 'keep-me' })
  const store = createCustomWorldStore(() => mem.storage)
  const loadedEmpty = store.load(createWorld())
  assert.equal(loadedEmpty.source, 'empty')

  const world = makeWorldWithCustom()
  const saved = store.save(world)
  assert.equal(saved.ok, true)
  assert.equal(saved.saved, true)
  assert.equal(saved.protected, false)
  assert.deepEqual(mem.writes.map(w => w.key), [CUSTOM_WORLD_KEY])

  const freshStore = createCustomWorldStore(() => mem.storage)
  const reloaded = freshStore.load(createWorld())
  assert.equal(reloaded.source, 'storage')
  assert.equal(reloaded.canSave, true)
  assert.equal(reloaded.protected, false)
  assert.equal(reloaded.world.rooms.some(r => r.id === 'room-custom-1'), true)
  assert.equal(reloaded.world.bridges.some(b => b.fromId === 'room-custom-1'), true)
  assert.equal(reloaded.world.objects.filter(o => o.id.startsWith('obj-custom-')).length, 3)
  assert.equal(mem.data.get(INBOX_KEY), 'keep-me')
  assert.equal(mem.forbidden.length, 0)
})

test('corrupted, empty, unknown-version, and colliding payloads enter protected state and block save', () => {
  const badValues = [
    '',
    'null',
    '{raw-archive-secret',
    '{}',
    '[]',
    JSON.stringify({ version: 99, rooms: [], objects: [] }),
    JSON.stringify({
      version: 1,
      rooms: [{ id: 'room-hit', theme: 'workshop', name: '重叠', x: 0, z: 0, yaw: 0, width: 4, depth: 3 }],
      objects: []
    }),
    JSON.stringify({
      version: 1,
      rooms: [],
      objects: [{ id: 'obj-oob', kind: 'plant', roomId: 'room-research', x: 20, y: 0, z: 0 }]
    })
  ]

  for (const raw of badValues) {
    const mem = createMemoryStorage({ [CUSTOM_WORLD_KEY]: raw, [INBOX_KEY]: 'keep-me' })
    const store = createCustomWorldStore(() => mem.storage)
    const loaded = store.load(createWorld())

    assert.equal(loaded.protected, true, 'should protect for ' + raw)
    assert.equal(loaded.canSave, false)
    assert.ok(loaded.reason)
    assertNoLeak(loaded.message)
    assert.deepEqual(loaded.world, createWorld())
    assert.equal(mem.writes.length, 0)

    const saveRes = store.save(makeWorldWithCustom())
    assert.equal(saveRes.ok, false)
    assert.equal(saveRes.saved, false)
    assert.equal(saveRes.protected, true)
    assert.equal(mem.writes.length, 0)
    assert.equal(mem.data.get(CUSTOM_WORLD_KEY), raw)
    assert.equal(mem.data.get(INBOX_KEY), 'keep-me')
  }

  // Non-string value from getItem is NOT treated as missing
  const memNonString = createMemoryStorage({}, { rawGetItem: () => 42 })
  const nonStringStore = createCustomWorldStore(() => memNonString.storage)
  const nonStringLoaded = nonStringStore.load(createWorld())
  assert.equal(nonStringLoaded.protected, true)
  assert.equal(nonStringLoaded.canSave, false)
})

test('storage access failure, read exception, and write failure are handled safely without leaking errors', () => {
  // getStorage returns null / throws / incomplete
  for (const getStorage of [() => null, () => { throw new Error('secret-error-token') }, () => ({ getItem() {} })]) {
    const store = createCustomWorldStore(getStorage)
    const loaded = store.load(createWorld())
    assert.equal(loaded.protected, true)
    assert.equal(loaded.canSave, false)
    assertNoLeak(loaded.message)
  }

  // getItem throws
  const memReadFail = createMemoryStorage(
    { [CUSTOM_WORLD_KEY]: '{"version":1,"rooms":[],"objects":[]}' },
    { throwOnRead: () => true }
  )
  const readFailStore = createCustomWorldStore(() => memReadFail.storage)
  const readFail = readFailStore.load(createWorld())
  assert.equal(readFail.protected, true)
  assert.equal(readFail.canSave, false)
  assertNoLeak(readFail.message)
  assert.equal(readFailStore.save(makeWorldWithCustom()).ok, false)

  // setItem throws on save -> returns write-failed, keeps prior data, retry succeeds
  let failWrite = true
  const initialPayload = JSON.stringify({ version: 1, rooms: [], objects: [] })
  const memWriteFail = createMemoryStorage(
    { [CUSTOM_WORLD_KEY]: initialPayload },
    { throwOnWrite: () => failWrite }
  )
  const writeStore = createCustomWorldStore(() => memWriteFail.storage)
  assert.equal(writeStore.load(createWorld()).canSave, true)

  const failedSave = writeStore.save(makeWorldWithCustom())
  assert.equal(failedSave.ok, false)
  assert.equal(failedSave.saved, false)
  assert.equal(failedSave.protected, false)
  assert.equal(failedSave.reason, 'write-failed')
  assertNoLeak(failedSave.message)
  assert.equal(memWriteFail.data.get(CUSTOM_WORLD_KEY), initialPayload)

  failWrite = false
  const retrySave = writeStore.save(makeWorldWithCustom())
  assert.equal(retrySave.ok, true)
  assert.equal(retrySave.saved, true)

  // Invalid world rejected before writing
  const writeCountBefore = memWriteFail.writes.length
  const badWorld = makeWorldWithCustom()
  badWorld.rooms.find(r => r.id === 'room-custom-1').x = 0
  badWorld.rooms.find(r => r.id === 'room-custom-1').z = 0
  assert.throws(() => writeStore.save(badWorld))
  assert.equal(memWriteFail.writes.length, writeCountBefore)
})

test('saving custom workshop in vacated built-in slot succeeds and supports validateLayout: false merge', () => {
  const mem = createMemoryStorage({ [INBOX_KEY]: 'keep-me' })
  const store = createCustomWorldStore(() => mem.storage)

  const movedWorld = createWorld()
  const movedIndex = indexWorld(movedWorld)
  const research = movedWorld.rooms.find(r => r.id === 'room-research')
  research.x = 0
  research.z = -8

  const customRoom = {
    id: 'room-custom-1',
    theme: 'workshop',
    name: '工坊 1',
    x: -5.48,
    z: -4.29,
    yaw: 0,
    width: 4.4,
    depth: 3.2,
    wallSide: 'right',
    wall: 0xdde5ef,
    accent: 0x5c85b5
  }
  const anchor = computeBridgeAnchor(customRoom, movedIndex.hub)
  movedWorld.rooms.push(customRoom)
  movedWorld.bridges.push({
    id: 'bridge-room-custom-1',
    fromId: customRoom.id,
    toId: movedIndex.hub.id,
    gate: { x: anchor.gate.x, z: anchor.gate.z },
    approach: { x: anchor.approach.x, z: anchor.approach.z }
  })
  assert.equal(validateWorldLayout(movedWorld).valid, true)

  const saved = store.save(movedWorld)
  assert.equal(saved.ok, true)
  assert.equal(saved.saved, true)
  assert.equal(saved.protected, false)

  const payload = JSON.parse(mem.data.get(CUSTOM_WORLD_KEY))
  assert.equal(payload.rooms.length, 1)
  assert.equal(payload.rooms[0].x, -5.48)
  assert.equal(payload.rooms[0].z, -4.29)

  // Default merge against default baseWorld still rejects overlap
  assert.throws(() => mergeCustomWorld(createWorld(), payload), /layout conflicts/i)

  // Structural merge with validateLayout: false succeeds so layout layer can restore coordinates
  const structural = mergeCustomWorld(createWorld(), payload, { validateLayout: false })
  assert.equal(structural.rooms.some(r => r.id === 'room-custom-1'), true)
  assert.equal(structural.bridges.some(b => b.fromId === 'room-custom-1'), true)

  // Store load with validateLayout: false succeeds without entering protected state
  const freshStore = createCustomWorldStore(() => mem.storage)
  const loaded = freshStore.load(createWorld(), { validateLayout: false })
  assert.equal(loaded.source, 'storage')
  assert.equal(loaded.protected, false)
  assert.equal(loaded.canSave, true)
  assert.equal(loaded.world.rooms.some(r => r.id === 'room-custom-1'), true)

  // Full merge against moved baseWorld passes default layout validation too
  const movedBase = createWorld()
  const baseResearch = movedBase.rooms.find(r => r.id === 'room-research')
  baseResearch.x = 0
  baseResearch.z = -8
  const mergedOnMoved = mergeCustomWorld(movedBase, payload)
  assert.equal(validateWorldLayout(mergedOnMoved).valid, true)
  assert.equal(mem.data.get(INBOX_KEY), 'keep-me')
})
