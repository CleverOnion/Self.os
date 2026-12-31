import { isCatalogAsset, validateCatalogObject } from './asset-catalog.js'

// Stable identifiers are part of the save contract. Never derive them from labels or array slots.
export function createWorld() {
  return {
    version: 1,
    rooms: [
      { id:'room-research', theme:'research', name:'研究室', x:-5.48, z:-4.29, yaw:.36, wall:0xb5dfc1, accent:0x339b76 },
      { id:'room-design', theme:'design', name:'设计室', x:5.48, z:-4.29, yaw:-.36, wall:0xe1cefa, accent:0x9a74d3 },
      { id:'room-dev', theme:'dev', name:'开发室', x:-5.48, z:4.53, yaw:.36, wall:0xb4daf4, accent:0x4989d3 },
      { id:'room-lab', theme:'lab', name:'实验室', x:5.48, z:4.53, yaw:-.36, wall:0xffcfbc, accent:0xea7343 },
      { id:'room-meeting', theme:'meeting', name:'会议室', x:0, z:0, yaw:0, accent:0xff813a }
    ],
    // Local desk anchors. The standing spot moves with its station.
    stations: [
      { id:'station-research-left', roomId:'room-research', x:-.95, z:-.78, standX:.09, standZ:1.10, yaw:.12 },
      { id:'station-research-right', roomId:'room-research', x:1.16, z:-.78, standX:.02, standZ:1.10, yaw:-.105 },
      { id:'station-design-left', roomId:'room-design', x:-.95, z:-.78, standX:-.025, standZ:1.10, yaw:.12 },
      { id:'station-design-right', roomId:'room-design', x:1.16, z:-.78, standX:-.02, standZ:1.10, yaw:-.105 },
      { id:'station-dev-main', roomId:'room-dev', x:.12, z:-.77, standX:-.02, standZ:1.09, yaw:.12 },
      { id:'station-lab-main', roomId:'room-lab', x:-.46, z:-.74, standX:.06, standZ:1.06, yaw:-.105 }
    ],
    objects: [
      { id:'desk-research-left', kind:'desk', stationId:'station-research-left', width:2, screen:6, accent:0x49bc94 },
      { id:'desk-research-right', kind:'desk', stationId:'station-research-right', width:2, screen:1, accent:0xffb51b },
      { id:'desk-design-left', kind:'desk', stationId:'station-design-left', width:2, screen:3, accent:0xae8aff },
      { id:'desk-design-right', kind:'desk', stationId:'station-design-right', width:2, screen:8, accent:0xff6240 },
      { id:'desk-dev-main', kind:'desk', stationId:'station-dev-main', width:3.34, screen:4, accent:0xff6240 },
      { id:'desk-lab-main', kind:'desk', stationId:'station-lab-main', width:2.84, screen:6, accent:0x49bc94 },
      { id:'board-meeting', kind:'board', roomId:'room-meeting', x:0, z:-2.04 }
    ],
    agents: [
      { id:'agent-yaya', stationId:'station-research-left', name:'芽芽', role:'研究员', color:0x49bc94, seat:-1.61, delay:.53,
        task:'在整理关于植物生长的观察笔记', desc:'从自然里找适合做成互动作品的规律。' },
      { id:'agent-pudding', stationId:'station-research-right', name:'布丁', role:'知识管理员', color:0xffb51b, seat:-2.61, delay:.01,
        task:'在给灵感笔记分类', desc:'整理研究资料，给作品补上来源和标签。' },
      { id:'agent-grape', stationId:'station-design-left', name:'葡萄', role:'设计师', color:0xae8aff, seat:2.61, delay:.02,
        task:'在打样海报的颜色', desc:'负责配色、构图和交互作品的视觉细节。' },
      { id:'agent-orange', stationId:'station-design-right', name:'橘子', role:'产品经理', color:0xff712c, seat:1.61, delay:.54,
        task:'在白板上整理创作计划', desc:'把大家的想法整理成可以动手做的计划。' },
      { id:'agent-whale', stationId:'station-dev-main', name:'蓝鲸', role:'开发者', color:0x388bff, seat:-.565, delay:.26,
        task:'在调试星轨的运行速度', desc:'把设计和数学公式写成可互动的程序。' },
      { id:'agent-spark', stationId:'station-lab-main', name:'火花', role:'实验员', color:0xff6582, seat:.565, delay:.32,
        task:'在观察温室里的新芽', desc:'用不同参数测试作品，寻找意料之外的变化。' }
    ],
    bridges: [
      { id:'bridge-research', fromId:'room-research', toId:'room-meeting', gate:{x:1.65,z:1.926}, approach:{x:1.65,z:1.345} },
      { id:'bridge-design', fromId:'room-design', toId:'room-meeting', gate:{x:-1.65,z:1.926}, approach:{x:-1.65,z:1.345} },
      { id:'bridge-dev', fromId:'room-dev', toId:'room-meeting', gate:{x:2.77,z:.115}, approach:{x:2.34,z:.58} },
      { id:'bridge-lab', fromId:'room-lab', toId:'room-meeting', gate:{x:-2.77,z:.115}, approach:{x:-2.34,z:.58} }
    ]
  }
}

function check(ok, message) {
  if (!ok) throw new Error('Invalid world: ' + message)
}

function coordinates(item, point) {
  check(Number.isFinite(point?.x) && Number.isFinite(point?.z), item.id + ' coordinates')
}

// Derived indexes hold references into this particular world and are never serialized.
const CLASSIC_BUILTIN_ROOM_IDS = Object.freeze([
  'room-meeting',
  'room-research',
  'room-design',
  'room-dev',
  'room-lab'
])
const MINIMAL_BUILTIN_ROOM_IDS = Object.freeze([
  'room-meeting',
  'room-core'
])
const VALID_AVATAR_ACCESSORIES = new Set(['halo', 'antenna', 'ears', 'none'])
const VALID_AGENT_ORIGINS = new Set(['core', 'seed', 'emergent'])

export function getBuiltInRoomIds(world) {
  return world?.preset === 'minimal' ? [...MINIMAL_BUILTIN_ROOM_IDS] : [...CLASSIC_BUILTIN_ROOM_IDS]
}

export function isProtectedRoomId(roomId, world) {
  if (roomId === 'room-core' || roomId === 'room-meeting') return true
  return getBuiltInRoomIds(world).includes(roomId)
}

export function createMinimalWorld() {
  return {
    version: 1,
    preset: 'minimal',
    rooms: [
      { id:'room-meeting', theme:'meeting', name:'中央广场', x:0, z:0, yaw:0, accent:0xff813a },
      { id:'room-core', theme:'core', name:'核心中枢', x:0, z:-4.6, yaw:0, width:4.6, depth:3.4, wall:0xc5e6db, accent:0x339b76, wallSide:'left' }
    ],
    stations: [
      { id:'station-core-main', roomId:'room-core', x:0, z:-0.74, standX:0, standZ:1.06, yaw:0 }
    ],
    objects: [
      { id:'desk-core-main', kind:'desk', stationId:'station-core-main', width:2.6, screen:4, accent:0x339b76 },
      { id:'board-meeting', kind:'board', roomId:'room-meeting', x:0, z:-2.04 }
    ],
    agents: [
      {
        id:'agent-core',
        stationId:'station-core-main',
        name:'核心',
        role:'调度内核',
        origin:'core',
        avatar:{ accessory:'halo' },
        color:0x339b76,
        seat:-Math.PI / 2,
        delay:0,
        task:'监听工作室动态与记忆线索',
        desc:'统筹感知、记忆与任务调度，按需催生专业成员与工坊。'
      }
    ],
    bridges: [
      { id:'bridge-core', fromId:'room-core', toId:'room-meeting', gate:{ x:0, z:1.7 }, approach:{ x:0, z:1.1 } }
    ]
  }
}

export function indexWorld(world) {
  check(world?.version === 1, 'version')
  const preset = world.preset === 'minimal' ? 'minimal' : 'classic'
  if (world.preset !== undefined) {
    check(world.preset === 'minimal' || world.preset === 'classic', 'preset')
  }
  const ids = new Set()
  for (const key of ['rooms','stations','agents','objects','bridges']) {
    check(Array.isArray(world[key]), key)
    for (const record of world[key]) {
      const id = record?.id
      check(typeof id === 'string' && /^[a-z][a-z0-9-]*$/.test(id), key + ' id')
      check(!ids.has(id), 'duplicate id ' + id)
      ids.add(id)
    }
  }

  const rooms = new Map(), stations = new Map(), agents = new Map()
  const bridges = new Map(), desks = new Map(), occupied = new Set()
  const objects = new Map(), roomObjects = new Map()
  let hub, board
  for (const room of world.rooms) {
    coordinates(room, room)
    check(Number.isFinite(room.yaw), room.id + ' yaw')
    if (room.theme === 'meeting') {
      check(!hub && room.x === 0 && room.z === 0 && room.yaw === 0, 'fixed meeting room')
      if (room.radius !== undefined) {
        check(Number.isFinite(room.radius) && room.radius >= 1.5 && room.radius <= 4, room.id + ' radius')
      }
      hub = room
    } else {
      check(['research','design','dev','lab','workshop','core'].includes(room.theme), room.id + ' theme')
      if (room.width !== undefined) {
        check(Number.isFinite(room.width) && room.width >= 2.4 && room.width <= 8, room.id + ' width')
      }
      if (room.depth !== undefined) {
        check(Number.isFinite(room.depth) && room.depth >= 2.2 && room.depth <= 6, room.id + ' depth')
      }
      if (room.wallSide !== undefined) {
        check(room.wallSide === 'left' || room.wallSide === 'right', room.id + ' wallSide')
      }
      if (room.emergent !== undefined) {
        check(typeof room.emergent === 'boolean', room.id + ' emergent')
      }
      if (room.ownerAgentId !== undefined) {
        check(typeof room.ownerAgentId === 'string' && room.ownerAgentId.length > 0, room.id + ' ownerAgentId')
      }
    }
    rooms.set(room.id, room)
  }
  check(hub, 'missing meeting room')
  const island = id => rooms.has(id) && id !== hub.id
  if (preset === 'minimal') {
    check(island('room-core'), 'missing minimal room room-core')
  } else {
    for (const id of legacyIds) check(island(id), 'missing legacy room ' + id)
  }
  for (const room of world.rooms) {
    if (room.id !== hub.id) roomObjects.set(room.id, [])
  }
  for (const station of world.stations) {
    check(island(station.roomId), station.id + ' roomId')
    coordinates(station, station)
    check([station.standX,station.standZ,station.yaw].every(Number.isFinite), station.id + ' pose')
    stations.set(station.id, station)
  }
  for (const agent of world.agents) {
    check(stations.has(agent.stationId), agent.id + ' stationId')
    check(!occupied.has(agent.stationId), 'occupied station ' + agent.stationId)
    check([agent.seat,agent.delay].every(Number.isFinite), agent.id + ' meeting')
    if (agent.origin !== undefined) {
      check(VALID_AGENT_ORIGINS.has(agent.origin), agent.id + ' origin')
    }
    if (agent.avatar !== undefined) {
      check(agent.avatar !== null && typeof agent.avatar === 'object' && !Array.isArray(agent.avatar), agent.id + ' avatar')
      if (agent.avatar.accessory !== undefined) {
        check(VALID_AVATAR_ACCESSORIES.has(agent.avatar.accessory), agent.id + ' avatar.accessory')
      }
    }
    occupied.add(agent.stationId)
    agents.set(agent.id, agent)
  }
  for (const item of world.objects) {
    if (item.kind === 'desk') {
      check(stations.has(item.stationId), item.id + ' stationId')
      check(!desks.has(item.stationId), 'duplicate desk ' + item.stationId)
      check(Number.isFinite(item.width) && item.width > 0 && Number.isInteger(item.screen)
        && item.screen >= 0 && item.screen <= 8, item.id + ' desk')
      desks.set(item.stationId, item)
      objects.set(item.id, item)
    } else if (item.kind === 'board') {
      check(!board && item.roomId === hub.id, item.id + ' board')
      coordinates(item, item)
      board = item
      objects.set(item.id, item)
    } else if (isCatalogAsset(item.kind)) {
      check(island(item.roomId), item.id + ' roomId')
      try {
        validateCatalogObject(item, rooms.get(item.roomId))
      } catch (err) {
        check(false, item.id + ' ' + err.message)
      }
      objects.set(item.id, item)
      roomObjects.get(item.roomId).push(item)
    } else {
      check(false, item.id + ' unknown kind')
    }
  }
  check(board && desks.size === stations.size, 'missing board or desk')
  for (const bridge of world.bridges) {
    check(island(bridge.fromId) && !bridges.has(bridge.fromId), bridge.id + ' fromId')
    check(bridge.toId === hub.id, bridge.id + ' toId')
    coordinates(bridge, bridge.gate)
    coordinates(bridge, bridge.approach)
    bridges.set(bridge.fromId, bridge)
  }
  check(bridges.size === rooms.size - 1, 'missing bridge')
  const defaults = new Map(world.rooms.map(({id,x,z}) => [id,{x,z}]))
  return { preset, rooms, stations, agents, desks, board, hub, bridges, defaults, objects, roomObjects }
}

// self-studio-3d-v2 stores anonymous pairs. Only this boundary knows the old order.
const legacyIds = ['room-research','room-design','room-dev','room-lab']

export function legacyLayout(index) {
  return legacyIds.map(id => {
    const {x,z} = index.rooms.get(id)
    return [x,z]
  })
}

export function applyLayout(index, portrait, saved) {
  if (index.preset === 'minimal') {
    const core = index.rooms.get('room-core')
    if (core) {
      core.x = 0
      core.z = portrait ? -5.6 : -4.6
    }
    return
  }
  const valid = Array.isArray(saved) && saved.length === legacyIds.length && legacyIds.every((id,i) => {
    const pair = saved[i], home = index.defaults.get(id)
    if (!Array.isArray(pair) || pair.length !== 2) return false
    const [x,z] = pair
    return Number.isFinite(x) && Number.isFinite(z) && Math.abs(x) <= 14 && Math.abs(z) <= 12
      && x * home.x > 0 && z * home.z > 0
  })
  legacyIds.forEach((id,i) => {
    const room = index.rooms.get(id)
    const home = index.defaults.get(id)
    room.x = valid ? saved[i][0] : portrait ? Math.sign(home.x)*3.53 : home.x
    room.z = valid ? saved[i][1] : portrait ? Math.sign(home.z)*7.45 : home.z
  })
}
