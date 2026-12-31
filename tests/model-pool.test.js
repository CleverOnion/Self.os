import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { isPublicIp, normalizeOpenAiEndpoint, safePostJson } from '../src/safe-http.js'
import { createEngineProvider } from '../src/engine-provider.js'

function fixture(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pool-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'engine.json')
  const open = () => createEngineProvider({ file, allowMock: true, ...options })
  return { file, open, pool: open() }
}

async function server(t, handle) {
  const s = createServer(handle)
  await new Promise(resolve => s.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => s.close(resolve)))
  return 'http://localhost:' + s.address().port
}

const messages = [{ role: 'user', content: 'hello' }]
const slot = { id: 'a', name: 'A', model: 'm', enabled: true, baseUrl: 'https://example.org' }
const mock = id => ({ id, name: id, protocol: 'mock', enabled: true })
const reply = content => ({ choices: [{ message: { content } }] })

test('endpoint preflight precedes URL canonicalization and blocks aliases and special ranges', () => {
  for (const ip of ['::', '::1', '::ffff:8.8.8.8', '::8.8.8.8', '2001:db8::1', 'fc00::1',
    'fe80::1', 'ff01::2', '127.1.2.3', '192.0.2.2', '100.64.0.1', '198.18.1.1', '240.1.1.1']) {
    assert.equal(isPublicIp(ip), false, ip)
  }
  for (const ip of ['8.8.8.8', '2606:4700:4700::1111']) assert.ok(isPublicIp(ip))
  for (const host of ['127.1', '2130706433', 'localhost.', 'user@localhost', '[::1]:90', 'LOCALHOST:90']) {
    assert.throws(() => normalizeOpenAiEndpoint('http://' + host, { blockedLoopbackPort: 90 }))
  }
  for (const path of ['/../a', '/.', '//a', '/%2E', '/%5C', '/%00', '/%2f', '/?', '/#', '/\\', '/\n', '/'.padEnd(497, 'a')]) {
    assert.throws(() => normalizeOpenAiEndpoint('https://example.org' + path))
  }
  for (const [path, expected] of [['', '/v1/chat/completions'], ['/v1/', '/v1/chat/completions'],
    ['/custom', '/custom/chat/completions'], ['/completions', '/completions']]) {
    const url = normalizeOpenAiEndpoint('http://[::1]' + path)
    assert.equal(url, 'http://[::1]' + expected)
    assert.equal(normalizeOpenAiEndpoint(url), url)
  }
})

test('mixed DNS rejected before connection, repeated socket lookup pinned to validated answer', async () => {
  let calls = 0
  let attempts = 0
  const good = { address: '8.8.8.8', family: 4 }
  const bad = { address: '10.1.1.1', family: 4 }
  const options = {
    url: 'https://example.org/custom', body: {},
    lookupImpl: async () => ++calls === 1 ? [good, bad] : calls === 2 ? [good] : [bad],
    requestImpl(opts) {
      attempts++
      assert.equal(opts.servername, 'example.org')
      assert.equal(opts.headers.Host, 'example.org')
      opts.lookup(opts.hostname, { all: true }, (err, answers) => {
        assert.ifError(err)
        assert.deepEqual(answers, [good])
      })
      for (let n = 0; n < 2; n++) opts.lookup(opts.hostname, {}, (err, address, family) => {
        assert.ifError(err)
        assert.deepEqual({ address, family }, good)
      })
      throw Error('stop')
    }
  }
  await assert.rejects(safePostJson(options))
  assert.equal(attempts, 0)
  await assert.rejects(safePostJson(options), /stop/)
  assert.deepEqual([calls, attempts], [2, 1])
})

test('real loopback redirects never followed and oversized streaming bodies aborted', async t => {
  let count = 0
  const base = await server(t, (req, res) => {
    count++
    if (req.url === '/big') return res.write(Buffer.alloc(262145))
    res.writeHead(Number(req.url.slice(1)), { Location: '/big' }).end()
  })
  for (const path of ['/302', '/307', '/big']) {
    await assert.rejects(safePostJson({ url: base + path, body: {}, timeoutMs: 1500 }), /重定向|过大/)
  }
  assert.equal(count, 3)
  await assert.rejects(safePostJson({ url: base, body: {}, fetchImpl: () => new Response('12345'), maxResponseBytes: 4 }), /过大/)
})

test('two origins, key binding, isolated environment fallback and real tool-only chat', async t => {
  const old = process.env.SELF_OS_ENGINE_API_KEY
  process.env.SELF_OS_ENGINE_API_KEY = 'env-secret'
  t.after(() => {
    if (old === undefined) delete process.env.SELF_OS_ENGINE_API_KEY
    else process.env.SELF_OS_ENGINE_API_KEY = old
  })
  const hits = []
  const calls = [{ id: 'id', type: 'function', function: { name: 'tool', arguments: '{}' } }]
  const serve = async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    hits.push([req.headers.authorization, body.max_tokens])
    res.end(JSON.stringify(body.tools ? {
      choices: [{ message: { content: null, tool_calls: calls } }],
      usage: { total_tokens: 3, prompt_tokens: -1 }
    } : reply('env-secret key-long-1234 secret-B xyz!')))
  }
  const a = await server(t, serve)
  const b = await server(t, serve)
  const { pool } = fixture(t)
  pool.setGlobalBudget({ enabled: true })
  assert.equal(pool.upsertSlot({ ...slot, baseUrl: a, apiKey: 'key-long-1234' }).slot.keyFingerprint, '...1234')
  pool.upsertSlot({ ...mock('b'), apiKey: 'secret-B' })
  pool.upsertSlot({ ...mock('c'), apiKey: 'xyz!' })
  assert.equal(pool.upsertSlot({ id: 'a', model: 'secret-B' }).status, 400)
  assert.equal(pool.upsertSlot({ id: 'a', baseUrl: b }).status, 400)
  assert.equal(pool.upsertSlot({ id: 'a', baseUrl: a + '/other', apiKey: '' }).status, 400)
  const output = await pool.execute({ prompt: 'q' })
  assert.doesNotMatch(JSON.stringify(output), /env-secret|key-long|secret-B|xyz!/)
  assert.equal(pool.upsertSlot({ id: 'a', baseUrl: b, clearApiKey: true }).slot.hasApiKey, false)
  assert.equal((await pool.testSlot({ slotId: 'a' })).test.ok, true)
  const chat = await pool.chatCompletion({ messages, tools: [], toolChoice: 'auto', maxTokens: 8 })
  assert.deepEqual(chat.tool_calls, calls)
  assert.equal(chat.usage.totalTokens, 3)
  assert.deepEqual(hits, [['Bearer key-long-1234', undefined], [undefined, 16], [undefined, 8]])
  assert.equal(pool.snapshot().ledger.globalUsedToday, 3)
})

test('hot routes, compatibility isolation, deletion and daily quota inheritance', async t => {
  const { pool, open } = fixture(t, { mockExecute: () => 'done' })
  pool.setGlobalBudget({ enabled: true, globalDailyLimit: 10 })
  for (const id of ['a', 'b', 'c']) pool.upsertSlot({ ...mock(id), dailyLimit: 1 })
  pool.setRoutes({ defaultSlotId: 'a', macroSlotId: 'b', agentSlotMap: { agent: 'c' } })
  const run = extra => pool.execute({ prompt: 'q', ...extra })
  assert.equal((await run({ agentId: 'agent' })).slotId, 'c')
  assert.equal((await run({ agentId: 'agent' })).status, 429)
  assert.equal((await run()).slotId, 'b')
  assert.equal((await run({ slotId: 'missing' })).status, 403)
  pool.deleteSlot({ slotId: 'c' })
  assert.equal(pool.snapshot().routes.agentSlotMap.agent, undefined)
  pool.upsertSlot({ ...mock('c'), dailyLimit: 1 })
  assert.equal((await run({ slotId: 'c' })).status, 429)
  pool.configure({ provider: 'none', dailyLimit: 1 })
  assert.equal((await run()).status, 403)
  assert.equal(open().snapshot().ledger.globalDailyLimit, 10)
  assert.equal(open().snapshot().slots.length, 3)
})

test('reverse completion, edits, deletion, midnight, cooldown and concurrency gates', async t => {
  let day = '2026-12-30'
  const pending = []
  const { pool } = fixture(t, {
    now: () => day + 'T12:00:00.000Z',
    mockExecute: () => new Promise(resolve => pending.push(resolve))
  })
  pool.setGlobalBudget({ enabled: true })
  for (const id of ['a', 'b', 'c']) pool.upsertSlot(mock(id))
  const probe = slotId => pool.testSlot({ slotId })
  const a = probe('a')
  assert.equal((await probe('a')).status, 409)
  const b = probe('b')
  assert.equal((await probe('c')).status, 429)
  assert.equal(pool.snapshot().globalUsedToday, 2)
  pool.upsertSlot({ id: 'b', name: 'edited' })
  pool.deleteSlot({ slotId: 'a' })
  pool.upsertSlot(mock('a'))
  pending[1]('ok')
  await b
  assert.equal((await probe('b')).status, 429)
  day = '2026-12-31'
  const c = probe('c')
  pending[2]('ok')
  await c
  pending[0]('ok')
  await a
  const snap = pool.snapshot()
  assert.equal(snap.globalUsedToday, 1)
  assert.equal(snap.audit.length, 3)
  assert.deepEqual(snap.slots.filter(s => s.lastTest).map(s => s.id), ['c'])
})

test('reservation and completion write failures block future calls', async t => {
  for (const after of [true, false]) {
    let hits = 0
    const { pool, file } = fixture(t, { mockExecute() { hits++; return 'ok' } })
    pool.configure({ provider: 'mock', enabled: true })
    if (!after) mkdirSync(file + '.tmp')
    const run = pool.execute({ prompt: 'q' })
    if (after) mkdirSync(file + '.tmp')
    const result = await run
    assert.equal(result.status, 500)
    assert.equal(result.snapshot.storageBlocked, true)
    assert.equal((await pool.execute({ prompt: 'q' })).status, 409)
    assert.equal(hits, Number(after))
  }
})

test('v1 draft and custom path migrate only on write, malformed files never overwritten', async t => {
  for (const provider of ['none', 'openai-compatible']) {
    const { open, file } = fixture(t, { now: () => '2026-12-31T12:00:00Z' })
    const data = { version: 1, revision: 9, enabled: provider !== 'none', provider, model: '',
      endpoint: 'https://example.org/custom', cliCommand: '', apiKey: 'legacy-secret',
      dailyLimit: 1, usedToday: 2, usageDate: '2026-12-31', timezone: 'local', timeoutMs: 30000, audit: [] }
    function save(state) {
      const digest = createHash('sha256').update(JSON.stringify(state)).digest('hex')
      const raw = JSON.stringify({ ...state, digest })
      writeFileSync(file, raw)
      return raw
    }
    const raw = save(data)
    const pool = open()
    assert.equal(pool.snapshot().revision, 9)
    assert.equal(pool.snapshot().endpoint, data.endpoint)
    assert.equal(pool.snapshot().hasApiKey, true)
    assert.equal(readFileSync(file, 'utf8'), raw)
    assert.equal(pool.configure({ model: 'updated' }).status, 200)
    assert.equal(JSON.parse(readFileSync(file)).version, 2)
    assert.equal(open().snapshot().globalUsedToday, 2)
    for (const bad of [{ ...data, version: 42 }, { ...data, usageDate: '2026-02-31' }]) {
      const bytes = save(bad)
      assert.equal(open().configure({}).status, 409)
      assert.equal(readFileSync(file, 'utf8'), bytes)
    }
  }
})

test('chat rejects invalid tools, scrubs rotating overlapping secrets before UTF-8 truncation', async t => {
  let release
  const { pool, open } = fixture(t, { fetchImpl: () => new Promise(resolve => { release = resolve }) })
  pool.setGlobalBudget({ enabled: true })
  pool.upsertSlot({ ...slot, apiKey: 'secret-alpha' })
  pool.upsertSlot({ ...mock('b'), apiKey: 'secret-alpha-long' })
  pool.upsertSlot({ ...mock('c'), apiKey: 'xyz!' })
  for (const invalid of [[], [{ role: 'bad' }], Array(65).fill(messages[0])]) {
    assert.equal((await pool.chatCompletion({ messages: invalid })).status, 400)
  }
  assert.equal(pool.snapshot().globalUsedToday, 0)
  const run = pool.chatCompletion({ messages, agentId: 'secret-alpha-long', skillId: 'xyz!' })
  pool.deleteSlot({ slotId: 'b' })
  pool.upsertSlot({ id: 'a', apiKey: 'replacement-token' })
  release(Response.json(reply('secret-alpha-long secret-alpha xyz! replacement-token /home/name/token ' + '汉'.repeat(30000))))
  const result = await run
  assert.ok(Buffer.byteLength(result.content) <= 65536)
  assert.doesNotMatch(JSON.stringify([result, open().snapshot().audit]), /secret-alpha|long|xyz!|replacement-token|name\/token|�/)
  const call = args => ({ id: 'id', function: { name: 'lookup', arguments: args } })
  for (const calls of [[call('{')], [call('"xyz!"')], [call('"\\u0078yz!"')], [call('"' + 'x'.repeat(16383) + '"')],
    Array(17).fill(call('{}')), [{ ...call('{}'), id: '' }], null]) {
    const pending = pool.chatCompletion({ messages })
    release(Response.json({ choices: [{ message: { content: null, tool_calls: calls } }] }))
    assert.equal((await pending).status, 502)
  }
})

test('slot limits, destination and protocol binding, global quota and macro/micro selection', async t => {
  const { pool } = fixture(t, { mockExecute: () => 'ok' })
  for (const invalid of [{ model: '' }, { endpoint: 'https://other.org' }, { usedToday: 0 }, { id: 'slot-legacy' }]) {
    assert.equal(pool.upsertSlot({ ...slot, ...invalid }).status, 400)
  }
  pool.configure({ provider: 'openai-compatible', enabled: true, endpoint: slot.baseUrl, apiKey: 'legacy-token' })
  assert.equal(pool.configure({ endpoint: 'https://other.org' }).status, 400)
  assert.equal(pool.configure({ provider: 'mock' }).status, 400)
  assert.equal(pool.configure({ provider: 'mock', clearApiKey: true }).status, 200)
  pool.upsertSlot(mock('a'))
  assert.equal(pool.upsertSlot({ ...slot, protocol: 'openai-compatible' }).status, 400)
  pool.upsertSlot({ id: 'cli', name: 'cli', protocol: 'local-cli', cliCommand: 'codex', enabled: true })
  assert.equal((await pool.testSlot({ slotId: 'cli' })).status, 400)
  pool.setRoutes({ microSlotId: 'a', macroSlotId: 'slot-legacy' })
  pool.setGlobalBudget({ globalDailyLimit: 2 })
  assert.equal((await pool.execute({ prompt: 'q', tier: 'micro' })).slotId, 'a')
  assert.equal((await pool.execute({ prompt: 'q' })).slotId, 'slot-legacy')
  assert.equal((await pool.testSlot({ slotId: 'a' })).status, 429)
  for (let n = 0; n < 17; n++) assert.equal(pool.upsertSlot(mock('b' + n)).status, 200)
  assert.equal(pool.upsertSlot(mock('overflow')).status, 400)
})

test('v2 startup checks destination, mock gate, test sequence, audit, digest and public fields', async t => {
  const { file, pool, open } = fixture(t, { mockExecute: () => 'ok' })
  pool.setGlobalBudget({ enabled: true })
  pool.upsertSlot({ ...slot, apiKey: 'private-secret' })
  pool.upsertSlot(mock('b'))
  await pool.testSlot({ slotId: 'b' })
  assert.equal(open().snapshot().storageBlocked, false)
  assert.equal(createEngineProvider({ file }).snapshot().storageBlocked, true)
  const { digest, ...data } = JSON.parse(readFileSync(file))
  for (const mutate of [
    s => { s.slots[0].endpoint = 'https://10.0.0.1/v1/chat/completions' },
    s => { s.slots[0].name = 'private-secret' },
    s => { s.slots[1].lastTest.seq = s.revision + 1 },
    s => { s.routes.defaultSlotId = 'missing' },
    s => { s.slots.push(s.slots[0]) },
    s => { s.audit[0].durationMs = -1 }
  ]) {
    const s = structuredClone(data)
    mutate(s)
    const bytes = JSON.stringify({ ...s, digest: createHash('sha256').update(JSON.stringify(s)).digest('hex') })
    writeFileSync(file, bytes)
    assert.equal(open().configure({}).status, 409, String(mutate))
    assert.equal(readFileSync(file, 'utf8'), bytes)
  }
  writeFileSync(file, JSON.stringify({ ...data, digest: digest.slice(1) }))
  assert.equal(open().snapshot().storageBlocked, true)
})

test('legacy-only environment key stays out of fingerprints, public URLs and error bodies', async t => {
  const old = process.env.SELF_OS_ENGINE_API_KEY
  process.env.SELF_OS_ENGINE_API_KEY = 'environment-value-1234'
  t.after(() => {
    if (old === undefined) delete process.env.SELF_OS_ENGINE_API_KEY
    else process.env.SELF_OS_ENGINE_API_KEY = old
  })
  const hits = []
  const { pool } = fixture(t, { fetchImpl(url, request) {
    hits.push([url, request.headers.Authorization, request.redirect])
    return Response.json(reply('https://example.org/page environment-value-1234'))
  } })
  pool.configure({ provider: 'openai-compatible', endpoint: slot.baseUrl, enabled: true })
  const view = pool.snapshot()
  assert.equal(view.envApiKeyPresent, true)
  assert.equal(view.slots[0].hasApiKey, false)
  assert.equal(view.slots[0].keyFingerprint, '')
  assert.equal((await pool.execute({ prompt: 'q' })).output, 'https://example.org/page ***')
  assert.deepEqual(hits, [['https://example.org/v1/chat/completions', 'Bearer environment-value-1234', 'error']])
  assert.equal(pool.upsertSlot({ ...slot, model: 'environment-value-1234' }).status, 400)
})

test('rejected DNS and timed-out fetch probes record enum-only failures', async t => {
  let hits = 0
  const { pool } = fixture(t, {
    lookupImpl: async host => [{ address: host === 'example.org' ? '10.0.0.2' : '8.8.8.8', family: 4 }],
    fetchImpl: () => { hits++; throw new DOMException('sensitive timeout details', 'TimeoutError') },
    testCooldownMs: 0
  })
  pool.setGlobalBudget({ enabled: true })
  pool.upsertSlot(slot)
  const blocked = await pool.testSlot({ slotId: 'a' })
  assert.equal(blocked.test.message, '连接被安全策略拒绝')
  assert.equal(hits, 0)
  pool.upsertSlot({ id: 'a', baseUrl: 'https://other.org' })
  const timeout = await pool.testSlot({ slotId: 'a' })
  assert.equal(timeout.test.message, '超时')
  assert.equal(hits, 1)
  assert.doesNotMatch(JSON.stringify(timeout), /sensitive/)
  assert.equal(timeout.snapshot.globalUsedToday, 2)
})

test('IPv6 global range uses the complete first 16 bits for literal and mixed DNS answers', async () => {
  let connections = 0
  await assert.rejects(safePostJson({
    url: 'https://example.org', body: {},
    lookupImpl: async () => [{ address: '2606:4700:4700::1111', family: 6 }, { address: '2::1', family: 6 }],
    fetchImpl: () => { connections++; return Response.json({}) }
  }))
  assert.equal(connections, 0)
  for (const address of ['2::1', '300::1', '2001:2::1', '2001:10::1', '2001:20::1', '2002::1', '3fff::1']) {
    assert.equal(isPublicIp(address), false)
    assert.throws(() => normalizeOpenAiEndpoint('https://[' + address + ']'))
  }
  assert.equal(isPublicIp('2606:4700:4700::1111'), true)
})

function cliFixture(t, output) {
  const observed = { killed: false }
  const { pool } = fixture(t, { spawnImpl(command, args, options) {
    observed.options = options
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.kill = () => { observed.killed = true }
    queueMicrotask(() => {
      child.stdout.emit('data', Buffer.from(output))
      child.emit('close', observed.killed ? 1 : 0)
    })
    return child
  } })
  pool.setGlobalBudget({ enabled: true })
  pool.upsertSlot({ id: 'cli', protocol: 'local-cli', cliCommand: 'codex', name: 'CLI', enabled: true })
  return { pool, observed }
}

test('named CLI gets a separate environment without any case variant of the engine key', async t => {
  const previous = process.env.SELF_OS_ENGINE_API_KEY
  process.env.SELF_OS_ENGINE_API_KEY = 'environment-synthetic'
  t.after(() => {
    if (previous === undefined) delete process.env.SELF_OS_ENGINE_API_KEY
    else process.env.SELF_OS_ENGINE_API_KEY = previous
  })
  const { pool, observed } = cliFixture(t, 'ok')
  assert.ok((await pool.execute({ prompt: 'q' })).ok)
  assert.ok(observed.options.env)
  assert.equal(Object.keys(observed.options.env).some(k => k.toUpperCase() === 'SELF_OS_ENGINE_API_KEY'), false)
  assert.equal(process.env.SELF_OS_ENGINE_API_KEY, 'environment-synthetic')
})

test('tool arguments reject decoded secret values, array elements and object keys', async t => {
  let args
  const { pool } = fixture(t, { fetchImpl: () => Response.json({ choices: [{ message: {
    content: null, tool_calls: [{ id: 'x', function: { name: 'lookup', arguments: JSON.stringify(args) } }]
  } }] }) })
  pool.setGlobalBudget({ enabled: true })
  for (const secret of ['fake"key-123', 'fake\\key-123']) {
    pool.upsertSlot({ ...slot, apiKey: secret })
    for (args of [{ nested: [{ value: secret }] }, [[secret]], { nested: { [secret]: true } }]) {
      const result = await pool.chatCompletion({ messages })
      assert.equal(result.status, 502)
      assert.doesNotMatch(JSON.stringify(result), /fake|key-123/)
    }
  }
})

test('CLI truncation discards the unfinished secret even after large replacements', async t => {
  const { pool, observed } = cliFixture(t, 'ABCDEFGHIJ'.repeat(500) + 'a'.repeat(62576) + 'synthetic-key-long')
  pool.upsertSlot({ ...mock('a'), apiKey: 'ABCDEFGHIJ' })
  pool.upsertSlot({ ...mock('b'), apiKey: 'synthetic-key-long' })
  const result = await pool.execute({ prompt: 'q' })
  assert.ok(observed.killed && result.ok)
  assert.ok(Buffer.byteLength(result.output) <= 65536)
  assert.equal(result.output.includes('syntheti'), false)
})

for (const slotId of ['cli', 'slot-legacy']) {
  test(slotId + ' truncation drops the whole overlapping secret chain', async t => {
    const raw = 'ABCDEFGHIJ'.repeat(500) + 'a'.repeat(62549) + 'synthetic-key-long-aux' + 'x'.repeat(30)
    const { pool, observed } = cliFixture(t, raw)
    if (slotId === 'slot-legacy') {
      assert.ok(pool.configure({ provider: 'local-cli', cliCommand: 'codex', enabled: true }).ok)
    }
    const secrets = ['ABCDEFGHIJ', 'synthetic-key-long', 'long-aux']
    for (const [i, apiKey] of secrets.entries()) assert.ok(pool.upsertSlot({ ...mock('m' + i), apiKey }).ok)
    const result = await pool.execute({ prompt: 'q', slotId })
    assert.ok(result.ok && observed.killed)
    assert.equal(result.slotId, slotId)
    for (const fragment of ['synthetic-key-', '-aux', ...secrets]) {
      assert.equal(result.output.includes(fragment), false, fragment)
    }
    assert.equal(result.output === '***' + 'a'.repeat(62549), true)
  })
}

test('untruncated output merges adjacent, overlapping and self-overlapping secrets', t => {
  const { pool } = fixture(t)
  for (const [i, apiKey] of ['synthetic-key-long', 'long-aux', 'ababa'].entries()) {
    assert.ok(pool.upsertSlot({ ...mock('m' + i), apiKey }).ok)
  }
  assert.equal(pool.sanitizeText('Xsynthetic-key-long-auxabababa Y abababa'), 'X*** Y ***')
})

test('agent route keys and secrets cannot collide in either order or on restore', t => {
  const { pool, open, file } = fixture(t)
  const apiKey = 'synthetic-key-long'
  const routes = { agentSlotMap: { [apiKey]: 'a' } }
  pool.upsertSlot({ ...mock('a'), apiKey })
  assert.equal(pool.setRoutes(routes).status, 400)
  pool.upsertSlot({ id: 'a', clearApiKey: true })
  assert.equal(pool.setRoutes(routes).status, 200)
  assert.equal(pool.upsertSlot({ id: 'a', apiKey }).status, 400)
  assert.equal(pool.upsertSlot({ ...mock('b'), apiKey }).status, 400)
  assert.equal(pool.configure({ apiKey }).status, 400)
  const { digest, ...data } = JSON.parse(readFileSync(file))
  data.slots[0].apiKey = apiKey
  writeFileSync(file, JSON.stringify({ ...data, digest: createHash('sha256').update(JSON.stringify(data)).digest('hex') }))
  assert.equal(open().snapshot().storageBlocked, true)
})

test('quoted and bare paths are removed from upstream echoes without damaging URLs', async t => {
  const url = 'https://api.example.com/v1/chat/completions http://example.org/srv/work'
  const echo = '"C:\\Users\\Alice Smith\\private.txt" "/srv/work/private.txt" \'/custom dir/file\' /srv/work/private.txt ' + url
  const { pool } = fixture(t, { fetchImpl: () => Response.json(reply(echo)) })
  pool.setGlobalBudget({ enabled: true })
  pool.upsertSlot(slot)
  const result = await pool.execute({ prompt: 'q' })
  for (const value of [result.output, pool.sanitizeText(echo)]) {
    assert.equal(value.match(/<path>/g)?.length, 4)
    assert.doesNotMatch(value, /Alice|Smith|private.txt|custom dir/)
    assert.ok(value.endsWith(url))
  }
})
