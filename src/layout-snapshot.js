import { createWorld, indexWorld } from './world.js'

const SNAPSHOT_VERSION = 1
const MAX_ABS_X = 14
const MAX_ABS_Z = 12
const SNAPSHOT_KEYS = ['version', 'rooms']
const ROOM_KEYS = ['id', 'x', 'z']
const DEFAULT_QUADRANTS = new Map(
  createWorld().rooms
    .filter(room => room.theme !== 'meeting')
    .map(({ id, x, z }) => [id, { x: Math.sign(x), z: Math.sign(z) }])
)

function fail(prefix, ok, message) {
  if (!ok) throw new Error(prefix + ': ' + message)
}

function check(ok, message) {
  fail('Invalid layout snapshot', ok, message)
}

function formatVersion(version) {
  if (version === null || version === undefined) return String(version)
  const type = typeof version
  if (type === 'number' || type === 'string' || type === 'boolean') return String(version)
  return '[' + type + ']'
}

function checkRoomCoordinates(id, x, z, prefix) {
  fail(prefix, Number.isFinite(x) && Number.isFinite(z), id + ' coordinates must be finite numbers')
  fail(prefix, Math.abs(x) <= MAX_ABS_X && Math.abs(z) <= MAX_ABS_Z, id + ' coordinates out of bounds')
  const quadrant = DEFAULT_QUADRANTS.get(id)
  fail(
    prefix,
    quadrant !== undefined && Math.sign(x) === quadrant.x && Math.sign(z) === quadrant.z,
    id + ' coordinates must match default quadrant and be non-zero'
  )
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function checkExactKeys(record, allowed, label) {
  for (const key of Object.keys(record)) {
    check(allowed.includes(key), label + ' unexpected field ' + key)
  }
  for (const key of allowed) {
    check(Object.hasOwn(record, key), label + ' missing field ' + key)
  }
}

export function captureLayout(world) {
  const index = indexWorld(world)
  const rooms = []
  for (const id of index.bridges.keys()) {
    const room = index.rooms.get(id)
    checkRoomCoordinates(id, room.x, room.z, 'Invalid layout')
    rooms.push({ id, x: room.x, z: room.z })
  }
  return { version: SNAPSHOT_VERSION, rooms }
}

export function restoreLayout(world, snapshot) {
  const index = indexWorld(world)
  check(isPlainObject(snapshot), 'snapshot must be a plain object')
  check(snapshot.version === SNAPSHOT_VERSION, 'unsupported version ' + formatVersion(snapshot.version))
  check(Array.isArray(snapshot.rooms), 'rooms must be an array')
  checkExactKeys(snapshot, SNAPSHOT_KEYS, 'snapshot')

  const coordinates = new Map()
  for (let i = 0; i < snapshot.rooms.length; i++) {
    const entry = snapshot.rooms[i]
    check(isPlainObject(entry), 'rooms[' + i + '] must be a plain object')
    const label = typeof entry.id === 'string' && entry.id.length > 0 ? entry.id : 'rooms[' + i + ']'
    checkExactKeys(entry, ROOM_KEYS, label)
    check(typeof entry.id === 'string' && entry.id.length > 0, label + ' id must be a non-empty string')
    check(entry.id !== index.hub.id, 'meeting room ' + entry.id + ' cannot be moved')
    check(index.bridges.has(entry.id), 'unknown room ' + entry.id)
    check(!coordinates.has(entry.id), 'duplicate room ' + entry.id)

    const { x, z } = entry
    checkRoomCoordinates(entry.id, x, z, 'Invalid layout snapshot')

    coordinates.set(entry.id, { x, z })
  }

  for (const id of index.bridges.keys()) {
    check(coordinates.has(id), 'missing room ' + id)
  }

  const next = structuredClone(world)
  for (const room of next.rooms) {
    const point = coordinates.get(room.id)
    if (!point) continue
    room.x = point.x
    room.z = point.z
  }
  return next
}
