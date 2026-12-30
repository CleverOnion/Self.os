import test from 'node:test'
import assert from 'node:assert/strict'
import { studioLight, roomFabrics, roomFabricFor, grainNoise } from '../src/studio-finish.js'

test('夜晚只切换窗景，重复切换回到同一日间照明', () => {
  const day = studioLight(false)
  const night = studioLight(true)
  assert.equal(day.window, 'day')
  assert.equal(night.window, 'night')
  assert.equal(day.lamp, 0)
  assert.ok(night.lamp > 0 && night.sun < day.sun)
  assert.equal(studioLight(false), day)
  assert.ok(Object.isFrozen(day) && Object.isFrozen(night))
})

test('四个独立工位有各自的织物配色和图案', () => {
  assert.equal(roomFabrics.length, 4)
  for (const key of ['color', 'motif']) {
    assert.equal(new Set(roomFabrics.map(f => f[key])).size, 4)
  }
})

test('材质随机序列不受其他表面或场景随机数影响', () => {
  const random = grainNoise(81)
  const sample = Array.from({length:32}, () => random())
  assert.ok(sample.every(x => x >= 0 && x < 1))
  assert.ok(new Set(sample).size > 24)
  const repeat = grainNoise(81)
  const other = grainNoise(21)
  assert.deepEqual(sample, sample.map(() => {other();return repeat()}))
  assert.notEqual(grainNoise(21)(), sample[0])
})

test('roomFabricFor 映射内置主题、工坊及未知主题兜底并保持常量不可变', () => {
  const snapshot = JSON.stringify(roomFabrics)
  const themes = ['research', 'design', 'dev', 'lab']
  themes.forEach((theme, i) => {
    const f = roomFabricFor({ theme })
    assert.equal(f.color, roomFabrics[i].color)
    assert.equal(f.motif, roomFabrics[i].motif)
    assert.equal(f.x, roomFabrics[i].x)
    assert.equal(f.width, roomFabrics[i].width)
    assert.equal(f.depth, 1.62)
    assert.notEqual(f, roomFabrics[i])
  })

  const workshop = roomFabricFor({ theme: 'workshop' })
  assert.equal(workshop.motif, 'diamond')
  assert.ok(typeof workshop.color === 'string' && workshop.color.startsWith('#'))
  assert.ok(workshop.width > 0 && workshop.depth > 0)
  assert.ok(!roomFabrics.some(f => f.color === workshop.color))
  assert.ok(!roomFabrics.some(f => f.motif === workshop.motif))

  const fallback = roomFabricFor({ theme: 'unknown-custom' })
  assert.deepEqual(fallback, workshop)

  // 修改返回值不得污染常量或后续调用
  workshop.color = '#000000'
  workshop.width = 99
  assert.equal(roomFabricFor({ theme: 'workshop' }).motif, 'diamond')
  assert.notEqual(roomFabricFor({ theme: 'workshop' }).color, '#000000')
  assert.equal(JSON.stringify(roomFabrics), snapshot)
})

test('roomFabricFor 按自定义窄/宽尺寸钳制地毯净空且保持正值', () => {
  const snapshot = JSON.stringify(roomFabrics)
  const narrow = roomFabricFor({ theme: 'research', width: 2.4, depth: 2.2 })
  assert.ok(narrow.width > 0 && narrow.width <= 2.4 - 1.2 + 1e-9)
  assert.ok(narrow.depth > 0 && narrow.depth <= 2.2 - 1.6 + 1e-9)
  assert.ok(Math.abs(narrow.x) + narrow.width / 2 <= 2.4 / 2 - 0.35 + 1e-9)

  const tiny = roomFabricFor({ theme: 'workshop', width: 1.0, depth: 1.0 })
  assert.ok(tiny.width > 0 && tiny.depth > 0)

  const wide = roomFabricFor({ theme: 'lab', width: 8, depth: 6 })
  assert.equal(wide.color, roomFabrics[3].color)
  assert.equal(wide.width, roomFabrics[3].width)
  assert.equal(wide.depth, 1.62)
  assert.equal(wide.x, roomFabrics[3].x)
  assert.ok(wide.width <= 8 - 1.2 && wide.depth <= 6 - 1.6)

  const workshopMid = roomFabricFor({ theme: 'workshop', width: 4.4, depth: 3.2 })
  assert.ok(workshopMid.width > 0 && workshopMid.width <= 4.4 - 1.2 + 1e-9)
  assert.ok(workshopMid.depth > 0 && workshopMid.depth <= 3.2 - 1.6 + 1e-9)
  assert.equal(JSON.stringify(roomFabrics), snapshot)
})

test('roomFabricFor 对原型链键名安全回退到工坊织物而不抛错', () => {
  const workshop = roomFabricFor({ theme: 'workshop' })
  for (const key of ['toString', 'constructor', '__proto__', 'valueOf', 'hasOwnProperty']) {
    const f = roomFabricFor({ theme: key })
    assert.deepEqual(f, workshop)
  }
})
