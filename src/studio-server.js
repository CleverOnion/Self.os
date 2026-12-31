import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { createRuntimeRegistry } from './runtime-registry.js'
import { createExecutorRegistry, createTaskEngine } from './task-engine.js'
import { createMemoryStore } from './memory-store.js'
import { listSkills } from './skill-registry.js'
import { createEngineProvider } from './engine-provider.js'
import { createWorldFeed } from './world-feed.js'
import { createRunEngine } from './run-engine.js'

const host = '127.0.0.1'
const SPARK_MAX_BYTES = 1024
const TASK_MAX_BYTES = 1024
const RUNTIME_MAX_BYTES = 8192
const MEMORY_MAX_BYTES = 131072
const RUNS_MAX_BYTES = 16384
const ENGINE_MAX_BYTES = 8192
const root = fileURLToPath(new URL('../', import.meta.url))
const assets = {
  '/index.html': 'text/html',
  '/studio.js': 'text/javascript',
  '/main.css': 'text/css',
  '/THREE-LICENSE.txt': 'text/plain'
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

function validCommand(body) {
  return body && Object.keys(body).length === 3 &&
    ['start', 'pause', 'resume', 'cancel'].includes(body.action) &&
    (body.runId === null || (typeof body.runId === 'string' &&
      /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(body.runId))) &&
    Number.isSafeInteger(body.controlVersion) && body.controlVersion >= 0
}

async function readJsonBody(req, authority, maxBytes, reject) {
  if (req.headers.origin !== 'http://' + authority) {
    reject(403, '请求来源不匹配。')
    return null
  }
  if (req.headersDistinct['content-type']?.length !== 1 ||
      !/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type'])) {
    reject(415, '仅接受 JSON。')
    return null
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) {
      reject(413, '请求过大。')
      return null
    }
    chunks.push(chunk)
  }
  try {
    return { body: JSON.parse(Buffer.concat(chunks).toString()) }
  } catch {
    reject(400, '无效 JSON。')
    return null
  }
}

function dispatchMemoryAction(memory, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string') {
    return { ok: false, status: 400, error: '无效操作参数。' }
  }
  const { action, ...payload } = body
  if (action === 'ingest') {
    const res = memory.ingest(payload)
    if (!res.ok) return res
    return { ok: true, status: 200, body: { deduplicated: res.deduplicated, event: res.event, snapshot: res.snapshot } }
  }
  if (action === 'ingest_batch') {
    const res = memory.ingestBatch(payload)
    if (!res.ok) return res
    return {
      ok: true,
      status: 200,
      body: { addedCount: res.addedCount, deduplicatedCount: res.deduplicatedCount, snapshot: res.snapshot }
    }
  }
  if (action === 'correct_event') {
    const res = memory.correctEvent(payload)
    if (!res.ok) return res
    return { ok: true, status: 200, body: { event: res.event, snapshot: res.snapshot } }
  }
  if (action === 'set_event_status') {
    const res = memory.setEventStatus(payload)
    if (!res.ok) return res
    return { ok: true, status: 200, body: { event: res.event, snapshot: res.snapshot } }
  }
  if (action === 'review_inference') {
    const res = memory.reviewInference(payload)
    if (!res.ok) return res
    return { ok: true, status: 200, body: { snapshot: res.snapshot } }
  }
  if (action === 'set_source_auth') {
    const res = memory.setSourceAuth(payload)
    if (!res.ok) return res
    return { ok: true, status: 200, body: { snapshot: res.snapshot } }
  }
  return { ok: false, status: 400, error: '未知操作类型。' }
}

function validTaskCommand(body) {
  return body && typeof body === 'object' && !Array.isArray(body) &&
    Object.keys(body).length === 5 &&
    ['start', 'pause', 'resume', 'cancel'].includes(body.action) &&
    typeof body.agentId === 'string' && body.agentId.length > 0 &&
    typeof body.executorId === 'string' && body.executorId.length > 0 &&
    (body.runId === null || (typeof body.runId === 'string' &&
      /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(body.runId))) &&
    Number.isSafeInteger(body.controlVersion) && body.controlVersion >= 0
}

function dispatchRuntimeAction(runtimeRegistry, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string') {
    return { ok: false, status: 400, error: '无效操作参数。' }
  }
  const { action, ...payload } = body
  if (action === 'set_agent_capabilities') {
    const res = runtimeRegistry.setAgentCapabilities(payload)
    if (!res.ok) return res
    return { ok: true, status: 200, agentId: res.agent.id, body: res }
  }
  if (action === 'register_agent') {
    const res = runtimeRegistry.registerAgent(payload)
    if (!res.ok) return res
    return { ok: true, status: 200, agentId: res.agent.id, body: res }
  }
  if (action === 'retire_agent') {
    const res = runtimeRegistry.retireAgent(payload)
    if (!res.ok) return res
    return { ok: true, status: 200, agentId: res.agent.id, body: res }
  }
  return { ok: false, status: 400, error: '未知操作类型。' }
}

function formatRuntimeSnapshot(runtimeRegistry, executors, snap = runtimeRegistry.snapshot()) {
  return { ...snap, executors: executors.list() }
}

function safeFeed(worldFeed, entry) {
  try { worldFeed?.append(entry) } catch {}
}

async function handle(req, res, { runtimeRegistry, executors, taskEngine, memory, engineProvider, worldFeed, runEngine }, dist) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const reject = (status, error) => json(res, status, { error })
  const authority = host + (req.socket.localPort === 80 ? '' : ':' + req.socket.localPort)
  if (req.headers.host !== authority || req.headersDistinct.host?.length !== 1) {
    return reject(403, '主机不匹配。')
  }
  const url = new URL(req.url, 'http://' + authority)
  const path = url.pathname

  if (path === '/api/skills') {
    if (req.method !== 'GET') return reject(405, '不支持此方法。')
    return json(res, 200, { version: 1, skills: listSkills() })
  }

  if (path === '/api/feed') {
    if (req.method !== 'GET') return reject(405, '不支持此方法。')
    return json(res, 200, worldFeed.snapshot())
  }

  if (path === '/api/engine') {
    if (req.method === 'GET') {
      return json(res, 200, engineProvider.snapshot())
    }
    if (req.method !== 'POST') return reject(405, '不支持此方法。')
    const parsed = await readJsonBody(req, authority, ENGINE_MAX_BYTES, reject)
    if (!parsed) return
    if (!parsed.body || typeof parsed.body !== 'object' || Array.isArray(parsed.body)) return reject(400, '无效引擎请求。')
    const legacy = !Object.hasOwn(parsed.body, 'action')
    const { action, ...payload } = parsed.body
    const actions = {
      upsert_slot: engineProvider.upsertSlot,
      delete_slot: engineProvider.deleteSlot,
      toggle_slot: engineProvider.toggleSlot,
      set_routes: engineProvider.setRoutes,
      set_global_budget: engineProvider.setGlobalBudget,
      test_slot: engineProvider.testSlot
    }
    if (!legacy && (typeof action !== 'string' || !Object.hasOwn(actions, action))) return reject(400, '未知引擎操作。')
    const result = legacy ? engineProvider.configure(payload) : await actions[action](payload)
    if (!result.ok) {
      return result.status === 500
        ? json(res, 500, { error: result.error, snapshot: result.snapshot })
        : reject(result.status, result.error)
    }
    safeFeed(worldFeed, {
      type: 'engine',
      title: result.test ? '模型连通测试' : '引擎配置已更新',
      detail: engineProvider.sanitizeText([action || 'configure', result.slot?.name, result.test?.message].filter(Boolean).join(' · ')),
      tone: result.test?.ok === false ? 'warn' : 'info'
    })
    const { status, ...response } = result
    return json(res, 200, legacy ? result.snapshot : response)
  }

  if (path === '/api/runs') {
    if (req.method === 'GET') {
      const agentId = url.searchParams.get('agentId') || undefined
      const skillId = url.searchParams.get('skillId') || undefined
      return json(res, 200, runEngine.listRuns({ agentId, skillId }))
    }
    if (req.method !== 'POST') return reject(405, '不支持此方法。')
    const parsed = await readJsonBody(req, authority, RUNS_MAX_BYTES, reject)
    if (!parsed) return
    const body = parsed.body
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return reject(400, '无效的运行参数。')
    }
    const result = await runEngine.submitRun(body)
    if (!result.ok) {
      if (result.run) {
        return json(res, result.status, { error: result.error, run: result.run, engineSnapshot: result.engineSnapshot })
      }
      return reject(result.status, result.error)
    }
    return json(res, result.status, result.task ? { task: result.task } : { run: result.run })
  }

  if (path === '/api/runtime') {
    if (req.method === 'GET') {
      return json(res, 200, formatRuntimeSnapshot(runtimeRegistry, executors))
    }
    if (req.method !== 'POST') return reject(405, '不支持此方法。')
    const parsed = await readJsonBody(req, authority, RUNTIME_MAX_BYTES, reject)
    if (!parsed) return
    const result = dispatchRuntimeAction(runtimeRegistry, parsed.body)
    if (!result.ok) {
      return result.status === 500
        ? json(res, 500, {
          error: result.error,
          snapshot: formatRuntimeSnapshot(runtimeRegistry, executors, result.snapshot)
        })
        : reject(result.status, result.error)
    }
    const { body } = result
    if (body.removedTaskExecutors?.length) {
      for (const execId of body.removedTaskExecutors) {
        taskEngine.suspendTask(result.agentId, execId)
      }
    }
    if (body.addedTaskExecutors?.length) {
      for (const execId of body.addedTaskExecutors) {
        taskEngine.getSnapshot(result.agentId, execId)
      }
    }
    const act = parsed.body.action
    safeFeed(worldFeed, {
      type: 'runtime',
      agentId: result.agentId,
      title: act === 'register_agent'
        ? `涌现新成员：${body.agent.name}`
        : act === 'retire_agent'
          ? `退休成员：${body.agent.name}`
          : `更新能力：${body.agent.name}`,
      detail: act === 'set_agent_capabilities'
        ? `当前持有 ${body.agent.capabilities.length} 项能力`
        : `${body.agent.role}`,
      tone: act === 'retire_agent' ? 'warn' : 'info'
    })
    return json(res, 200, {
      ...body,
      snapshot: formatRuntimeSnapshot(runtimeRegistry, executors, body.snapshot)
    })
  }

  if (path === '/api/tasks') {
    if (req.method === 'GET') {
      const keys = [...url.searchParams.keys()]
      if (keys.length === 0) {
        return json(res, 200, { version: 1, tasks: taskEngine.listSnapshots() })
      }
      if (keys.length !== 2 || !url.searchParams.has('agentId') || !url.searchParams.has('executorId')) {
        return reject(400, '查询参数必须成对提供 agentId 与 executorId。')
      }
      const agentId = url.searchParams.get('agentId')
      const executorId = url.searchParams.get('executorId')
      if (!agentId || !executorId) {
        return reject(400, '查询参数 agentId 与 executorId 不能为空。')
      }
      if (!runtimeRegistry.hasCapability(agentId, 'task.runner:' + executorId)) {
        return reject(403, '该成员尚未获得此任务执行能力。')
      }
      if (!executors.has(executorId)) {
        return reject(404, '未知任务执行器。')
      }
      return json(res, 200, taskEngine.getSnapshot(agentId, executorId))
    }
    if (req.method !== 'POST') return reject(405, '不支持此方法。')
    const parsed = await readJsonBody(req, authority, TASK_MAX_BYTES, reject)
    if (!parsed) return
    if (!validTaskCommand(parsed.body)) return reject(400, '无效操作参数。')
    const { agentId, executorId } = parsed.body
    if (!runtimeRegistry.hasCapability(agentId, 'task.runner:' + executorId)) {
      return reject(403, '该成员尚未获得此任务执行能力。')
    }
    if (!executors.has(executorId)) {
      return reject(404, '未知任务执行器。')
    }
    const snapshot = taskEngine.control(parsed.body)
    if (!snapshot) return reject(409, '当前状态不允许此操作，请刷新任务状态。')
    return json(res, snapshot.status === 'failed' ? 500 : 200, snapshot)
  }

  if (path === '/api/memory') {
    if (req.method === 'GET') return json(res, 200, memory.snapshot())
    if (req.method !== 'POST') return reject(405, '不支持此方法。')
    const parsed = await readJsonBody(req, authority, MEMORY_MAX_BYTES, reject)
    if (!parsed) return
    const result = dispatchMemoryAction(memory, parsed.body)
    if (!result.ok) {
      return result.status === 500
        ? json(res, 500, { error: result.error, snapshot: result.snapshot })
        : reject(result.status, result.error)
    }
    const memAct = parsed.body.action
    if (memAct === 'ingest' || memAct === 'ingest_batch' || memAct === 'correct_event' || memAct === 'set_source_auth') {
      safeFeed(worldFeed, {
        type: 'memory',
        title: memAct === 'ingest'
          ? '新增共享记忆'
          : memAct === 'ingest_batch'
            ? '批量同步收件箱记忆'
            : memAct === 'correct_event'
              ? '更正记忆事实'
              : (parsed.body.authorized ? '恢复记忆来源授权' : '撤销记忆来源授权'),
        detail: memAct === 'set_source_auth' ? String(parsed.body.sourceId ?? '') : '',
        tone: memAct === 'set_source_auth' && !parsed.body.authorized ? 'warn' : 'info'
      })
    }
    return json(res, 200, result.body)
  }

  if (path !== '/api/spark') {
    const asset = path === '/' ? '/index.html' : path
    if (!Object.hasOwn(assets, asset)) return reject(404, '未找到资源。')
    if (req.method !== 'GET') return reject(405, '不支持此方法。')
    let content = await readFile(join(dist, asset.slice(1)), 'utf8')
    if (asset === '/index.html') {
      content = content.replace('<head>', '<head><meta name="self-os-runtime" content="spark-v1">')
    }
    res.writeHead(200, { 'Content-Type': assets[asset] + '; charset=utf-8' })
    return res.end(content)
  }

  if (!runtimeRegistry.hasCapability('agent-spark', 'task.runner:maze-batch')) {
    return reject(403, '该成员尚未获得此任务执行能力。')
  }
  if (req.method === 'GET') {
    return json(res, 200, taskEngine.getSnapshot('agent-spark', 'maze-batch', { includeExecutorId: false }))
  }
  if (req.method !== 'POST') return reject(405, '不支持此方法。')
  const parsed = await readJsonBody(req, authority, SPARK_MAX_BYTES, reject)
  if (!parsed) return
  if (!validCommand(parsed.body)) return reject(400, '无效操作参数。')
  const snapshot = taskEngine.control({
    ...parsed.body,
    agentId: 'agent-spark',
    executorId: 'maze-batch',
    includeExecutorId: false
  })
  if (!snapshot) return reject(409, '当前状态不允许此操作，请刷新任务状态。')
  return json(res, snapshot.status === 'failed' ? 500 : 200, snapshot)
}

export async function startStudio({
  port = 5174,
  directory = join(root, '.local'),
  dist = join(root, 'dist'),
  allowMockEngine = false,
  mockEngineExecute,
  engineFetchImpl,
  engineLookupImpl,
  engineRequestImpl,
  engineTestCooldownMs,
  engineSpawnImpl
} = {}) {
  let ctx
  const server = createServer((req, res) => {
    handle(req, res, ctx, dist).catch(() => {
      if (!res.headersSent) json(res, 500, { error: '本地服务错误。' })
      else res.destroy()
    })
  })
  server.listen({ host, port, exclusive: true })
  await once(server, 'listening')
  const boundPort = server.address().port
  const runtimeRegistry = createRuntimeRegistry({
    file: join(directory, 'runtime-' + boundPort + '.json'),
    includeCore: true,
    includeSkills: true
  })
  const executors = createExecutorRegistry()
  const taskEngine = createTaskEngine({ directory, port: boundPort, registry: runtimeRegistry, executors })
  taskEngine.restoreAll()
  const memory = createMemoryStore({ file: join(directory, 'memory-' + boundPort + '.json') })
  const engineProvider = createEngineProvider({
    file: join(directory, 'engine-' + boundPort + '.json'),
    allowMock: allowMockEngine,
    mockExecute: mockEngineExecute,
    fetchImpl: engineFetchImpl,
    blockedLoopbackPort: boundPort,
    lookupImpl: engineLookupImpl,
    requestImpl: engineRequestImpl,
    testCooldownMs: engineTestCooldownMs,
    spawnImpl: engineSpawnImpl
  })
  const worldFeed = createWorldFeed({ file: join(directory, 'feed-' + boundPort + '.json') })
  const runEngine = createRunEngine({
    file: join(directory, 'runs-' + boundPort + '.json'),
    registry: runtimeRegistry,
    taskEngine,
    memoryStore: memory,
    engineProvider,
    feed: worldFeed
  })
  ctx = { runtimeRegistry, executors, taskEngine, memory, engineProvider, worldFeed, runEngine }
  return {
    address: () => server.address(),
    close() {
      taskEngine.close()
      return new Promise(resolve => server.close(resolve))
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 2 || args[0] !== '--port' ||
      !/^[1-9]\d{0,4}$/.test(args[1]) || Number(args[1]) > 65535)) {
    throw Error('用法：node src/studio-server.js [--port 5174]')
  }
  const studio = await startStudio({ port: args.length ? Number(args[1]) : 5174 })
  console.log('Self.os http://' + host + ':' + studio.address().port)
}
