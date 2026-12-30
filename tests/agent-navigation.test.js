import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorld, indexWorld } from '../src/world.js'
import { computeBridgeAnchor } from '../src/world-geometry.js'
import {
  AGENT_STATES,
  WALK_SPEED,
  HUB_WALK_RADIUS,
  roomLocalToWorld,
  computeRoomEntryPoints,
  planAgentPath,
  createAgentDirector
} from '../src/agent-navigation.js'

const EPS = 1e-4

function normalizeAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle))
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

function makeWorldWithWorkshop() {
  const world = createWorld()
  const hub = world.rooms.find(r => r.theme === 'meeting')
  const workshop = {
    id: 'room-custom-1',
    theme: 'workshop',
    name: '工坊 1',
    x: 0,
    z: -7.8,
    yaw: 0,
    width: 4.8,
    depth: 3.6,
    wallSide: 'left',
    wall: 0xdde8f2,
    accent: 0x4f7fb8
  }
  const anchor = computeBridgeAnchor(workshop, hub)
  world.rooms.push(workshop)
  world.bridges.push({
    id: 'bridge-custom-1',
    fromId: workshop.id,
    toId: hub.id,
    gate: anchor.gate,
    approach: anchor.approach
  })
  world.objects.push({
    id: 'obj-custom-1',
    kind: 'terminal',
    roomId: workshop.id,
    label: '实验终端',
    x: -0.6,
    z: -0.9
  })
  world.objects.push({
    id: 'obj-custom-wall-1',
    kind: 'noticeboard',
    roomId: workshop.id,
    label: '便签板',
    x: 0.9
  })
  return world
}

function advanceUntilSettled(director, stepDt = 0.05, maxSteps = 1000) {
  for (let i = 0; i < maxSteps; i++) {
    if (director.isSettled()) return i
    director.step(stepDt)
  }
  assert.fail('director did not settle within maxSteps')
}

test('exports frozen AGENT_STATES and expected navigation constants', () => {
  assert.equal(Object.isFrozen(AGENT_STATES), true)
  assert.deepEqual(AGENT_STATES, {
    WORKING: 'working',
    WALKING: 'walking',
    MEETING: 'meeting',
    INSPECTING: 'inspecting'
  })
  assert.equal(WALK_SPEED, 2.8)
  assert.equal(HUB_WALK_RADIUS, 2.12)
})

test('roomLocalToWorld and computeRoomEntryPoints match world-geometry yaw transform and hub ring radius', () => {
  const world = createWorld()
  const index = indexWorld(world)
  const research = index.rooms.get('room-research')
  const hub = index.hub

  const c = Math.cos(research.yaw)
  const s = Math.sin(research.yaw)
  const p = roomLocalToWorld(research, 1.25, -0.8)
  assert.ok(Math.abs(p.x - (research.x + 1.25 * c - 0.8 * s)) < EPS)
  assert.ok(Math.abs(p.z - (research.z - 1.25 * s - 0.8 * c)) < EPS)

  const entry = computeRoomEntryPoints(research, hub)
  const anchor = computeBridgeAnchor(research, hub)
  assert.ok(dist(entry.gate, anchor.worldGate) < EPS)
  assert.ok(dist(entry.approach, roomLocalToWorld(research, anchor.approach.x, anchor.approach.z)) < EPS)
  assert.ok(dist(entry.hubEnd, anchor.hubEnd) < EPS)
  assert.ok(dist(entry.center, roomLocalToWorld(research, 0, 0.72)) < EPS)

  const ringRadius = Math.hypot(entry.hubRing.x - hub.x, entry.hubRing.z - hub.z)
  assert.ok(Math.abs(ringRadius - HUB_WALK_RADIUS) < EPS)
  // hubRing sits on the same radial ray from hub center as hubEnd.
  const endAngle = Math.atan2(entry.hubEnd.x - hub.x, entry.hubEnd.z - hub.z)
  const ringAngle = Math.atan2(entry.hubRing.x - hub.x, entry.hubRing.z - hub.z)
  assert.ok(Math.abs(normalizeAngle(endAngle - ringAngle)) < EPS)
})

test('director initializes all 6 agents at home stations in working state and settled', () => {
  const world = createWorld()
  const snapshotBefore = JSON.stringify(world)
  const index = indexWorld(world)
  const director = createAgentDirector(world)

  assert.equal(director.isSettled(), true)
  assert.equal(director.isMeeting(), false)

  const agents = director.listAgents()
  assert.equal(agents.length, 6)
  for (const agent of index.agents.values()) {
    const snap = director.getAgent(agent.id)
    const station = index.stations.get(agent.stationId)
    const room = index.rooms.get(station.roomId)
    const expectedPos = roomLocalToWorld(room, station.x + station.standX, station.z + station.standZ)
    assert.equal(snap.state, AGENT_STATES.WORKING)
    assert.equal(snap.moving, false)
    assert.equal(snap.currentRoomId, room.id)
    assert.equal(snap.targetRoomId, room.id)
    assert.equal(snap.targetObjectId, null)
    assert.ok(dist(snap, expectedPos) < EPS)
    assert.ok(Math.abs(normalizeAngle(snap.yaw - (room.yaw + station.yaw))) < EPS)
    assert.ok(typeof snap.statusText === 'string' && snap.statusText.length > 0)
  }

  // Returned snapshots must be isolated copies.
  const first = director.getAgent('agent-yaya')
  first.x = 999
  first.state = 'broken'
  assert.notEqual(director.getAgent('agent-yaya').x, 999)
  assert.equal(director.getAgent('agent-yaya').state, AGENT_STATES.WORKING)

  // Original world must remain untouched.
  assert.equal(JSON.stringify(world), snapshotBefore)
})

test('gatherMeeting and dismissMeeting transition all 6 agents smoothly between desks and meeting seats', () => {
  const world = createWorld()
  const index = indexWorld(world)
  const director = createAgentDirector(world)

  const gatherResult = director.gatherMeeting()
  assert.equal(gatherResult.ok, true)
  assert.equal(director.isMeeting(), true)
  assert.equal(director.isSettled(), false)

  // While meeting is active, dispatching to a room/object must fail cleanly.
  const blockedRoom = director.dispatchToRoom('agent-yaya', 'room-dev')
  assert.equal(blockedRoom.ok, false)
  assert.equal(typeof blockedRoom.message, 'string')

  // Advance until everyone sits down at the central round table.
  advanceUntilSettled(director)
  assert.equal(director.isSettled(), true)
  assert.equal(director.isMeeting(), true)
  for (const agent of index.agents.values()) {
    const snap = director.getAgent(agent.id)
    const seat = { x: 1.51 * Math.sin(agent.seat), z: 1.51 * Math.cos(agent.seat) }
    const seatYaw = Math.atan2(-seat.x, -seat.z)
    assert.equal(snap.state, AGENT_STATES.MEETING)
    assert.equal(snap.currentRoomId, index.hub.id)
    assert.equal(snap.moving, false)
    assert.ok(dist(snap, seat) < EPS)
    assert.ok(Math.abs(normalizeAngle(snap.yaw - seatYaw)) < EPS)
  }

  // Dismiss and verify full return to desks.
  const dismissResult = director.dismissMeeting()
  assert.equal(dismissResult.ok, true)
  assert.equal(director.isMeeting(), false)
  assert.equal(director.isSettled(), false)

  advanceUntilSettled(director)
  assert.equal(director.isSettled(), true)
  for (const agent of index.agents.values()) {
    const snap = director.getAgent(agent.id)
    const station = index.stations.get(agent.stationId)
    const room = index.rooms.get(station.roomId)
    const homePos = roomLocalToWorld(room, station.x + station.standX, station.z + station.standZ)
    assert.equal(snap.state, AGENT_STATES.WORKING)
    assert.equal(snap.currentRoomId, room.id)
    assert.ok(dist(snap, homePos) < EPS)
    assert.ok(Math.abs(normalizeAngle(snap.yaw - (room.yaw + station.yaw))) < EPS)
  }
})

test('planAgentPath routes cross-island and custom workshop paths over bridges and hub outer arc without crossing the round table', () => {
  const world = makeWorldWithWorkshop()
  const before = JSON.stringify(world)
  const index = indexWorld(world)
  const hub = index.hub
  const research = index.rooms.get('room-research')
  const dev = index.rooms.get('room-dev')
  const workshop = index.rooms.get('room-custom-1')

  for (const targetRoom of [dev, workshop]) {
    const plan = planAgentPath(world, 'agent-yaya', { kind: 'room', roomId: targetRoom.id })
    assert.equal(plan.agentId, 'agent-yaya')
    assert.equal(plan.targetRoomId, targetRoom.id)
    assert.equal(plan.targetObjectId, null)
    assert.equal(plan.targetState, AGENT_STATES.INSPECTING)
    assert.ok(plan.length > 0)
    assert.ok(Math.abs(plan.duration - Math.max(0.25, plan.length / WALK_SPEED)) < EPS)

    const srcEntry = computeRoomEntryPoints(research, hub)
    const dstEntry = computeRoomEntryPoints(targetRoom, hub)

    assert.ok(plan.points.some(p => dist(p, srcEntry.gate) < EPS), 'must pass source gate')
    assert.ok(plan.points.some(p => dist(p, srcEntry.hubEnd) < EPS), 'must pass source hubEnd')
    assert.ok(plan.points.some(p => dist(p, dstEntry.hubEnd) < EPS), 'must pass target hubEnd')
    assert.ok(plan.points.some(p => dist(p, dstEntry.gate) < EPS), 'must pass target gate')
    assert.ok(dist(plan.points[plan.points.length - 1], dstEntry.center) < EPS, 'must end at room center')

    // All hub relay points (between src hubRing and dst hubRing) must stay on outer ring >= 1.8m from origin.
    const hubRelays = plan.points.filter(p => Math.hypot(p.x - hub.x, p.z - hub.z) <= HUB_WALK_RADIUS + 0.05)
    assert.ok(hubRelays.length >= 3, 'must include circular hub arc relay points')
    for (const p of hubRelays) {
      assert.ok(Math.hypot(p.x - hub.x, p.z - hub.z) >= 1.8, 'hub relay must clear central round table')
    }

    // No consecutive duplicate points.
    for (let i = 1; i < plan.points.length; i++) {
      assert.ok(dist(plan.points[i - 1], plan.points[i]) >= 1e-4)
    }

    // Verify segment lengths sum to plan.length.
    let sum = 0
    for (let i = 1; i < plan.points.length; i++) {
      sum += dist(plan.points[i - 1], plan.points[i])
    }
    assert.ok(Math.abs(sum - plan.length) < EPS)
  }

  // Director executes dispatch to custom workshop and recall back home.
  const director = createAgentDirector(world)
  const dispatched = director.dispatchToRoom('agent-yaya', 'room-custom-1')
  assert.equal(dispatched.ok, true)
  assert.equal(director.getAgent('agent-yaya').state, AGENT_STATES.WALKING)
  assert.equal(director.getAgent('agent-yaya').targetRoomId, 'room-custom-1')

  advanceUntilSettled(director)
  const arrived = director.getAgent('agent-yaya')
  const workshopCenter = computeRoomEntryPoints(workshop, hub).center
  assert.equal(arrived.state, AGENT_STATES.INSPECTING)
  assert.equal(arrived.currentRoomId, 'room-custom-1')
  assert.ok(dist(arrived, workshopCenter) < EPS)
  assert.ok(arrived.statusText.includes('工坊 1'))

  // Recall back to own desk.
  const recalled = director.recallAgent('agent-yaya')
  assert.equal(recalled.ok, true)
  advanceUntilSettled(director)
  assert.equal(director.getAgent('agent-yaya').state, AGENT_STATES.WORKING)
  assert.equal(director.getAgent('agent-yaya').currentRoomId, 'room-research')

  assert.equal(JSON.stringify(world), before)
})

test('dispatchToObject routes to floor terminal and wall noticeboard in custom workshop facing the object', () => {
  const world = makeWorldWithWorkshop()
  const index = indexWorld(world)
  const workshop = index.rooms.get('room-custom-1')
  const director = createAgentDirector(world)

  // Floor object: terminal
  const resFloor = director.dispatchToObject('agent-yaya', 'obj-custom-1')
  assert.equal(resFloor.ok, true)
  advanceUntilSettled(director)

  const snapFloor = director.getAgent('agent-yaya')
  const termWorld = roomLocalToWorld(workshop, -0.6, -0.9)
  const expectedFloorYaw = Math.atan2(termWorld.x - snapFloor.x, termWorld.z - snapFloor.z)
  assert.equal(snapFloor.state, AGENT_STATES.INSPECTING)
  assert.equal(snapFloor.currentRoomId, 'room-custom-1')
  assert.equal(snapFloor.targetObjectId, 'obj-custom-1')
  assert.ok(Math.abs(normalizeAngle(snapFloor.yaw - expectedFloorYaw)) < EPS)
  assert.ok(snapFloor.statusText.includes('工坊 1'))
  assert.ok(snapFloor.statusText.includes('实验终端'))

  // Same-room hop to wall object: noticeboard (should connect directly inside room without crossing bridge).
  const resWall = director.dispatchToObject('agent-yaya', 'obj-custom-wall-1')
  assert.equal(resWall.ok, true)
  assert.equal(resWall.path.points.length, 2)
  advanceUntilSettled(director)

  const snapWall = director.getAgent('agent-yaya')
  const defaultWallZ = -(workshop.depth / 2 - 0.27)
  const boardWorld = roomLocalToWorld(workshop, 0.9, defaultWallZ)
  const expectedWallYaw = Math.atan2(boardWorld.x - snapWall.x, boardWorld.z - snapWall.z)
  assert.equal(snapWall.state, AGENT_STATES.INSPECTING)
  assert.equal(snapWall.targetObjectId, 'obj-custom-wall-1')
  assert.ok(Math.abs(normalizeAngle(snapWall.yaw - expectedWallYaw)) < EPS)
  assert.ok(snapWall.statusText.includes('便签板'))
})

test('syncWorld moves settled agents with moved rooms, replans moving agents, and recalls agents when target room or object is deleted', () => {
  const world = makeWorldWithWorkshop()
  const director = createAgentDirector(world)

  // 1. Move built-in room while agent-yaya is working at desk.
  const movedWorld = structuredClone(world)
  const researchMoved = movedWorld.rooms.find(r => r.id === 'room-research')
  researchMoved.x -= 1.2
  researchMoved.z -= 0.8
  director.syncWorld(movedWorld)

  const indexMoved = indexWorld(movedWorld)
  const yayaStation = indexMoved.stations.get('station-research-left')
  const expectedMovedHome = roomLocalToWorld(researchMoved, yayaStation.x + yayaStation.standX, yayaStation.z + yayaStation.standZ)
  assert.ok(dist(director.getAgent('agent-yaya'), expectedMovedHome) < EPS)

  // 2. Dispatch agent-yaya to obj-custom-1, then delete ONLY that object while yaya is walking.
  assert.equal(director.dispatchToObject('agent-yaya', 'obj-custom-1').ok, true)
  director.step(0.6)
  assert.equal(director.getAgent('agent-yaya').state, AGENT_STATES.WALKING)

  const objDeletedWorld = structuredClone(movedWorld)
  objDeletedWorld.objects = objDeletedWorld.objects.filter(o => o.id !== 'obj-custom-1')
  director.syncWorld(objDeletedWorld)
  assert.equal(director.getAgent('agent-yaya').targetObjectId, null)
  assert.equal(director.getAgent('agent-yaya').targetRoomId, 'room-research')

  advanceUntilSettled(director)
  assert.equal(director.getAgent('agent-yaya').state, AGENT_STATES.WORKING)
  assert.equal(director.getAgent('agent-yaya').currentRoomId, 'room-research')

  // 3. Re-add workshop, inspect it, then DELETE the entire custom workshop while agent is standing inside it.
  director.syncWorld(movedWorld)
  assert.equal(director.dispatchToRoom('agent-pudding', 'room-custom-1').ok, true)
  advanceUntilSettled(director)
  assert.equal(director.getAgent('agent-pudding').currentRoomId, 'room-custom-1')
  assert.equal(director.getAgent('agent-pudding').state, AGENT_STATES.INSPECTING)

  const roomDeletedWorld = structuredClone(movedWorld)
  roomDeletedWorld.rooms = roomDeletedWorld.rooms.filter(r => r.id !== 'room-custom-1')
  roomDeletedWorld.bridges = roomDeletedWorld.bridges.filter(b => b.fromId !== 'room-custom-1')
  roomDeletedWorld.objects = roomDeletedWorld.objects.filter(o => o.roomId !== 'room-custom-1')
  director.syncWorld(roomDeletedWorld)

  const puddingAfterDelete = director.getAgent('agent-pudding')
  const deletedHub = roomDeletedWorld.rooms.find(r => r.theme === 'meeting')
  assert.notEqual(puddingAfterDelete.currentRoomId, 'room-custom-1')
  assert.equal(puddingAfterDelete.currentRoomId, deletedHub.id)
  assert.ok(Math.abs(dist(puddingAfterDelete, deletedHub) - HUB_WALK_RADIUS) < EPS)
  assert.equal(puddingAfterDelete.targetRoomId, 'room-research')
  assert.equal(puddingAfterDelete.targetObjectId, null)
  advanceUntilSettled(director)
  assert.equal(director.getAgent('agent-pudding').state, AGENT_STATES.WORKING)
  assert.equal(director.getAgent('agent-pudding').currentRoomId, 'room-research')

  // 4. Moving workshop while agent is walking toward it updates final target coordinates.
  director.syncWorld(movedWorld)
  assert.equal(director.dispatchToRoom('agent-spark', 'room-custom-1').ok, true)
  director.step(0.5)
  const workshopMovedWorld = structuredClone(movedWorld)
  const ws = workshopMovedWorld.rooms.find(r => r.id === 'room-custom-1')
  ws.x = 1.6
  ws.z = -7.6
  director.syncWorld(workshopMovedWorld)
  advanceUntilSettled(director)

  const wsHub = workshopMovedWorld.rooms.find(r => r.theme === 'meeting')
  const expectedNewCenter = computeRoomEntryPoints(ws, wsHub).center
  assert.equal(director.getAgent('agent-spark').state, AGENT_STATES.INSPECTING)
  assert.ok(dist(director.getAgent('agent-spark'), expectedNewCenter) < EPS)
})

test('invalid arguments throw in pure functions and fail safely in director without mutating world', () => {
  const world = createWorld()
  const before = JSON.stringify(world)

  assert.throws(() => planAgentPath(world, 'agent-unknown', { kind: 'home' }))
  assert.throws(() => planAgentPath(world, 'agent-yaya', { kind: 'room', roomId: 'room-missing' }))
  assert.throws(() => planAgentPath(world, 'agent-yaya', { kind: 'room', roomId: 'room-meeting' }))
  assert.throws(() => planAgentPath(world, 'agent-yaya', { kind: 'object', objectId: 'obj-missing' }))
  assert.throws(() => planAgentPath(world, 'agent-yaya', { kind: 'unknown' }))
  assert.throws(() => createAgentDirector({ version: 99 }))

  const director = createAgentDirector(world)
  assert.equal(director.getAgent('agent-missing'), null)
  assert.equal(director.dispatchToRoom('agent-missing', 'room-dev').ok, false)
  assert.equal(director.dispatchToRoom('agent-yaya', 'room-missing').ok, false)
  assert.equal(director.dispatchToRoom('agent-yaya', 'room-meeting').ok, false)
  assert.equal(director.dispatchToObject('agent-yaya', 'obj-missing').ok, false)
  assert.equal(director.recallAgent('agent-missing').ok, false)
  assert.throws(() => director.syncWorld({ version: 2 }))

  // Director state stays valid after rejected syncWorld.
  assert.equal(director.isSettled(), true)
  assert.equal(director.listAgents().length, 6)
  assert.equal(JSON.stringify(world), before)
})

test('meeting interrupted on the lab bridge returns via the ring without cutting across the table', () => {
  const d = createAgentDirector(createWorld())
  const id = 'agent-yaya'
  d.dispatchToRoom(id, 'room-lab')
  d.step(5.05)
  d.gatherMeeting()
  let minRadius = Infinity
  for (let i = 0; i < 1000 && d.getAgent(id).moving; i++) {
    d.step(.01)
    const { x, z } = d.getAgent(id)
    minRadius = Math.min(minRadius, Math.hypot(x, z))
  }
  assert.ok(minRadius >= 1.5, 'minimum radius ' + minRadius)
  assert.equal(d.getAgent(id).state, AGENT_STATES.MEETING)
})

test('invalid targets give friendly messages and meeting blocks individual recall', () => {
  const d = createAgentDirector(createWorld())
  assert.match(d.dispatchToRoom('agent-yaya', 'missing').message, /房间/)
  assert.match(d.dispatchToObject('agent-yaya', 'missing').message, /物件/)
  d.gatherMeeting()
  assert.equal(d.recallAgent('agent-yaya').ok, false)
  assert.equal(d.getAgent('agent-yaya').destination.kind, 'meeting')
})

test('room and object visits reserve the stop until recalled and only workers volunteer', () => {
  for (const [method, target] of [['dispatchToRoom', 'room-custom-1'], ['dispatchToObject', 'obj-custom-1']]) {
    const d = createAgentDirector(makeWorldWithWorkshop())
    assert.ok(d[method]('agent-yaya', target).ok)
    assert.equal(d[method]('agent-pudding', target).ok, false)
    advanceUntilSettled(d)
    assert.equal(d[method]('agent-pudding', target).ok, false)
    assert.notEqual(d.pickVisitorAgent('room-dev'), 'agent-yaya')
    d.recallAgent('agent-yaya')
    assert.ok(d[method]('agent-pudding', target).ok)
  }
})

test('individual arrivals are reported before the whole group settles', () => {
  const d = createAgentDirector(createWorld())
  d.dispatchToRoom('agent-yaya', 'room-lab')
  const trip = d.dispatchToRoom('agent-pudding', 'room-design')
  assert.deepEqual(d.step(trip.path.duration), ['agent-pudding'])
  assert.equal(d.isSettled(), false)
  assert.match(d.getAgent('agent-pudding').statusText, /正在查看/)
})
