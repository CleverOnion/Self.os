import { join } from 'node:path'
import { isValidId } from './capability-registry.js'
import { DEFAULT_MAZE_EXECUTOR, createRuntime } from './task-runtime.js'

export function createExecutorRegistry(initialExecutors = [DEFAULT_MAZE_EXECUTOR]) {
  const map = new Map()

  function register(executor) {
    if (!executor || typeof executor !== 'object' || !isValidId(executor.id)) {
      throw Error('Invalid executor id')
    }
    if (
      typeof executor.label !== 'string' ||
      !Number.isInteger(executor.total) || executor.total < 1 ||
      typeof executor.accumulate !== 'function' ||
      typeof executor.summarize !== 'function' ||
      typeof executor.validateAggregate !== 'function'
    ) {
      throw Error('Invalid executor contract')
    }
    map.set(executor.id, executor)
  }

  for (const executor of initialExecutors) register(executor)

  return {
    register,
    get: id => map.get(id) ?? null,
    has: id => map.has(id),
    list: () => [...map.values()].map(({ id, label, total, batchSize }) => ({
      id,
      label,
      total,
      batchSize: batchSize ?? 5
    }))
  }
}

export function createTaskEngine({
  directory,
  port,
  registry,
  executors = createExecutorRegistry(),
  simulate,
  batchSize
}) {
  const runners = new Map()

  function runnerKey(agentId, executorId) {
    return agentId + '::' + executorId
  }

  function taskFile(agentId, executorId) {
    if (agentId === 'agent-spark' && executorId === 'maze-batch') {
      return join(directory, 'spark-' + port + '.json')
    }
    return join(directory, 'task-' + agentId + '__' + executorId + '__' + port + '.json')
  }

  function ensureRunner(agentId, executorId) {
    const key = runnerKey(agentId, executorId)
    if (runners.has(key)) return runners.get(key)
    const executor = executors.get(executorId)
    if (!executor) return null
    const options = {
      file: taskFile(agentId, executorId),
      agentId,
      executor,
      includeExecutorId: false
    }
    if (simulate !== undefined) options.simulate = simulate
    if (batchSize !== undefined) options.batchSize = batchSize
    const runner = createRuntime(options)
    runners.set(key, runner)
    return runner
  }

  function withExecutorId(agentId, executorId, snap) {
    return { ...snap, agentId, executorId }
  }

  function restoreAll() {
    for (const { agentId, executorId } of registry.listTaskBindings()) {
      ensureRunner(agentId, executorId)
    }
  }

  function suspendTask(agentId, executorId) {
    const key = runnerKey(agentId, executorId)
    const runner = runners.get(key)
    if (!runner) return { suspended: false, snapshot: null }
    const current = runner.snapshot()
    if (current.status === 'running' && !current.storageBlocked) {
      runner.control({ action: 'pause', runId: current.runId, controlVersion: current.controlVersion })
    }
    runner.close()
    runners.delete(key)
    return { suspended: true, snapshot: withExecutorId(agentId, executorId, runner.snapshot()) }
  }

  function getSnapshot(agentId, executorId, { includeExecutorId = true } = {}) {
    const runner = ensureRunner(agentId, executorId)
    if (!runner) return null
    const snap = runner.snapshot()
    return includeExecutorId ? withExecutorId(agentId, executorId, snap) : snap
  }

  function listSnapshots() {
    const results = []
    for (const { agentId, executorId } of registry.listTaskBindings()) {
      const snap = getSnapshot(agentId, executorId, { includeExecutorId: true })
      if (snap) results.push(snap)
    }
    return results
  }

  function control({ action, agentId, executorId, runId, controlVersion, includeExecutorId = true }) {
    const runner = ensureRunner(agentId, executorId)
    if (!runner) return null
    const snap = runner.control({ action, runId, controlVersion })
    if (!snap) return null
    return includeExecutorId ? withExecutorId(agentId, executorId, snap) : snap
  }

  function close() {
    for (const runner of runners.values()) runner.close()
    runners.clear()
  }

  return {
    restoreAll,
    suspendTask,
    getSnapshot,
    listSnapshots,
    control,
    close
  }
}
