import { DEFAULT_ROOM_WIDTH, DEFAULT_ROOM_DEPTH, computeBridgeAnchor } from './world-geometry.js'

const VALID_THEMES = ['research', 'design', 'dev', 'lab', 'workshop', 'core']
const ANGLE_EPS = 1e-9

function assertSpec(ok, message) {
  if (!ok) throw new Error('Invalid room spec: ' + message)
}

function resolveWallSide(room) {
  if (room.wallSide !== undefined) {
    assertSpec(room.wallSide === 'left' || room.wallSide === 'right', 'wallSide')
    return room.wallSide
  }
  return room.theme === 'design' || room.theme === 'lab' ? 'right' : 'left'
}

export function roomLayoutSpec(room) {
  assertSpec(room !== null && typeof room === 'object', 'room')
  assertSpec(typeof room.id === 'string' && room.id.length > 0, 'id')
  assertSpec(VALID_THEMES.includes(room.theme), 'theme')
  assertSpec(Number.isFinite(room.x) && Number.isFinite(room.z), 'coordinates')
  assertSpec(Number.isFinite(room.yaw), 'yaw')

  const width = room.width !== undefined ? room.width : DEFAULT_ROOM_WIDTH
  const depth = room.depth !== undefined ? room.depth : DEFAULT_ROOM_DEPTH
  assertSpec(Number.isFinite(width) && width >= 2.4 && width <= 8, 'width')
  assertSpec(Number.isFinite(depth) && depth >= 2.2 && depth <= 6, 'depth')

  const wallSide = resolveWallSide(room)
  const sideSign = wallSide === 'right' ? 1 : -1
  const halfW = width / 2
  const halfD = depth / 2

  const plankStep = (depth - 0.05) / 10
  const plankStart = -(halfD - 0.217)
  const planks = Array.from({ length: 10 }, (_, k) => ({
    x: 0,
    y: -0.034,
    z: plankStart + k * plankStep,
    w: width - 0.06,
    h: 0.07,
    d: plankStep - 0.002,
    r: 0.015
  }))

  const sideX = sideSign * (halfW - 0.115)
  const tallLen = depth * (1.85 / DEFAULT_ROOM_DEPTH)
  const tallZ = -halfD + 0.025 + tallLen / 2
  const lowLen = depth * (1.51 / DEFAULT_ROOM_DEPTH)
  const lowZ = tallZ + tallLen / 2 - 0.05 + lowLen / 2

  return {
    id: room.id,
    theme: room.theme,
    width,
    depth,
    wallSide,
    sideSign,
    plinthLower: { x: 0, y: -0.28, z: 0, w: width - 0.04, h: 0.52, d: depth - 0.05, r: 0.15 },
    plinthUpper: { x: 0, y: -0.17, z: 0, w: width, h: 0.32, d: depth, r: 0.105 },
    trim: { x: 0, y: -0.424, z: 0, w: width - 0.06, h: 0.043, d: depth - 0.07, r: 0.02 },
    floorSurface: { x: 0, y: 0.006, z: 0, w: width - 0.106, d: depth - 0.104 },
    planks,
    rugZ: Math.min(0.57, halfD * (0.57 / (DEFAULT_ROOM_DEPTH / 2))),
    plate: {
      x: 0,
      y: -0.306,
      z: halfD - 0.02,
      w: Math.min(1.08, width * 0.28),
      h: 0.205,
      d: 0.068,
      r: 0.021,
      studZ: halfD + 0.018
    },
    backWall: { x: 0, y: 1.38, z: -(halfD - 0.11), w: width - 0.04, h: 2.92, d: 0.205, r: 0.1 },
    backBase: { x: 0, y: 0.14, z: -(halfD - 0.27), w: width - 0.08, h: 0.23, d: 0.13, r: 0.02 },
    backTrim: { x: 0, y: 2.84, z: -(halfD - 0.11), w: width - 0.05, h: 0.085, d: 0.234, r: 0.036 },
    sideWall: { x: sideX, y: 1.36, z: tallZ, w: 0.209, h: 2.88, d: tallLen, r: 0.095 },
    lowWall: { x: sideX, y: 0.39, z: lowZ, w: 0.21, h: 0.77, d: lowLen, r: 0.072 },
    sideCap: { x: sideX, y: 0.796, z: lowZ - 0.02, w: 0.24, h: 0.074, d: Math.max(0.2, lowLen - 0.04) },
    sideTrim: { x: sideX, y: 2.805, z: tallZ + 0.04, w: 0.24, h: 0.082, d: Math.max(0.2, tallLen - 0.01), r: 0.034 },
    sideBase: {
      x: sideSign * (halfW - 0.255),
      y: 0.135,
      z: tallZ + 0.06,
      w: 0.112,
      h: 0.225,
      d: Math.max(0.2, tallLen - 0.33),
      r: 0.022
    },
    light: {
      x: 0,
      y: 1.97,
      z: Math.min(0.34, halfD * 0.2),
      distance: Math.max(3.6, Math.max(width, depth) * (5.1 / DEFAULT_ROOM_WIDTH))
    },
    wallShadow: {
      x: 0,
      y: 0.009,
      z: -(halfD - 0.74),
      w: width - 0.13,
      d: Math.min(1.36, depth * (1.36 / DEFAULT_ROOM_DEPTH)),
      opacity: 0.34
    },
    groundShadows: [
      { x: 0, y: -0.66, z: 0.05, w: width * (8.8 / DEFAULT_ROOM_WIDTH), d: depth * (6.4 / DEFAULT_ROOM_DEPTH), opacity: 0.24 },
      { x: 0, y: -0.63, z: 0.05, w: width * (7 / DEFAULT_ROOM_WIDTH), d: depth * (5.5 / DEFAULT_ROOM_DEPTH), opacity: 0.16 }
    ],
    label: { backOffset: 2.865, frontOffset: 2.28 }
  }
}

export function bridgeRenderPlan(room, hub) {
  const { side, gate, approach, worldGate, hubEnd } = computeBridgeAnchor(room, hub)
  const rawDx = worldGate.x - hubEnd.x
  const rawDz = worldGate.z - hubEnd.z
  const rawLen = Math.hypot(rawDx, rawDz)
  const len = Math.max(0.2, rawLen)
  const angle = rawLen > ANGLE_EPS ? Math.atan2(rawDx, rawDz) : 0
  const mid = {
    x: (hubEnd.x + worldGate.x) / 2,
    z: (hubEnd.z + worldGate.z) / 2
  }
  const plankCount = Math.max(2, Math.ceil((len + 0.16) / 0.285))
  return {
    side,
    gate,
    approach,
    worldGate,
    hubEnd,
    mid,
    len,
    angle,
    plankCount
  }
}
