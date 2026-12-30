import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorld, indexWorld } from '../src/world.js'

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
