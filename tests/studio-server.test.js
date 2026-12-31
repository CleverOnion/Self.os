import test from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startStudio } from '../src/studio-server.js'

function cleanupStudio(t, server, directory) {
  t.after(async () => {
    await server.close()
    rmSync(directory, { recursive: true, force: true })
  })
}

async function fixture(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'studio-'))
  for (const name of ['index.html', 'studio.js', 'main.css', 'THREE-LICENSE.txt']) {
    writeFileSync(join(directory, name), '<head></head>')
  }
  const server = await startStudio({ port: 0, directory, dist: directory, ...options })
  cleanupStudio(t, server, directory)
  const { address, port } = server.address()
  assert.equal(address, '127.0.0.1')
  const origin = 'http://' + address + ':' + port
  function send(body, headers = {}, path = '/api/spark', method = body ? 'POST' : 'GET') {
    return new Promise((resolve, reject) => {
      const req = request({ host: address, port, path, method,
        headers: { origin, 'content-type': 'application/json', ...headers }
      }, res => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { text += chunk })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
      })
      req.on('error', reject)
      req.end(typeof body === 'object' ? JSON.stringify(body) : body)
    })
  }
  return { send, directory, port, file: join(directory, 'spark-' + port + '.json') }
}

const start = { action: 'start', runId: null, controlVersion: 0 }

test('static allowlist and runtime marker confined to served HTML', async t => {
  const { send } = await fixture(t)
  for (const path of ['/', '/index.html?preview=1', '/studio.js', '/main.css', '/THREE-LICENSE.txt']) {
    const response = await send(undefined, {}, path)
    assert.equal(response.status, 200)
    if (path === '/' || path.startsWith('/index')) {
      assert.match(response.text, /<meta name="self-os-runtime" content="spark-v1">/)
    }
  }
  for (const path of ['/package.json', '/../src/entry.js', '/.local/spark-5174.json', '/toString']) {
    assert.equal((await send(undefined, {}, path)).status, 404)
  }
})

test('rejects foreign origins, host, non-JSON, excessive or invalid commands', async t => {
  const { send } = await fixture(t)
  assert.equal((await send(undefined, { host: 'evil.local' })).status, 403)
  assert.equal((await send(start, { origin: '' })).status, 403)
  assert.equal((await send(start, { origin: 'http://127.0.0.1:1' })).status, 403)
  assert.equal((await send(start, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await send(' '.repeat(5000))).status, 413)
  assert.equal((await send(undefined, {}, '/api/spark', 'OPTIONS')).status, 405)
  for (const body of ['{', 'null', [], { ...start, path: 'x' }, { action: 'start' },
    { ...start, action: 'exec' }, { ...start, runId: 12 }, { ...start, controlVersion: -1 }]) {
    assert.equal((await send(body)).status, 400)
  }
  const response = await send()
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal(response.headers['access-control-allow-origin'], undefined)
  assert.equal(JSON.parse(response.text).status, 'idle')
})

test('concurrent starts conflict, pause uses prior control version, binding is exclusive', async t => {
  const { send, file, port, directory } = await fixture(t)
  const responses = await Promise.all([send(start), send(start)])
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409])
  const { runId, controlVersion } = JSON.parse(responses.find(r => r.status === 200).text)
  const paused = await send({ action: 'pause', runId, controlVersion })
  assert.equal(JSON.parse(paused.text).status, 'paused')
  assert.equal(JSON.parse(readFileSync(file)).status, 'paused')
  await assert.rejects(startStudio({ port, directory }), { code: 'EADDRINUSE' })
})

test('write error is visible without leaking a path', async t => {
  const { send, file, directory } = await fixture(t)
  mkdirSync(file)
  const response = await send(start)
  assert.equal(response.status, 500)
  const failed = JSON.parse(response.text)
  assert.equal(failed.revision, 0)
  assert.equal(failed.controlVersion, 0)
  assert.equal(failed.storageBlocked, true)
  assert.equal((await send(start)).status, 409)
  assert.deepEqual(JSON.parse((await send()).text), failed)
  assert.match(JSON.parse(response.text).error, /写入/)
  assert.ok(!response.text.includes(directory))
})

test('memory API enforces security headers, 128 KiB limit, and strict allowlist', async t => {
  const { send } = await fixture(t)
  const getRes = await send(undefined, {}, '/api/memory', 'GET')
  assert.equal(getRes.status, 200)
  assert.equal(getRes.headers['cache-control'], 'no-store')
  assert.equal(getRes.headers['x-content-type-options'], 'nosniff')
  assert.equal(getRes.headers['access-control-allow-origin'], undefined)
  const initial = JSON.parse(getRes.text)
  assert.equal(initial.version, 1)
  assert.equal(initial.sources.length, 3)
  assert.equal(initial.events.length, 0)
  assert.equal(initial.storageBlocked, false)

  assert.equal((await send(undefined, { host: 'evil.local' }, '/api/memory', 'GET')).status, 403)
  assert.equal((await send({ action: 'ingest' }, { origin: '' }, '/api/memory', 'POST')).status, 403)
  assert.equal((await send({ action: 'ingest' }, { 'content-type': 'text/plain' }, '/api/memory', 'POST')).status, 415)
  assert.equal((await send(undefined, {}, '/api/memory', 'DELETE')).status, 405)
  assert.equal((await send('a'.repeat(131073), {}, '/api/memory', 'POST')).status, 413)
  assert.equal((await send('{', {}, '/api/memory', 'POST')).status, 400)
  assert.equal((await send({ action: 'unknown' }, {}, '/api/memory', 'POST')).status, 400)
  assert.equal((await send({
    action: 'ingest', sourceId: 'source-share', kind: 'text', content: 'hi', extra: 1
  }, {}, '/api/memory', 'POST')).status, 400)

  // Large payload under 128 KiB succeeds for /api/memory while /api/spark stays 1 KiB
  const large = { action: 'ingest', sourceId: 'source-share', kind: 'text', content: '记'.repeat(2000) }
  assert.equal((await send(large, {}, '/api/memory', 'POST')).status, 200)
  assert.equal((await send(' '.repeat(1025), {}, '/api/spark', 'POST')).status, 413)
})

test('memory API handles deduplication, correction propagation, revocation 403, and restart recovery', async t => {
  const { send, directory, port } = await fixture(t)
  const memFile = join(directory, 'memory-' + port + '.json')

  const e1Res = await send({
    action: 'ingest',
    sourceId: 'source-share',
    kind: 'text',
    title: '本地缓存',
    content: '推荐采用本地缓存加快响应'
  }, {}, '/api/memory', 'POST')
  assert.equal(e1Res.status, 200)
  const e1Body = JSON.parse(e1Res.text)
  assert.equal(e1Body.deduplicated, false)

  // Replay deduplicates without incrementing revision
  const dupRes = await send({
    action: 'ingest',
    sourceId: 'source-share',
    kind: 'text',
    title: '本地缓存',
    content: '推荐采用本地缓存加快响应'
  }, {}, '/api/memory', 'POST')
  assert.equal(dupRes.status, 200)
  assert.equal(JSON.parse(dupRes.text).deduplicated, true)
  assert.equal(JSON.parse(dupRes.text).snapshot.revision, e1Body.snapshot.revision)

  const e2Res = await send({
    action: 'ingest',
    sourceId: 'source-file',
    kind: 'file',
    title: '缓存冲突',
    content: '避免使用本地缓存造成脏读'
  }, {}, '/api/memory', 'POST')
  assert.equal(e2Res.status, 200)
  const e2Body = JSON.parse(e2Res.text)
  const conflict = e2Body.snapshot.inferences.find(i => i.kind === 'conflict')
  assert.ok(conflict)

  // Review conflict, then correct event to clear conflict and prune review
  assert.equal((await send({
    action: 'review_inference', inferenceKey: conflict.key, decision: 'confirm'
  }, {}, '/api/memory', 'POST')).status, 200)
  const correctedRes = await send({
    action: 'correct_event', eventId: e2Body.event.id, factText: '支持保留本地缓存并定期清理', note: '已确认'
  }, {}, '/api/memory', 'POST')
  assert.equal(correctedRes.status, 200)
  assert.ok(!JSON.parse(correctedRes.text).snapshot.inferences.some(i => i.key === conflict.key))

  // Missing event returns 404
  assert.equal((await send({
    action: 'correct_event', eventId: 'does-not-exist', factText: 'x'
  }, {}, '/api/memory', 'POST')).status, 404)

  // Revoke source-inbox -> ingest returns 403
  assert.equal((await send({
    action: 'set_source_auth', sourceId: 'source-inbox', authorized: false, policy: 'keep_history'
  }, {}, '/api/memory', 'POST')).status, 200)
  assert.equal((await send({
    action: 'ingest', sourceId: 'source-inbox', kind: 'inbox', externalId: 'in-1', content: '阻止'
  }, {}, '/api/memory', 'POST')).status, 403)

  // Restart server on the persisted archive to confirm recovery
  const persisted = JSON.parse(readFileSync(memFile, 'utf8'))
  const recoveryDir = mkdtempSync(join(tmpdir(), 'studio-recover-'))
  for (const name of ['index.html', 'studio.js', 'main.css', 'THREE-LICENSE.txt']) {
    writeFileSync(join(recoveryDir, name), '<head></head>')
  }
  const probe = await startStudio({ port: 0, directory: recoveryDir, dist: recoveryDir })
  const fixedPort = probe.address().port
  await probe.close()
  writeFileSync(join(recoveryDir, 'memory-' + fixedPort + '.json'), JSON.stringify(persisted))
  const restoredServer = await startStudio({ port: fixedPort, directory: recoveryDir, dist: recoveryDir })
  cleanupStudio(t, restoredServer, recoveryDir)
  const restoredSnap = await new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1', port: fixedPort, path: '/api/memory', method: 'GET'
    }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', c => { text += c })
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }))
    })
    req.on('error', reject)
    req.end()
  })
  assert.equal(restoredSnap.status, 200)
  assert.equal(restoredSnap.body.revision, persisted.revision)
  assert.equal(restoredSnap.body.events.length, 2)
  assert.equal(restoredSnap.body.sources.find(s => s.sourceId === 'source-inbox').status, 'revoked')
})

test('corrupted memory archive isolates storageBlocked without affecting /api/spark; write error returns 500 then 409', async t => {
  // 1. Memory archive corrupted before start -> /api/spark still 200
  const dir = mkdtempSync(join(tmpdir(), 'studio-mem-bad-'))
  for (const name of ['index.html', 'studio.js', 'main.css', 'THREE-LICENSE.txt']) {
    writeFileSync(join(dir, name), '<head></head>')
  }
  const probe = await startStudio({ port: 0, directory: dir, dist: dir })
  const fixedPort = probe.address().port
  await probe.close()
  writeFileSync(join(dir, 'memory-' + fixedPort + '.json'), '{not-json')

  const server = await startStudio({ port: fixedPort, directory: dir, dist: dir })
  cleanupStudio(t, server, dir)
  const reqJson = (path, method = 'GET', body) => new Promise((resolve, reject) => {
    const origin = 'http://127.0.0.1:' + fixedPort
    const req = request({
      host: '127.0.0.1', port: fixedPort, path, method,
      headers: { origin, 'content-type': 'application/json' }
    }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', c => { text += c })
      res.on('end', () => resolve({ status: res.statusCode, text }))
    })
    req.on('error', reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })

  const memGet = await reqJson('/api/memory')
  assert.equal(memGet.status, 200)
  assert.equal(JSON.parse(memGet.text).storageBlocked, true)
  assert.ok(!memGet.text.includes(dir))
  assert.equal((await reqJson('/api/memory', 'POST', {
    action: 'ingest', sourceId: 'source-share', kind: 'text', content: 'blocked'
  })).status, 409)

  // /api/spark remains completely unaffected
  const sparkGet = await reqJson('/api/spark')
  assert.equal(sparkGet.status, 200)
  assert.equal(JSON.parse(sparkGet.text).storageBlocked, false)
  assert.equal(JSON.parse(sparkGet.text).status, 'idle')

  // 2. Write failure returns 500 with snapshot, then subsequent writes return 409
  const { send, file, directory, port } = await fixture(t)
  mkdirSync(join(directory, 'memory-' + port + '.json'))
  const failRes = await send({
    action: 'ingest', sourceId: 'source-share', kind: 'text', content: 'trigger write fail'
  }, {}, '/api/memory', 'POST')
  assert.equal(failRes.status, 500)
  const failBody = JSON.parse(failRes.text)
  assert.equal(failBody.snapshot.storageBlocked, true)
  assert.ok(!failRes.text.includes(directory))
  assert.equal((await send({
    action: 'ingest', sourceId: 'source-share', kind: 'text', content: 'second try'
  }, {}, '/api/memory', 'POST')).status, 409)
  assert.ok(file.endsWith('.json'))
})

test('runtime and tasks APIs enforce allowlists, size limits, parent subset checks, and capability gating', async t => {
  const { send } = await fixture(t)

  const rtGet = await send(undefined, {}, '/api/runtime', 'GET')
  assert.equal(rtGet.status, 200)
  assert.equal(rtGet.headers['cache-control'], 'no-store')
  assert.equal(rtGet.headers['x-content-type-options'], 'nosniff')
  const rtInitial = JSON.parse(rtGet.text)
  assert.equal(rtInitial.version, 1)
  assert.equal(rtInitial.storageBlocked, false)
  assert.equal(rtInitial.agents.length, 7)
  assert.equal(rtInitial.capabilities.length, 5)
  const coreAgent = rtInitial.agents.find(a => a.id === 'agent-core')
  assert.ok(coreAgent)
  assert.equal(coreAgent.origin, 'core')
  assert.equal(coreAgent.capabilities.length, 5)
  assert.equal(rtInitial.executors[0].id, 'maze-batch')

  assert.equal((await send(' '.repeat(8193), {}, '/api/runtime', 'POST')).status, 413)
  assert.equal((await send({ action: 'unknown' }, {}, '/api/runtime', 'POST')).status, 400)
  assert.equal((await send(undefined, {}, '/api/runtime', 'DELETE')).status, 405)

  // /api/tasks list & query validation
  const tasksList = await send(undefined, {}, '/api/tasks', 'GET')
  assert.equal(tasksList.status, 200)
  const listedTasks = JSON.parse(tasksList.text).tasks
  assert.equal(listedTasks.length, 2)
  assert.ok(listedTasks.some(t => t.agentId === 'agent-core' && t.executorId === 'maze-batch'))
  assert.ok(listedTasks.some(t => t.agentId === 'agent-spark' && t.executorId === 'maze-batch'))

  assert.equal((await send(undefined, {}, '/api/tasks?agentId=agent-spark', 'GET')).status, 400)
  assert.equal((await send(undefined, {}, '/api/tasks?executorId=maze-batch', 'GET')).status, 400)
  assert.equal((await send(undefined, {}, '/api/tasks?agentId=agent-spark&executorId=maze-batch&x=1', 'GET')).status, 400)
  assert.equal((await send(undefined, {}, '/api/tasks?agentId=agent-whale&executorId=maze-batch', 'GET')).status, 403)
  assert.equal((await send(' '.repeat(1025), {}, '/api/tasks', 'POST')).status, 413)
  assert.equal((await send({
    action: 'start', agentId: 'agent-whale', executorId: 'maze-batch', runId: null, controlVersion: 0
  }, {}, '/api/tasks', 'POST')).status, 403)

  // Grant maze-batch to agent-whale, register child, enforce parent subset on set_agent_capabilities
  assert.equal((await send({
    action: 'set_agent_capabilities',
    agentId: 'agent-whale',
    capabilities: ['task.runner:maze-batch']
  }, {}, '/api/runtime', 'POST')).status, 200)

  assert.equal((await send({
    action: 'register_agent',
    id: 'whale-helper',
    name: '蓝鲸助手',
    role: '实验助手',
    capabilities: ['memory.curate'],
    parentAgentId: 'agent-whale'
  }, {}, '/api/runtime', 'POST')).status, 403)

  const regChild = await send({
    action: 'register_agent',
    id: 'whale-helper',
    name: '蓝鲸助手',
    role: '实验助手',
    capabilities: ['task.runner:maze-batch'],
    parentAgentId: 'agent-whale'
  }, {}, '/api/runtime', 'POST')
  assert.equal(regChild.status, 200)

  assert.equal((await send({
    action: 'set_agent_capabilities',
    agentId: 'whale-helper',
    capabilities: ['memory.intake']
  }, {}, '/api/runtime', 'POST')).status, 403)

  // Start task on agent-whale, then revoke capability -> auto-pauses & suspends, then /api/tasks returns 403
  const started = await send({
    action: 'start', agentId: 'agent-whale', executorId: 'maze-batch', runId: null, controlVersion: 0
  }, {}, '/api/tasks', 'POST')
  assert.equal(started.status, 200)
  assert.equal(JSON.parse(started.text).status, 'running')
  assert.equal((await send({
    action: 'start', agentId: 'agent-whale', executorId: 'maze-batch', runId: null, controlVersion: 0
  }, {}, '/api/tasks', 'POST')).status, 409)

  const revoked = await send({
    action: 'set_agent_capabilities',
    agentId: 'agent-whale',
    capabilities: []
  }, {}, '/api/runtime', 'POST')
  assert.equal(revoked.status, 200)
  assert.deepEqual(JSON.parse(revoked.text).removedTaskExecutors, ['maze-batch'])
  assert.equal((await send(undefined, {}, '/api/tasks?agentId=agent-whale&executorId=maze-batch', 'GET')).status, 403)

  // Revoking agent-spark capability also gates /api/spark with 403
  assert.equal((await send({
    action: 'set_agent_capabilities',
    agentId: 'agent-spark',
    capabilities: []
  }, {}, '/api/runtime', 'POST')).status, 200)
  assert.equal((await send(undefined, {}, '/api/spark', 'GET')).status, 403)
  assert.equal((await send(start, {}, '/api/spark', 'POST')).status, 403)
})

test('corrupted runtime archive falls back to seeds without blocking /api/spark or /api/memory', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-rt-bad-'))
  for (const name of ['index.html', 'studio.js', 'main.css', 'THREE-LICENSE.txt']) {
    writeFileSync(join(dir, name), '<head></head>')
  }
  const probe = await startStudio({ port: 0, directory: dir, dist: dir })
  const fixedPort = probe.address().port
  await probe.close()
  writeFileSync(join(dir, 'runtime-' + fixedPort + '.json'), '{bad-runtime')

  const server = await startStudio({ port: fixedPort, directory: dir, dist: dir })
  cleanupStudio(t, server, dir)
  const reqJson = (path, method = 'GET', body) => new Promise((resolve, reject) => {
    const origin = 'http://127.0.0.1:' + fixedPort
    const req = request({
      host: '127.0.0.1', port: fixedPort, path, method,
      headers: { origin, 'content-type': 'application/json' }
    }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', c => { text += c })
      res.on('end', () => resolve({ status: res.statusCode, text }))
    })
    req.on('error', reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })

  const rtGet = await reqJson('/api/runtime')
  assert.equal(rtGet.status, 200)
  const rtBody = JSON.parse(rtGet.text)
  assert.equal(rtBody.storageBlocked, true)
  assert.equal(rtBody.agents.length, 7)
  assert.ok(!rtGet.text.includes(dir))
  assert.equal((await reqJson('/api/runtime', 'POST', {
    action: 'set_agent_capabilities', agentId: 'agent-whale', capabilities: []
  })).status, 409)

  // /api/spark and /api/memory remain fully operational
  const sparkGet = await reqJson('/api/spark')
  assert.equal(sparkGet.status, 200)
  assert.equal(JSON.parse(sparkGet.text).storageBlocked, false)
  const memGet = await reqJson('/api/memory')
  assert.equal(memGet.status, 200)
  assert.equal(JSON.parse(memGet.text).storageBlocked, false)
})

test('universal APIs (/api/skills, /api/runs, /api/engine, /api/feed) enforce security, size limits, and integrate with memory and feed', async t => {
  const { send } = await fixture(t)

  // GET /api/skills
  const skillsRes = await send(undefined, {}, '/api/skills', 'GET')
  assert.equal(skillsRes.status, 200)
  assert.equal(skillsRes.headers['cache-control'], 'no-store')
  assert.equal(skillsRes.headers['x-content-type-options'], 'nosniff')
  const skillsBody = JSON.parse(skillsRes.text)
  assert.equal(skillsBody.version, 1)
  assert.deepEqual(skillsBody.skills.map(s => s.id), [
    'skill.maze-batch',
    'skill.memory-query',
    'skill.engine-prompt'
  ])
  assert.equal((await send({}, {}, '/api/skills', 'POST')).status, 405)

  // GET/POST /api/engine security & default disabled
  const engGet = await send(undefined, {}, '/api/engine', 'GET')
  assert.equal(engGet.status, 200)
  assert.equal(JSON.parse(engGet.text).enabled, false)
  assert.equal((await send(' '.repeat(8193), {}, '/api/engine', 'POST')).status, 413)
  assert.equal((await send({ provider: 'mock', enabled: true }, {}, '/api/engine', 'POST')).status, 400)
  assert.equal((await send({
    provider: 'openai-compatible',
    endpoint: 'http://evil.example.com/v1/chat/completions',
    enabled: true
  }, {}, '/api/engine', 'POST')).status, 400)

  // /api/runs size limit & method validation
  assert.equal((await send(' '.repeat(16385), {}, '/api/runs', 'POST')).status, 413)
  assert.equal((await send(undefined, {}, '/api/feed', 'DELETE')).status, 405)

  // Ingest memory then execute skill.memory-query via /api/runs
  assert.equal((await send({
    action: 'ingest', sourceId: 'source-share', kind: 'text', title: '通用底座', content: '通用底座支持参数化技能运行'
  }, {}, '/api/memory', 'POST')).status, 200)

  const queryRun = await send({
    agentId: 'agent-core',
    skillId: 'skill.memory-query',
    inputs: { query: '参数化' }
  }, {}, '/api/runs', 'POST')
  assert.equal(queryRun.status, 200)
  const queryBody = JSON.parse(queryRun.text)
  assert.equal(queryBody.run.outputKind, 'markdown')
  assert.match(queryBody.run.output, /通用底座/)

  // Default disabled engine rejects skill.engine-prompt with 403
  const engRun = await send({
    agentId: 'agent-core',
    skillId: 'skill.engine-prompt',
    inputs: { prompt: '你好' }
  }, {}, '/api/runs', 'POST')
  assert.equal(engRun.status, 403)

  // GET /api/runs returns active tasks and history
  const runsList = await send(undefined, {}, '/api/runs?agentId=agent-core', 'GET')
  assert.equal(runsList.status, 200)
  const runsBody = JSON.parse(runsList.text)
  assert.equal(runsBody.history.length, 2)
  assert.ok(runsBody.activeTasks.some(task => task.agentId === 'agent-core'))

  // GET /api/feed contains memory + run events newest first
  const feedRes = await send(undefined, {}, '/api/feed', 'GET')
  assert.equal(feedRes.status, 200)
  const feedBody = JSON.parse(feedRes.text)
  assert.equal(feedBody.storageBlocked, false)
  assert.ok(feedBody.items.some(item => item.type === 'memory'))
  assert.ok(feedBody.items.some(item => item.type === 'run'))
})

test('engine actions enforce exact payloads, byte limit, route safety and redacted probes and runs', async t => {
  let count = 0
  const { send, port } = await fixture(t, {
    engineFetchImpl: () => ++count === 1 ? new Response('secret-value stack', { status: 401 }) :
      Response.json({ choices: [{ message: { content: 'secret-value C:\\Users\\Alice\\file' } }] })
  })
  const post = body => send(body, {}, '/api/engine')
  for (const action of ['', null, 'configure', 'constructor', false]) assert.equal((await post({ action })).status, 400)
  const config = JSON.stringify({ action: 'set_global_budget', enabled: true, globalDailyLimit: 8 })
  assert.equal((await post(config.padEnd(8193))).status, 413)
  assert.equal((await post(config.padEnd(8192))).status, 200)
  const create = { action: 'upsert_slot', name: 'alpha', model: 'm', id: 'a', enabled: true, apiKey: 'secret-value' }
  assert.equal((await post({ ...create, baseUrl: 'http://localhost:' + port })).status, 400)
  const saved = await post({ ...create, baseUrl: 'https://example.org' })
  assert.equal(saved.status, 200)
  assert.doesNotMatch(saved.text, /secret-value/)
  for (const agentSlotMap of [[], null, ...['constructor', 'prototype', '__proto__'].map(k => ({ [k]: 'a' })),
    Object.fromEntries(Array.from({ length: 65 }, (_, i) => ['a' + i, 'a']))]) {
    assert.equal((await post({ action: 'set_routes', agentSlotMap })).status, 400)
  }
  assert.equal((await post({ action: 'set_routes', macroSlotId: 'a' })).status, 200)
  const test = { action: 'test_slot', slotId: 'a' }
  assert.equal((await post({ ...test, prompt: 'override' })).status, 400)
  assert.equal((await post({ ...test, slotId: 'missing' })).status, 404)
  const result = await post(test)
  assert.equal(result.status, 200)
  assert.doesNotMatch(result.text, /secret-value|stack/)
  const body = JSON.parse(result.text)
  assert.equal(body.test.status, 401)
  assert.equal(body.snapshot.ledger.globalUsedToday, 1)
  assert.equal((await post(test)).status, 429)
  const run = await send({ agentId: 'agent-core', skillId: 'skill.engine-prompt',
    inputs: { prompt: 'private prompt secret-value' } }, {}, '/api/runs')
  assert.equal(run.status, 200)
  assert.doesNotMatch(run.text, /secret-value|Alice/)
  assert.equal(JSON.parse(run.text).run.meta.slotId, 'a')
  assert.equal((await post({ action: 'toggle_slot', slotId: 'a', enabled: false })).status, 200)
  assert.equal((await post({ action: 'delete_slot', slotId: 'a' })).status, 200)
  assert.doesNotMatch((await send(undefined, {}, '/api/feed')).text, /private prompt|secret-value|Alice/)
  assert.equal(JSON.parse((await post({ provider: 'none' })).text).provider, 'none')
})

test('run history removes quoted paths and preserves ordinary URLs', async t => {
  const url = 'https://api.example.com/v1/chat/completions'
  const { send } = await fixture(t, { allowMockEngine: true,
    mockEngineExecute: () => '"C:\\Users\\Alice Smith\\private.txt" "/srv/work/private.txt" ' + url })
  await send({ provider: 'mock', enabled: true }, {}, '/api/engine')
  const run = await send({ agentId: 'agent-core', skillId: 'skill.engine-prompt', inputs: { prompt: 'q' } }, {}, '/api/runs')
  assert.equal(run.status, 200)
  for (const res of [run, await send(undefined, {}, '/api/runs')]) {
    assert.doesNotMatch(res.text, /Smith|private.txt/)
    assert.ok(res.text.includes('<path>') && res.text.includes(url))
  }
})

test('run audit write failure includes a sanitized blocked engine snapshot', async t => {
  const { send, directory, port } = await fixture(t, { allowMockEngine: true,
    mockEngineExecute() {
      mkdirSync(join(directory, 'engine-' + port + '.json.tmp'))
      return 'ok'
    }
  })
  await send({ provider: 'mock', enabled: true, apiKey: 'synthetic-token' }, {}, '/api/engine')
  const res = await send({ agentId: 'agent-core', skillId: 'skill.engine-prompt', inputs: { prompt: 'q' } }, {}, '/api/runs')
  assert.equal(res.status, 500)
  const body = JSON.parse(res.text)
  assert.equal(body.engineSnapshot?.storageBlocked, true)
  assert.equal(body.engineSnapshot.globalUsedToday, 1)
  assert.doesNotMatch(res.text, /synthetic-token/)
})
