import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import {
  CAPABILITY_CATALOG,
  SEED_CAPABILITIES,
  listCapabilities,
  isValidCapability,
  parseTaskCapability,
  normalizeCapabilities,
  isCapabilitySubset,
  isValidId
} from '../src/capability-registry.js'
import { createRuntimeRegistry } from '../src/runtime-registry.js'
import { createRuntime } from '../src/task-runtime.js'
import { createExecutorRegistry, createTaskEngine } from '../src/task-engine.js'

function tempDir(t, prefix = 'cap-rt-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('capability-registry freezes catalog and validates capabilities and subsets', () => {
  assert.ok(Object.isFrozen(CAPABILITY_CATALOG))
  assert.ok(Object.isFrozen(CAPABILITY_CATALOG[0]))
  assert.ok(Object.isFrozen(SEED_CAPABILITIES))
  assert.ok(Object.isFrozen(SEED_CAPABILITIES['agent-spark']))

  assert.deepEqual(CAPABILITY_CATALOG.map(c => c.id), [
    'memory.intake',
    'memory.curate',
    'task.runner:maze-batch'
  ])
  assert.deepEqual(SEED_CAPABILITIES['agent-yaya'], ['memory.intake'])
  assert.deepEqual(SEED_CAPABILITIES['agent-pudding'], ['memory.curate'])
  assert.deepEqual(SEED_CAPABILITIES['agent-spark'], ['task.runner:maze-batch'])
  assert.deepEqual(SEED_CAPABILITIES['agent-grape'], [])
  assert.deepEqual(SEED_CAPABILITIES['agent-orange'], [])
  assert.deepEqual(SEED_CAPABILITIES['agent-whale'], [])

  const listed = listCapabilities()
  assert.equal(listed.length, 3)
  listed[0].label = 'mutated'
  assert.notEqual(listCapabilities()[0].label, 'mutated')

  assert.equal(isValidCapability('memory.intake'), true)
  assert.equal(isValidCapability('memory.curate'), true)
  assert.equal(isValidCapability('task.runner:maze-batch'), true)
  assert.equal(isValidCapability('task.runner:unknown'), false)
  assert.equal(isValidCapability(''), false)
  assert.equal(isValidCapability(null), false)

  assert.deepEqual(parseTaskCapability('task.runner:maze-batch'), { executorId: 'maze-batch' })
  assert.equal(parseTaskCapability('memory.intake'), null)
  assert.equal(parseTaskCapability('task.runner:bad_id'), null)
  assert.equal(parseTaskCapability('task.runner:'), null)

  assert.equal(isValidId('agent-whale'), true)
  assert.equal(isValidId('maze-batch'), true)
  assert.equal(isValidId('a1'), true)
  assert.equal(isValidId('agent_bad'), false)
  assert.equal(isValidId('Upper'), false)
  assert.equal(isValidId('a'), false)
  assert.equal(isValidId('a'.repeat(42)), false)

  assert.deepEqual(
    normalizeCapabilities(['task.runner:maze-batch', 'memory.intake']),
    { ok: true, capabilities: ['memory.intake', 'task.runner:maze-batch'] }
  )
  assert.equal(normalizeCapabilities('memory.intake').ok, false)
  assert.equal(normalizeCapabilities(['unknown.cap']).ok, false)
  assert.equal(normalizeCapabilities(['memory.intake', 'memory.intake']).ok, false)

  assert.equal(isCapabilitySubset([], ['memory.intake']), true)
  assert.equal(isCapabilitySubset(['memory.intake'], ['memory.intake', 'memory.curate']), true)
  assert.equal(isCapabilitySubset(['memory.curate'], ['memory.intake']), false)
  assert.equal(isCapabilitySubset('memory.intake', ['memory.intake']), false)
})

test('runtime-registry persists seed state, supports dynamic capabilities, emergent agents, parent subset check, and retirement', t => {
  const dir = tempDir(t)
  const file = join(dir, 'runtime-1.json')
  const reg = createRuntimeRegistry({ file, now: () => '2026-12-31T00:00:00.000Z' })

  const snap0 = reg.snapshot()
  assert.equal(snap0.version, 1)
  assert.equal(snap0.revision, 0)
  assert.equal(snap0.storageBlocked, false)
  assert.equal(snap0.agents.length, 6)
  assert.equal(reg.hasCapability('agent-spark', 'task.runner:maze-batch'), true)
  assert.equal(reg.hasCapability('agent-whale', 'task.runner:maze-batch'), false)
  assert.deepEqual(reg.listTaskBindings(), [{ agentId: 'agent-spark', executorId: 'maze-batch' }])

  // Reject extra fields
  assert.equal(reg.setAgentCapabilities({ agentId: 'agent-whale', capabilities: [], extra: 1 }).status, 400)
  // Missing agent
  assert.equal(reg.setAgentCapabilities({ agentId: 'agent-none', capabilities: [] }).status, 404)
  // Invalid capability
  assert.equal(reg.setAgentCapabilities({ agentId: 'agent-whale', capabilities: ['bad.cap'] }).status, 400)

  // Grant task capability to whale
  const grant = reg.setAgentCapabilities({
    agentId: 'agent-whale',
    capabilities: ['memory.intake', 'task.runner:maze-batch']
  })
  assert.equal(grant.ok, true)
  assert.equal(grant.status, 200)
  assert.deepEqual(grant.addedTaskExecutors, ['maze-batch'])
  assert.deepEqual(grant.removedTaskExecutors, [])
  assert.equal(reg.hasCapability('agent-whale', 'task.runner:maze-batch'), true)
  assert.deepEqual(reg.listTaskBindings(), [
    { agentId: 'agent-whale', executorId: 'maze-batch' },
    { agentId: 'agent-spark', executorId: 'maze-batch' }
  ])

  // Register emergent agent exceeding parent subset -> 403
  const over = reg.registerAgent({
    id: 'helper-over',
    name: '越权助手',
    role: '实验助手',
    capabilities: ['memory.curate'],
    parentAgentId: 'agent-whale'
  })
  assert.equal(over.ok, false)
  assert.equal(over.status, 403)

  // Invalid id (contains underscore) -> 400
  assert.equal(reg.registerAgent({
    id: 'helper_bad',
    name: '非法',
    role: '助手',
    capabilities: []
  }).status, 400)

  // Non-existent stationId -> 400
  assert.equal(reg.registerAgent({
    id: 'helper-nostation',
    name: '无工位',
    role: '助手',
    stationId: 'station-missing',
    capabilities: []
  }).status, 400)

  // Occupied stationId -> 409
  assert.equal(reg.registerAgent({
    id: 'helper-occ',
    name: '冲突',
    role: '助手',
    stationId: 'station-dev-main',
    capabilities: []
  }).status, 409)

  // Valid emergent agent under agent-whale
  const added = reg.registerAgent({
    id: 'helper-one',
    name: '一号助手',
    role: '实验助手',
    desc: '协助观察',
    capabilities: ['task.runner:maze-batch'],
    parentAgentId: 'agent-whale'
  })
  assert.equal(added.ok, true)
  assert.equal(added.status, 200)
  assert.equal(added.agent.origin, 'emergent')
  assert.equal(added.agent.parentAgentId, 'agent-whale')

  // Expanding emergent agent beyond parent's current caps -> 403
  assert.equal(reg.setAgentCapabilities({
    agentId: 'helper-one',
    capabilities: ['memory.curate']
  }).status, 403)

  // Adding capability within parent's caps -> 200
  assert.equal(reg.setAgentCapabilities({
    agentId: 'helper-one',
    capabilities: ['memory.intake', 'task.runner:maze-batch']
  }).status, 200)

  // Cannot retire seed agent -> 403
  assert.equal(reg.retireAgent({ agentId: 'agent-whale' }).status, 403)
  // Missing agent -> 404
  assert.equal(reg.retireAgent({ agentId: 'agent-missing' }).status, 404)

  // Retire emergent agent -> clears capabilities and reports removedTaskExecutors
  const retired = reg.retireAgent({ agentId: 'helper-one' })
  assert.equal(retired.ok, true)
  assert.equal(retired.agent.status, 'retired')
  assert.deepEqual(retired.agent.capabilities, [])
  assert.deepEqual(retired.removedTaskExecutors, ['maze-batch'])

  // Retiring again -> 409
  assert.equal(reg.retireAgent({ agentId: 'helper-one' }).status, 409)
  // Re-registering retired id -> 409 (globally unique including retired)
  assert.equal(reg.registerAgent({
    id: 'helper-one',
    name: '重名',
    role: '助手',
    capabilities: []
  }).status, 409)

  // Restart persistence
  const reloaded = createRuntimeRegistry({ file })
  assert.equal(reloaded.snapshot().revision, retired.snapshot.revision)
  assert.equal(reloaded.getAgent('helper-one').status, 'retired')
  assert.equal(reloaded.hasCapability('agent-whale', 'task.runner:maze-batch'), true)
})

test('runtime-registry isolates corrupted archive with seed fallback and handles write failures without leaking paths', t => {
  const dir = tempDir(t)
  const badFile = join(dir, 'runtime-bad.json')
  writeFileSync(badFile, '{broken-json')

  const badReg = createRuntimeRegistry({ file: badFile })
  const snap = badReg.snapshot()
  assert.equal(snap.storageBlocked, true)
  assert.equal(snap.agents.length, 6)
  assert.equal(badReg.hasCapability('agent-spark', 'task.runner:maze-batch'), true)
  assert.ok(!snap.error.includes(dir))
  assert.equal(badReg.setAgentCapabilities({ agentId: 'agent-whale', capabilities: [] }).status, 409)
  assert.equal(readFileSync(badFile, 'utf8'), '{broken-json')

  // Write failure returns 500 first, then 409
  const writeFailFile = join(dir, 'runtime-fail.json')
  const failReg = createRuntimeRegistry({ file: writeFailFile })
  mkdirSync(writeFailFile)
  const res1 = failReg.setAgentCapabilities({
    agentId: 'agent-whale',
    capabilities: ['memory.intake']
  })
  assert.equal(res1.ok, false)
  assert.equal(res1.status, 500)
  assert.equal(res1.snapshot.storageBlocked, true)
  assert.ok(!res1.error.includes(dir))
  assert.equal(failReg.setAgentCapabilities({
    agentId: 'agent-whale',
    capabilities: []
  }).status, 409)
})

test('task-runtime supports custom executor and task-engine manages independent checkpoints and suspendTask', async t => {
  const dir = tempDir(t)
  const customExecutor = {
    id: 'mini-sum',
    label: '微型求和',
    total: 10,
    batchSize: 3,
    accumulate(previous, start, count) {
      let sum = previous?.sum ?? 0
      const end = Math.min(start + count, 10)
      for (let i = start; i < end; i++) sum += i + 1
      return { sum }
    },
    summarize: agg => ({ totalSum: agg.sum }),
    validateAggregate: (agg, completed) =>
      completed === 0 ? agg === null : (agg && Number.isInteger(agg.sum)),
    failureMessage: '微型计算失败。'
  }

  // Direct createRuntime with custom executor
  const direct = createRuntime({
    file: join(dir, 'custom.json'),
    agentId: 'agent-whale',
    executor: customExecutor
  })
  t.after(direct.close)
  const s0 = direct.snapshot()
  assert.equal(s0.agentId, 'agent-whale')
  assert.equal(s0.total, 10)
  direct.control({ action: 'start', runId: null, controlVersion: 0 })
  for (let i = 0; i < 6; i++) await tick()
  const done = direct.snapshot()
  assert.equal(done.status, 'completed')
  assert.equal(done.completed, 10)
  assert.deepEqual(done.result, { totalSum: 55 })

  // Task engine path mapping & suspendTask
  const regFile = join(dir, 'runtime-9001.json')
  const registry = createRuntimeRegistry({ file: regFile })
  registry.setAgentCapabilities({
    agentId: 'agent-whale',
    capabilities: ['task.runner:maze-batch']
  })
  const executors = createExecutorRegistry()
  const engine = createTaskEngine({
    directory: dir,
    port: 9001,
    registry,
    executors,
    simulate: ({ exploreRate }) => ({ strategyLabel: '未抵达终点', reachedGoal: false, successRate: exploreRate })
  })
  t.after(() => engine.close())
  engine.restoreAll()

  const list = engine.listSnapshots()
  assert.equal(list.length, 2)
  const started = engine.control({
    action: 'start',
    agentId: 'agent-whale',
    executorId: 'maze-batch',
    runId: null,
    controlVersion: 0
  })
  assert.equal(started.status, 'running')
  assert.equal(started.executorId, 'maze-batch')
  await tick()

  const whaleFile = join(dir, 'task-agent-whale__maze-batch__9001.json')
  assert.equal(JSON.parse(readFileSync(whaleFile, 'utf8')).completed, 5)

  // suspendTask pauses running task and closes runner, preserving checkpoint on disk
  const suspended = engine.suspendTask('agent-whale', 'maze-batch')
  assert.equal(suspended.suspended, true)
  const savedAfterSuspend = JSON.parse(readFileSync(whaleFile, 'utf8'))
  assert.equal(savedAfterSuspend.status, 'paused')
  await tick()
  assert.equal(JSON.parse(readFileSync(whaleFile, 'utf8')).completed, 5)

  // Spark uses legacy spark-<port>.json
  engine.control({
    action: 'start',
    agentId: 'agent-spark',
    executorId: 'maze-batch',
    runId: null,
    controlVersion: 0
  })
  assert.ok(readFileSync(join(dir, 'spark-9001.json'), 'utf8').length > 0)
})
