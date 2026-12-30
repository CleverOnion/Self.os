import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorld, indexWorld, applyLayout, legacyLayout } from '../src/world.js'

const homes = [
  ['yaya', 'research', 'left'], ['pudding', 'research', 'right'],
  ['grape', 'design', 'left'], ['orange', 'design', 'right'],
  ['whale', 'dev', 'main'], ['spark', 'lab', 'main']
]

test('world v1 is independent, deterministic JSON with one desk per station', () => {
  const a = createWorld(), b = createWorld()
  assert.equal(a.version, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(a)), b)
  assert.deepEqual([a.rooms.length,a.stations.length,a.agents.length,a.objects.length,a.bridges.length], [5,6,6,7,4])
  const before = JSON.stringify(a)
  indexWorld(a)
  assert.equal(JSON.stringify(a), before)
  a.rooms[0].x = 10
  a.bridges[0].gate.x = 12
  assert.equal(JSON.stringify(b), before)
})

test('stable IDs resolve every home, desk and bridge after reordering and renaming', () => {
  const w = createWorld()
  for (const collection of Object.values(w)) if (Array.isArray(collection)) collection.reverse()
  w.agents[0].name = '芽芽'
  w.rooms[0].name = '研究室'
  const index = indexWorld(JSON.parse(JSON.stringify(w)))
  for (const [person,theme,place] of homes) {
    const agent = index.agents.get('agent-'+person)
    const station = index.stations.get(agent.stationId)
    assert.equal(station.id, 'station-'+theme+'-'+place)
    assert.equal(station.roomId, 'room-'+theme)
    assert.equal(index.rooms.get(station.roomId).theme, theme)
    assert.equal(index.desks.get(station.id).id, 'desk-'+theme+'-'+place)
    assert.equal(index.bridges.get(station.roomId).toId, 'room-meeting')
  }
  assert.equal(index.board.roomId, index.hub.id)
})

test('changing an assignment uses the station ID, not the agent or room order', () => {
  const w = createWorld()
  const [a,b] = w.agents.slice(-2)
  const prev = a.stationId
  a.stationId = b.stationId
  b.stationId = prev
  const index = indexWorld(w)
  assert.equal(index.stations.get(index.agents.get(a.id).stationId).roomId,'room-lab')
})

test('world validation rejects ambiguous identity, invalid geometry and broken links', () => {
  for (const [mutate, reason] of [
    [w => w.version++, /version/],
    [w => w.rooms[0].id = '', /id/i],
    [w => w.objects[0].id = w.agents[0].id, /duplicate/i],
    [w => w.rooms[0].z = Infinity, /room-research/],
    [w => w.stations[0].x = '0', /station-research-left/],
    [w => w.stations[0].roomId = w.agents[1].id, /roomId/],
    [w => w.agents[0].stationId = 'missing', /stationId/],
    [w => w.agents[0].stationId = w.agents[1].stationId, /occupied/],
    [w => w.objects[0].stationId = 'missing', /stationId/],
    [w => w.objects.shift(), /desk/],
    [w => w.objects.at(-1).roomId = w.rooms[0].id, /board/],
    [w => w.bridges[0].toId = w.rooms[0].id, /toId/],
    [w => w.bridges[0].gate.z = NaN, /bridge-research/],
    [w => w.bridges.pop(), /bridge/]
  ]) {
    const w = createWorld()
    mutate(w)
    assert.throws(() => indexWorld(w), reason)
  }
})

test('legacy layout cannot lose a room even if its references are renamed together', () => {
  const w = JSON.parse(JSON.stringify(createWorld()).replaceAll('room-research','room-library'))
  assert.throws(() => indexWorld(w), /room-research/)
})

test('desktop and portrait layouts use the original fixed room IDs in both directions', () => {
  const w = createWorld()
  w.rooms.reverse()
  const index = indexWorld(w)
  const old = [[-6,-5],[7,-6],[-8,7],[9,8]]
  applyLayout(index, false, old)
  assert.deepEqual(legacyLayout(index), old)
  assert.equal(index.rooms.get('room-design').x,7)
  index.rooms.get('room-research').x = -10
  assert.equal(legacyLayout(index)[0][0],-10)
  assert.equal(old[0][0],-6)
  applyLayout(index, true)
  assert.deepEqual(legacyLayout(index), [[-3.53,-7.45],[3.53,-7.45],[-3.53,7.45],[3.53,7.45]])
  applyLayout(index, true, old)
  assert.deepEqual(legacyLayout(index),old)
  applyLayout(index, false)
  assert.deepEqual(w, {...createWorld(),rooms:createWorld().rooms.reverse()})
})

test('invalid legacy positions never partially override the default layout', () => {
  const index = indexWorld(createWorld())
  const original = legacyLayout(index)
  for (const bad of [null, [], {}, [2,1], [-15,4], [-7,13], [-3,NaN], [-5,'4']]) {
    applyLayout(index, false, [[-9,-6],[7,-5],bad,[8,8]])
    assert.deepEqual(legacyLayout(index),original)
  }
  applyLayout(index, false, [[-7,-5]])
  assert.deepEqual(legacyLayout(index),original)
})

function addWorkshopRoom(world, overrides = {}) {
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

test('extra workshop room with zero stations and optional geometry validates without affecting legacy layout', () => {
  const w = createWorld()
  addWorkshopRoom(w)
  const before = JSON.stringify(w)
  const index = indexWorld(w)
  assert.equal(JSON.stringify(w), before)
  assert.equal(index.rooms.size, 6)
  assert.equal(index.bridges.size, 5)
  assert.equal(index.stations.size, 6)
  assert.equal(index.agents.size, 6)
  assert.equal(index.rooms.get('room-workshop').theme, 'workshop')

  applyLayout(index, true)
  assert.deepEqual(legacyLayout(index), [[-3.53,-7.45],[3.53,-7.45],[-3.53,7.45],[3.53,7.45]])
  assert.equal(index.rooms.get('room-workshop').x, 0)
  assert.equal(index.rooms.get('room-workshop').z, -7.8)

  const omitted = createWorld()
  addWorkshopRoom(omitted, { width: undefined, depth: undefined, wallSide: undefined })
  delete omitted.rooms.at(-1).width
  delete omitted.rooms.at(-1).depth
  delete omitted.rooms.at(-1).wallSide
  assert.doesNotThrow(() => indexWorld(omitted))

  for (const [width, depth, wallSide, radius] of [
    [2.4, 2.2, 'left', 1.5],
    [8, 6, 'right', 4]
  ]) {
    const boundary = createWorld()
    boundary.rooms.find(r => r.theme === 'meeting').radius = radius
    addWorkshopRoom(boundary, { width, depth, wallSide })
    assert.doesNotThrow(() => indexWorld(boundary))
  }
})

test('world validation checks theme, optional room dimensions, wallSide, hub radius, and extra room bridge', () => {
  const invalidCases = [
    [w => addWorkshopRoom(w, { theme: 'studio' }), /theme/],
    [w => addWorkshopRoom(w, { theme: '' }), /theme/],
    [w => addWorkshopRoom(w, { width: 2.39 }), /width/],
    [w => addWorkshopRoom(w, { width: 8.01 }), /width/],
    [w => addWorkshopRoom(w, { width: 0 }), /width/],
    [w => addWorkshopRoom(w, { width: NaN }), /width/],
    [w => addWorkshopRoom(w, { width: Infinity }), /width/],
    [w => addWorkshopRoom(w, { width: '4.4' }), /width/],
    [w => addWorkshopRoom(w, { width: null }), /width/],
    [w => addWorkshopRoom(w, { depth: 2.19 }), /depth/],
    [w => addWorkshopRoom(w, { depth: 6.01 }), /depth/],
    [w => addWorkshopRoom(w, { depth: -1 }), /depth/],
    [w => addWorkshopRoom(w, { depth: NaN }), /depth/],
    [w => addWorkshopRoom(w, { depth: Infinity }), /depth/],
    [w => addWorkshopRoom(w, { depth: '3.2' }), /depth/],
    [w => addWorkshopRoom(w, { depth: null }), /depth/],
    [w => addWorkshopRoom(w, { wallSide: 'front' }), /wallSide/],
    [w => addWorkshopRoom(w, { wallSide: '' }), /wallSide/],
    [w => addWorkshopRoom(w, { wallSide: 123 }), /wallSide/],
    [w => addWorkshopRoom(w, { wallSide: null }), /wallSide/],
    [w => { w.rooms.find(r => r.theme === 'meeting').radius = 1.49 }, /radius/],
    [w => { w.rooms.find(r => r.theme === 'meeting').radius = 4.01 }, /radius/],
    [w => { w.rooms.find(r => r.theme === 'meeting').radius = NaN }, /radius/],
    [w => { w.rooms.find(r => r.theme === 'meeting').radius = Infinity }, /radius/],
    [w => { w.rooms.find(r => r.theme === 'meeting').radius = '2.67' }, /radius/],
    [w => { w.rooms.find(r => r.theme === 'meeting').radius = null }, /radius/],
    [w => { addWorkshopRoom(w); w.bridges.pop() }, /bridge/]
  ]
  for (const [mutate, reason] of invalidCases) {
    const w = createWorld()
    mutate(w)
    assert.throws(() => indexWorld(w), reason)
  }
})

test('indexWorld indexes catalog objects across built-in and workshop rooms stably after JSON roundtrip and reverse', () => {
  const w = createWorld()
  addWorkshopRoom(w, { width: 5.2, depth: 3.8 })
  const catalogItems = [
    { id: 'obj-ws-wb', kind: 'workbench', roomId: 'room-workshop', x: 0, z: 0.6, width: 1.8, depth: 0.8 },
    { id: 'obj-ws-tm', kind: 'terminal', roomId: 'room-workshop', x: -1.6, z: -0.6, screen: 4 },
    { id: 'obj-ws-pl', kind: 'plant', roomId: 'room-workshop', x: 1.8, z: 1.0, scale: 1.2 },
    { id: 'obj-ws-ps', kind: 'poster', roomId: 'room-workshop', x: -0.6, art: 3 },
    { id: 'obj-ws-nb', kind: 'noticeboard', roomId: 'room-workshop', x: 1.0, y: 2.0 },
    { id: 'obj-ws-lp', kind: 'lamp', roomId: 'room-workshop', x: 1.6, z: -0.9 },
    { id: 'obj-lab-pl', kind: 'plant', roomId: 'room-lab', x: 2.0, z: 1.1, scale: 0.9 }
  ]
  w.objects.push(...catalogItems)
  for (const collection of Object.values(w)) if (Array.isArray(collection)) collection.reverse()
  const roundtripped = JSON.parse(JSON.stringify(w))
  const before = JSON.stringify(roundtripped)
  const index = indexWorld(roundtripped)
  assert.equal(JSON.stringify(roundtripped), before)

  assert.equal(index.objects.size, 7 + catalogItems.length)
  assert.equal(index.roomObjects.get('room-workshop').length, 6)
  assert.equal(index.roomObjects.get('room-lab').length, 1)
  assert.deepEqual(index.roomObjects.get('room-research'), [])
  assert.deepEqual(index.roomObjects.get('room-design'), [])
  assert.deepEqual(index.roomObjects.get('room-dev'), [])
  assert.equal(index.roomObjects.has('room-meeting'), false)

  for (const item of catalogItems) {
    const indexed = index.objects.get(item.id)
    assert.ok(indexed)
    assert.equal(indexed.kind, item.kind)
    assert.equal(indexed.roomId, item.roomId)
    assert.ok(index.roomObjects.get(item.roomId).includes(indexed))
  }
  assert.equal(index.objects.get('desk-research-left').kind, 'desk')
  assert.equal(index.objects.get('board-meeting').kind, 'board')
})

test('indexWorld rejects catalog objects targeting meeting room, unknown room, unknown kind, duplicate ID, or out-of-bounds', () => {
  const cases = [
    [w => w.objects.push({ id: 'bad-meeting', kind: 'plant', roomId: 'room-meeting', x: 0, z: 0 }), /roomId/],
    [w => w.objects.push({ id: 'bad-room', kind: 'plant', roomId: 'room-unknown', x: 0, z: 0 }), /roomId/],
    [w => w.objects.push({ id: 'bad-kind', kind: 'sofa', roomId: 'room-lab', x: 0, z: 0 }), /kind|Invalid world/],
    [w => w.objects.push({ id: 'desk-research-left', kind: 'plant', roomId: 'room-lab', x: 0, z: 0 }), /duplicate/i],
    [w => w.objects.push({ id: 'bad-bounds', kind: 'workbench', roomId: 'room-lab', x: 2.5, z: 0 }), /Invalid world|Invalid asset/]
  ]
  for (const [mutate, reason] of cases) {
    const w = createWorld()
    mutate(w)
    assert.throws(() => indexWorld(w), reason)
  }
})
