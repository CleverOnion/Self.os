import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorld, indexWorld } from '../src/world.js'
import { createBuildSession } from '../src/world-builder.js'
import { createCustomWorldStore, CUSTOM_WORLD_KEY } from '../src/custom-world-store.js'
import { createExperimentStore, OBJECT_EXPERIMENTS_KEY, resolveObjectBinding } from '../src/object-bindings.js'
import { AGENT_STATES, createAgentDirector } from '../src/agent-navigation.js'

const roomId = 'room-custom-1'
const bridgeId = 'bridge-room-custom-1'
const objectId = 'obj-custom-1'
const agentId = 'agent-yaya'

function buildWorkshop() {
  const session = createBuildSession(createWorld())
  const added = session.addRoom()
  assert.equal(added.ok, true)
  assert.equal(added.room.id, roomId)
  assert.equal(added.bridge.id, bridgeId)
  const placed = session.addObject({ roomId, kind: 'terminal', binding: { app: 'experiment' } })
  assert.equal(placed.ok, true)
  assert.equal(placed.object.id, objectId)
  return session
}

function checkWorld(world, present) {
  const base = createWorld()
  for (const [key, id] of [['rooms', roomId], ['bridges', bridgeId], ['objects', objectId]]) {
    const expected = base[key].map(item => item.id)
    if (present) expected.push(id)
    assert.deepEqual(world[key].map(item => item.id).sort(), expected.sort())
  }
  const index = indexWorld(world)
  assert.equal(index.rooms.has(roomId), present)
  assert.equal(index.bridges.has(roomId), present)
  assert.equal(index.roomObjects.has(roomId), present)
  assert.equal(index.objects.has(objectId), present)
  if (!present) return

  assert.equal(index.rooms.get(roomId).theme, 'workshop')
  const bridge = index.bridges.get(roomId)
  assert.equal(bridge.id, bridgeId)
  assert.equal(bridge.fromId, roomId)
  assert.equal(bridge.toId, index.hub.id)
  const terminal = index.objects.get(objectId)
  assert.deepEqual(index.roomObjects.get(roomId), [terminal])
  assert.equal(terminal.kind, 'terminal')
  assert.equal(terminal.roomId, roomId)
  assert.deepEqual(terminal.binding, { app: 'experiment' })
  assert.deepEqual(resolveObjectBinding(terminal), { app: 'experiment' })
}

test('rejected operations preserve the workshop and both history stacks', () => {
  const session = buildWorkshop()
  const built = session.getState().world
  checkWorld(built, true)
  assert.equal(session.undo().ok, true)
  const before = session.getState()
  assert.equal(before.undoCount, 1)
  assert.equal(before.redoCount, 1)
  assert.equal(session.removeRoom('room-meeting').ok, false)
  assert.deepEqual(session.getState(), before)
  assert.equal(session.addObject({ roomId: 'missing', kind: 'terminal' }).ok, false)
  assert.deepEqual(session.getState(), before)
  assert.deepEqual(session.undo().world, createWorld())
  assert.deepEqual(session.redo().world, before.world)
  assert.deepEqual(session.redo().world, built)
})

function settle(director) {
  for (let i = 0; i < 1000 && !director.isSettled(); i++) director.step(0.05)
  assert.equal(director.isSettled(), true, 'agent did not settle within 1000 steps')
  return director.getAgent(agentId)
}

test('restored terminal retains its experiment through visits, workshop deletion, undo and redo', () => {
  const inboxKey = 'self.os.inbox.v1'
  const inbox = JSON.stringify([{
    id: 'idea-1', text: '保留想法', source: 'manual', status: 'pending', createdAt: '2026-12-30T00:00:00Z'
  }])
  const data = new Map([[inboxKey, inbox]])
  const writes = []
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem(key, value) {
      writes.push(key)
      data.set(key, String(value))
    }
  }
  const world = buildWorkshop().getState().world
  assert.equal(createCustomWorldStore(() => storage).save(world).ok, true)
  const run = createExperimentStore(() => storage).run(objectId, {
    goalReward: 15, stepPenalty: 2, exploreRate: 0.1
  })
  assert.equal(run.ok, true)
  assert.equal(run.entry.runs, 1)
  assert.equal(run.entry.lastSummary.steps, run.result.steps)

  function checkRecords() {
    const experiments = createExperimentStore(() => storage)
    assert.deepEqual(experiments.get(objectId).entry, run.entry)
    assert.deepEqual(writes, [CUSTOM_WORLD_KEY, OBJECT_EXPERIMENTS_KEY])
    assert.equal(data.get(inboxKey), inbox)
  }

  function restore() {
    const loaded = createCustomWorldStore(() => storage).load(createWorld())
    assert.equal(loaded.source, 'storage')
    checkWorld(loaded.world, true)
    checkRecords()
    const session = createBuildSession(loaded.world)
    assert.equal(session.undo().reason, 'empty')
    assert.equal(session.redo().reason, 'empty')
    return session
  }

  restore()
  const session = restore()
  const director = createAgentDirector(session.getState().world)
  const home = director.getAgent(agentId)
  assert.equal(director.dispatchToObject(agentId, objectId).ok, true)
  const visitor = settle(director)
  assert.equal(visitor.state, AGENT_STATES.INSPECTING)
  assert.equal(visitor.currentRoomId, roomId)
  assert.equal(visitor.targetObjectId, objectId)

  function sync(result, present) {
    assert.equal(result.ok, true)
    checkWorld(result.world, present)
    director.syncWorld(result.world)
    const agent = settle(director)
    assert.equal(agent.state, AGENT_STATES.WORKING)
    assert.equal(agent.currentRoomId, home.currentRoomId)
    assert.equal(agent.targetRoomId, home.currentRoomId)
    assert.equal(agent.targetObjectId, null)
    assert.equal(agent.destination.kind, 'home')
    assert.ok(Math.hypot(agent.x - home.x, agent.z - home.z) < 1e-4)
    checkRecords()
  }

  sync(session.removeRoom(roomId), false)
  assert.equal(director.dispatchToObject(agentId, objectId).ok, false)
  sync(session.undo(), true)
  sync(session.redo(), false)
  assert.equal(session.redo().reason, 'empty')
})
