import test from 'node:test'
import assert from 'node:assert/strict'
import { ASSET_CATALOG, validateCatalogObject } from '../src/asset-catalog.js'
import { SUPPORTED_ASSET_KINDS, renderCatalogObject } from '../src/asset-renderer.js'

const PALETTE = Object.freeze({
  cream: 0xfff4dd,
  white: 0xfffdf7,
  oak: 0xd99352,
  light: 0xf3ba76,
  wood: 0xab6037,
  dark: 0x473438,
  black: 0x202931,
  gold: 0xffb51b,
  red: 0xff6240,
  mint: 0x49bc94,
  blue: 0x508ef8,
  lilac: 0xae8aff,
  pink: 0xf085a8
})

const TEST_ROOM = Object.freeze({
  id: 'room-workshop',
  theme: 'workshop',
  width: 5.59,
  depth: 3.9
})

function makeMockCtx() {
  const calls = {
    group: [],
    box: [],
    ball: [],
    cy: [],
    ring: [],
    rod: [],
    shadow: [],
    panel: [],
    plant: [],
    poster: [],
    books: [],
    mug: [],
    lamp: [],
    monitor: [],
    keyboard: [],
    cabinet: [],
    shelf: [],
    board: []
  }
  const makeNode = (parent, x = 0, y = 0, z = 0, yaw = 0) => {
    const node = {
      parent,
      position: { x, y, z },
      rotation: { x: 0, y: yaw, z: 0 },
      scale: {
        s: 1,
        setScalar(v) {
          this.s = v
        }
      },
      userData: {}
    }
    return node
  }
  const ctx = {
    palette: PALETTE,
    art: Array.from({ length: 9 }, (_, i) => ({ id: i })),
    group(parent, x, y, z, yaw = 0) {
      const node = makeNode(parent, x, y, z, yaw)
      calls.group.push({ parent, x, y, z, yaw, node })
      return node
    },
    box(p, c, x, y, z, w, h, d, r = 0.025) {
      calls.box.push({ p, c, x, y, z, w, h, d, r })
      return { p, x, y, z }
    },
    ball(p, c, x, y, z, w, h = w, d = w) {
      calls.ball.push({ p, c, x, y, z, w, h, d })
      return { p, x, y, z }
    },
    cy(p, c, x, y, z, r, h, b = r, n = 18) {
      calls.cy.push({ p, c, x, y, z, r, h, b, n })
      return { p, x, y, z }
    },
    ring(p, c, x, y, z, r, t) {
      calls.ring.push({ p, c, x, y, z, r, t })
      return { p, x, y, z, rotation: { x: 0, y: 0, z: 0 } }
    },
    rod(p, c, a, b, r = 0.025) {
      calls.rod.push({ p, c, a, b, r })
      return { p }
    },
    shadow(p, x, y, z, w, d, opacity = 0.32) {
      calls.shadow.push({ p, x, y, z, w, d, opacity })
      return { p, x, y, z }
    },
    panel(p, x, y, z, w, h, t) {
      calls.panel.push({ p, x, y, z, w, h, t })
      return { p, x, y, z }
    },
    plant(p, x, y, z, s = 1, c = PALETTE.cream) {
      calls.plant.push({ p, x, y, z, s, c })
      return { p, x, y, z }
    },
    poster(p, x, y, z, w, h, i) {
      calls.poster.push({ p, x, y, z, w, h, i })
      return { p, x, y, z }
    },
    books(p, x, y, z, n) {
      calls.books.push({ p, x, y, z, n })
      return { p }
    },
    mug(p, x, y, z, c) {
      calls.mug.push({ p, x, y, z, c })
      return { p }
    },
    lamp(p, x, y, z, c = PALETTE.gold) {
      calls.lamp.push({ p, x, y, z, c })
      return { p, x, y, z, c }
    },
    monitor(p, x, y, z, j, w = 1.12, angle = 0) {
      calls.monitor.push({ p, x, y, z, j, w, angle })
      return { p, x, y, z, j, w, angle }
    },
    keyboard(p, x, y, z) {
      calls.keyboard.push({ p, x, y, z })
      return { p, x, y, z }
    },
    cabinet(p, x, y, w) {
      calls.cabinet.push({ p, x, y, w })
      return { p, x, y, w }
    },
    shelf(p, x, y, w) {
      calls.shelf.push({ p, x, y, w })
      return { p, x, y, w }
    },
    board(p, x, y, w) {
      calls.board.push({ p, x, y, w })
      return { p, x, y, w }
    }
  }
  return { ctx, calls }
}

const SAMPLE_ITEMS = [
  { id: 'obj-bench', kind: 'workbench', roomId: 'room-workshop', x: -0.6, z: -0.5, yaw: 0.1, width: 1.8, depth: 0.8, accent: 0xff6240, color: 0xd99352 },
  { id: 'obj-term', kind: 'terminal', roomId: 'room-workshop', x: 1.2, z: -0.4, yaw: -0.15, width: 1.15, depth: 0.78, screen: 4, accent: 0x49bc94 },
  { id: 'obj-shelf', kind: 'bookshelf', roomId: 'room-workshop', x: -2.0, z: -1.1, yaw: 0, width: 1.0, color: 0xfff4dd },
  { id: 'obj-cab', kind: 'cabinet', roomId: 'room-workshop', x: 1.9, z: 0.9, yaw: 0.05, width: 0.95, color: 0xfffdf7, accent: 0x508ef8 },
  { id: 'obj-plant', kind: 'plant', roomId: 'room-workshop', x: -1.8, z: 1.0, yaw: 0, scale: 0.9, color: 0xae8aff },
  { id: 'obj-lamp', kind: 'lamp', roomId: 'room-workshop', x: 0.3, z: 0.8, yaw: 0.2, accent: 0xffb51b },
  { id: 'obj-poster', kind: 'poster', roomId: 'room-workshop', x: -1.1, y: 2.0, width: 1.2, height: 0.85, art: 3 },
  { id: 'obj-board', kind: 'noticeboard', roomId: 'room-workshop', x: 1.0, y: 1.95, width: 1.6, accent: 0xff6240 }
]

test('SUPPORTED_ASSET_KINDS is frozen and matches all 8 ASSET_CATALOG kinds', () => {
  assert.equal(Object.isFrozen(SUPPORTED_ASSET_KINDS), true)
  const expected = Object.keys(ASSET_CATALOG)
  assert.equal(expected.length, 8)
  assert.deepEqual([...SUPPORTED_ASSET_KINDS], expected)
})

test('renderCatalogObject creates root group with userData and leaves input untouched for all 8 kinds', () => {
  for (const raw of SAMPLE_ITEMS) {
    const item = Object.freeze(validateCatalogObject(raw, TEST_ROOM))
    const snapshot = JSON.stringify(item)
    const { ctx, calls } = makeMockCtx()
    const parent = { name: 'room-group' }

    const root = renderCatalogObject(ctx, parent, item)

    assert.ok(calls.group.length >= 1, `${item.kind} must call ctx.group`)
    const firstGroup = calls.group[0]
    assert.equal(firstGroup.parent, parent)
    assert.equal(firstGroup.x, item.x)
    assert.equal(firstGroup.y, item.y)
    assert.equal(firstGroup.z, item.z)
    assert.equal(firstGroup.yaw, item.yaw)
    assert.equal(root, firstGroup.node)
    assert.equal(root.userData.object, item.id)
    assert.equal(root.userData.room, item.roomId)
    assert.equal(root.userData.kind, item.kind)
    assert.equal(JSON.stringify(item), snapshot, `${item.kind} must not mutate input item`)
  }
})

test('floor, light, screen, wall art, and noticeboard assets use expected primitives and local coordinates', () => {
  const byKind = new Map(SAMPLE_ITEMS.map(raw => [raw.kind, validateCatalogObject(raw, TEST_ROOM)]))

  // workbench: contact shadow + lamp + mug + toolbox
  {
    const { ctx, calls } = makeMockCtx()
    const root = renderCatalogObject(ctx, {}, byKind.get('workbench'))
    assert.ok(calls.shadow.some(s => s.p === root), 'workbench must add ground shadow')
    assert.ok(calls.lamp.some(l => l.p === root), 'workbench must call ctx.lamp')
    assert.ok(calls.mug.some(m => m.p === root), 'workbench must add mug')
  }

  // terminal: contact shadow + monitor with screen + keyboard + accent status indicator
  {
    const item = byKind.get('terminal')
    const { ctx, calls } = makeMockCtx()
    const root = renderCatalogObject(ctx, {}, item)
    assert.ok(calls.shadow.some(s => s.p === root), 'terminal must add ground shadow')
    assert.equal(calls.monitor.length, 1)
    assert.equal(calls.monitor[0].p, root)
    assert.equal(calls.monitor[0].j, item.screen)
    assert.equal(calls.keyboard.length, 1)
    assert.ok(calls.ball.some(b => b.p === root && b.c === item.accent), 'terminal status indicator uses accent')
  }

  // bookshelf: contact shadow + shelf with width + top plant
  {
    const item = byKind.get('bookshelf')
    const { ctx, calls } = makeMockCtx()
    const root = renderCatalogObject(ctx, {}, item)
    assert.ok(calls.shadow.some(s => s.p === root), 'bookshelf must add ground shadow')
    assert.equal(calls.shelf.length, 1)
    assert.equal(calls.shelf[0].p, root)
    assert.equal(calls.shelf[0].w, item.width)
    assert.equal(calls.plant.length, 1)
  }

  // cabinet: contact shadow + cabinet with width + tabletop decor
  {
    const item = byKind.get('cabinet')
    const { ctx, calls } = makeMockCtx()
    const root = renderCatalogObject(ctx, {}, item)
    assert.ok(calls.shadow.some(s => s.p === root), 'cabinet must add ground shadow')
    assert.equal(calls.cabinet.length, 1)
    assert.equal(calls.cabinet[0].p, root)
    assert.equal(calls.cabinet[0].w, item.width)
    assert.ok(calls.plant.length >= 1 || calls.mug.length >= 1)
  }

  // plant: delegates to ctx.plant with scale and color
  {
    const item = byKind.get('plant')
    const { ctx, calls } = makeMockCtx()
    const root = renderCatalogObject(ctx, {}, item)
    assert.equal(calls.plant.length, 1)
    assert.deepEqual(
      { p: calls.plant[0].p, x: calls.plant[0].x, y: calls.plant[0].y, z: calls.plant[0].z, s: calls.plant[0].s, c: calls.plant[0].c },
      { p: root, x: 0, y: 0, z: 0, s: item.scale, c: item.color }
    )
  }

  // lamp: contact shadow + floor stand + ctx.lamp
  {
    const item = byKind.get('lamp')
    const { ctx, calls } = makeMockCtx()
    const root = renderCatalogObject(ctx, {}, item)
    assert.ok(calls.shadow.some(s => s.p === root), 'lamp must add ground shadow')
    assert.ok(calls.cy.some(c => c.p === root), 'lamp must build stand base/pole')
    assert.equal(calls.lamp.length, 1)
    assert.equal(calls.lamp[0].p, root)
    assert.equal(calls.lamp[0].c, item.accent)
  }

  // poster: delegates to ctx.poster at local origin
  {
    const item = byKind.get('poster')
    const { ctx, calls } = makeMockCtx()
    const root = renderCatalogObject(ctx, {}, item)
    assert.equal(calls.poster.length, 1)
    assert.deepEqual(calls.poster[0], { p: root, x: 0, y: 0, z: 0, w: item.width, h: item.height, i: item.art })
  }

  // noticeboard: built at local z = 0 without hardcoded global -1.67, deterministic across calls
  {
    const item = byKind.get('noticeboard')
    const runA = makeMockCtx()
    const runB = makeMockCtx()
    const rootA = renderCatalogObject(runA.ctx, {}, item)
    renderCatalogObject(runB.ctx, {}, item)
    assert.equal(runA.calls.board.length, 0, 'must not delegate to hardcoded global ctx.board')
    const frameBoxes = runA.calls.box.filter(b => b.p === rootA)
    assert.ok(frameBoxes.some(b => b.z === 0), 'noticeboard frame must sit at local z = 0')
    for (const b of runA.calls.box) {
      assert.ok(Math.abs(b.z) < 0.25, `unexpected z offset ${b.z} on noticeboard box`)
    }
    for (const g of runA.calls.group.slice(1)) {
      assert.ok(Math.abs(g.z) < 0.25, `unexpected z offset ${g.z} on noticeboard note group`)
    }
    assert.deepEqual(
      runA.calls.group.slice(1).map(g => g.node.rotation.z),
      runB.calls.group.slice(1).map(g => g.node.rotation.z),
      'noticeboard note tilts must be deterministic'
    )
    assert.deepEqual(
      runA.calls.box.map(b => [b.x, b.y, b.z, b.w, b.h]),
      runB.calls.box.map(b => [b.x, b.y, b.z, b.w, b.h]),
      'noticeboard geometry must be deterministic'
    )
  }
})

test('renderCatalogObject rejects unknown kinds and invalid items without mutating input', () => {
  const { ctx } = makeMockCtx()
  for (const bad of [
    { id: 'x1', kind: 'unknown', roomId: 'room-workshop', x: 0, y: 0, z: 0, yaw: 0 },
    { id: 'x2', kind: 'toString', roomId: 'room-workshop', x: 0, y: 0, z: 0, yaw: 0 },
    { id: 'x3', kind: '__proto__', roomId: 'room-workshop', x: 0, y: 0, z: 0, yaw: 0 },
    { id: 'x4', kind: 123, roomId: 'room-workshop', x: 0, y: 0, z: 0, yaw: 0 },
    null,
    undefined
  ]) {
    const frozen = bad && typeof bad === 'object' ? Object.freeze({ ...bad }) : bad
    const before = frozen ? JSON.stringify(frozen) : null
    assert.throws(() => renderCatalogObject(ctx, {}, frozen), /Invalid asset/)
    if (frozen) assert.equal(JSON.stringify(frozen), before)
  }
})

test('renderCatalogObject fills spec defaults for minimal items across all 8 kinds without NaN or undefined', () => {
  for (const kind of SUPPORTED_ASSET_KINDS) {
    const minimal = Object.freeze({ id: `min-${kind}`, kind, roomId: 'room-workshop' })
    const snapshot = JSON.stringify(minimal)
    const { ctx, calls } = makeMockCtx()

    const root = renderCatalogObject(ctx, {}, minimal)
    assert.equal(root.userData.object, minimal.id)
    assert.equal(root.userData.room, minimal.roomId)
    assert.equal(root.userData.kind, kind)
    assert.equal(JSON.stringify(minimal), snapshot, `${kind} must not mutate minimal input`)

    const numericChecks = [
      ['group', calls.group, ['x', 'y', 'z', 'yaw']],
      ['box', calls.box, ['x', 'y', 'z', 'w', 'h', 'd', 'r']],
      ['ball', calls.ball, ['x', 'y', 'z', 'w', 'h', 'd']],
      ['cy', calls.cy, ['x', 'y', 'z', 'r', 'h', 'b', 'n']],
      ['ring', calls.ring, ['x', 'y', 'z', 'r', 't']],
      ['shadow', calls.shadow, ['x', 'y', 'z', 'w', 'd', 'opacity']],
      ['panel', calls.panel, ['x', 'y', 'z', 'w', 'h']],
      ['plant', calls.plant, ['x', 'y', 'z', 's']],
      ['poster', calls.poster, ['x', 'y', 'z', 'w', 'h', 'i']],
      ['books', calls.books, ['x', 'y', 'z', 'n']],
      ['mug', calls.mug, ['x', 'y', 'z']],
      ['lamp', calls.lamp, ['x', 'y', 'z']],
      ['monitor', calls.monitor, ['x', 'y', 'z', 'j', 'w', 'angle']],
      ['keyboard', calls.keyboard, ['x', 'y', 'z']],
      ['cabinet', calls.cabinet, ['x', 'y', 'w']],
      ['shelf', calls.shelf, ['x', 'y', 'w']],
      ['board', calls.board, ['x', 'y', 'w']]
    ]

    for (const [name, list, fields] of numericChecks) {
      for (const entry of list) {
        for (const field of fields) {
          assert.equal(
            Number.isFinite(entry[field]),
            true,
            `${kind} -> ${name}.${field} must be finite, got ${String(entry[field])}`
          )
        }
      }
    }
  }
})
