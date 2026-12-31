import {
  createWorld,
  createMinimalWorld,
  indexWorld,
  applyLayout,
  legacyLayout,
  getBuiltInRoomIds
} from './world.js'
import { captureLayout, restoreLayout } from './layout-snapshot.js'
import { computeBridgeAnchor, validateWorldLayout, WORLD_BOUNDS } from './world-geometry.js'
import { findOpenRoomSlot } from './world-builder.js'

const PRESET_LAYOUT_MODES = Object.freeze({
  classic: Object.freeze({
    desktop: Object.freeze({
      oldKey: 'self-studio-3d-v2',
      newKey: 'self.os.layout.v1.desktop',
      portrait: false
    }),
    portrait: Object.freeze({
      oldKey: 'self-studio-3d-v2-p',
      newKey: 'self.os.layout.v1.portrait',
      portrait: true
    })
  }),
  minimal: Object.freeze({
    desktop: Object.freeze({
      oldKey: null,
      newKey: 'self.os.layout.minimal.v1.desktop',
      portrait: false
    }),
    portrait: Object.freeze({
      oldKey: null,
      newKey: 'self.os.layout.minimal.v1.portrait',
      portrait: true
    })
  })
})

function resolvePreset(preset) {
  if (typeof preset !== 'string' || !Object.hasOwn(PRESET_LAYOUT_MODES, preset)) {
    throw new Error('Invalid layout preset: ' + formatMode(preset))
  }
  return preset
}

function isEmergentRoom(room) {
  return room?.emergent === true || (typeof room?.ownerAgentId === 'string' && room.ownerAgentId.length > 0)
}

function getBuiltInIslandIds(world, hubId) {
  return getBuiltInRoomIds(world).filter(id => id !== hubId)
}

const MESSAGES = Object.freeze({
  legacyInvalid: '旧布局不可用，已使用默认布局并保留原数据',
  snapshotInvalid: '布局存档异常，当前使用默认布局，本次无法保存',
  unsupportedVersion: '布局存档版本不受支持，当前使用默认布局，本次无法保存',
  storageUnavailable: '无法读取浏览器存储，当前使用默认布局，本次无法保存',
  readFailed: '读取布局存档失败，当前使用默认布局，本次无法保存',
  migrationSaveFailed: '已恢复旧布局，但迁移尚未保存，完成布置或再次调整后可重试',
  writeFailed: '布局尚未保存，请检查浏览器存储后重试',
  protected: '当前视口布局处于保护状态，本次无法保存'
})

function formatMode(mode) {
  if (mode === null || mode === undefined) return String(mode)
  const type = typeof mode
  if (type === 'string' || type === 'number' || type === 'boolean') return String(mode)
  return '[' + type + ']'
}

function getModeConfig(mode, preset = 'classic') {
  const modes = PRESET_LAYOUT_MODES[resolvePreset(preset)]
  if (typeof mode !== 'string' || !Object.hasOwn(modes, mode)) {
    throw new Error('Invalid layout mode: ' + formatMode(mode))
  }
  return modes[mode]
}

function createDefaultWorld(portrait, baseWorld, preset = 'classic') {
  if (baseWorld === undefined) {
    const world = preset === 'minimal' ? createMinimalWorld() : createWorld()
    applyLayout(indexWorld(world), portrait)
    return world
  }
  indexWorld(baseWorld)
  const world = structuredClone(baseWorld)
  applyLayout(indexWorld(world), portrait)
  return world
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function relocateUnplacedCustomRooms(world, placedIds) {
  const worldIndex = indexWorld(world)
  const unplaced = world.rooms.filter(room => !placedIds.has(room.id))
  if (unplaced.length === 0) {
    return validateWorldLayout(world, { bounds: WORLD_BOUNDS }).valid ? structuredClone(world) : null
  }

  const placedRooms = world.rooms.filter(room => placedIds.has(room.id)).map(r => structuredClone(r))
  const placedRoomIdSet = new Set(placedRooms.map(r => r.id))
  const placedStations = world.stations.filter(s => placedRoomIdSet.has(s.roomId)).map(s => structuredClone(s))
  const placedStationIds = new Set(placedStations.map(s => s.id))
  const placedWorld = {
    version: world.version,
    ...(world.preset !== undefined ? { preset: world.preset } : {}),
    rooms: placedRooms,
    stations: placedStations,
    agents: world.agents.filter(a => placedStationIds.has(a.stationId)).map(a => structuredClone(a)),
    objects: world.objects
      .filter(o => (o.roomId ? placedRoomIdSet.has(o.roomId) : placedStationIds.has(o.stationId)))
      .map(o => structuredClone(o)),
    bridges: world.bridges.filter(b => placedRoomIdSet.has(b.fromId)).map(b => structuredClone(b))
  }

  if (!validateWorldLayout(placedWorld, { bounds: WORLD_BOUNDS }).valid) {
    return null
  }

  const next = structuredClone(world)
  const hub = placedWorld.rooms.find(r => r.id === worldIndex.hub.id)

  for (const origRoom of unplaced) {
    const roomClone = structuredClone(origRoom)
    const origBridge = world.bridges.find(b => b.fromId === origRoom.id)
    const anchor = computeBridgeAnchor(roomClone, hub)
    const bridgeClone = {
      id: origBridge?.id ?? 'bridge-' + roomClone.id,
      fromId: roomClone.id,
      toId: hub.id,
      gate: { x: anchor.gate.x, z: anchor.gate.z },
      approach: { x: anchor.approach.x, z: anchor.approach.z }
    }
    placedWorld.rooms.push(roomClone)
    placedWorld.bridges.push(bridgeClone)

    let moved = false
    if (!validateWorldLayout(placedWorld, { bounds: WORLD_BOUNDS }).valid) {
      placedWorld.rooms.pop()
      placedWorld.bridges.pop()
      const slot = findOpenRoomSlot(
        placedWorld,
        {
          width: roomClone.width,
          depth: roomClone.depth,
          yaw: roomClone.yaw,
          wallSide: roomClone.wallSide,
          theme: roomClone.theme
        },
        { bounds: WORLD_BOUNDS }
      )
      if (!slot) return null
      roomClone.x = slot.x
      roomClone.z = slot.z
      const movedAnchor = computeBridgeAnchor(roomClone, hub)
      bridgeClone.gate = { x: movedAnchor.gate.x, z: movedAnchor.gate.z }
      bridgeClone.approach = { x: movedAnchor.approach.x, z: movedAnchor.approach.z }
      placedWorld.rooms.push(roomClone)
      placedWorld.bridges.push(bridgeClone)
      moved = true
    }

    if (moved) {
      const targetRoom = next.rooms.find(r => r.id === roomClone.id)
      targetRoom.x = roomClone.x
      targetRoom.z = roomClone.z
      const targetBridge = next.bridges.find(b => b.fromId === roomClone.id)
      if (targetBridge) {
        targetBridge.gate = { x: bridgeClone.gate.x, z: bridgeClone.gate.z }
        targetBridge.approach = { x: bridgeClone.approach.x, z: bridgeClone.approach.z }
      }
    }
  }

  return validateWorldLayout(next, { bounds: WORLD_BOUNDS }).valid ? next : null
}

function restoreOverlayLayout(baseWorld, snapshot) {
  const index = indexWorld(baseWorld)
  if (!isPlainObject(snapshot)) throw new Error('Invalid layout snapshot: must be a plain object')
  if (snapshot.version !== 1) throw new Error('Invalid layout snapshot: unsupported version')
  if (!Array.isArray(snapshot.rooms)) throw new Error('Invalid layout snapshot: rooms must be an array')

  const topKeys = Object.keys(snapshot).sort()
  if (topKeys.length !== 2 || topKeys[0] !== 'rooms' || topKeys[1] !== 'version') {
    throw new Error('Invalid layout snapshot: unexpected fields')
  }

  const coordinates = new Map()
  for (let i = 0; i < snapshot.rooms.length; i++) {
    const entry = snapshot.rooms[i]
    if (!isPlainObject(entry)) throw new Error('Invalid layout snapshot: room must be a plain object')
    const keys = Object.keys(entry).sort()
    if (keys.length !== 3 || keys[0] !== 'id' || keys[1] !== 'x' || keys[2] !== 'z') {
      throw new Error('Invalid layout snapshot: unexpected room fields')
    }
    if (typeof entry.id !== 'string' || entry.id.length === 0) {
      throw new Error('Invalid layout snapshot: invalid room id')
    }
    if (entry.id === index.hub.id || !index.bridges.has(entry.id)) {
      throw new Error('Invalid layout snapshot: unknown room ' + entry.id)
    }
    if (coordinates.has(entry.id)) {
      throw new Error('Invalid layout snapshot: duplicate room ' + entry.id)
    }
    if (
      typeof entry.x !== 'number' || !Number.isFinite(entry.x)
      || typeof entry.z !== 'number' || !Number.isFinite(entry.z)
      || Math.abs(entry.x) > WORLD_BOUNDS.maxX
      || Math.abs(entry.z) > WORLD_BOUNDS.maxZ
    ) {
      throw new Error('Invalid layout snapshot: coordinates out of bounds')
    }
    coordinates.set(entry.id, { x: entry.x, z: entry.z })
  }

  for (const id of getBuiltInIslandIds(baseWorld, index.hub.id)) {
    if (!coordinates.has(id)) {
      throw new Error('Invalid layout snapshot: missing built-in room ' + id)
    }
  }

  const next = structuredClone(baseWorld)
  for (const room of next.rooms) {
    const point = coordinates.get(room.id)
    if (!point) continue
    room.x = point.x
    room.z = point.z
  }
  const placedIds = new Set([index.hub.id, ...coordinates.keys()])
  const resolved = relocateUnplacedCustomRooms(next, placedIds)
  if (!resolved) {
    throw new Error('Invalid layout snapshot: layout conflicts detected')
  }
  return resolved
}

function resolveStorage(getStorage) {
  try {
    const storage = getStorage()
    if (
      storage === null ||
      typeof storage !== 'object' ||
      typeof storage.getItem !== 'function' ||
      typeof storage.setItem !== 'function'
    ) {
      return null
    }
    return storage
  } catch {
    return null
  }
}

function parseLegacySnapshot(raw, portrait, baseWorld) {
  if (typeof raw !== 'string') return null
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!Array.isArray(parsed) || parsed.length !== 4) return null
  for (const pair of parsed) {
    if (!Array.isArray(pair) || pair.length !== 2) return null
    if (typeof pair[0] !== 'number' || !Number.isFinite(pair[0])) return null
    if (typeof pair[1] !== 'number' || !Number.isFinite(pair[1])) return null
  }

  const world = baseWorld === undefined ? createWorld() : structuredClone(baseWorld)
  const index = indexWorld(world)
  applyLayout(index, portrait, parsed)
  const applied = legacyLayout(index)
  const matched =
    applied.length === parsed.length &&
    parsed.every((pair, i) => applied[i][0] === pair[0] && applied[i][1] === pair[1])
  if (!matched) return null

  let resolvedWorld = world
  if (baseWorld !== undefined) {
    const placedIds = new Set([index.hub.id, ...getBuiltInIslandIds(world, index.hub.id)])
    resolvedWorld = relocateUnplacedCustomRooms(world, placedIds)
    if (!resolvedWorld) return null
  }

  try {
    const snapshot = captureLayout(resolvedWorld)
    return { world: resolvedWorld, snapshot }
  } catch {
    return null
  }
}

function isUnsupportedVersion(parsed) {
  return (
    parsed !== null &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    Object.hasOwn(parsed, 'version') &&
    parsed.version !== 1
  )
}

export function createLayoutStore(getStorage = () => window.localStorage, preset = 'classic') {
  const activePreset = resolvePreset(preset)
  const protectedModes = new Set()

  function defaultResult(mode, config, options, baseWorld) {
    let world = createDefaultWorld(config.portrait, baseWorld, activePreset)
    if (baseWorld !== undefined) {
      const idx = indexWorld(world)
      const placedIds = new Set([idx.hub.id, ...getBuiltInIslandIds(world, idx.hub.id)])
      const relocated = relocateUnplacedCustomRooms(world, placedIds)
      world = relocated ?? createDefaultWorld(config.portrait, undefined, activePreset)
    }
    return {
      mode,
      source: 'default',
      world,
      snapshot: captureLayout(world),
      canSave: options.canSave,
      protected: !options.canSave,
      needsSave: false,
      reason: options.reason,
      message: options.message
    }
  }

  function protect(mode, config, reason, message, baseWorld) {
    protectedModes.add(mode)
    return defaultResult(mode, config, { canSave: false, reason, message }, baseWorld)
  }

  function load(mode, baseWorld) {
    const config = getModeConfig(mode, activePreset)
    if (baseWorld !== undefined) indexWorld(baseWorld)
    const storage = resolveStorage(getStorage)
    if (!storage) {
      return protect(mode, config, 'storage-unavailable', MESSAGES.storageUnavailable, baseWorld)
    }

    let newRaw
    try {
      newRaw = storage.getItem(config.newKey)
    } catch {
      return protect(mode, config, 'read-failed', MESSAGES.readFailed, baseWorld)
    }

    if (newRaw !== null) {
      if (typeof newRaw !== 'string') {
        return protect(mode, config, 'snapshot-invalid', MESSAGES.snapshotInvalid, baseWorld)
      }
      let parsed
      try {
        parsed = JSON.parse(newRaw)
      } catch {
        return protect(mode, config, 'snapshot-invalid', MESSAGES.snapshotInvalid, baseWorld)
      }
      try {
        const world = baseWorld === undefined
          ? restoreLayout(createDefaultWorld(config.portrait, undefined, activePreset), parsed)
          : restoreOverlayLayout(baseWorld, parsed)
        const snapshot = captureLayout(world)
        protectedModes.delete(mode)
        return {
          mode,
          source: 'storage',
          world,
          snapshot,
          canSave: true,
          protected: false,
          needsSave: false,
          reason: null,
          message: ''
        }
      } catch {
        const versionError = isUnsupportedVersion(parsed)
        return protect(
          mode,
          config,
          versionError ? 'unsupported-version' : 'snapshot-invalid',
          versionError ? MESSAGES.unsupportedVersion : MESSAGES.snapshotInvalid,
          baseWorld
        )
      }
    }

    if (config.oldKey === null) {
      protectedModes.delete(mode)
      if (baseWorld !== undefined) {
        const candidate = createDefaultWorld(config.portrait, baseWorld, activePreset)
        const idx = indexWorld(candidate)
        const placedIds = new Set([idx.hub.id, ...getBuiltInIslandIds(candidate, idx.hub.id)])
        const relocated = relocateUnplacedCustomRooms(candidate, placedIds)
        if (!relocated) {
          return protect(mode, config, 'snapshot-invalid', MESSAGES.snapshotInvalid, baseWorld)
        }
        return {
          mode,
          source: 'default',
          world: relocated,
          snapshot: captureLayout(relocated),
          canSave: true,
          protected: false,
          needsSave: false,
          reason: null,
          message: ''
        }
      }
      return defaultResult(mode, config, { canSave: true, reason: null, message: '' }, baseWorld)
    }

    let oldRaw
    try {
      oldRaw = storage.getItem(config.oldKey)
    } catch {
      return protect(mode, config, 'read-failed', MESSAGES.readFailed, baseWorld)
    }

    protectedModes.delete(mode)
    if (oldRaw === null) {
      if (baseWorld !== undefined) {
        const candidate = createDefaultWorld(config.portrait, baseWorld, activePreset)
        const idx = indexWorld(candidate)
        const placedIds = new Set([idx.hub.id, ...getBuiltInIslandIds(candidate, idx.hub.id)])
        const relocated = relocateUnplacedCustomRooms(candidate, placedIds)
        if (!relocated) {
          return protect(mode, config, 'snapshot-invalid', MESSAGES.snapshotInvalid, baseWorld)
        }
        return {
          mode,
          source: 'default',
          world: relocated,
          snapshot: captureLayout(relocated),
          canSave: true,
          protected: false,
          needsSave: false,
          reason: null,
          message: ''
        }
      }
      return defaultResult(mode, config, { canSave: true, reason: null, message: '' }, baseWorld)
    }

    const migrated = parseLegacySnapshot(oldRaw, config.portrait, baseWorld)
    if (!migrated) {
      if (baseWorld !== undefined) {
        const checkDefaultOnly = parseLegacySnapshot(oldRaw, config.portrait)
        if (checkDefaultOnly) {
          return protect(mode, config, 'snapshot-invalid', MESSAGES.snapshotInvalid, baseWorld)
        }
      }
      return defaultResult(mode, config, {
        canSave: true,
        reason: 'legacy-invalid',
        message: MESSAGES.legacyInvalid
      }, baseWorld)
    }

    try {
      storage.setItem(config.newKey, JSON.stringify(migrated.snapshot))
      return {
        mode,
        source: 'migrated',
        world: migrated.world,
        snapshot: migrated.snapshot,
        canSave: true,
        protected: false,
        needsSave: false,
        reason: null,
        message: ''
      }
    } catch {
      return {
        mode,
        source: 'migrated',
        world: migrated.world,
        snapshot: migrated.snapshot,
        canSave: true,
        protected: false,
        needsSave: true,
        reason: 'migration-save-failed',
        message: MESSAGES.migrationSaveFailed
      }
    }
  }

  function save(mode, world) {
    const config = getModeConfig(mode, activePreset)
    if (protectedModes.has(mode)) {
      return {
        ok: false,
        saved: false,
        protected: true,
        reason: 'protected',
        message: MESSAGES.protected
      }
    }

    const fullSnapshot = captureLayout(world)
    const emergentRoomIds = new Set(
      world.rooms.filter(isEmergentRoom).map(room => room.id)
    )
    const snapshot = emergentRoomIds.size > 0
      ? {
          version: fullSnapshot.version,
          rooms: fullSnapshot.rooms.filter(entry => !emergentRoomIds.has(entry.id))
        }
      : fullSnapshot
    const serialized = JSON.stringify(snapshot)
    const storage = resolveStorage(getStorage)
    if (!storage) {
      return {
        ok: false,
        saved: false,
        protected: false,
        reason: 'storage-unavailable',
        message: MESSAGES.writeFailed
      }
    }

    try {
      storage.setItem(config.newKey, serialized)
      return {
        ok: true,
        saved: true,
        protected: false,
        snapshot,
        reason: null,
        message: ''
      }
    } catch {
      return {
        ok: false,
        saved: false,
        protected: false,
        reason: 'write-failed',
        message: MESSAGES.writeFailed
      }
    }
  }

  return { load, save }
}
