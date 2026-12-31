import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  SKILL_CATALOG,
  listSkills,
  getSkill,
  validateSkillInputs,
  skillIdForCapability,
  capabilityForSkill
} from '../src/skill-registry.js'
import {
  CAPABILITY_CATALOG,
  EXTENDED_CAPABILITY_CATALOG,
  listCapabilities,
  isValidCapability,
  normalizeCapabilities
} from '../src/capability-registry.js'
import { createRuntimeRegistry } from '../src/runtime-registry.js'
import { createEngineProvider } from '../src/engine-provider.js'
import { createWorldFeed } from '../src/world-feed.js'
import { createRunEngine } from '../src/run-engine.js'
import { createMemoryStore } from '../src/memory-store.js'
import { createExecutorRegistry, createTaskEngine } from '../src/task-engine.js'

function tempDir(t, prefix = 'uc02-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('skill-registry freezes catalog, maps capabilities, and strictly validates inputs', () => {
  assert.ok(Object.isFrozen(SKILL_CATALOG))
  assert.ok(Object.isFrozen(SKILL_CATALOG[0]))
  assert.equal(SKILL_CATALOG.length, 3)

  const skills = listSkills()
  assert.deepEqual(skills.map(s => s.id), [
    'skill.maze-batch',
    'skill.memory-query',
    'skill.engine-prompt'
  ])
  skills[0].name = 'mutated'
  assert.notEqual(getSkill('skill.maze-batch').name, 'mutated')

  assert.equal(getSkill('skill.unknown'), null)
  assert.equal(capabilityForSkill('skill.maze-batch'), 'task.runner:maze-batch')
  assert.equal(skillIdForCapability('task.runner:maze-batch'), 'skill.maze-batch')
  assert.equal(capabilityForSkill('skill.memory-query'), 'skill.memory-query')
  assert.equal(skillIdForCapability('skill.engine-prompt'), 'skill.engine-prompt')
  assert.equal(skillIdForCapability('memory.intake'), null)

  // maze-batch accepts empty object only
  assert.equal(validateSkillInputs(getSkill('skill.maze-batch'), {}).ok, true)
  assert.equal(validateSkillInputs(getSkill('skill.maze-batch'), { extra: 1 }).ok, false)

  // memory-query validation
  const memSkill = getSkill('skill.memory-query')
  assert.equal(validateSkillInputs(memSkill, {}).ok, false)
  assert.equal(validateSkillInputs(memSkill, { query: '   ' }).ok, false)
  assert.equal(validateSkillInputs(memSkill, { query: 'a'.repeat(121) }).ok, false)
  assert.equal(validateSkillInputs(memSkill, { query: '迷宫', includeStale: 'invalid' }).ok, false)
  assert.equal(validateSkillInputs(memSkill, { query: '迷宫', extra: true }).ok, false)
  const memOk = validateSkillInputs(memSkill, { query: ' 迷宫 ' })
  assert.equal(memOk.ok, true)
  assert.equal(memOk.values.query, '迷宫')
  assert.equal(memOk.values.includeStale, 'no')

  // engine-prompt validation
  const engSkill = getSkill('skill.engine-prompt')
  assert.equal(validateSkillInputs(engSkill, { prompt: 'hello' }).ok, true)
  assert.equal(validateSkillInputs(engSkill, { prompt: 'x'.repeat(4001) }).ok, false)
  assert.equal(validateSkillInputs(engSkill, { prompt: 'hi', contextMode: 'all' }).ok, false)
  const engOk = validateSkillInputs(engSkill, { prompt: '分析一下', contextMode: 'facts_only' })
  assert.equal(engOk.ok, true)
  assert.equal(engOk.values.contextMode, 'facts_only')
})

test('capability-registry keeps legacy 3 items by default and exposes extended skills with includeSkills', () => {
  assert.equal(CAPABILITY_CATALOG.length, 3)
  assert.equal(listCapabilities().length, 3)
  assert.equal(EXTENDED_CAPABILITY_CATALOG.length, 5)
  assert.equal(listCapabilities({ includeSkills: true }).length, 5)
  assert.equal(isValidCapability('skill.memory-query'), false)
  assert.equal(isValidCapability('skill.memory-query', { includeSkills: true }), true)
  assert.equal(normalizeCapabilities(['skill.engine-prompt']).ok, false)
  assert.equal(normalizeCapabilities(['skill.engine-prompt', 'memory.intake'], { includeSkills: true }).ok, true)
})

test('runtime-registry supports agent-core, protects core/seed from retirement, and persists emergent avatar/workshop SSOT', t => {
  const dir = tempDir(t)
  const file = join(dir, 'runtime.json')
  const reg = createRuntimeRegistry({
    file,
    includeCore: true,
    includeSkills: true,
    now: () => '2026-12-31T00:00:00.000Z'
  })

  const snap = reg.snapshot()
  assert.equal(snap.agents.length, 7)
  assert.equal(snap.capabilities.length, 5)
  const core = reg.getAgent('agent-core')
  assert.equal(core.origin, 'core')
  assert.equal(core.stationId, 'station-core-main')
  assert.equal(core.capabilities.length, 5)

  // Cannot retire core or seed
  assert.equal(reg.retireAgent({ agentId: 'agent-core' }).status, 403)
  assert.equal(reg.retireAgent({ agentId: 'agent-spark' }).status, 403)

  // Register emergent agent with dynamic stationId, avatar, and workshop SSOT
  const workshop = {
    roomId: 'room-agent-scout',
    name: '侦察工坊',
    x: 4.8,
    z: -4.2,
    yaw: 0,
    width: 3.4,
    depth: 2.8,
    wallSide: 'left',
    wall: 0xb5dfc1,
    accent: 0x339b76,
    stationId: 'station-agent-scout',
    deskId: 'desk-agent-scout'
  }
  const created = reg.registerAgent({
    id: 'agent-scout',
    name: '侦察兵',
    role: '资料检索',
    desc: '专门检索记忆库',
    stationId: 'station-agent-scout',
    parentAgentId: 'agent-core',
    capabilities: ['skill.memory-query'],
    avatar: { color: 0x388bff, accessory: 'antenna' },
    workshop
  })
  assert.equal(created.ok, true)
  assert.equal(created.agent.origin, 'emergent')
  assert.deepEqual(created.agent.avatar, { color: 0x388bff, accessory: 'antenna' })
  assert.deepEqual(created.agent.workshop, workshop)

  // Reject invalid avatar accessory & invalid workshop coordinates
  assert.equal(reg.registerAgent({
    id: 'agent-bad-avatar',
    name: '坏外观',
    role: '测试',
    capabilities: [],
    avatar: { color: 0x112233, accessory: 'wings' }
  }).status, 400)
  assert.equal(reg.registerAgent({
    id: 'agent-bad-ws',
    name: '坏工坊',
    role: '测试',
    capabilities: [],
    workshop: { ...workshop, roomId: 'room-bad', x: 999 }
  }).status, 400)

  // Reload from disk preserves core + emergent avatar/workshop SSOT
  const reloaded = createRuntimeRegistry({ file, includeCore: true, includeSkills: true })
  const scout = reloaded.getAgent('agent-scout')
  assert.equal(scout.stationId, 'station-agent-scout')
  assert.deepEqual(scout.avatar, { color: 0x388bff, accessory: 'antenna' })
  assert.deepEqual(scout.workshop, workshop)
})

test('engine-provider enforces default off, SSRF guard, key preservation/redaction, reserve-before-execute 429, and local-cli whitelist/truncation', async t => {
  const dir = tempDir(t)
  const file = join(dir, 'engine.json')
  const fixedNow = () => '2026-12-31T10:00:00.000Z'
  const engine = createEngineProvider({
    file,
    now: fixedNow,
    allowMock: false,
    fetchImpl: async () => ({
      ok: true,
      async json() { return { choices: [{ message: { content: 'ok' } }] } }
    })
  })

  // Default off -> 403
  const snap0 = engine.snapshot()
  assert.equal(snap0.enabled, false)
  assert.equal(snap0.provider, 'none')
  assert.equal(snap0.hasApiKey, false)
  assert.equal((await engine.execute({ agentId: 'agent-core', skillId: 'skill.engine-prompt', prompt: 'hi' })).status, 403)

  // mock forbidden when allowMock === false
  assert.equal(engine.configure({ provider: 'mock', enabled: true }).status, 400)

  // SSRF guard for openai-compatible
  assert.equal(engine.configure({
    provider: 'openai-compatible',
    endpoint: 'http://example.com/v1/chat/completions',
    enabled: true
  }).status, 400)
  assert.equal(engine.configure({
    provider: 'openai-compatible',
    endpoint: 'https://user:pass@api.example.com/v1/chat/completions',
    enabled: true
  }).status, 400)
  assert.equal(engine.configure({
    provider: 'openai-compatible',
    endpoint: 'http://169.254.169.254/latest/meta-data',
    enabled: true
  }).status, 400)
  assert.equal(engine.configure({
    provider: 'openai-compatible',
    endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
    apiKey: 'sk-secret-value-12345',
    enabled: true
  }).status, 200)

  // Omitting apiKey preserves it; snapshot & audit never leak plaintext key
  const upd = engine.configure({ model: 'qwen-local', dailyLimit: 2 })
  assert.equal(upd.ok, true)
  assert.equal(upd.snapshot.hasApiKey, true)
  assert.ok(!JSON.stringify(upd.snapshot).includes('sk-secret-value-12345'))
  assert.ok(!('apiKey' in upd.snapshot))

  // Concurrent reserve-before-execute prevents exceeding dailyLimit (2)
  const slowEngine = createEngineProvider({
    file: join(dir, 'engine-race.json'),
    now: fixedNow,
    allowMock: true,
    mockExecute: async ({ prompt }) => {
      await new Promise(r => setTimeout(r, 20))
      return 'reply:' + prompt
    }
  })
  assert.equal(slowEngine.configure({ enabled: true, provider: 'mock', dailyLimit: 2 }).ok, true)
  const results = await Promise.all([
    slowEngine.execute({ agentId: 'agent-core', skillId: 'skill.engine-prompt', prompt: '1' }),
    slowEngine.execute({ agentId: 'agent-core', skillId: 'skill.engine-prompt', prompt: '2' }),
    slowEngine.execute({ agentId: 'agent-core', skillId: 'skill.engine-prompt', prompt: '3' })
  ])
  const statuses = results.map(r => r.status).sort()
  assert.deepEqual(statuses, [200, 200, 429])
  assert.equal(slowEngine.snapshot().usedToday, 2)

  // clearApiKey removes stored key
  const cleared = engine.configure({ clearApiKey: true })
  assert.equal(cleared.ok, true)
  assert.equal(cleared.snapshot.hasApiKey, false)

  // local-cli whitelist and 64 KiB output truncation with kill()
  let killed = false
  let spawnedOpts = null
  const cliEngine = createEngineProvider({
    file: join(dir, 'engine-cli.json'),
    now: fixedNow,
    spawnImpl(cmd, args, opts) {
      spawnedOpts = { cmd, args, opts }
      const child = new EventEmitter()
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.stdin = {
        written: '',
        write(data) { this.written += data },
        end() {
          queueMicrotask(() => {
            child.stdout.emit('data', Buffer.alloc(70000, 'A'))
            child.emit('close', 0)
          })
        }
      }
      child.kill = () => { killed = true }
      return child
    }
  })
  assert.equal(cliEngine.configure({ enabled: true, provider: 'local-cli', cliCommand: 'rm' }).status, 400)
  assert.equal(cliEngine.configure({ enabled: true, provider: 'local-cli', cliCommand: 'ollama', model: 'llama3' }).ok, true)
  const cliRes = await cliEngine.execute({ agentId: 'agent-core', skillId: 'skill.engine-prompt', prompt: 'hello' })
  assert.equal(cliRes.ok, true)
  assert.equal(spawnedOpts.opts.shell, false)
  assert.equal(killed, true)
  assert.ok(Buffer.byteLength(cliRes.output, 'utf8') <= 65536)

  // Corrupted file isolates storageBlocked
  const badFile = join(dir, 'engine-bad.json')
  writeFileSync(badFile, '{not-json')
  const badEngine = createEngineProvider({ file: badFile, now: fixedNow })
  assert.equal(badEngine.snapshot().storageBlocked, true)
  assert.ok(!badEngine.snapshot().error.includes(dir))
  assert.equal((await badEngine.execute({ agentId: 'agent-core', skillId: 'skill.engine-prompt', prompt: 'hi' })).status, 409)
  assert.equal(readFileSync(badFile, 'utf8'), '{not-json')
})

test('run-engine executes skill.memory-query, skill.engine-prompt with facts_only filtering, and world-feed isolates storageBlocked', async t => {
  const dir = tempDir(t)
  const now = () => '2026-12-31T12:00:00.000Z'
  const registry = createRuntimeRegistry({
    file: join(dir, 'runtime.json'),
    includeCore: true,
    includeSkills: true,
    now
  })
  const memoryStore = createMemoryStore({ file: join(dir, 'memory.json'), now })
  const feed = createWorldFeed({ file: join(dir, 'feed.json'), now })
  const executors = createExecutorRegistry()
  const taskEngine = createTaskEngine({ directory: dir, port: 5999, registry, executors })
  t.after(() => taskEngine.close())

  let lastPrompt = ''
  let lastSystem = ''
  const engineProvider = createEngineProvider({
    file: join(dir, 'engine.json'),
    now,
    allowMock: true,
    mockExecute: async ({ prompt, systemPrompt }) => {
      lastPrompt = prompt
      lastSystem = systemPrompt
      return '模拟分析结论'
    }
  })
  const runEngine = createRunEngine({
    file: join(dir, 'runs.json'),
    registry,
    taskEngine,
    memoryStore,
    engineProvider,
    feed,
    now
  })

  // Seed memory: active, stale, revoked
  const activeEv = memoryStore.ingest({
    sourceId: 'source-share', kind: 'text', title: '迷宫奖励曲线', content: '探索率 0.2 时迷宫奖励最稳定'
  }).event
  const staleEv = memoryStore.ingest({
    sourceId: 'source-share', kind: 'text', title: '旧迷宫实验记录', content: '迷宫旧参数已被废弃'
  }).event
  memoryStore.setEventStatus({ eventId: staleEv.id, status: 'stale' })
  memoryStore.ingest({
    sourceId: 'source-file', kind: 'file', title: '私密迷宫文件', content: '不应被泄露的迷宫内容'
  })
  memoryStore.setSourceAuth({ sourceId: 'source-file', authorized: false, policy: 'delete_all' })

  // Unprivileged agent -> 403
  const denied = await runEngine.submitRun({
    agentId: 'agent-whale',
    skillId: 'skill.memory-query',
    inputs: { query: '迷宫' }
  })
  assert.equal(denied.status, 403)

  // Unknown skill -> 404
  assert.equal((await runEngine.submitRun({
    agentId: 'agent-core',
    skillId: 'skill.missing',
    inputs: {}
  })).status, 404)

  // memory-query excludes stale & revoked deleted
  const q1 = await runEngine.submitRun({
    agentId: 'agent-core',
    skillId: 'skill.memory-query',
    inputs: { query: '迷宫' }
  })
  assert.equal(q1.ok, true)
  assert.equal(q1.run.outputKind, 'markdown')
  assert.match(q1.run.output, /迷宫奖励曲线/)
  assert.ok(!q1.run.output.includes('旧迷宫实验记录'))
  assert.ok(!q1.run.output.includes('私密迷宫文件'))

  // includeStale: 'yes' includes stale but never revoked delete_all
  const q2 = await runEngine.submitRun({
    agentId: 'agent-core',
    skillId: 'skill.memory-query',
    inputs: { query: '迷宫', includeStale: 'yes' }
  })
  assert.equal(q2.ok, true)
  assert.match(q2.run.output, /旧迷宫实验记录/)
  assert.ok(!q2.run.output.includes('私密迷宫文件'))

  // skill.engine-prompt default disabled -> 403
  const engDenied = await runEngine.submitRun({
    agentId: 'agent-core',
    skillId: 'skill.engine-prompt',
    inputs: { prompt: '总结一下', contextMode: 'facts_only' }
  })
  assert.equal(engDenied.ok, false)
  assert.equal(engDenied.status, 403)

  // Enable mock engine and test facts_only context (only active non-revoked titles)
  assert.equal(engineProvider.configure({ enabled: true, provider: 'mock', dailyLimit: 5 }).ok, true)
  const engOk = await runEngine.submitRun({
    agentId: 'agent-core',
    skillId: 'skill.engine-prompt',
    inputs: { prompt: '请给出下一步建议', contextMode: 'facts_only' }
  })
  assert.equal(engOk.ok, true)
  assert.equal(engOk.run.output, '模拟分析结论')
  assert.equal(lastPrompt, '请给出下一步建议')
  assert.match(lastSystem, /迷宫奖励曲线/)
  assert.ok(!lastSystem.includes('旧迷宫实验记录'))
  assert.ok(!lastSystem.includes('私密迷宫文件'))
  assert.ok(activeEv.id)

  // Feed records events newest first
  const feedSnap = feed.snapshot()
  assert.ok(feedSnap.items.length >= 3)
  assert.equal(feedSnap.storageBlocked, false)

  // Corrupted feed isolates storageBlocked
  const badFeedFile = join(dir, 'feed-bad.json')
  mkdirSync(badFeedFile)
  const badFeed = createWorldFeed({ file: badFeedFile, now })
  const appendRes = badFeed.append({ type: 'run', agentId: 'agent-core', title: 'test', detail: '', tone: 'info' })
  assert.equal(appendRes.ok, false)
  assert.equal(badFeed.snapshot().storageBlocked, true)
  assert.ok(!badFeed.snapshot().error.includes(dir))
})
