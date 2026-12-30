import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorld, indexWorld } from '../src/world.js'
import { roomLayoutSpec, bridgeRenderPlan } from '../src/room-builder.js'

const approx = (actual, expected, eps = 1e-6, msg) => {
  assert.ok(Math.abs(actual - expected) <= eps, msg ?? `expected ${actual} ≈ ${expected}`)
}

test('roomLayoutSpec 对默认四岛与原 floor() 几何参数精确对齐', () => {
  const world = createWorld()
  const index = indexWorld(world)
  const expectedSide = {
    'room-research': 'left',
    'room-design': 'right',
    'room-dev': 'left',
    'room-lab': 'right'
  }
  for (const [id, wallSide] of Object.entries(expectedSide)) {
    const room = index.rooms.get(id)
    const spec = roomLayoutSpec(room)
    const sign = wallSide === 'right' ? 1 : -1

    assert.equal(spec.wallSide, wallSide)
    assert.equal(spec.sideSign, sign)
    approx(spec.width, 5.59)
    approx(spec.depth, 3.9)

    // 台基与地板
    approx(spec.plinthLower.w, 5.55)
    approx(spec.plinthLower.d, 3.85)
    approx(spec.plinthLower.y, -0.28)
    approx(spec.plinthUpper.w, 5.59)
    approx(spec.plinthUpper.d, 3.9)
    approx(spec.plinthUpper.y, -0.17)
    approx(spec.trim.w, 5.53)
    approx(spec.trim.d, 3.83)
    approx(spec.floorSurface.w, 5.484)
    approx(spec.floorSurface.d, 3.796)
    assert.equal(spec.planks.length, 10)
    approx(spec.planks[0].z, -1.733)
    approx(spec.planks[9].z, -1.733 + 9 * 0.385)

    // 铭牌
    approx(spec.plate.z, 1.93)
    approx(spec.plate.w, 1.08)
    approx(spec.plate.studZ, 1.968)

    // 后墙与侧墙
    approx(spec.backWall.z, -1.84)
    approx(spec.backWall.w, 5.55)
    approx(spec.backBase.z, -1.68)
    approx(spec.backBase.w, 5.51)
    approx(spec.backTrim.z, -1.84)
    approx(spec.backTrim.w, 5.54)
    approx(spec.sideWall.x, sign * 2.68)
    approx(spec.sideWall.z, -1)
    approx(spec.sideWall.d, 1.85)
    approx(spec.lowWall.x, sign * 2.68)
    approx(spec.lowWall.z, 0.63)
    approx(spec.lowWall.d, 1.51)
    approx(spec.sideCap.x, sign * 2.68)
    approx(spec.sideCap.z, 0.61)
    approx(spec.sideCap.d, 1.47)
    approx(spec.sideTrim.x, sign * 2.68)
    approx(spec.sideTrim.z, -0.96)
    approx(spec.sideTrim.d, 1.84)
    approx(spec.sideBase.x, sign * 2.54)
    approx(spec.sideBase.z, -0.94)
    approx(spec.sideBase.d, 1.52)

    // 暖光与阴影
    approx(spec.light.x, 0)
    approx(spec.light.y, 1.97)
    approx(spec.light.z, 0.34)
    approx(spec.light.distance, 5.1)
    approx(spec.wallShadow.z, -1.21)
    approx(spec.wallShadow.w, 5.46)
    approx(spec.wallShadow.d, 1.36)
    approx(spec.groundShadows[0].w, 8.8)
    approx(spec.groundShadows[0].d, 6.4)
    approx(spec.groundShadows[1].w, 7)
    approx(spec.groundShadows[1].d, 5.5)
  }
})

test('roomLayoutSpec 支持自定义尺寸与左右墙侧镜像', () => {
  const left = roomLayoutSpec({
    id: 'room-workshop-l',
    theme: 'workshop',
    name: '左侧工坊',
    x: -4,
    z: -7.8,
    yaw: 0,
    width: 4.4,
    depth: 3.2,
    wallSide: 'left'
  })
  const right = roomLayoutSpec({
    id: 'room-workshop-r',
    theme: 'workshop',
    name: '右侧工坊',
    x: 4,
    z: -7.8,
    yaw: 0,
    width: 4.4,
    depth: 3.2,
    wallSide: 'right'
  })

  assert.equal(left.wallSide, 'left')
  assert.equal(right.wallSide, 'right')
  approx(left.sideWall.x, -right.sideWall.x)
  approx(left.lowWall.x, -right.lowWall.x)
  approx(left.sideCap.x, -right.sideCap.x)
  approx(left.sideTrim.x, -right.sideTrim.x)
  approx(left.sideBase.x, -right.sideBase.x)
  assert.ok(left.backWall.w < 4.4 && left.backWall.w > 4.0)
  assert.ok(Math.abs(left.backWall.z) < 3.2 / 2)
  assert.ok(left.lowWall.z + left.lowWall.d / 2 < 3.2 / 2)
  assert.ok(left.plate.z < 3.2 / 2)
  assert.ok(left.floorSurface.w < 4.4 && left.floorSurface.d < 3.2)
  assert.ok(left.light.distance > 0)

  // 极限最小合法尺寸也不产生负尺寸或越界墙体
  const tiny = roomLayoutSpec({
    id: 'room-mini',
    theme: 'workshop',
    name: '迷你工坊',
    x: 0,
    z: -7,
    yaw: 0,
    width: 2.4,
    depth: 2.2,
    wallSide: 'right'
  })
  assert.ok(tiny.sideWall.d > 0 && tiny.lowWall.d > 0 && tiny.sideBase.d > 0)
  assert.ok(tiny.lowWall.z + tiny.lowWall.d / 2 < 2.2 / 2)
  assert.ok(tiny.sideCap.d > 0 && tiny.sideTrim.d > 0)
  assert.ok(tiny.wallShadow.d > 0)
})

test('roomLayoutSpec 拒绝非法房间输入', () => {
  const base = { id: 'room-bad', theme: 'workshop', x: 0, z: -7, yaw: 0 }
  assert.throws(() => roomLayoutSpec(null))
  assert.throws(() => roomLayoutSpec({ ...base, theme: 'meeting' }))
  assert.throws(() => roomLayoutSpec({ ...base, theme: 'castle' }))
  assert.throws(() => roomLayoutSpec({ ...base, width: 1.2 }))
  assert.throws(() => roomLayoutSpec({ ...base, width: 9.5 }))
  assert.throws(() => roomLayoutSpec({ ...base, depth: 1.0 }))
  assert.throws(() => roomLayoutSpec({ ...base, depth: 7.5 }))
  assert.throws(() => roomLayoutSpec({ ...base, wallSide: 'back' }))
  assert.throws(() => roomLayoutSpec({ ...base, x: NaN }))
  assert.throws(() => roomLayoutSpec({ ...base, yaw: Infinity }))
})

test('bridgeRenderPlan 对齐默认四岛门点并在跨象限与第 5 房间时动态换边', () => {
  const world = createWorld()
  const index = indexWorld(world)
  const expectedSides = {
    'room-research': 'front',
    'room-design': 'front',
    'room-dev': 'right',
    'room-lab': 'left'
  }
  for (const [id, side] of Object.entries(expectedSides)) {
    const room = index.rooms.get(id)
    const bridge = index.bridges.get(id)
    const plan = bridgeRenderPlan(room, index.hub)
    assert.equal(plan.side, side)
    approx(plan.gate.x, bridge.gate.x)
    approx(plan.gate.z, bridge.gate.z)
    approx(plan.approach.x, bridge.approach.x)
    approx(plan.approach.z, bridge.approach.z)
    assert.ok(Number.isFinite(plan.len) && plan.len >= 0.2)
    assert.ok(Number.isFinite(plan.angle))
    assert.ok(plan.plankCount >= 2)
    approx(plan.mid.x, (plan.hubEnd.x + plan.worldGate.x) / 2)
    approx(plan.mid.z, (plan.hubEnd.z + plan.worldGate.z) / 2)
    approx(Math.hypot(plan.hubEnd.x - index.hub.x, plan.hubEnd.z - index.hub.z), 2.53)
  }

  // 研究室（左墙）移到左下后自动改用右侧门，不穿后墙/左墙
  const movedResearch = { ...index.rooms.get('room-research'), x: -5.48, z: 4.53 }
  assert.equal(bridgeRenderPlan(movedResearch, index.hub).side, 'right')

  // 第 5 座自定义工坊位于正上方 (0, -7.8)
  const workshop = {
    id: 'room-workshop',
    theme: 'workshop',
    name: '创客工坊',
    x: 0,
    z: -7.8,
    yaw: 0,
    width: 4.4,
    depth: 3.2,
    wallSide: 'right'
  }
  const wp = bridgeRenderPlan(workshop, index.hub)
  assert.equal(wp.side, 'front')
  assert.ok(wp.worldGate.z < 0 && wp.hubEnd.z < 0)
  assert.ok(wp.len >= 0.2 && Number.isFinite(wp.angle))
  assert.ok(wp.plankCount >= 2)

  // 极近甚至重合门点：钳制最小正长度且绝无 NaN
  const close = { ...workshop, x: 0, z: -1.6 }
  const cp = bridgeRenderPlan(close, index.hub)
  assert.ok(cp.len >= 0.2)
  for (const v of [cp.len, cp.angle, cp.mid.x, cp.mid.z, cp.hubEnd.x, cp.hubEnd.z, cp.worldGate.x, cp.worldGate.z]) {
    assert.ok(Number.isFinite(v), `expected finite value, got ${v}`)
  }

  const exact = { ...workshop, x: 1.32, z: -1.576 }
  const ep = bridgeRenderPlan(exact, index.hub)
  assert.ok(ep.len >= 0.2)
  assert.ok(Number.isFinite(ep.angle) && Number.isFinite(ep.mid.x) && Number.isFinite(ep.mid.z))
})
