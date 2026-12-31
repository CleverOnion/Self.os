import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createWorld,
  createMinimalWorld,
  indexWorld,
  applyLayout,
  getBuiltInRoomIds,
  isProtectedRoomId
} from '../src/world.js'
import { roomFabricFor } from '../src/studio-finish.js'
import { createLayoutStore } from '../src/layout-store.js'
import {
  createCustomWorldStore,
  extractCustomWorld,
  mergeCustomWorld,
  CUSTOM_WORLD_KEY
} from '../src/custom-world-store.js'
import {
  createBuildSession,
  addEmergentAgent,
  removeEmergentAgent
} from '../src/world-builder.js'
import { createAgentDirector, AGENT_STATES } from '../src/agent-navigation.js'
import { validateWorldLayout, computeBridgeAnchor } from '../src/world-geometry.js'
import { roomLayoutSpec, bridgeRenderPlan } from '../src/room-builder.js'

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(key, String(value))
    },
    removeItem(key) {
      map.delete(key)
    }
  }
}

test('createMinimalWorld produces a valid single-core world with legal bridge and core fabric', () => {
  const world = createMinimalWorld()
  assert.equal(world.version, 1)
  assert.equal(world.preset, 'minimal')
  assert.equal(world.rooms.length, 2)
  assert.equal(world.stations.length, 1)
  assert.equal(world.agents.length, 1)
  assert.equal(world.bridges.length, 1)
  assert.equal(world.objects.length, 2)

  const index = indexWorld(world)
  assert.equal(index.hub.id, 'room-meeting')
  assert.equal(index.rooms.get('room-core').theme, 'core')
  assert.equal(index.agents.get('agent-core').origin, 'core')
  assert.deepEqual(index.agents.get('agent-core').avatar, { accessory: 'halo' })

  const layoutCheck = validateWorldLayout(world)
  assert.equal(layoutCheck.valid, true, JSON.stringify(layoutCheck.conflicts))

  const coreRoom = index.rooms.get('room-core')
  const anchor = computeBridgeAnchor(coreRoom, index.hub)
  assert.ok(anchor.side === 'front' || anchor.side === 'right')

  const fabric = roomFabricFor(coreRoom)
  assert.ok(fabric.color)
  assert.ok(fabric.motif)
  assert.ok(fabric.width <= coreRoom.width - 1.2 + 1e-6)

  // applyLayout handles minimal preset on desktop and portrait without throwing
  applyLayout(index, false)
  assert.deepEqual([coreRoom.x, coreRoom.z], [0, -4.6])
  applyLayout(index, true)
  assert.deepEqual([coreRoom.x, coreRoom.z], [0, -5.6])
})

test('getBuiltInRoomIds and isProtectedRoomId respect minimal and classic presets', () => {
  const minimal = createMinimalWorld()
  const classic = createWorld()

  assert.deepEqual(getBuiltInRoomIds(minimal), ['room-meeting', 'room-core'])
  assert.equal(isProtectedRoomId('room-core', minimal), true)
  assert.equal(isProtectedRoomId('room-meeting', minimal), true)
  assert.equal(isProtectedRoomId('room-custom-1', minimal), false)

  const classicIds = getBuiltInRoomIds(classic)
  assert.ok(classicIds.includes('room-meeting'))
  assert.ok(classicIds.includes('room-research'))
  assert.ok(classicIds.includes('room-design'))
  assert.ok(classicIds.includes('room-dev'))
  assert.ok(classicIds.includes('room-lab'))
  assert.equal(isProtectedRoomId('room-core', classic), true)
  assert.equal(isProtectedRoomId('room-research', classic), true)
  assert.equal(isProtectedRoomId('room-custom-1', classic), false)
})

test('classic preset remains 100% compatible with legacy 4-room 6-agent structure', () => {
  const classic = createWorld()
  assert.equal(classic.rooms.length, 5)
  assert.equal(classic.agents.length, 6)
  assert.equal(classic.stations.length, 6)
  assert.equal(classic.bridges.length, 4)
  assert.doesNotThrow(() => indexWorld(classic))

  const missingLegacy = createWorld()
  missingLegacy.rooms = missingLegacy.rooms.filter(r => r.id !== 'room-lab')
  missingLegacy.stations = missingLegacy.stations.filter(s => s.roomId !== 'room-lab')
  missingLegacy.agents = missingLegacy.agents.filter(a => a.id !== 'agent-spark')
  missingLegacy.objects = missingLegacy.objects.filter(o => o.stationId !== 'station-lab-main')
  missingLegacy.bridges = missingLegacy.bridges.filter(b => b.fromId !== 'room-lab')
  assert.throws(() => indexWorld(missingLegacy), /room-lab/)
})

test('layoutStore isolates minimal and classic keys and skips legacy migration for minimal', () => {
  const legacyDesktop = JSON.stringify([[-6, -5], [7, -6], [-8, 7], [9, 8]])
  const storage = createMemoryStorage({ 'self-studio-3d-v2': legacyDesktop })

  const minimalStore = createLayoutStore(() => storage, 'minimal')
  const minLoaded = minimalStore.load('desktop')
  assert.equal(minLoaded.source, 'default')
  assert.equal(minLoaded.protected, false)
  assert.equal(minLoaded.canSave, true)
  assert.equal(minLoaded.world.preset, 'minimal')

  const coreRoom = minLoaded.world.rooms.find(r => r.id === 'room-core')
  coreRoom.x = 1.2
  coreRoom.z = -5.2
  const savedMin = minimalStore.save('desktop', minLoaded.world)
  assert.equal(savedMin.ok, true)
  assert.equal(storage.map.has('self.os.layout.minimal.v1.desktop'), true)
  assert.equal(storage.map.has('self.os.layout.v1.desktop'), false)

  const reloadedMin = minimalStore.load('desktop')
  assert.equal(reloadedMin.source, 'storage')
  assert.equal(reloadedMin.world.rooms.find(r => r.id === 'room-core').x, 1.2)

  // Classic store still migrates legacy key into its own key without colliding
  const classicStore = createLayoutStore(() => storage, 'classic')
  const clsLoaded = classicStore.load('desktop')
  assert.equal(clsLoaded.source, 'migrated')
  assert.equal(storage.map.has('self.os.layout.v1.desktop'), true)
})

test('customWorldStore isolates minimal/classic keys and skips emergent workshops', () => {
  const storage = createMemoryStorage()
  const minimalStore = createCustomWorldStore(() => storage, 'minimal')
  const classicStore = createCustomWorldStore(() => storage, 'classic')

  const minWorld = createMinimalWorld()
  const added = addEmergentAgent(minWorld, {
    id: 'agent-scout',
    name: '侦察',
    role: '线索检索',
    color: 0x4a90e2,
    accessory: 'antenna'
  })
  assert.equal(added.ok, true)

  const extracted = extractCustomWorld(added.world)
  assert.equal(extracted.rooms.length, 0, 'emergent workshop must not be saved in customWorldStore')

  // Add a normal user custom room too
  const session = createBuildSession(added.world)
  const roomRes = session.addRoom({ id: 'room-user-1', name: '用户工坊' })
  assert.equal(roomRes.ok, true)
  const saveRes = minimalStore.save(roomRes.world)
  assert.equal(saveRes.ok, true)
  assert.equal(storage.map.has('self.os.world.custom.minimal.v1'), true)
  assert.equal(storage.map.has(CUSTOM_WORLD_KEY), false)

  const loadedMin = minimalStore.load(createMinimalWorld())
  assert.equal(loadedMin.source, 'storage')
  assert.equal(loadedMin.world.rooms.some(r => r.id === 'room-user-1'), true)
  assert.equal(loadedMin.world.rooms.some(r => r.emergent === true), false)

  // Classic store stays empty
  const loadedCls = classicStore.load(createWorld())
  assert.equal(loadedCls.source, 'empty')

  // Protected room-core rejected in mergeCustomWorld
  assert.throws(() => mergeCustomWorld(createMinimalWorld(), {
    version: 1,
    rooms: [{ id: 'room-core', theme: 'workshop', name: '非法覆盖', x: 0, z: -8, yaw: 0 }],
    objects: []
  }))
})

test('addEmergentAgent and removeEmergentAgent manage workshops, collision fallback, protection, and undo/redo', () => {
  const session = createBuildSession(createMinimalWorld())

  // Core room is protected and not counted as custom
  assert.equal(session.getState().customRoomCount, 0)
  assert.equal(session.removeRoom('room-core').ok, false)

  // Protected core agent cannot be removed
  assert.equal(session.removeEmergentAgent('agent-core').ok, false)

  // Auto-create workshop for emergent agent
  const res1 = session.addEmergentAgent({
    id: 'agent-echo',
    name: '回声',
    role: '分析员',
    desc: '负责分析记忆线索',
    color: 0x9a74d3,
    accessory: 'ears'
  })
  assert.equal(res1.ok, true)
  assert.equal(res1.agent.origin, 'emergent')
  assert.equal(res1.workshop.emergent, true)
  assert.equal(res1.workshop.ownerAgentId, 'agent-echo')
  assert.equal(res1.world.agents.length, 2)
  assert.equal(validateWorldLayout(res1.world).valid, true)

  // Exact coordinate restore (with collision fallback when overlapping room-core)
  const res2 = session.addEmergentAgent({
    id: 'agent-nova',
    name: '新星',
    role: '实验员',
    color: 0xea7343,
    accessory: 'antenna',
    workshop: {
      roomId: 'room-nova',
      name: '新星工坊',
      x: 0,
      z: -4.6, // collides with room-core -> must fallback
      yaw: 0,
      width: 4.4,
      depth: 3.2
    }
  })
  assert.equal(res2.ok, true)
  assert.equal(res2.fallbackUsed, true)
  assert.equal(validateWorldLayout(res2.world).valid, true)
  assert.equal(res2.world.agents.length, 3)

  // Exact seat distribution: 3 agents should have distinct seat angles
  const seats = res2.world.agents.map(a => Math.round(a.seat * 1000))
  assert.equal(new Set(seats).size, 3)

  // Undo & redo
  assert.equal(session.undo().ok, true)
  assert.equal(session.getState().world.agents.length, 2)
  assert.equal(session.redo().ok, true)
  assert.equal(session.getState().world.agents.length, 3)

  // Remove emergent agent reclaims empty workshop & bridge
  const rmRes = session.removeEmergentAgent('agent-echo')
  assert.equal(rmRes.ok, true)
  assert.equal(rmRes.world.agents.length, 2)
  assert.equal(rmRes.world.rooms.some(r => r.id === res1.workshop.id), false)
  assert.equal(rmRes.world.bridges.some(b => b.fromId === res1.workshop.id), false)

  // Undo restores agent-echo and its workshop
  assert.equal(session.undo().ok, true)
  assert.equal(session.getState().world.agents.length, 3)
  assert.equal(session.getState().world.rooms.some(r => r.id === res1.workshop.id), true)

  // Seed agents in classic preset are protected
  const classicSession = createBuildSession(createWorld())
  assert.equal(classicSession.removeEmergentAgent('agent-yaya').ok, false)
})

test('agentDirector syncWorld supports dynamic emergent agents and meeting navigation for any count', () => {
  const minWorld = createMinimalWorld()
  const director = createAgentDirector(minWorld)
  assert.equal(director.listAgents().length, 1)

  // Single core agent meeting & dismiss
  assert.equal(director.gatherMeeting().ok, true)
  for (let i = 0; i < 120; i++) director.step(0.1)
  assert.equal(director.isSettled(), true)
  assert.equal(director.getAgent('agent-core').state, AGENT_STATES.MEETING)

  assert.equal(director.dismissMeeting().ok, true)
  for (let i = 0; i < 120; i++) director.step(0.1)
  assert.equal(director.getAgent('agent-core').state, AGENT_STATES.WORKING)

  // Add emergent agent dynamically
  const withEmergent = addEmergentAgent(minWorld, {
    id: 'agent-spark-x',
    name: '微光',
    role: '探索员',
    color: 0xff6582,
    accessory: 'antenna'
  })
  assert.equal(withEmergent.ok, true)

  director.syncWorld(withEmergent.world)
  assert.equal(director.listAgents().length, 2)
  assert.equal(director.getAgent('agent-spark-x').state, AGENT_STATES.WORKING)
  assert.equal(director.getAgent('agent-spark-x').moving, false)

  // Both agents walk across bridges to meeting table
  assert.equal(director.gatherMeeting().ok, true)
  for (let i = 0; i < 200; i++) director.step(0.1)
  assert.equal(director.isSettled(), true)
  assert.equal(director.getAgent('agent-core').state, AGENT_STATES.MEETING)
  assert.equal(director.getAgent('agent-spark-x').state, AGENT_STATES.MEETING)

  const corePose = director.getAgent('agent-core')
  const newPose = director.getAgent('agent-spark-x')
  const dist = Math.hypot(corePose.x - newPose.x, corePose.z - newPose.z)
  assert.ok(dist > 1.0, 'meeting seats must not overlap')

  // Remove emergent agent dynamically
  const removed = removeEmergentAgent(withEmergent.world, 'agent-spark-x')
  assert.equal(removed.ok, true)
  director.syncWorld(removed.world)
  assert.equal(director.listAgents().length, 1)
  assert.equal(director.getAgent('agent-spark-x'), null)
})

test('layoutStore.save filters emergent workshops so reload does not enter protected state', () => {
  const storage = createMemoryStorage()
  const customStore = createCustomWorldStore(() => storage, 'minimal')
  const layoutStore = createLayoutStore(() => storage, 'minimal')

  const base = createMinimalWorld()
  const withEmergent = addEmergentAgent(base, {
    id: 'agent-relay',
    name: '中继',
    role: '协同员',
    color: 0x388bff,
    accessory: 'antenna'
  })
  assert.equal(withEmergent.ok, true)

  const customSave = customStore.save(withEmergent.world)
  assert.equal(customSave.ok, true)
  const layoutSave = layoutStore.save('desktop', withEmergent.world)
  assert.equal(layoutSave.ok, true)

  const savedSnapshot = JSON.parse(storage.getItem('self.os.layout.minimal.v1.desktop'))
  assert.equal(savedSnapshot.rooms.some(r => r.id === withEmergent.workshop.id), false)
  assert.equal(savedSnapshot.rooms.some(r => r.id === 'room-core'), true)

  const customLoaded = customStore.load(createMinimalWorld())
  const layoutLoaded = layoutStore.load('desktop', customLoaded.world)
  assert.equal(layoutLoaded.source, 'storage')
  assert.equal(layoutLoaded.protected, false)
  assert.equal(layoutLoaded.canSave, true)
})

test('mergeCustomWorld rejects emergent workshops and emergent rooms do not consume manual room quota', () => {
  assert.throws(() => mergeCustomWorld(createMinimalWorld(), {
    version: 1,
    rooms: [{
      id: 'room-fake-emergent',
      theme: 'workshop',
      name: '伪造涌现',
      x: 0,
      z: -8.5,
      yaw: 0,
      emergent: true
    }],
    objects: []
  }))

  assert.throws(() => mergeCustomWorld(createMinimalWorld(), {
    version: 1,
    rooms: [{
      id: 'room-fake-owner',
      theme: 'workshop',
      name: '伪造归属',
      x: 0,
      z: -8.5,
      yaw: 0,
      ownerAgentId: 'agent-ghost'
    }],
    objects: []
  }))

  const session = createBuildSession(createMinimalWorld())
  const res = session.addEmergentAgent({
    id: 'agent-quota',
    name: '配额测试',
    role: '测试员',
    color: 0x49bc94,
    accessory: 'ears'
  })
  assert.equal(res.ok, true)
  assert.equal(session.getState().customRoomCount, 0)
})

test('roomLayoutSpec and bridgeRenderPlan accept core theme for minimal world and still reject invalid themes', () => {
  const world = createMinimalWorld()
  const index = indexWorld(world)
  const roomCore = index.rooms.get('room-core')
  const hub = index.hub

  const spec = roomLayoutSpec(roomCore)
  assert.equal(spec.id, 'room-core')
  assert.equal(spec.theme, 'core')

  const plan = bridgeRenderPlan(roomCore, hub)
  assert.ok(plan)

  assert.throws(() => roomLayoutSpec({ ...roomCore, theme: 'invalid-theme' }), /Invalid room spec: theme/)
})
