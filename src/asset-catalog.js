// Pure data catalog and placement validators for reusable studio assets.
// Keep this module dependency-free (no world.js or world-geometry.js imports)
// to preserve the one-way graph: asset-catalog.js -> world.js -> world-geometry.js.

const DEFAULT_ROOM_WIDTH = 5.59
const DEFAULT_ROOM_DEPTH = 3.9
const FLOOR_MARGIN = 0.15
const WALL_MARGIN = 0.2
const WALL_Z_DEFAULT_OFFSET = 0.27
const WALL_Z_MAX_OFFSET = 0.45
const DEFAULT_DESK_WIDTH = 2.0
const DEFAULT_DESK_DEPTH = 1.0
const OVERLAP_TOLERANCE = 0.02
const EPS = 1e-9
const BINDING_APP_IDS = new Set(['inbox', 'notes', 'experiment'])

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) {
      deepFreeze(child)
    }
  }
  return value
}

export const ASSET_CATALOG = deepFreeze({
  workbench: {
    kind: 'workbench',
    label: '工作台',
    category: 'furniture',
    mount: 'floor',
    defaultWidth: 1.8,
    minWidth: 1.1,
    maxWidth: 2.8,
    defaultDepth: 0.8,
    minDepth: 0.55,
    maxDepth: 1.1,
    height: 0.9
  },
  terminal: {
    kind: 'terminal',
    label: '实验终端',
    category: 'device',
    mount: 'floor',
    defaultWidth: 1.15,
    minWidth: 0.85,
    maxWidth: 1.8,
    defaultDepth: 0.78,
    minDepth: 0.55,
    maxDepth: 1.0,
    height: 1.45,
    defaultScreen: 6
  },
  bookshelf: {
    kind: 'bookshelf',
    label: '书架',
    category: 'furniture',
    mount: 'floor',
    defaultWidth: 0.9,
    minWidth: 0.65,
    maxWidth: 1.8,
    defaultDepth: 0.52,
    minDepth: 0.4,
    maxDepth: 0.7,
    height: 2.4
  },
  cabinet: {
    kind: 'cabinet',
    label: '收纳柜',
    category: 'furniture',
    mount: 'floor',
    defaultWidth: 0.95,
    minWidth: 0.65,
    maxWidth: 1.6,
    defaultDepth: 0.72,
    minDepth: 0.5,
    maxDepth: 0.9,
    height: 0.96
  },
  plant: {
    kind: 'plant',
    label: '绿植',
    category: 'decor',
    mount: 'floor',
    defaultWidth: 0.68,
    defaultDepth: 0.68,
    height: 1.05,
    defaultScale: 1,
    minScale: 0.4,
    maxScale: 1.5
  },
  lamp: {
    kind: 'lamp',
    label: '暖光台灯',
    category: 'device',
    mount: 'floor',
    defaultWidth: 0.45,
    defaultDepth: 0.45,
    height: 1.25
  },
  poster: {
    kind: 'poster',
    label: '挂画',
    category: 'decor',
    mount: 'wall',
    defaultWidth: 1.1,
    minWidth: 0.55,
    maxWidth: 2.0,
    defaultHeight: 0.82,
    minHeight: 0.45,
    maxHeight: 1.35,
    defaultY: 2.02,
    defaultArt: 6
  },
  noticeboard: {
    kind: 'noticeboard',
    label: '便签板',
    category: 'device',
    mount: 'wall',
    defaultWidth: 1.6,
    minWidth: 0.9,
    maxWidth: 2.4,
    defaultHeight: 1.1,
    defaultY: 2.0
  }
})

function check(ok, message) {
  if (!ok) throw new Error('Invalid asset: ' + message)
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isStrictPlainObject(value) {
  if (!isPlainObject(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function validateBinding(value) {
  if (value === undefined || value === null) return null
  check(isStrictPlainObject(value), 'binding')
  const keys = Object.keys(value)
  check(keys.length === 1 && keys[0] === 'app' && Object.hasOwn(value, 'app'), 'binding')
  check(typeof value.app === 'string' && BINDING_APP_IDS.has(value.app), 'binding')
  return { app: value.app }
}

function inRange(value, min, max) {
  return Number.isFinite(value) && value >= min - EPS && value <= max + EPS
}

function validateRoom(room) {
  check(isPlainObject(room) && room.theme !== 'meeting', 'room must be a non-meeting room object')
  const roomW = room.width === undefined ? DEFAULT_ROOM_WIDTH : room.width
  const roomD = room.depth === undefined ? DEFAULT_ROOM_DEPTH : room.depth
  check(Number.isFinite(roomW) && roomW > 0, 'room width')
  check(Number.isFinite(roomD) && roomD > 0, 'room depth')
  return { roomW, roomD }
}

function projectedHalfExtents(width, depth, yaw) {
  const halfW = width / 2
  const halfD = depth / 2
  const c = Math.abs(Math.cos(yaw))
  const s = Math.abs(Math.sin(yaw))
  return {
    halfW: halfW * c + halfD * s,
    halfD: halfW * s + halfD * c
  }
}

export function listAssets() {
  return Object.values(ASSET_CATALOG).map(spec => ({ ...spec }))
}

export function getAssetSpec(kind) {
  if (typeof kind !== 'string' || !Object.hasOwn(ASSET_CATALOG, kind)) return null
  return ASSET_CATALOG[kind]
}

export function isCatalogAsset(kind) {
  return getAssetSpec(kind) !== null
}

export function validateCatalogObject(item, room) {
  check(isPlainObject(item), 'object must be a plain object')
  const spec = getAssetSpec(item.kind)
  check(spec !== null, 'unknown asset kind')
  const { roomW, roomD } = validateRoom(room)

  if (item.roomId !== undefined && room.id !== undefined) {
    check(item.roomId === room.id, 'roomId mismatch')
  }

  let label = spec.label
  if (item.label !== undefined) {
    check(typeof item.label === 'string', 'label must be a string')
    const trimmed = item.label.trim()
    check(trimmed.length >= 1 && trimmed.length <= 40, 'label length')
    label = trimmed
  }

  let description = ''
  if (item.description !== undefined) {
    check(typeof item.description === 'string' && item.description.length <= 160, 'description')
    description = item.description
  }

  let color
  if (item.color !== undefined) {
    check(Number.isInteger(item.color) && item.color >= 0 && item.color <= 0xffffff, 'color')
    color = item.color
  }

  let accent
  if (item.accent !== undefined) {
    check(Number.isInteger(item.accent) && item.accent >= 0 && item.accent <= 0xffffff, 'accent')
    accent = item.accent
  }

  const yaw = item.yaw === undefined ? 0 : item.yaw
  check(Number.isFinite(yaw), 'yaw')

  let width = spec.defaultWidth
  if (item.width !== undefined) {
    if (spec.minWidth !== undefined && spec.maxWidth !== undefined) {
      check(inRange(item.width, spec.minWidth, spec.maxWidth), 'width out of range')
      width = item.width
    } else {
      check(Number.isFinite(item.width) && Math.abs(item.width - spec.defaultWidth) <= EPS, 'width')
      width = spec.defaultWidth
    }
  }

  let depth = spec.mount === 'floor' ? spec.defaultDepth : 0
  if (item.depth !== undefined) {
    if (spec.minDepth !== undefined && spec.maxDepth !== undefined) {
      check(inRange(item.depth, spec.minDepth, spec.maxDepth), 'depth out of range')
      depth = item.depth
    } else {
      check(Number.isFinite(item.depth) && Math.abs(item.depth - depth) <= EPS, 'depth')
    }
  }

  let scale = spec.defaultScale ?? 1
  if (item.scale !== undefined) {
    if (spec.minScale !== undefined && spec.maxScale !== undefined) {
      check(inRange(item.scale, spec.minScale, spec.maxScale), 'scale out of range')
      scale = item.scale
    } else {
      check(Number.isFinite(item.scale) && Math.abs(item.scale - 1) <= EPS, 'scale')
    }
  }

  let height = spec.defaultHeight ?? spec.height
  if (item.height !== undefined) {
    if (spec.minHeight !== undefined && spec.maxHeight !== undefined) {
      check(inRange(item.height, spec.minHeight, spec.maxHeight), 'height out of range')
      height = item.height
    } else {
      check(Number.isFinite(item.height) && Math.abs(item.height - height) <= EPS, 'height')
    }
  }

  let screen
  if (spec.kind === 'terminal') {
    screen = item.screen === undefined ? spec.defaultScreen : item.screen
    check(Number.isInteger(screen) && screen >= 0 && screen <= 8, 'screen')
  } else if (item.screen !== undefined) {
    check(false, 'screen is only supported for terminal')
  }

  let art
  if (spec.kind === 'poster') {
    art = item.art === undefined ? spec.defaultArt : item.art
    check(Number.isInteger(art) && art >= 0 && art <= 8, 'art')
  } else if (item.art !== undefined) {
    check(false, 'art is only supported for poster')
  }

  let y
  let z
  const x = item.x
  check(Number.isFinite(x), 'x coordinate')

  if (spec.mount === 'floor') {
    y = item.y === undefined ? 0 : item.y
    check(Number.isFinite(y) && Math.abs(y) <= EPS, 'floor y must be 0')
    z = item.z
    check(Number.isFinite(z), 'z coordinate')
    const footW = spec.kind === 'plant' ? spec.defaultWidth * scale : width
    const footD = spec.kind === 'plant' ? spec.defaultDepth * scale : depth
    const { halfW, halfD } = projectedHalfExtents(footW, footD, yaw)
    check(Math.abs(x) + halfW <= roomW / 2 - FLOOR_MARGIN + EPS, 'x out of room bounds')
    check(Math.abs(z) + halfD <= roomD / 2 - FLOOR_MARGIN + EPS, 'z out of room bounds')
  } else {
    const maxY = spec.kind === 'poster' ? 2.5 : 2.4
    y = item.y === undefined ? spec.defaultY : item.y
    check(inRange(y, 1.1, maxY), 'wall y out of range')
    check(Math.abs(x) + width / 2 <= roomW / 2 - WALL_MARGIN + EPS, 'wall x out of room bounds')
    const defaultZ = -(roomD / 2 - WALL_Z_DEFAULT_OFFSET)
    z = item.z === undefined ? defaultZ : item.z
    check(Number.isFinite(z), 'z coordinate')
    const minZ = -(roomD / 2)
    const maxZ = -(roomD / 2 - WALL_Z_MAX_OFFSET)
    check(inRange(z, minZ, maxZ), 'wall z out of back wall range')
  }

  const binding = validateBinding(item.binding)

  return {
    id: item.id,
    kind: spec.kind,
    roomId: item.roomId ?? room.id,
    label,
    category: spec.category,
    mount: spec.mount,
    x,
    y,
    z,
    yaw,
    width,
    depth,
    height,
    scale,
    screen,
    art,
    color,
    accent,
    description,
    binding
  }
}

function boxesOverlap(a, b) {
  const overlapX = (a.halfW + b.halfW) - Math.abs(a.x - b.x)
  const overlapZ = (a.halfD + b.halfD) - Math.abs(a.z - b.z)
  return overlapX > OVERLAP_TOLERANCE && overlapZ > OVERLAP_TOLERANCE
}

export function validateRoomObjects(room, objects, stations = []) {
  validateRoom(room)
  check(Array.isArray(objects), 'objects must be an array')
  check(Array.isArray(stations), 'stations must be an array')

  const floorBoxes = []
  for (const item of objects) {
    const normalized = validateCatalogObject(item, room)
    if (normalized.mount !== 'floor') continue
    const footW = normalized.kind === 'plant' ? normalized.width * normalized.scale : normalized.width
    const footD = normalized.kind === 'plant' ? normalized.depth * normalized.scale : normalized.depth
    const { halfW, halfD } = projectedHalfExtents(footW, footD, normalized.yaw)
    floorBoxes.push({
      id: normalized.id,
      x: normalized.x,
      z: normalized.z,
      halfW,
      halfD
    })
  }

  const deskBoxes = []
  for (const station of stations) {
    check(isPlainObject(station), 'station must be an object')
    if (station.roomId !== undefined && room.id !== undefined && station.roomId !== room.id) continue
    check(Number.isFinite(station.x) && Number.isFinite(station.z), 'station coordinates')
    const deskWidth = station.deskWidth === undefined ? DEFAULT_DESK_WIDTH : station.deskWidth
    check(Number.isFinite(deskWidth) && deskWidth > 0, 'station deskWidth')
    deskBoxes.push({
      id: station.id,
      x: station.x,
      z: station.z,
      halfW: deskWidth / 2,
      halfD: DEFAULT_DESK_DEPTH / 2
    })
  }

  const conflicts = []
  for (let i = 0; i < floorBoxes.length; i++) {
    for (let j = i + 1; j < floorBoxes.length; j++) {
      if (boxesOverlap(floorBoxes[i], floorBoxes[j])) {
        conflicts.push({
          type: 'overlap',
          objectId: floorBoxes[i].id,
          otherId: floorBoxes[j].id
        })
      }
    }
    for (const desk of deskBoxes) {
      if (boxesOverlap(floorBoxes[i], desk)) {
        conflicts.push({
          type: 'overlap',
          objectId: floorBoxes[i].id,
          otherId: desk.id
        })
      }
    }
  }

  return { valid: conflicts.length === 0, conflicts }
}
