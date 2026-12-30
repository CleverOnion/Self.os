import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ASSET_CATALOG,
  listAssets,
  getAssetSpec,
  isCatalogAsset,
  validateCatalogObject,
  validateRoomObjects
} from '../src/asset-catalog.js'

const EXPECTED_KINDS = [
  'workbench',
  'terminal',
  'bookshelf',
  'cabinet',
  'plant',
  'lamp',
  'poster',
  'noticeboard'
]

const defaultRoom = { id: 'room-workshop', theme: 'workshop', width: 5.59, depth: 3.9 }

test('ASSET_CATALOG contains all 8 deeply frozen specs and listAssets returns isolated copies', () => {
  assert.deepEqual(Object.keys(ASSET_CATALOG).sort(), [...EXPECTED_KINDS].sort())
  assert.equal(Object.isFrozen(ASSET_CATALOG), true)
  for (const kind of EXPECTED_KINDS) {
    assert.equal(Object.isFrozen(ASSET_CATALOG[kind]), true)
    assert.equal(ASSET_CATALOG[kind].kind, kind)
  }

  assert.throws(() => { ASSET_CATALOG.custom = {} }, TypeError)
  assert.throws(() => { ASSET_CATALOG.workbench.defaultWidth = 99 }, TypeError)

  const listed = listAssets()
  assert.equal(listed.length, 8)
  listed[0].label = '被修改'
  listed.push({ kind: 'fake' })
  assert.equal(listAssets().length, 8)
  assert.notEqual(ASSET_CATALOG[listed[0].kind].label, '被修改')
})

test('getAssetSpec and isCatalogAsset guard against prototype keys and invalid inputs', () => {
  for (const kind of EXPECTED_KINDS) {
    assert.equal(getAssetSpec(kind), ASSET_CATALOG[kind])
    assert.equal(isCatalogAsset(kind), true)
  }

  for (const bad of [
    'toString',
    '__proto__',
    'constructor',
    'valueOf',
    'hasOwnProperty',
    'unknown',
    '',
    null,
    undefined,
    123,
    {},
    []
  ]) {
    assert.equal(getAssetSpec(bad), null)
    assert.equal(isCatalogAsset(bad), false)
  }
})

test('validateCatalogObject accepts minimal and full valid inputs for all 8 asset kinds without mutating inputs', () => {
  const minimalCases = [
    { id: 'obj-wb', kind: 'workbench', roomId: 'room-workshop', x: 0, z: 0 },
    { id: 'obj-tm', kind: 'terminal', roomId: 'room-workshop', x: -1, z: 0.4 },
    { id: 'obj-bs', kind: 'bookshelf', roomId: 'room-workshop', x: 1.5, z: -1.4 },
    { id: 'obj-cb', kind: 'cabinet', roomId: 'room-workshop', x: -1.8, z: -1.2 },
    { id: 'obj-pl', kind: 'plant', roomId: 'room-workshop', x: 2.0, z: 1.2 },
    { id: 'obj-lp', kind: 'lamp', roomId: 'room-workshop', x: -2.1, z: 1.1 },
    { id: 'obj-ps', kind: 'poster', roomId: 'room-workshop', x: 0 },
    { id: 'obj-nb', kind: 'noticeboard', roomId: 'room-workshop', x: 0.5 }
  ]

  for (const item of minimalCases) {
    const itemBefore = JSON.stringify(item)
    const roomBefore = JSON.stringify(defaultRoom)
    const normalized = validateCatalogObject(item, defaultRoom)
    assert.equal(JSON.stringify(item), itemBefore)
    assert.equal(JSON.stringify(defaultRoom), roomBefore)
    assert.equal(normalized.kind, item.kind)
    assert.equal(normalized.category, ASSET_CATALOG[item.kind].category)
    assert.equal(normalized.mount, ASSET_CATALOG[item.kind].mount)
    assert.equal(normalized.label, ASSET_CATALOG[item.kind].label)
    assert.equal(normalized.yaw, 0)
    if (normalized.mount === 'wall') {
      assert.ok(Math.abs(normalized.z - -(3.9 / 2 - 0.27)) < 1e-9)
    } else {
      assert.equal(normalized.y, 0)
    }
  }

  // Room without explicit width/depth uses defaults 5.59 x 3.9
  const implicitRoom = { id: 'room-lab', theme: 'lab' }
  const wbDefault = validateCatalogObject({ kind: 'workbench', x: 1.74, z: 1.4 }, implicitRoom)
  assert.equal(wbDefault.width, 1.8)
  assert.equal(wbDefault.depth, 0.8)

  const fullCases = [
    {
      id: 'full-wb',
      kind: 'workbench',
      roomId: 'room-workshop',
      label: ' 主工作台 ',
      description: '用于手工与原型制作',
      color: 0xffffff,
      accent: 0x339b76,
      x: 0.2,
      z: 0.3,
      yaw: Math.PI / 6,
      width: 2.8,
      depth: 1.1
    },
    {
      id: 'full-tm',
      kind: 'terminal',
      roomId: 'room-workshop',
      label: '监控终端',
      description: '显示系统状态',
      color: 0x222222,
      accent: 0x49bc94,
      x: -0.5,
      z: 0.2,
      yaw: -0.3,
      width: 0.85,
      depth: 0.55,
      screen: 0
    },
    {
      id: 'full-pl',
      kind: 'plant',
      roomId: 'room-workshop',
      label: '大龟背竹',
      x: 1.2,
      z: 0.8,
      yaw: 0.5,
      scale: 1.5
    },
    {
      id: 'full-ps',
      kind: 'poster',
      roomId: 'room-workshop',
      label: '山海挂画',
      x: -0.4,
      y: 2.5,
      z: -(3.9 / 2 - 0.45),
      width: 2.0,
      height: 1.35,
      art: 8
    },
    {
      id: 'full-nb',
      kind: 'noticeboard',
      roomId: 'room-workshop',
      label: '任务便签板',
      x: 0.1,
      y: 1.1,
      z: -(3.9 / 2),
      width: 2.4
    }
  ]

  for (const item of fullCases) {
    const normalized = validateCatalogObject(item, defaultRoom)
    assert.equal(normalized.label, item.label.trim())
    // Roundtrip normalized result back through validator
    const roundtrip = validateCatalogObject(normalized, defaultRoom)
    assert.deepEqual(roundtrip, normalized)
  }
})

test('validateCatalogObject rejects invalid fields, meeting room, unknown kinds, and out-of-bounds poses', () => {
  const invalidItems = [
    [null, defaultRoom],
    [{}, defaultRoom],
    [{ kind: 'desk', x: 0, z: 0 }, defaultRoom],
    [{ kind: '__proto__', x: 0, z: 0 }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0 }, { id: 'room-meeting', theme: 'meeting' }],
    [{ kind: 'workbench', x: 0, z: 0 }, null],
    [{ kind: 'workbench', x: 0, z: 0, width: 1.09 }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, width: 2.81 }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, width: NaN }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, depth: 0.54 }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, depth: 1.11 }, defaultRoom],
    [{ kind: 'terminal', x: 0, z: 0, screen: -1 }, defaultRoom],
    [{ kind: 'terminal', x: 0, z: 0, screen: 9 }, defaultRoom],
    [{ kind: 'terminal', x: 0, z: 0, screen: 1.5 }, defaultRoom],
    [{ kind: 'plant', x: 0, z: 0, scale: 0.39 }, defaultRoom],
    [{ kind: 'plant', x: 0, z: 0, scale: 1.51 }, defaultRoom],
    [{ kind: 'plant', x: 0, z: 0, scale: '1' }, defaultRoom],
    [{ kind: 'poster', x: 0, height: 0.44 }, defaultRoom],
    [{ kind: 'poster', x: 0, height: 1.36 }, defaultRoom],
    [{ kind: 'poster', x: 0, y: 1.09 }, defaultRoom],
    [{ kind: 'poster', x: 0, y: 2.51 }, defaultRoom],
    [{ kind: 'poster', x: 0, art: -1 }, defaultRoom],
    [{ kind: 'poster', x: 0, art: 9 }, defaultRoom],
    [{ kind: 'poster', x: 0, art: 2.2 }, defaultRoom],
    [{ kind: 'noticeboard', x: 0, y: 1.09 }, defaultRoom],
    [{ kind: 'noticeboard', x: 0, y: 2.41 }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, color: -1 }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, color: 0x1000000 }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, color: 12.5 }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, accent: 'red' }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, label: '' }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, label: '   ' }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, label: 'a'.repeat(41) }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, label: 123 }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, description: 'a'.repeat(161) }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, description: 123 }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, yaw: Infinity }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: 0, yaw: '0' }, defaultRoom],
    // Floor out of bounds (axis-aligned)
    [{ kind: 'workbench', x: 1.8, z: 0 }, defaultRoom], // 1.8 + 0.9 = 2.7 > 2.795 - 0.15 (2.645)
    [{ kind: 'workbench', x: 0, z: 1.5 }, defaultRoom], // 1.5 + 0.4 = 1.9 > 1.95 - 0.15 (1.8)
    [{ kind: 'workbench', x: NaN, z: 0 }, defaultRoom],
    [{ kind: 'workbench', x: 0, z: undefined }, defaultRoom],
    // Floor out of bounds due to yaw = Math.PI / 4 rotated corner projection
    // workbench 2.8 x 0.8 rotated 45 deg: projHalfD = (1.4 + 0.4) * sqrt(2)/2 ≈ 1.2728
    // roomD / 2 - 0.15 = 1.8; at z = 0.6, 0.6 + 1.2728 = 1.8728 > 1.8 (passes unrotated: 0.6 + 0.4 = 1.0!)
    [{ kind: 'workbench', width: 2.8, depth: 0.8, x: 0, z: 0.6, yaw: Math.PI / 4 }, defaultRoom],
    // Wall poster out of back wall width (roomW / 2 - 0.2 = 2.595)
    [{ kind: 'poster', width: 1.1, x: 2.1 }, defaultRoom], // 2.1 + 0.55 = 2.65 > 2.595
    // Wall poster z detached from back wall ([-1.95, -1.50])
    [{ kind: 'poster', x: 0, z: -1.49 }, defaultRoom],
    [{ kind: 'poster', x: 0, z: -1.96 }, defaultRoom],
    [{ kind: 'poster', x: 0, z: 0 }, defaultRoom]
  ]

  for (const [item, room] of invalidItems) {
    assert.throws(() => validateCatalogObject(item, room), /Invalid asset:/, `Expected error for ${JSON.stringify(item)}`)
  }
})

test('validateRoomObjects checks floor overlaps, desk overlaps, wall exemption, and preserves inputs', () => {
  const room = { id: 'room-workshop', theme: 'workshop', width: 5.59, depth: 3.9 }
  const stations = [
    { id: 'station-ws-main', roomId: 'room-workshop', x: -0.5, z: -0.8, deskWidth: 2.0 },
    { id: 'station-other', roomId: 'room-research', x: 1.5, z: 0.8, deskWidth: 2.0 }
  ]

  // Safe spacing + wall objects never falsely collide with floor objects
  const safeObjects = [
    { id: 'obj-wb', kind: 'workbench', roomId: 'room-workshop', x: 1.5, z: 0.8, width: 1.6, depth: 0.8 },
    { id: 'obj-pl', kind: 'plant', roomId: 'room-workshop', x: -2.0, z: 1.2 },
    { id: 'obj-ps', kind: 'poster', roomId: 'room-workshop', x: -0.5 },
    { id: 'obj-nb', kind: 'noticeboard', roomId: 'room-workshop', x: 1.2 }
  ]
  const safeBefore = JSON.stringify({ room, safeObjects, stations })
  const safeRes = validateRoomObjects(room, safeObjects, stations)
  assert.deepEqual(safeRes, { valid: true, conflicts: [] })
  assert.equal(JSON.stringify({ room, safeObjects, stations }), safeBefore)

  // Two floor objects overlapping
  const pairOverlap = [
    { id: 'obj-a', kind: 'cabinet', roomId: 'room-workshop', x: 0, z: 0.8 },
    { id: 'obj-b', kind: 'bookshelf', roomId: 'room-workshop', x: 0.6, z: 0.8 }
  ]
  const pairRes = validateRoomObjects(room, pairOverlap)
  assert.equal(pairRes.valid, false)
  assert.deepEqual(pairRes.conflicts, [{ type: 'overlap', objectId: 'obj-a', otherId: 'obj-b' }])

  // Touching within tolerance (0.02) is allowed
  const touching = [
    { id: 'obj-c', kind: 'cabinet', roomId: 'room-workshop', x: 0, z: 0.8, width: 1.0, depth: 0.6 },
    { id: 'obj-d', kind: 'cabinet', roomId: 'room-workshop', x: 1.0, z: 0.8, width: 1.0, depth: 0.6 }
  ]
  assert.deepEqual(validateRoomObjects(room, touching), { valid: true, conflicts: [] })

  // Floor object overlapping station desk in same room
  const deskOverlap = [
    { id: 'obj-tm', kind: 'terminal', roomId: 'room-workshop', x: 0.2, z: -0.5 }
  ]
  const deskRes = validateRoomObjects(room, deskOverlap, stations)
  assert.equal(deskRes.valid, false)
  assert.deepEqual(deskRes.conflicts, [{ type: 'overlap', objectId: 'obj-tm', otherId: 'station-ws-main' }])
})

test('validateCatalogObject validates optional binding field and keeps normalized binding isolated', () => {
  const omitted = validateCatalogObject({ id: 'b-omit', kind: 'workbench', x: 0, z: 0 }, defaultRoom)
  assert.equal(omitted.binding, null)

  const undef = validateCatalogObject({ id: 'b-undef', kind: 'workbench', x: 0, z: 0, binding: undefined }, defaultRoom)
  assert.equal(undef.binding, null)

  const explicitNull = validateCatalogObject({ id: 'b-null', kind: 'terminal', x: 0, z: 0, binding: null }, defaultRoom)
  assert.equal(explicitNull.binding, null)

  for (const app of ['inbox', 'notes', 'experiment']) {
    const inputBinding = { app }
    const item = { id: `b-${app}`, kind: 'workbench', x: 0, z: 0, binding: inputBinding }
    const normalized = validateCatalogObject(item, defaultRoom)
    assert.deepEqual(normalized.binding, { app })
    assert.notEqual(normalized.binding, inputBinding)

    // Mutating input or output must not affect each other
    inputBinding.app = 'mutated'
    assert.deepEqual(normalized.binding, { app })

    const roundtrip = validateCatalogObject(normalized, defaultRoom)
    assert.deepEqual(roundtrip.binding, { app })
    assert.notEqual(roundtrip.binding, normalized.binding)
  }

  // Null-prototype plain object with only own 'app' key is accepted and normalized to fresh object
  const nullProtoBinding = Object.create(null)
  nullProtoBinding.app = 'notes'
  const nullProtoRes = validateCatalogObject({ id: 'b-np', kind: 'poster', x: 0, binding: nullProtoBinding }, defaultRoom)
  assert.deepEqual(nullProtoRes.binding, { app: 'notes' })

  // Inherited app via prototype chain must be rejected
  const protoApp = Object.create({ app: 'notes' })
  // Own __proto__ key must be rejected
  const ownProtoKey = {}
  Object.defineProperty(ownProtoKey, '__proto__', { value: 'notes', enumerable: true })

  class CustomBinding {
    constructor(app) { this.app = app }
  }

  const badBindings = [
    'inbox',
    123,
    true,
    [],
    ['inbox'],
    {},
    { app: 'unknown' },
    { app: '' },
    { app: 'toString' },
    { app: '__proto__' },
    { app: 'constructor' },
    { app: 'hasOwnProperty' },
    { app: 1 },
    { app: null },
    { app: 'inbox', extra: true },
    { app: 'inbox', extra: undefined },
    protoApp,
    ownProtoKey,
    new CustomBinding('inbox'),
    new Date()
  ]

  for (const bad of badBindings) {
    assert.throws(
      () => validateCatalogObject({ id: 'b-bad', kind: 'workbench', x: 0, z: 0, binding: bad }, defaultRoom),
      /Invalid asset: binding/
    )
  }
})
