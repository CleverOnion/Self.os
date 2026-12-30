import test from 'node:test'
import assert from 'node:assert/strict'
import { createLayoutStore } from '../src/layout-store.js'
import { createWorld, indexWorld, applyLayout } from '../src/world.js'
import { captureLayout, restoreLayout } from '../src/layout-snapshot.js'
import { computeBridgeAnchor, validateWorldLayout } from '../src/world-geometry.js'

const DESKTOP_OLD = 'self-studio-3d-v2'
const DESKTOP_NEW = 'self.os.layout.v1.desktop'
const PORTRAIT_OLD = 'self-studio-3d-v2-p'
const PORTRAIT_NEW = 'self.os.layout.v1.portrait'
const INBOX_KEY = 'self.os.inbox.v1'

const DESKTOP_SAMPLE = [[-7, -5], [6, -5.2], [-6.1, 5.9], [5.9, 5.4]]
const PORTRAIT_SAMPLE = [[-4, -8], [4, -8], [-4, 8], [4, 8]]
const INBOX_SAMPLE = JSON.stringify([
  { id: 'idea-1', text: '保留的合成想法', source: 'manual', status: 'pending', createdAt: '2026-12-30T00:00:00.000Z' }
])

function createMemoryStorage(initial = {}, options = {}) {
  const data = new Map(Object.entries(initial))
  const reads = []
  const writes = []
  const forbidden = []
  const storage = {
    getItem(key) {
      reads.push(key)
      if (options.throwOnRead?.(key)) throw new Error('read-boom-secret-token')
      if (options.rawGetItem) return options.rawGetItem(key, data)
      return data.has(key) ? data.get(key) : null
    },
    setItem(key, value) {
      writes.push({ key, value })
      if (options.throwOnWrite?.(key, value)) throw new Error('quota-boom-secret-token')
      data.set(key, String(value))
    },
    removeItem(key) {
      forbidden.push(['removeItem', key])
      throw new Error('removeItem must never be called')
    },
    clear() {
      forbidden.push(['clear'])
      throw new Error('clear must never be called')
    }
  }
  return { storage, data, reads, writes, forbidden }
}

function makeWorld(portrait, pairs) {
  const world = createWorld()
  applyLayout(indexWorld(world), portrait, pairs)
  return world
}

function makeSnapshot(portrait, pairs) {
  return captureLayout(makeWorld(portrait, pairs))
}

function assertSnapshotSchema(raw) {
  const parsed = JSON.parse(raw)
  assert.deepEqual(Object.keys(parsed).sort(), ['rooms', 'version'])
  assert.equal(parsed.version, 1)
  assert.equal(Array.isArray(parsed.rooms), true)
  assert.equal(parsed.rooms.length, 4)
  for (const room of parsed.rooms) {
    assert.deepEqual(Object.keys(room).sort(), ['id', 'x', 'z'])
    assert.equal(typeof room.id, 'string')
    assert.equal(typeof room.x, 'number')
    assert.equal(typeof room.z, 'number')
  }
  return parsed
}

function assertNoLeak(message, secrets = ['secret-token', 'raw-archive-marker', 'Error:']) {
  assert.equal(typeof message, 'string')
  for (const secret of secrets) {
    assert.equal(message.includes(secret), false, 'message leaked ' + secret + ': ' + message)
  }
}

test('rejects unknown modes before accessing storage', () => {
  let called = 0
  const store = createLayoutStore(() => {
    called++
    throw new Error('should not be called')
  })
  for (const mode of ['tablet', '', null, undefined, 'toString', '__proto__', Symbol('m'), { toString: null }]) {
    assert.throws(() => store.load(mode), /mode/i)
    assert.throws(() => store.save(mode, createWorld()), /mode/i)
  }
  assert.equal(called, 0)
})

test('valid new key is used directly without reading old key or writing back', () => {
  const desktopSnap = makeSnapshot(false, DESKTOP_SAMPLE)
  const shuffled = { version: 1, rooms: [...desktopSnap.rooms].reverse() }
  const conflictingOld = JSON.stringify([[-11, -10], [10, -9], [-10, 9], [10, 10]])
  const mem = createMemoryStorage({
    [DESKTOP_NEW]: JSON.stringify(shuffled),
    [DESKTOP_OLD]: conflictingOld,
    [PORTRAIT_OLD]: JSON.stringify(PORTRAIT_SAMPLE),
    [INBOX_KEY]: INBOX_SAMPLE
  })
  const store = createLayoutStore(() => mem.storage)
  const loaded = store.load('desktop')

  assert.equal(loaded.mode, 'desktop')
  assert.equal(loaded.source, 'storage')
  assert.equal(loaded.canSave, true)
  assert.equal(loaded.protected, false)
  assert.equal(loaded.needsSave, false)
  assert.equal(loaded.reason, null)
  assert.equal(loaded.message, '')
  assert.deepEqual(loaded.snapshot, desktopSnap)
  assert.deepEqual(mem.reads, [DESKTOP_NEW])
  assert.equal(mem.writes.length, 0)
  assert.equal(mem.data.get(DESKTOP_OLD), conflictingOld)
  assert.equal(mem.data.get(PORTRAIT_OLD), JSON.stringify(PORTRAIT_SAMPLE))
  assert.equal(mem.data.get(INBOX_KEY), INBOX_SAMPLE)
  assert.equal(mem.forbidden.length, 0)
})

test('migrates valid legacy desktop and portrait layouts once without altering old keys or inbox', () => {
  const mem = createMemoryStorage({
    [DESKTOP_OLD]: JSON.stringify(DESKTOP_SAMPLE),
    [PORTRAIT_OLD]: JSON.stringify(PORTRAIT_SAMPLE),
    [INBOX_KEY]: INBOX_SAMPLE
  })
  const store = createLayoutStore(() => mem.storage)

  const desktop = store.load('desktop')
  assert.equal(desktop.source, 'migrated')
  assert.deepEqual(captureLayout(restoreLayout(createWorld(), desktop.snapshot)), desktop.snapshot)
  assert.equal(desktop.canSave, true)
  assert.equal(desktop.needsSave, false)
  assert.deepEqual(desktop.snapshot, makeSnapshot(false, DESKTOP_SAMPLE))
  assert.deepEqual(mem.reads, [DESKTOP_NEW, DESKTOP_OLD])
  assert.equal(mem.writes.length, 1)
  assert.equal(mem.writes[0].key, DESKTOP_NEW)
  assert.deepEqual(assertSnapshotSchema(mem.writes[0].value), desktop.snapshot)

  // Repeat load reads only new key and does not write again.
  const desktopAgain = store.load('desktop')
  assert.equal(desktopAgain.source, 'storage')
  assert.equal(mem.writes.length, 1)
  assert.deepEqual(mem.reads, [DESKTOP_NEW, DESKTOP_OLD, DESKTOP_NEW])

  const portrait = store.load('portrait')
  assert.equal(portrait.source, 'migrated')
  assert.equal(portrait.canSave, true)
  assert.equal(portrait.needsSave, false)
  assert.deepEqual(portrait.snapshot, makeSnapshot(true, PORTRAIT_SAMPLE))
  assert.equal(mem.writes.length, 2)
  assert.equal(mem.writes[1].key, PORTRAIT_NEW)
  assert.deepEqual(assertSnapshotSchema(mem.writes[1].value), portrait.snapshot)

  assert.equal(mem.data.get(DESKTOP_OLD), JSON.stringify(DESKTOP_SAMPLE))
  assert.equal(mem.data.get(PORTRAIT_OLD), JSON.stringify(PORTRAIT_SAMPLE))
  assert.equal(mem.data.get(INBOX_KEY), INBOX_SAMPLE)
  assert.equal(mem.forbidden.length, 0)
})

test('migrates valid legacy layout even when equal to built-in defaults, plus tiny and boundary values', () => {
  const desktopDefault = [[-5.48, -4.29], [5.48, -4.29], [-5.48, 4.53], [5.48, 4.53]]
  const portraitDefault = [[-3.53, -7.45], [3.53, -7.45], [-3.53, 7.45], [3.53, 7.45]]
  const boundary = [[-14, -12], [14, -12], [-14, 12], [14, 12]]
  const tiny = [[-1e-200, -8.2], [6.2, -4.5], [-6.2, 4.5], [6.2, 4.5]]

  for (const [mode, pairs] of [
    ['desktop', desktopDefault],
    ['portrait', portraitDefault],
    ['desktop', boundary],
    ['portrait', tiny]
  ]) {
    const oldKey = mode === 'desktop' ? DESKTOP_OLD : PORTRAIT_OLD
    const newKey = mode === 'desktop' ? DESKTOP_NEW : PORTRAIT_NEW
    const mem = createMemoryStorage({ [oldKey]: JSON.stringify(pairs) })
    const loaded = createLayoutStore(() => mem.storage).load(mode)
    assert.equal(loaded.source, 'migrated')
    assert.equal(loaded.needsSave, false)
    assert.equal(mem.writes.length, 1)
    assert.equal(mem.writes[0].key, newKey)
    assert.deepEqual(assertSnapshotSchema(mem.writes[0].value), makeSnapshot(mode === 'portrait', pairs))
    assert.equal(mem.data.get(oldKey), JSON.stringify(pairs))
  }
})

test('missing both keys returns viewport default with zero writes until first explicit save', () => {
  const mem = createMemoryStorage({ [INBOX_KEY]: INBOX_SAMPLE })
  const store = createLayoutStore(() => mem.storage)

  const desktop = store.load('desktop')
  assert.equal(desktop.source, 'default')
  assert.equal(desktop.canSave, true)
  assert.equal(desktop.needsSave, false)
  assert.equal(desktop.message, '')
  assert.deepEqual(desktop.snapshot, captureLayout(makeWorld(false)))
  assert.equal(mem.writes.length, 0)

  const edited = makeWorld(false, DESKTOP_SAMPLE)
  const saved = store.save('desktop', edited)
  assert.equal(saved.ok, true)
  assert.equal(saved.saved, true)
  assert.equal(mem.writes.length, 1)
  assert.equal(mem.writes[0].key, DESKTOP_NEW)
  assert.deepEqual(assertSnapshotSchema(mem.writes[0].value), captureLayout(edited))
  assert.equal(mem.data.has(PORTRAIT_NEW), false)
  assert.equal(mem.data.get(INBOX_KEY), INBOX_SAMPLE)
})

test('corrupted legacy layout falls back to default without auto-writing and allows later explicit save', () => {
  const badLegacy = [
    '',
    'null',
    '{raw-archive-marker',
    '{}',
    '[]',
    JSON.stringify([[-7, -5], [6, -5.2], [-6.1, 5.9]]),
    JSON.stringify([[-7, -5], [6, -5.2], [-6.1, 5.9], [5.9, 5.4], [1, 1]]),
    JSON.stringify([[-7, -5, 0], [6, -5.2], [-6.1, 5.9], [5.9, 5.4]]),
    JSON.stringify([[-7], [6, -5.2], [-6.1, 5.9], [5.9, 5.4]]),
    JSON.stringify([['-7', -5], [6, -5.2], [-6.1, 5.9], [5.9, 5.4]]),
    JSON.stringify([[true, -5], [6, -5.2], [-6.1, 5.9], [5.9, 5.4]]),
    JSON.stringify([[null, -5], [6, -5.2], [-6.1, 5.9], [5.9, 5.4]]),
    JSON.stringify([[-14.01, -5], [6, -5.2], [-6.1, 5.9], [5.9, 5.4]]),
    JSON.stringify([[-7, -12.01], [6, -5.2], [-6.1, 5.9], [5.9, 5.4]]),
    '[[-0,-5],[6,-5.2],[-6.1,5.9],[5.9,5.4]]',
    JSON.stringify([[0, -5], [6, -5.2], [-6.1, 5.9], [5.9, 5.4]]),
    JSON.stringify([[7, -5], [6, -5.2], [-6.1, 5.9], [5.9, 5.4]]),
    JSON.stringify([[-1, -1], [1, -1], [-1, 1], [1, 1]])
  ]

  for (const raw of badLegacy) {
    const mem = createMemoryStorage({ [DESKTOP_OLD]: raw, [INBOX_KEY]: INBOX_SAMPLE })
    const store = createLayoutStore(() => mem.storage)
    const loaded = store.load('desktop')
    assert.equal(loaded.source, 'default', 'raw=' + raw)
    assert.equal(loaded.canSave, true)
    assert.equal(loaded.protected, false)
    assert.equal(loaded.needsSave, false)
    assert.equal(loaded.reason, 'legacy-invalid')
    assert.deepEqual(loaded.snapshot, captureLayout(makeWorld(false)))
    assert.match(loaded.message, /旧布局/)
    assertNoLeak(loaded.message)
    assert.equal(mem.writes.length, 0)
    assert.equal(mem.data.get(DESKTOP_OLD), raw)

    const saved = store.save('desktop', makeWorld(false, DESKTOP_SAMPLE))
    assert.equal(saved.ok, true)
    assert.equal(mem.writes.length, 1)
    assert.equal(mem.writes[0].key, DESKTOP_NEW)
    assert.equal(mem.data.get(DESKTOP_OLD), raw)
    assert.equal(mem.data.get(INBOX_KEY), INBOX_SAMPLE)
  }
})

test('corrupted or unsupported new key enters protected state without reading old key or overwriting', () => {
  const validDesktop = makeSnapshot(false, DESKTOP_SAMPLE)
  const badNewValues = [
    ['snapshot-invalid', ''],
    ['snapshot-invalid', 'null'],
    ['snapshot-invalid', '{raw-archive-marker'],
    ['unsupported-version', JSON.stringify({ ...validDesktop, version: 2 })],
    ['unsupported-version', JSON.stringify({ ...validDesktop, version: 0 })],
    ['unsupported-version', JSON.stringify({ ...validDesktop, version: '1' })],
    ['unsupported-version', JSON.stringify({ ...validDesktop, version: { toString: null } })],
    ['snapshot-invalid', JSON.stringify({ ...validDesktop, extra: true })],
    ['snapshot-invalid', JSON.stringify({ version: 1, rooms: validDesktop.rooms.slice(0, 3) })],
    ['snapshot-invalid', JSON.stringify({ version: 1, rooms: [...validDesktop.rooms, validDesktop.rooms[0]] })],
    ['snapshot-invalid', JSON.stringify({ version: 1, rooms: [{ id: 'room-unknown', x: -5, z: -5 }, ...validDesktop.rooms.slice(1)] })],
    ['snapshot-invalid', JSON.stringify({ version: 1, rooms: [{ id: 'room-meeting', x: -5, z: -5 }, ...validDesktop.rooms.slice(1)] })],
    ['snapshot-invalid', JSON.stringify({ version: 1, rooms: [{ ...validDesktop.rooms[0], extra: 1 }, ...validDesktop.rooms.slice(1)] })],
    ['snapshot-invalid', JSON.stringify({ version: 1, rooms: [{ ...validDesktop.rooms[0], x: '-7' }, ...validDesktop.rooms.slice(1)] })],
    ['snapshot-invalid', JSON.stringify({ version: 1, rooms: [{ ...validDesktop.rooms[0], x: -15 }, ...validDesktop.rooms.slice(1)] })],
    ['snapshot-invalid', JSON.stringify({ version: 1, rooms: [{ ...validDesktop.rooms[0], z: 12.1 }, ...validDesktop.rooms.slice(1)] })],
    ['snapshot-invalid', JSON.stringify({ version: 1, rooms: [{ ...validDesktop.rooms[0], x: 0, z: -2.5 }, ...validDesktop.rooms.slice(1)] })],
    ['snapshot-invalid', JSON.stringify({ version: 1, rooms: [{ ...validDesktop.rooms[0], x: 6, z: -5.2 }, ...validDesktop.rooms.slice(1)] })]
  ]

  for (const [expectedReason, raw] of badNewValues) {
    const mem = createMemoryStorage({
      [DESKTOP_NEW]: raw,
      [DESKTOP_OLD]: JSON.stringify(DESKTOP_SAMPLE),
      [PORTRAIT_OLD]: JSON.stringify(PORTRAIT_SAMPLE),
      [INBOX_KEY]: INBOX_SAMPLE
    })
    const store = createLayoutStore(() => mem.storage)
    const loaded = store.load('desktop')
    assert.equal(loaded.source, 'default', 'raw=' + raw)
    assert.equal(loaded.canSave, false)
    assert.equal(loaded.protected, true)
    assert.equal(loaded.needsSave, false)
    assert.equal(loaded.reason, expectedReason)
    assert.deepEqual(loaded.snapshot, captureLayout(makeWorld(false)))
    assert.match(loaded.message, /无法保存/)
    assertNoLeak(loaded.message)
    assert.deepEqual(mem.reads, [DESKTOP_NEW])
    assert.equal(mem.writes.length, 0)

    const blockedSave = store.save('desktop', makeWorld(false))
    assert.equal(blockedSave.ok, false)
    assert.equal(blockedSave.saved, false)
    assert.equal(blockedSave.protected, true)
    assert.equal(mem.writes.length, 0)
    assert.equal(mem.data.get(DESKTOP_NEW), raw)

    // Portrait stays completely unaffected.
    const portrait = store.load('portrait')
    assert.equal(portrait.source, 'migrated')
    assert.equal(portrait.canSave, true)
    assert.equal(mem.writes.length, 1)
    assert.equal(mem.writes[0].key, PORTRAIT_NEW)
    assert.equal(mem.data.get(DESKTOP_NEW), raw)
    assert.equal(mem.data.get(DESKTOP_OLD), JSON.stringify(DESKTOP_SAMPLE))
    assert.equal(mem.data.get(INBOX_KEY), INBOX_SAMPLE)

    // Reloading on the same store instance after corruption is fixed clears protection and restores saving.
    mem.data.set(DESKTOP_NEW, JSON.stringify(validDesktop))
    const sameStoreRecovered = store.load('desktop')
    assert.equal(sameStoreRecovered.canSave, true)
    assert.equal(sameStoreRecovered.protected, false)
    assert.equal(sameStoreRecovered.source, 'storage')
    const savedAfterRecovery = store.save('desktop', makeWorld(false, DESKTOP_SAMPLE))
    assert.equal(savedAfterRecovery.ok, true)
    assert.equal(savedAfterRecovery.saved, true)
    assert.equal(mem.writes.length, 2)
    assert.equal(mem.writes[1].key, DESKTOP_NEW)

    // Reloading with a fresh store after corruption is fixed restores write capability.
    const fixed = createMemoryStorage({ [DESKTOP_NEW]: JSON.stringify(validDesktop) })
    const recovered = createLayoutStore(() => fixed.storage).load('desktop')
    assert.equal(recovered.canSave, true)
    assert.equal(recovered.protected, false)
    assert.equal(recovered.source, 'storage')
  }
})

test('non-object or incomplete storage returned by getStorage enters protected state', () => {
  for (const bad of [null, undefined, {}, { getItem: () => null }, { setItem: () => {} }]) {
    const store = createLayoutStore(() => bad)
    const loaded = store.load('portrait')
    assert.equal(loaded.source, 'default')
    assert.equal(loaded.canSave, false)
    assert.equal(loaded.protected, true)
    assert.equal(loaded.reason, 'storage-unavailable')
    assertNoLeak(loaded.message)
    assert.equal(store.save('portrait', createWorld()).protected, true)
  }
})

test('only null from getItem counts as missing', () => {
  const newMem = createMemoryStorage({}, {
    rawGetItem: key => (key === DESKTOP_NEW ? undefined : null)
  })
  const newLoaded = createLayoutStore(() => newMem.storage).load('desktop')
  assert.equal(newLoaded.canSave, false)
  assert.equal(newLoaded.protected, true)
  assert.equal(newLoaded.reason, 'snapshot-invalid')
  assert.deepEqual(newMem.reads, [DESKTOP_NEW])

  const oldMem = createMemoryStorage({}, {
    rawGetItem: key => (key === DESKTOP_OLD ? undefined : null)
  })
  const oldLoaded = createLayoutStore(() => oldMem.storage).load('desktop')
  assert.equal(oldLoaded.canSave, true)
  assert.equal(oldLoaded.reason, 'legacy-invalid')
  assert.equal(oldMem.writes.length, 0)
})

test('storage access failure and read exceptions enter protected state without leaking errors', () => {
  const unavailable = createLayoutStore(() => {
    throw new Error('denied-secret-token')
  })
  const uLoaded = unavailable.load('desktop')
  assert.equal(uLoaded.source, 'default')
  assert.equal(uLoaded.canSave, false)
  assert.equal(uLoaded.protected, true)
  assert.equal(uLoaded.reason, 'storage-unavailable')
  assert.match(uLoaded.message, /无法读取/)
  assertNoLeak(uLoaded.message)
  assert.equal(unavailable.save('desktop', createWorld()).protected, true)

  const readNewMem = createMemoryStorage(
    { [DESKTOP_OLD]: JSON.stringify(DESKTOP_SAMPLE), [PORTRAIT_OLD]: JSON.stringify(PORTRAIT_SAMPLE) },
    { throwOnRead: key => key === DESKTOP_NEW }
  )
  const readNewStore = createLayoutStore(() => readNewMem.storage)
  const rnLoaded = readNewStore.load('desktop')
  assert.equal(rnLoaded.canSave, false)
  assert.equal(rnLoaded.protected, true)
  assert.equal(rnLoaded.reason, 'read-failed')
  assertNoLeak(rnLoaded.message)
  assert.deepEqual(readNewMem.reads, [DESKTOP_NEW])
  assert.equal(readNewStore.save('desktop', createWorld()).protected, true)
  assert.equal(readNewMem.writes.length, 0)

  const portraitLoaded = readNewStore.load('portrait')
  assert.equal(portraitLoaded.canSave, true)
  assert.equal(portraitLoaded.source, 'migrated')

  const readOldMem = createMemoryStorage(
    { [DESKTOP_OLD]: JSON.stringify(DESKTOP_SAMPLE) },
    { throwOnRead: key => key === DESKTOP_OLD }
  )
  const readOldStore = createLayoutStore(() => readOldMem.storage)
  const roLoaded = readOldStore.load('desktop')
  assert.equal(roLoaded.canSave, false)
  assert.equal(roLoaded.protected, true)
  assert.equal(roLoaded.reason, 'read-failed')
  assertNoLeak(roLoaded.message)
  assert.equal(readOldStore.save('desktop', createWorld()).protected, true)
  assert.equal(readOldMem.writes.length, 0)
})

test('migration write failure keeps displaying legacy layout and allows retry later', () => {
  let failWrite = true
  const mem = createMemoryStorage(
    { [DESKTOP_OLD]: JSON.stringify(DESKTOP_SAMPLE), [INBOX_KEY]: INBOX_SAMPLE },
    { throwOnWrite: () => failWrite }
  )
  const store = createLayoutStore(() => mem.storage)
  const loaded = store.load('desktop')

  assert.equal(loaded.source, 'migrated')
  assert.equal(loaded.canSave, true)
  assert.equal(loaded.protected, false)
  assert.equal(loaded.needsSave, true)
  assert.equal(loaded.reason, 'migration-save-failed')
  assert.deepEqual(loaded.snapshot, makeSnapshot(false, DESKTOP_SAMPLE))
  assert.match(loaded.message, /尚未保存/)
  assertNoLeak(loaded.message)
  assert.equal(mem.data.has(DESKTOP_NEW), false)
  assert.equal(mem.data.get(DESKTOP_OLD), JSON.stringify(DESKTOP_SAMPLE))

  // Recovering storage allows retry via save and via a fresh load from old key.
  failWrite = true
  const freshMem = createMemoryStorage(
    { [DESKTOP_OLD]: JSON.stringify(DESKTOP_SAMPLE), [INBOX_KEY]: INBOX_SAMPLE },
    { throwOnWrite: () => failWrite }
  )
  const freshFailed = createLayoutStore(() => freshMem.storage).load('desktop')
  assert.equal(freshFailed.source, 'migrated')
  assert.equal(freshFailed.needsSave, true)
  assert.equal(freshMem.data.has(DESKTOP_NEW), false)

  failWrite = false
  const freshRetried = createLayoutStore(() => freshMem.storage).load('desktop')
  assert.equal(freshRetried.source, 'migrated')
  assert.equal(freshRetried.needsSave, false)
  assert.deepEqual(assertSnapshotSchema(freshMem.data.get(DESKTOP_NEW)), loaded.snapshot)

  const retry = store.save('desktop', loaded.world)
  assert.equal(retry.ok, true)
  assert.equal(retry.saved, true)
  assert.deepEqual(assertSnapshotSchema(mem.data.get(DESKTOP_NEW)), loaded.snapshot)
  assert.equal(mem.data.get(DESKTOP_OLD), JSON.stringify(DESKTOP_SAMPLE))
  assert.equal(mem.data.get(INBOX_KEY), INBOX_SAMPLE)
})

test('save failure leaves previous archive untouched and reports unsaved until retry succeeds', () => {
  const initialSnap = makeSnapshot(false, DESKTOP_SAMPLE)
  const updatedWorld = makeWorld(false, [[-9, -6], [7, -5.2], [-6.1, 5.9], [5.9, 5.4]])
  let failWrite = true
  const mem = createMemoryStorage(
    { [DESKTOP_NEW]: JSON.stringify(initialSnap), [DESKTOP_OLD]: JSON.stringify(DESKTOP_SAMPLE) },
    { throwOnWrite: () => failWrite }
  )
  const store = createLayoutStore(() => mem.storage)
  store.load('desktop')

  const failed = store.save('desktop', updatedWorld)
  assert.equal(failed.ok, false)
  assert.equal(failed.saved, false)
  assert.equal(failed.protected, false)
  assert.equal(failed.reason, 'write-failed')
  assert.match(failed.message, /尚未保存/)
  assertNoLeak(failed.message)
  assert.equal(mem.data.get(DESKTOP_NEW), JSON.stringify(initialSnap))

  failWrite = false
  const ok = store.save('desktop', updatedWorld)
  assert.equal(ok.ok, true)
  assert.equal(ok.saved, true)
  assert.deepEqual(assertSnapshotSchema(mem.data.get(DESKTOP_NEW)), captureLayout(updatedWorld))
  assert.equal(mem.data.get(DESKTOP_OLD), JSON.stringify(DESKTOP_SAMPLE))
})

test('save rejects invalid, colliding, or out-of-bounds world before writing to storage', () => {
  const mem = createMemoryStorage()
  const store = createLayoutStore(() => mem.storage)

  const hubCollision = createWorld()
  hubCollision.rooms[0].x = 0
  assert.throws(() => store.save('desktop', hubCollision), /room-research/)

  const roomOverlap = createWorld()
  roomOverlap.rooms[0].x = roomOverlap.rooms[1].x
  roomOverlap.rooms[0].z = roomOverlap.rooms[1].z
  assert.throws(() => store.save('desktop', roomOverlap), /room-research/)

  const outOfBounds = createWorld()
  outOfBounds.rooms[0].x = -15
  assert.throws(() => store.save('desktop', outOfBounds), /room-research/)

  assert.equal(mem.writes.length, 0)
})

test('cross-quadrant and axis non-colliding new key saves and reloads cleanly', () => {
  const mem = createMemoryStorage({ [INBOX_KEY]: INBOX_SAMPLE })
  const store = createLayoutStore(() => mem.storage)

  const axisWorld = createWorld()
  axisWorld.rooms[0].x = 0
  axisWorld.rooms[0].z = -7.8
  axisWorld.rooms[1].x = 6.5
  axisWorld.rooms[3].x = 0
  axisWorld.rooms[3].z = 8.2

  const saved = store.save('desktop', axisWorld)
  assert.equal(saved.ok, true)
  assert.equal(saved.saved, true)
  assert.equal(mem.writes.length, 1)
  assert.equal(mem.writes[0].key, DESKTOP_NEW)
  assert.deepEqual(assertSnapshotSchema(mem.writes[0].value), captureLayout(axisWorld))

  const reloaded = createLayoutStore(() => mem.storage).load('desktop')
  assert.equal(reloaded.source, 'storage')
  assert.equal(reloaded.canSave, true)
  assert.equal(reloaded.protected, false)
  assert.equal(reloaded.world.rooms.find(r => r.id === 'room-research').x, 0)
  assert.equal(reloaded.world.rooms.find(r => r.id === 'room-research').z, -7.8)
  assert.equal(reloaded.world.rooms.find(r => r.id === 'room-lab').x, 0)
  assert.equal(reloaded.world.rooms.find(r => r.id === 'room-lab').z, 8.2)
  assert.equal(mem.data.get(INBOX_KEY), INBOX_SAMPLE)

  const swappedWorld = createWorld()
  swappedWorld.rooms[0].x = 5.48
  swappedWorld.rooms[0].z = -4.29
  swappedWorld.rooms[1].x = -5.48
  swappedWorld.rooms[1].z = -4.29
  assert.equal(store.save('desktop', swappedWorld).ok, true)
  const reloadedSwapped = createLayoutStore(() => mem.storage).load('desktop')
  assert.equal(reloadedSwapped.source, 'storage')
  assert.equal(reloadedSwapped.world.rooms.find(r => r.id === 'room-research').x, 5.48)
  assert.equal(reloadedSwapped.world.rooms.find(r => r.id === 'room-design').x, -5.48)
})

test('colliding new key enters protected state without reading old key or overwriting archive', () => {
  const baseRooms = captureLayout(createWorld()).rooms
  const collidingArchives = [
    JSON.stringify({
      version: 1,
      rooms: baseRooms.map(room => (room.id === 'room-research' ? { ...room, x: 5.48, z: -4.29 } : room))
    }),
    JSON.stringify({
      version: 1,
      rooms: baseRooms.map(room => (room.id === 'room-research' ? { ...room, x: 0, z: -2.5 } : room))
    })
  ]

  for (const raw of collidingArchives) {
    const mem = createMemoryStorage({
      [DESKTOP_NEW]: raw,
      [DESKTOP_OLD]: JSON.stringify(DESKTOP_SAMPLE),
      [INBOX_KEY]: INBOX_SAMPLE
    })
    const store = createLayoutStore(() => mem.storage)
    const loaded = store.load('desktop')
    assert.equal(loaded.source, 'default')
    assert.equal(loaded.canSave, false)
    assert.equal(loaded.protected, true)
    assert.equal(loaded.reason, 'snapshot-invalid')
    assert.deepEqual(mem.reads, [DESKTOP_NEW])
    assert.equal(mem.writes.length, 0)
    assert.equal(mem.data.get(DESKTOP_NEW), raw)
    assert.equal(mem.data.get(DESKTOP_OLD), JSON.stringify(DESKTOP_SAMPLE))
    assert.equal(mem.data.get(INBOX_KEY), INBOX_SAMPLE)

    const blockedSave = store.save('desktop', createWorld())
    assert.equal(blockedSave.ok, false)
    assert.equal(blockedSave.protected, true)
    assert.equal(mem.writes.length, 0)
    assert.equal(mem.data.get(DESKTOP_NEW), raw)
  }
})

test('save handles temporary getStorage failure and succeeds on retry', () => {
  const initialSnap = makeSnapshot(false, DESKTOP_SAMPLE)
  const updatedWorld = makeWorld(false, [[-8.5, -5.5], [6.5, -5.2], [-6.1, 5.9], [5.9, 5.4]])
  const mem = createMemoryStorage({ [DESKTOP_NEW]: JSON.stringify(initialSnap) })
  let blockStorage = false
  const store = createLayoutStore(() => {
    if (blockStorage) throw new Error('storage-denied-secret-token')
    return mem.storage
  })

  const loaded = store.load('desktop')
  assert.equal(loaded.canSave, true)

  blockStorage = true
  const failed = store.save('desktop', updatedWorld)
  assert.equal(failed.ok, false)
  assert.equal(failed.saved, false)
  assert.equal(failed.protected, false)
  assert.equal(failed.reason, 'storage-unavailable')
  assert.match(failed.message, /尚未保存/)
  assertNoLeak(failed.message)
  assert.equal(mem.writes.length, 0)
  assert.equal(mem.data.get(DESKTOP_NEW), JSON.stringify(initialSnap))

  blockStorage = false
  const retried = store.save('desktop', updatedWorld)
  assert.equal(retried.ok, true)
  assert.equal(retried.saved, true)
  assert.equal(mem.writes.length, 1)
  assert.deepEqual(assertSnapshotSchema(mem.data.get(DESKTOP_NEW)), captureLayout(updatedWorld))
})

function makeWorldWithCustomRoom(x = 0, z = -7.8) {
  const world = createWorld()
  const idx = indexWorld(world)
  const room = {
    id: 'room-custom-1',
    theme: 'workshop',
    name: '工坊 1',
    x,
    z,
    yaw: 0,
    width: 4.4,
    depth: 3.2,
    wallSide: 'right',
    wall: 0xdde5ef,
    accent: 0x5c85b5
  }
  const anchor = computeBridgeAnchor(room, idx.hub)
  world.rooms.push(room)
  world.bridges.push({
    id: 'bridge-room-custom-1',
    fromId: room.id,
    toId: idx.hub.id,
    gate: { x: anchor.gate.x, z: anchor.gate.z },
    approach: { x: anchor.approach.x, z: anchor.approach.z }
  })
  return world
}

test('saves and reloads multi-room layout including custom room when baseWorld is provided', () => {
  const mem = createMemoryStorage({ [INBOX_KEY]: INBOX_SAMPLE })
  const store = createLayoutStore(() => mem.storage)

  const world = makeWorldWithCustomRoom(0, -8.5)
  world.rooms.find(r => r.id === 'room-research').x = -6.8
  world.rooms.find(r => r.id === 'room-design').x = 6.8
  world.rooms.find(r => r.id === 'room-custom-1').x = 0.5
  world.rooms.find(r => r.id === 'room-custom-1').z = -9.0

  const saved = store.save('desktop', world)
  assert.equal(saved.ok, true)
  assert.equal(saved.saved, true)

  const stored = JSON.parse(mem.data.get(DESKTOP_NEW))
  assert.equal(stored.rooms.length, 5)

  const baseWithCustom = makeWorldWithCustomRoom(0, -7.8)
  const freshStore = createLayoutStore(() => mem.storage)
  const loaded = freshStore.load('desktop', baseWithCustom)
  assert.equal(loaded.source, 'storage')
  assert.equal(loaded.canSave, true)
  assert.equal(loaded.protected, false)
  assert.equal(loaded.world.rooms.find(r => r.id === 'room-research').x, -6.8)
  assert.equal(loaded.world.rooms.find(r => r.id === 'room-design').x, 6.8)
  assert.equal(loaded.world.rooms.find(r => r.id === 'room-custom-1').x, 0.5)
  assert.equal(loaded.world.rooms.find(r => r.id === 'room-custom-1').z, -9.0)
  assert.equal(mem.data.get(INBOX_KEY), INBOX_SAMPLE)
})

test('valid 4-island snapshot overlays cleanly onto baseWorld with new custom room without error or write', () => {
  const fourIslandSnap = makeSnapshot(false, DESKTOP_SAMPLE)
  const mem = createMemoryStorage({
    [DESKTOP_NEW]: JSON.stringify(fourIslandSnap),
    [INBOX_KEY]: INBOX_SAMPLE
  })
  const baseWithCustom = makeWorldWithCustomRoom(0, -8.2)
  const beforeBase = structuredClone(baseWithCustom)
  const store = createLayoutStore(() => mem.storage)
  const loaded = store.load('desktop', baseWithCustom)

  assert.deepEqual(baseWithCustom, beforeBase)
  assert.equal(loaded.source, 'storage')
  assert.equal(loaded.canSave, true)
  assert.equal(loaded.protected, false)
  assert.equal(loaded.needsSave, false)
  assert.equal(mem.writes.length, 0)
  assert.equal(loaded.world.rooms.find(r => r.id === 'room-research').x, -7)
  assert.equal(loaded.world.rooms.find(r => r.id === 'room-research').z, -5)
  assert.equal(loaded.world.rooms.find(r => r.id === 'room-custom-1').x, 0)
  assert.equal(loaded.world.rooms.find(r => r.id === 'room-custom-1').z, -8.2)
  assert.equal(loaded.snapshot.rooms.length, 5)
  assert.equal(mem.data.get(INBOX_KEY), INBOX_SAMPLE)
})

test('custom-room baseWorld still protects against unknown IDs, missing built-ins, and collisions', () => {
  const validDesktop = makeSnapshot(false, DESKTOP_SAMPLE)
  const badWithCustom = [
    // Unknown room ID
    JSON.stringify({
      version: 1,
      rooms: [...validDesktop.rooms, { id: 'room-ghost', x: 0, z: -8 }]
    }),
    // Duplicate room ID
    JSON.stringify({
      version: 1,
      rooms: [...validDesktop.rooms, validDesktop.rooms[0]]
    }),
    // Missing built-in island
    JSON.stringify({
      version: 1,
      rooms: [...validDesktop.rooms.slice(0, 3), { id: 'room-custom-1', x: 0, z: -8 }]
    }),
    // Explicit 5-room snapshot where custom room collides with room-research at (-5.48, -4.29)
    JSON.stringify({
      version: 1,
      rooms: [
        ...captureLayout(createWorld()).rooms,
        { id: 'room-custom-1', x: -5.48, z: -4.29 }
      ]
    })
  ]

  for (const raw of badWithCustom) {
    const baseWithCustom = makeWorldWithCustomRoom(0, -8.2)
    const mem = createMemoryStorage({ [DESKTOP_NEW]: raw, [INBOX_KEY]: INBOX_SAMPLE })
    const store = createLayoutStore(() => mem.storage)
    const loaded = store.load('desktop', baseWithCustom)

    assert.equal(loaded.protected, true, 'should protect for ' + raw)
    assert.equal(loaded.canSave, false)
    assert.equal(mem.writes.length, 0)
    assert.equal(mem.data.get(DESKTOP_NEW), raw)
    assert.equal(store.save('desktop', baseWithCustom).protected, true)
    assert.equal(mem.data.get(INBOX_KEY), INBOX_SAMPLE)
    // Protected fallback still retains valid custom room without losing data.
    assert.equal(loaded.world.rooms.some(r => r.id === 'room-custom-1'), true)
    assert.equal(validateWorldLayout(loaded.world).valid, true)
  }
})

test('desktop custom workshop at (0,-7.8) auto-relocates on portrait load without entering protected state', () => {
  // Case 1: portrait has no saved layout yet
  const emptyMem = createMemoryStorage({ [INBOX_KEY]: INBOX_SAMPLE })
  const baseWithDesktopCustom = makeWorldWithCustomRoom(0, -7.8)
  const before = structuredClone(baseWithDesktopCustom)
  const emptyLoaded = createLayoutStore(() => emptyMem.storage).load('portrait', baseWithDesktopCustom)

  assert.deepEqual(baseWithDesktopCustom, before)
  assert.equal(emptyLoaded.canSave, true)
  assert.equal(emptyLoaded.protected, false)
  assert.equal(emptyLoaded.world.rooms.some(r => r.id === 'room-custom-1'), true)
  assert.equal(emptyLoaded.world.bridges.some(b => b.fromId === 'room-custom-1'), true)
  assert.equal(validateWorldLayout(emptyLoaded.world).valid, true)
  assert.equal(emptyLoaded.snapshot.rooms.length, 5)
  assert.equal(emptyMem.writes.length, 0)
  assert.equal(emptyMem.data.get(INBOX_KEY), INBOX_SAMPLE)

  // Case 2: portrait has only an old 4-island v1 snapshot
  const portraitFourSnap = makeSnapshot(true, PORTRAIT_SAMPLE)
  const memWithFour = createMemoryStorage({
    [PORTRAIT_NEW]: JSON.stringify(portraitFourSnap),
    [INBOX_KEY]: INBOX_SAMPLE
  })
  const overlayLoaded = createLayoutStore(() => memWithFour.storage).load('portrait', baseWithDesktopCustom)

  assert.equal(overlayLoaded.source, 'storage')
  assert.equal(overlayLoaded.canSave, true)
  assert.equal(overlayLoaded.protected, false)
  assert.equal(overlayLoaded.world.rooms.some(r => r.id === 'room-custom-1'), true)
  assert.equal(overlayLoaded.world.bridges.some(b => b.fromId === 'room-custom-1'), true)
  assert.equal(overlayLoaded.world.rooms.find(r => r.id === 'room-research').x, -4)
  assert.equal(overlayLoaded.world.rooms.find(r => r.id === 'room-research').z, -8)
  assert.equal(validateWorldLayout(overlayLoaded.world).valid, true)
  assert.equal(overlayLoaded.snapshot.rooms.length, 5)
  assert.equal(memWithFour.writes.length, 0)
  assert.equal(memWithFour.data.get(INBOX_KEY), INBOX_SAMPLE)
})
