import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { simulateMazeExperiment } from '../src/object-bindings.js'
import { grid, accumulate, summarize } from '../src/maze-batch.js'

const fake = ({ exploreRate }) => ({
  strategyLabel: '未抵达终点', reachedGoal: false, successRate: exploreRate
})

test('grid order and uniqueness', () => {
  assert.equal(grid.length, 1050)
  assert.equal(new Set(grid.map(p => JSON.stringify(p))).size, 1050)
  assert.deepEqual(grid[0], { goalReward: 2, stepPenalty: 0.1, exploreRate: 0 })
  assert.equal(grid[21].stepPenalty, 0.5)
  assert.equal(grid[105].goalReward, 4)
  assert.deepEqual(grid.at(-1), { goalReward: 20, stepPenalty: 4, exploreRate: 1 })
})

test('pure aggregation reproduces the first experiment and averages probabilities', () => {
  const first = accumulate(null, 0, 1)
  const actual = simulateMazeExperiment(grid[0])
  const next = accumulate(first, 1, 21, fake)
  assert.deepEqual(first, accumulate(null, 0, 1))
  const { strategies, byExploreRate, example } = summarize(next)
  assert.equal(strategies['未抵达终点'], 21)
  assert.equal(strategies[actual.strategyLabel], 1)
  assert.deepEqual(example, { params: grid[0], strategyLabel: actual.strategyLabel,
    reachedGoal: actual.reachedGoal, successRate: actual.successRate })
  assert.equal(byExploreRate[0].successRate, actual.successRate / 2)
  assert.equal(byExploreRate[20].successRate, 1)
})

import { createRuntime } from '../src/task-runtime.js'
import { setImmediate as tick } from 'node:timers/promises'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'spark-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'spark-1.json')
  function open(options) {
    const runtime = createRuntime({ file, simulate: fake, ...options })
    t.after(runtime.close)
    return runtime
  }
  return { file, open }
}

function act(runtime, action, { runId, controlVersion } = runtime.snapshot()) {
  return runtime.control({ action, runId, controlVersion })
}

test('one batch per turn, stale controls rejected, paused and cancelled survive restart', async t => {
  const { open } = fixture(t)
  let r = open()
  const idle = r.snapshot()
  const start = act(r, 'start')
  assert.equal(start.completed, 0)
  assert.equal(act(r, 'start', idle), null)
  await tick()
  assert.equal(r.snapshot().completed, 5)
  const paused = act(r, 'pause', start)
  assert.equal(paused.revision, 3)
  assert.equal(paused.controlVersion, 2)
  r.close()
  r = open()
  await tick()
  assert.deepEqual(r.snapshot(), paused)
  assert.equal(act(r, 'start'), null)
  act(r, 'resume')
  assert.equal(act(r, 'cancel', paused), null)
  const cancelled = act(r, 'cancel')
  assert.equal(cancelled.result, null)
  r.close()
  r = open()
  assert.deepEqual(r.snapshot(), cancelled)
  const next = act(r, 'start')
  assert.notEqual(next.runId, start.runId)
  assert.equal(act(r, 'cancel', { ...next, runId: start.runId }), null)
})

test('restart skips committed work and last batch persists one complete result', async t => {
  const { open } = fixture(t)
  const seen = []
  const options = { batchSize: 1049, simulate(p) { seen.push(p); return fake(p) } }
  let r = open(options)
  act(r, 'start')
  await tick()
  assert.equal(r.snapshot().result, null)
  r.close()
  r = open(options)
  await tick()
  const done = r.snapshot()
  assert.equal(done.status, 'completed')
  assert.equal(done.completed, 1050)
  assert.equal(done.result.strategies['未抵达终点'], 1050)
  r.close()
  assert.deepEqual(open(options).snapshot(), done)
  await tick()
  assert.deepEqual(seen, grid)
})

test('calculation failure discards partial batch and allows new run', async t => {
  const { open } = fixture(t)
  const r = open({ simulate(p) {
    if (p === grid[2]) throw Error('private')
    return fake(p)
  } })
  act(r, 'start')
  await tick()
  const failed = r.snapshot()
  assert.equal(failed.status, 'failed')
  assert.equal(failed.completed, 0)
  assert.equal(failed.storageBlocked, false)
  assert.doesNotMatch(failed.error, /private/)
  r.close()
  const recovered = open()
  assert.deepEqual(recovered.snapshot(), failed)
  assert.equal(act(recovered, 'start').status, 'running')
})

test('invalid and altered checkpoints are protected', t => {
  const { open, file } = fixture(t)
  const r = open()
  act(r, 'start')
  r.close()
  const data = JSON.parse(readFileSync(file))
  for (const raw of ['{', '{}', JSON.stringify({ ...data, completed: 9 })]) {
    writeFileSync(file, raw)
    const broken = open()
    assert.equal(broken.snapshot().status, 'failed')
    assert.equal(broken.snapshot().storageBlocked, true)
    assert.equal(act(broken, 'start'), null)
    assert.equal(readFileSync(file, 'utf8'), raw)
    broken.close()
  }
})

test('failed final write preserves revision until restart commits the result exactly once', async t => {
  const { open, file } = fixture(t)
  const r = open({ batchSize: 1049 })
  act(r, 'start')
  await tick()
  const saved = readFileSync(file, 'utf8')
  const before = r.snapshot()
  assert.equal(before.revision, 2)
  mkdirSync(file + '.tmp')
  await tick()
  await tick()
  const failed = r.snapshot()
  assert.equal(failed.status, 'failed')
  assert.equal(failed.completed, 1049)
  assert.equal(failed.revision, before.revision)
  assert.equal(failed.storageBlocked, true)
  assert.equal(failed.result, null)
  assert.match(failed.error, /写入/)
  rmSync(file + '.tmp', { recursive: true })
  assert.equal(act(r, 'start'), null)
  assert.equal(act(r, 'resume'), null)
  assert.equal(readFileSync(file, 'utf8'), saved)
  r.close()

  const seen = []
  const options = { simulate(p) { seen.push(p); return fake(p) } }
  const recovered = open(options)
  assert.deepEqual(recovered.snapshot(), before)
  assert.equal(recovered.snapshot().storageBlocked, false)
  await tick()
  const done = recovered.snapshot()
  assert.equal(done.status, 'completed')
  assert.equal(done.completed, 1050)
  assert.equal(done.revision, 3)
  assert.equal(done.result.strategies['未抵达终点'], 1050)
  assert.ok(!Object.hasOwn(JSON.parse(readFileSync(file)), 'storageBlocked'))
  recovered.close()
  const reopened = open(options)
  await tick()
  assert.deepEqual(reopened.snapshot(), done)
  assert.deepEqual(seen, [grid.at(-1)])
})
