import { createWorld, createMinimalWorld, indexWorld, isProtectedRoomId } from './world.js'
import { validateWorldLayout, computeBridgeAnchor } from './world-geometry.js'
import { isCatalogAsset, validateRoomObjects } from './asset-catalog.js'

export const CUSTOM_WORLD_KEY = 'self.os.world.custom.v1'
export const CUSTOM_WORLD_KEYS = Object.freeze({
  classic: 'self.os.world.custom.v1',
  minimal: 'self.os.world.custom.minimal.v1'
})
export const CUSTOM_WORLD_VERSION = 1

function resolveCustomWorldKey(preset = 'classic') {
  if (typeof preset !== 'string' || !Object.hasOwn(CUSTOM_WORLD_KEYS, preset)) {
    throw new Error('Invalid custom world preset: ' + String(preset))
  }
  return CUSTOM_WORLD_KEYS[preset]
}

function isEmergentRoom(room) {
  return room?.emergent === true || (typeof room?.ownerAgentId === 'string' && room.ownerAgentId.length > 0)
}

const MESSAGES = Object.freeze({
  storageUnavailable: '无法读取浏览器存储，当前使用基础世界，本次无法保存自定义变更',
  readFailed: '读取自定义世界存档失败，当前使用基础世界，本次无法保存',
  unsupportedVersion: '自定义世界存档版本不受支持，当前使用基础世界，本次无法保存',
  invalidData: '自定义世界存档异常，当前使用基础世界，本次无法保存',
  protected: '自定义世界存档处于保护状态，本次无法保存',
  writeFailed: '自定义世界尚未保存，请检查浏览器存储后重试'
})

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function resolveStorage(getStorage) {
  try {
    const storage = getStorage()
    if (
      storage === null
      || typeof storage !== 'object'
      || typeof storage.getItem !== 'function'
      || typeof storage.setItem !== 'function'
    ) {
      return null
    }
    return storage
  } catch {
    return null
  }
}

function isUnsupportedVersion(parsed) {
  return (
    isPlainObject(parsed)
    && Object.hasOwn(parsed, 'version')
    && parsed.version !== CUSTOM_WORLD_VERSION
  )
}

function enrichStations(world, index, roomId) {
  return world.stations
    .filter(station => station.roomId === roomId)
    .map(station => {
      const desk = index.desks.get(station.id)
      return desk ? { ...station, deskWidth: desk.width } : { ...station }
    })
}

export function extractCustomWorld(world) {
  indexWorld(world)
  const emergentRoomIds = new Set(
    world.rooms.filter(isEmergentRoom).map(room => room.id)
  )
  const rooms = world.rooms
    .filter(room => !isProtectedRoomId(room.id, world) && !emergentRoomIds.has(room.id))
    .map(room => structuredClone(room))
  const objects = world.objects
    .filter(item => isCatalogAsset(item.kind) && !emergentRoomIds.has(item.roomId))
    .map(item => structuredClone(item))
  return {
    version: CUSTOM_WORLD_VERSION,
    rooms,
    objects
  }
}

export function mergeCustomWorld(baseWorld, payload, { validateLayout = true } = {}) {
  const baseIndex = indexWorld(baseWorld)
  if (!isPlainObject(payload)) {
    throw new Error('Invalid custom world: payload must be a plain object')
  }
  const keys = Object.keys(payload).sort()
  if (keys.length !== 3 || keys[0] !== 'objects' || keys[1] !== 'rooms' || keys[2] !== 'version') {
    throw new Error('Invalid custom world: unexpected payload fields')
  }
  if (payload.version !== CUSTOM_WORLD_VERSION) {
    throw new Error('Invalid custom world: unsupported version')
  }
  if (!Array.isArray(payload.rooms) || !Array.isArray(payload.objects)) {
    throw new Error('Invalid custom world: rooms and objects must be arrays')
  }

  const merged = structuredClone(baseWorld)
  const hub = merged.rooms.find(r => r.id === baseIndex.hub.id)

  for (const room of payload.rooms) {
    if (!isPlainObject(room)) {
      throw new Error('Invalid custom world: room must be a plain object')
    }
    if (isProtectedRoomId(room.id, baseWorld) || room.theme === 'meeting') {
      throw new Error('Invalid custom world: protected or meeting room not allowed')
    }
    if (isEmergentRoom(room)) {
      throw new Error('Invalid custom world: emergent workshop not allowed')
    }
    const roomClone = structuredClone(room)
    const anchor = computeBridgeAnchor(roomClone, hub)
    merged.rooms.push(roomClone)
    merged.bridges.push({
      id: 'bridge-' + roomClone.id,
      fromId: roomClone.id,
      toId: hub.id,
      gate: { x: anchor.gate.x, z: anchor.gate.z },
      approach: { x: anchor.approach.x, z: anchor.approach.z }
    })
  }

  for (const item of payload.objects) {
    if (!isPlainObject(item) || !isCatalogAsset(item.kind)) {
      throw new Error('Invalid custom world: only catalog objects are allowed')
    }
    merged.objects.push(structuredClone(item))
  }

  const mergedIndex = indexWorld(merged)
  if (validateLayout) {
    const layoutCheck = validateWorldLayout(merged)
    if (!layoutCheck.valid) {
      throw new Error('Invalid custom world: layout conflicts detected')
    }
  }

  for (const [roomId, roomObjects] of mergedIndex.roomObjects.entries()) {
    if (roomObjects.length === 0) continue
    const room = mergedIndex.rooms.get(roomId)
    const stations = enrichStations(merged, mergedIndex, roomId)
    const objCheck = validateRoomObjects(room, roomObjects, stations)
    if (!objCheck.valid) {
      throw new Error('Invalid custom world: object conflicts detected')
    }
  }

  return merged
}

export function createCustomWorldStore(getStorage = () => window.localStorage, preset = 'classic') {
  const storageKey = resolveCustomWorldKey(preset)
  let isProtected = false

  function defaultBaseWorld() {
    return preset === 'minimal' ? createMinimalWorld() : createWorld()
  }

  function protect(baseWorld, reason, message) {
    isProtected = true
    return {
      world: structuredClone(baseWorld),
      source: 'default',
      canSave: false,
      protected: true,
      reason,
      message
    }
  }

  function load(baseWorld = defaultBaseWorld(), options = {}) {
    indexWorld(baseWorld)
    const validateLayout = options?.validateLayout !== false
    const storage = resolveStorage(getStorage)
    if (!storage) {
      return protect(baseWorld, 'storage-unavailable', MESSAGES.storageUnavailable)
    }

    let raw
    try {
      raw = storage.getItem(storageKey)
    } catch {
      return protect(baseWorld, 'read-failed', MESSAGES.readFailed)
    }

    if (raw === null) {
      isProtected = false
      return {
        world: structuredClone(baseWorld),
        source: 'empty',
        canSave: true,
        protected: false,
        reason: null,
        message: ''
      }
    }

    if (typeof raw !== 'string') {
      return protect(baseWorld, 'invalid-data', MESSAGES.invalidData)
    }

    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      return protect(baseWorld, 'invalid-data', MESSAGES.invalidData)
    }

    try {
      const merged = mergeCustomWorld(baseWorld, parsed, { validateLayout })
      isProtected = false
      return {
        world: merged,
        source: 'storage',
        canSave: true,
        protected: false,
        reason: null,
        message: ''
      }
    } catch {
      const versionError = isUnsupportedVersion(parsed)
      return protect(
        baseWorld,
        versionError ? 'unsupported-version' : 'invalid-data',
        versionError ? MESSAGES.unsupportedVersion : MESSAGES.invalidData
      )
    }
  }

  function save(world) {
    if (isProtected) {
      return {
        ok: false,
        saved: false,
        protected: true,
        reason: 'protected',
        message: MESSAGES.protected
      }
    }

    const worldIndex = indexWorld(world)
    const layoutCheck = validateWorldLayout(world)
    if (!layoutCheck.valid) {
      throw new Error('Invalid custom world: layout conflicts detected')
    }
    for (const [roomId, roomObjects] of worldIndex.roomObjects.entries()) {
      if (roomObjects.length === 0) continue
      const room = worldIndex.rooms.get(roomId)
      const stations = enrichStations(world, worldIndex, roomId)
      const objCheck = validateRoomObjects(room, roomObjects, stations)
      if (!objCheck.valid) {
        throw new Error('Invalid custom world: object conflicts detected')
      }
    }
    const payload = extractCustomWorld(world)
    const serialized = JSON.stringify(payload)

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
      storage.setItem(storageKey, serialized)
      return {
        ok: true,
        saved: true,
        protected: false,
        payload,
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
