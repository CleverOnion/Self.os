import test from 'node:test'
import assert from 'node:assert/strict'
import { studioLight, roomFabrics, grainNoise } from '../src/studio-finish.js'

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
