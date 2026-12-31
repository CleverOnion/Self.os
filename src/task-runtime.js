import { randomUUID, createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { accumulate, grid, summarize } from './maze-batch.js'

const initial = {
  version: 1, runId: null, revision: 0, controlVersion: 0,
  status: 'idle', completed: 0, aggregate: null, error: null
}
const transitions = {
  idle: { start: 'running' },
  running: { pause: 'paused', cancel: 'cancelled' },
  paused: { resume: 'running', cancel: 'cancelled' },
  completed: { start: 'running' },
  cancelled: { start: 'running' },
  failed: { start: 'running' }
}

export const DEFAULT_MAZE_EXECUTOR = Object.freeze({
  id: 'maze-batch',
  label: '迷宫批量实验',
  total: grid.length,
  batchSize: 5,
  accumulate,
  summarize,
  validateAggregate(aggregate, completed) {
    return completed === 0
      ? aggregate === null
      : aggregate &&
        Array.isArray(aggregate.buckets) &&
        aggregate.buckets.length === 21 &&
        aggregate.strategies &&
        Object.values(aggregate.strategies).reduce((a, b) => a + b, 0) === completed &&
        aggregate.buckets.every((b, i) => b.count === Math.ceil((completed - i) / 21))
  },
  failureMessage: '迷宫计算失败。'
})

function checksum(state) {
  return createHash('sha256').update(JSON.stringify(state)).digest('hex')
}

function restore(file, executor) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return initial
    throw error
  }
  const { digest, ...state } = JSON.parse(raw)
  const { version, status, runId, revision, controlVersion, completed, aggregate } = state
  if (version !== initial.version || digest !== checksum(state) ||
      !Object.hasOwn(transitions, status) || status === 'idle' ||
      typeof runId !== 'string' || !runId ||
      !Number.isSafeInteger(revision) || !Number.isSafeInteger(controlVersion) ||
      controlVersion < 1 || revision < controlVersion ||
      !Number.isInteger(completed) || completed < 0 || completed > executor.total ||
      (status === 'completed') !== (completed === executor.total) ||
      !executor.validateAggregate(aggregate, completed)) {
    throw Error('Invalid checkpoint')
  }
  return state
}

export function createRuntime({
  file,
  agentId = 'agent-spark',
  executor = DEFAULT_MAZE_EXECUTOR,
  simulate,
  batchSize = executor.batchSize ?? 5,
  includeExecutorId = false
}) {
  let state
  let pending
  let closed = false
  let storageError = null
  try {
    state = restore(file, executor)
  } catch {
    state = initial
    storageError = '检查点读取或校验失败，已停止并保护原文件。'
  }

  function snapshot() {
    const { aggregate, version, ...fields } = state
    // Storage errors are transient. Only a successful rename advances the revision.
    if (storageError) {
      fields.status = 'failed'
      fields.error = storageError
    }
    const result = fields.status === 'completed' ? structuredClone(executor.summarize(aggregate)) : null
    const base = { agentId, ...fields, storageBlocked: storageError !== null, total: executor.total, result }
    if (includeExecutorId) base.executorId = executor.id
    return base
  }

  function schedule() {
    clearImmediate(pending)
    if (!closed && !storageError && state.status === 'running') pending = setImmediate(runBatch)
  }

  function commit(changes) {
    const next = { ...state, ...changes, revision: state.revision + 1 }
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file + '.tmp', JSON.stringify({ ...next, digest: checksum(next) }), { flush: true })
      renameSync(file + '.tmp', file)
      state = next
    } catch {
      storageError = '检查点写入失败，已停止。请检查存储后重启服务。'
    }
    schedule()
  }

  function runBatch() {
    let aggregate
    try {
      aggregate = executor.accumulate(state.aggregate, state.completed, batchSize, simulate)
    } catch {
      commit({ status: 'failed', error: executor.failureMessage })
      return
    }
    const completed = Math.min(state.completed + batchSize, executor.total)
    commit({ aggregate, completed, status: completed === executor.total ? 'completed' : 'running' })
  }

  function control({ action, runId, controlVersion }) {
    const allowed = transitions[state.status]
    if (closed || storageError || runId !== state.runId || controlVersion !== state.controlVersion ||
        !Object.hasOwn(allowed, action)) return null
    const reset = action === 'start' ? { ...initial, runId: randomUUID() } : {}
    commit({ ...reset, status: allowed[action], controlVersion: controlVersion + 1 })
    return snapshot()
  }

  function close() {
    closed = true
    clearImmediate(pending)
  }

  schedule()
  return { snapshot, control, close }
}
