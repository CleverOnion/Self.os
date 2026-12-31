import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { normalizeOpenAiEndpoint, validateCompleteEndpoint, safePostJson } from './safe-http.js'

const LEGACY = 'slot-legacy'
const OPENAI = 'openai-compatible'
const MAX_OUTPUT_BYTES = 65536
const ALLOWED_CLI_COMMANDS = new Set(['codex', 'claude', 'gemini', 'ollama'])
const SLOT_FIELDS = ['name', 'protocol', 'model', 'baseUrl', 'endpoint', 'cliCommand', 'enabled', 'dailyLimit', 'timeoutMs', 'apiKey', 'clearApiKey']
const CONFIG_KEYS = ['enabled', 'provider', 'model', 'endpoint', 'cliCommand', 'apiKey', 'clearApiKey', 'dailyLimit', 'timeoutMs']
const ROUTES = ['defaultSlotId', 'microSlotId', 'macroSlotId']
const TEST_MESSAGES = ['连通成功', '鉴权失败（401）', '接口不存在（404）', '超时', '连接被安全策略拒绝', '上游返回异常']
const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,31}$/.test(id)
const integer = (n, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= min && n <= max
const plain = obj => !!obj && typeof obj === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(obj))
const only = (obj, keys) => plain(obj) && Object.keys(obj).every(k => keys.includes(k))
const text = (s, max) => typeof s === 'string' && s.length <= max && !/[\x00-\x1f\x7f]/.test(s)
const timestamp = s => typeof s === 'string' && /^\d{4}-\d\d-\d\dT/.test(s) && Number.isFinite(Date.parse(s))
const fail = (status = 400, error = '引擎配置或请求参数无效。') => ({ ok: false, status, error })
const envKey = () => process.env.SELF_OS_ENGINE_API_KEY || ''
const find = (state, id) => state.slots.find(slot => slot.id === id)
const legacy = state => find(state, LEGACY) || state.legacyDraft
const dictionary = source => Object.assign(Object.create(null), source)

function check(condition) {
  if (!condition) throw Error('无效的引擎数据')
}

function checksum(state) {
  return createHash('sha256').update(JSON.stringify(state)).digest('hex')
}

function localDate(iso) {
  const d = iso ? new Date(iso) : new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function cliArgsFor(cliCommand, model) {
  if (cliCommand === 'ollama') {
    return model ? ['run', model] : ['run', 'llama3']
  }
  if (cliCommand === 'codex') {
    return model ? ['exec', '-m', model] : ['exec']
  }
  if (cliCommand === 'claude') {
    return model ? ['-p', '--model', model] : ['-p']
  }
  if (cliCommand === 'gemini') {
    return model ? ['-p', '-m', model] : ['-p']
  }
  return []
}

function secretsOf(state, extra = []) {
  return [...new Set([...extra, envKey(), state.legacyDraft?.apiKey, ...state.slots.map(s => s.apiKey)].filter(Boolean))]
    .sort((a, b) => b.length - a.length)
}

function redactSecrets(raw, secrets, truncated) {
  // Index by start position so even dense, self-overlapping matches use bounded space.
  let ends
  let maxSecretLen = 0
  for (const key of secrets) {
    if (!key) continue
    maxSecretLen = Math.max(maxSecretLen, key.length)
    for (let i = raw.indexOf(key); i !== -1; i = raw.indexOf(key, i + 1)) {
      ends ??= new Uint32Array(raw.length)
      ends[i] = Math.max(ends[i], i + key.length)
    }
  }
  let cut = truncated && maxSecretLen > 1 ? Math.max(0, raw.length - maxSecretLen + 1) : raw.length
  if (!ends) return raw.slice(0, cut)

  const merged = []
  for (let start = 0; start < ends.length; start++) {
    if (!ends[start]) continue
    const last = merged.at(-1)
    if (last && start <= last.end) last.end = Math.max(last.end, ends[start])
    else merged.push({ start, end: ends[start] })
  }
  // Never release a prefix of a chain touching the unresolved tail.
  while (merged.length && merged.at(-1).end > cut) {
    cut = Math.min(cut, merged.pop().start)
  }
  let cursor = 0
  const parts = []
  for (const { start, end } of merged) {
    parts.push(raw.slice(cursor, start), '***')
    cursor = end
  }
  parts.push(raw.slice(cursor, cut))
  return parts.join('')
}

function scrub(value, secrets, truncated = false) {
  const result = redactSecrets(String(value ?? ''), secrets, truncated)
  return result
    .replace(/(["'])(?:[a-z]:[\\/]|\\\\|\/)(?:(?!\1)[^\r\n])*\1/gi, '$1<path>$1')
    .replace(/https?:\/\/[^\s"'<>]+|(?:\b[a-z]:[\\/]|\\\\|\/(?:Users|home|tmp|var|etc|srv|opt|root|private|mnt|usr)\/)[^\s"'<>]+/gi,
      match => /^https?:/i.test(match) ? match : '<path>')
}

function truncate(value, max = MAX_OUTPUT_BYTES) {
  const bytes = Buffer.from(value)
  if (bytes.length <= max) return value
  while ((bytes[max] & 0xc0) === 0x80) max--
  return bytes.subarray(0, max).toString()
}

function cleanAudit(entry, secrets) {
  const copy = { ...entry }
  for (const key of ['agentId', 'skillId', 'model', 'slotName', 'error']) {
    if (key in entry) copy[key] = truncate(scrub(entry[key], secrets), 300)
  }
  return copy
}

function emptySlot(id, at) {
  return {
    id, instanceId: randomUUID(), configGen: 0, name: id === LEGACY ? '兼容引擎' : '',
    protocol: id === LEGACY ? 'none' : OPENAI, baseUrl: '', endpoint: '', model: '', cliCommand: '',
    apiKey: '', enabled: false, dailyLimit: 20, usedToday: 0, timeoutMs: 30000, lastTest: null,
    createdAt: at, updatedAt: at
  }
}

function initial(at) {
  return {
    version: 2, revision: 0, enabled: false, globalDailyLimit: 20, globalUsedToday: 0,
    usageDate: localDate(at), slots: [], legacyDraft: emptySlot(LEGACY, at), audit: [],
    routes: { defaultSlotId: null, microSlotId: null, macroSlotId: null, agentSlotMap: dictionary() },
    deletedSlotUsageByDate: dictionary()
  }
}

function validateRoutes(routes, slots) {
  check(only(routes, [...ROUTES, 'agentSlotMap']))
  const exists = id => slots.some(s => s.id === id)
  for (const key of ROUTES) check(routes[key] === null || exists(routes[key]))
  const map = routes.agentSlotMap
  check(plain(map) && Object.keys(map).length <= 64)
  for (const [key, id] of Object.entries(map)) {
    check(/^[a-z0-9][a-z0-9_-]{0,47}$/.test(key) && !['__proto__', 'constructor', 'prototype'].includes(key) && exists(id))
  }
}

function validateAudit(audit) {
  check(Array.isArray(audit) && audit.length <= 100)
  for (const a of audit) {
    check(only(a, ['id', 'at', 'agentId', 'skillId', 'provider', 'model', 'ok', 'durationMs',
      'promptChars', 'outputChars', 'error', 'slotId', 'slotName', 'tier', 'status']))
    check(text(a.id, 64) && a.id && timestamp(a.at) && typeof a.ok === 'boolean' &&
      [OPENAI, 'mock', 'local-cli'].includes(a.provider) &&
      ['agentId', 'skillId', 'model'].every(k => typeof a[k] === 'string' && a[k].length <= 300) &&
      [a.durationMs, a.promptChars, a.outputChars].every(n => integer(n)) &&
      (a.ok ? !('error' in a) : typeof a.error === 'string' && a.error.length <= 300))
    if ('slotId' in a || 'tier' in a || 'slotName' in a || 'status' in a) {
      check(validId(a.slotId) && text(a.slotName, 300) && ['micro', 'macro', 'test'].includes(a.tier) && integer(a.status, 100, 599))
    }
  }
}

function validateSlot(s, options, draft = false) {
  check(only(s, ['id', 'instanceId', 'configGen', 'createdAt', 'updatedAt', 'usedToday', 'lastTest',
    ...SLOT_FIELDS.filter(k => k !== 'clearApiKey')]))
  check(validId(s.id) && typeof s.instanceId === 'string' &&
    /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(s.instanceId) &&
    integer(s.configGen) && timestamp(s.createdAt) && timestamp(s.updatedAt))
  check(text(s.name, 40) && s.name.trim() && text(s.model, 120) && text(s.apiKey, 512) &&
    typeof s.enabled === 'boolean' && integer(s.dailyLimit, 1, 500) && integer(s.usedToday) &&
    integer(s.timeoutMs, 1000, 120000) && text(s.baseUrl, 512) && text(s.endpoint, 512))
  check(draft ? s.id === LEGACY && s.protocol === 'none' && !s.enabled :
    [OPENAI, 'local-cli'].includes(s.protocol) || (options.allowMock && s.protocol === 'mock'))
  check(s.cliCommand === '' || (ALLOWED_CLI_COMMANDS.has(s.cliCommand) && (s.id === LEGACY || s.protocol === 'local-cli')))
  if (s.protocol === 'local-cli' && s.enabled) check(s.cliCommand)
  if (s.endpoint) {
    check(validateCompleteEndpoint(s.endpoint, options) === s.endpoint)
    if (s.id !== LEGACY || s.baseUrl !== s.endpoint) check(normalizeOpenAiEndpoint(s.baseUrl, options) === s.endpoint)
  } else check(!s.baseUrl)
  if (s.protocol === OPENAI && s.enabled) check(s.endpoint && (s.model.trim() || s.id === LEGACY))
  const test = s.lastTest
  if (test !== null) {
    check(only(test, ['seq', 'at', 'ok', 'status', 'latencyMs', 'message']) &&
      integer(test.seq, 1) && timestamp(test.at) && typeof test.ok === 'boolean' && integer(test.status, 100, 599) &&
      integer(test.latencyMs) && TEST_MESSAGES.includes(test.message) && test.ok === (test.message === TEST_MESSAGES[0]))
  }
}

function validateState(s, options, previousSecrets = []) {
  check(only(s, ['version', 'revision', 'enabled', 'globalDailyLimit', 'globalUsedToday', 'usageDate',
    'slots', 'legacyDraft', 'audit', 'routes', 'deletedSlotUsageByDate']) && s.version === 2 && integer(s.revision) &&
    typeof s.enabled === 'boolean' && integer(s.globalDailyLimit, 1, 500) && integer(s.globalUsedToday) &&
    typeof s.usageDate === 'string' && /^\d{4}-\d\d-\d\d$/.test(s.usageDate) &&
    new Date(s.usageDate).toISOString().startsWith(s.usageDate))
  check(Array.isArray(s.slots) && s.slots.length <= 20 && new Set(s.slots.map(slot => slot.id)).size === s.slots.length)
  for (const slot of s.slots) validateSlot(slot, options)
  if (find(s, LEGACY)) check(s.legacyDraft === null)
  else validateSlot(s.legacyDraft, options, true)
  const secrets = secretsOf(s, previousSecrets).filter(k => k.length >= 6)
  for (const slot of [...s.slots, s.legacyDraft].filter(Boolean)) {
    if (slot.lastTest) check(slot.lastTest.seq <= s.revision)
    for (const value of [slot.id, slot.name, slot.model, slot.baseUrl, slot.endpoint]) {
      check(!secrets.some(key => value.includes(key)))
    }
  }
  validateRoutes(s.routes, s.slots)
  for (const agent of Object.keys(s.routes.agentSlotMap)) check(!secrets.some(key => agent.includes(key)))
  validateAudit(s.audit)
  check(plain(s.deletedSlotUsageByDate))
  for (const [id, used] of Object.entries(s.deletedSlotUsageByDate)) check(validId(id) && integer(used) && !find(s, id))
  s.routes.agentSlotMap = dictionary(s.routes.agentSlotMap)
  s.deletedSlotUsageByDate = dictionary(s.deletedSlotUsageByDate)
}

function migrate(v1, at) {
  check(only(v1, ['version', 'revision', 'usageDate', 'timezone', 'usedToday', 'audit',
    ...CONFIG_KEYS.filter(k => k !== 'clearApiKey')]) && v1.timezone === 'local' && typeof v1.enabled === 'boolean')
  const s = initial(at)
  Object.assign(s, {
    revision: v1.revision, enabled: v1.enabled && v1.provider !== 'none', usageDate: v1.usageDate,
    globalDailyLimit: v1.dailyLimit, globalUsedToday: v1.usedToday, audit: v1.audit
  })
  const slot = s.legacyDraft
  for (const key of ['apiKey', 'model', 'endpoint', 'cliCommand', 'dailyLimit', 'usedToday', 'timeoutMs']) slot[key] = v1[key]
  Object.assign(slot, { baseUrl: v1.endpoint, protocol: v1.provider, enabled: s.enabled })
  if (slot.protocol !== 'none') {
    s.slots.push(slot)
    s.legacyDraft = null
    s.routes.defaultSlotId = LEGACY
  }
  return s
}

function restore(file, options) {
  let raw
  try { raw = readFileSync(file, 'utf8') }
  catch (error) {
    if (error.code === 'ENOENT') return initial(options.now())
    throw error
  }
  const { digest, ...stored } = JSON.parse(raw)
  check(digest === checksum(stored) && [1, 2].includes(stored.version))
  const state = stored.version === 1 ? migrate(stored, options.now()) : stored
  validateState(state, options)
  return state
}

function projectSlot({ apiKey, instanceId, configGen, ...slot }) {
  return {
    ...slot, hasApiKey: !!apiKey, lastTest: slot.lastTest && { ...slot.lastTest },
    keyFingerprint: apiKey.length >= 8 ? '...' + apiKey.slice(-4) : apiKey ? '***' : ''
  }
}

function clearRoutes(routes, id) {
  for (const key of ROUTES) if (routes[key] === id) routes[key] = null
  for (const [key, value] of Object.entries(routes.agentSlotMap)) if (value === id) delete routes.agentSlotMap[key]
}

function selectSlot(state, { slotId, agentId, tier }) {
  const enabled = id => state.slots.find(s => s.id === id && s.enabled)
  if (slotId !== undefined) return enabled(slotId)
  const routes = state.routes
  return enabled(routes.agentSlotMap[agentId]) || enabled(routes[tier + 'SlotId']) ||
    enabled(routes.defaultSlotId) || state.slots.find(s => s.enabled)
}

function checkArguments(raw, secrets) {
  const pending = [raw, JSON.parse(raw)]
  while (pending.length) {
    const value = pending.pop()
    if (typeof value === 'string') check(!secrets.some(key => value.includes(key)))
    else if (value && typeof value === 'object') {
      if (Array.isArray(value)) pending.push(...value)
      else for (const [key, item] of Object.entries(value)) pending.push(key, item)
    }
  }
}

function parseChat(data, secrets) {
  const message = data?.choices?.[0]?.message
  check(plain(message))
  const calls = message.tool_calls === undefined ? [] : message.tool_calls
  check(Array.isArray(calls) && calls.length <= 16)
  const tool_calls = calls.map(call => {
    const { id, function: fn } = call
    check(typeof id === 'string' && id.trim() && typeof fn?.name === 'string' && fn.name.trim() &&
      typeof fn.arguments === 'string' && Buffer.byteLength(fn.arguments) <= 16384)
    checkArguments(fn.arguments, secrets)
    for (const value of [id, fn.name]) check(scrub(value, secrets) === value)
    return { id, type: 'function', function: { name: fn.name, arguments: fn.arguments } }
  })
  check(typeof message.content === 'string' || (message.content === null && calls.length))
  const content = message.content === null ? null : truncate(scrub(message.content, secrets))
  const usage = {}
  for (const key of ['prompt', 'completion', 'total']) {
    const n = data.usage?.[key + '_tokens']
    if (integer(n)) usage[key + 'Tokens'] = n
  }
  return { content, tool_calls, usage }
}

export function createEngineProvider({
  file, now = () => new Date().toISOString(), allowMock = false, mockExecute, spawnImpl = spawn,
  fetchImpl, requestImpl, lookupImpl, blockedLoopbackPort, testCooldownMs = 3000
}) {
  const options = { now, allowMock, blockedLoopbackPort }
  let state
  let storageError = null
  const testing = new Set()
  const cooldown = new Map()
  const activeSecrets = new Set()
  try { state = restore(file, options) }
  catch {
    state = initial(now())
    storageError = '引擎配置读取或校验失败，已关闭并保护原文件，请检查配置。'
  }

  function syncUsageDate() {
    const today = localDate(now())
    if (state.usageDate === today) return state
    return {
      ...state, usageDate: today, globalUsedToday: 0, deletedSlotUsageByDate: dictionary(),
      slots: state.slots.map(s => ({ ...s, usedToday: 0 })),
      legacyDraft: state.legacyDraft && { ...state.legacyDraft, usedToday: 0 }
    }
  }

  function snapshot() {
    const view = syncUsageDate()
    const old = legacy(view)
    const secrets = secretsOf(view)
    const ledger = {
      globalDailyLimit: view.globalDailyLimit, globalUsedToday: view.globalUsedToday,
      usageDate: view.usageDate, timezone: 'local'
    }
    return {
      version: 2, revision: view.revision, storageBlocked: !!storageError, error: storageError,
      enabled: view.enabled && !storageError, provider: old.protocol, model: old.model,
      endpoint: old.endpoint, cliCommand: old.cliCommand, timeoutMs: old.timeoutMs,
      hasApiKey: !!(old.apiKey || envKey()), envApiKeyPresent: !!envKey(),
      dailyLimit: old.dailyLimit, usedToday: old.usedToday, ledger, ...ledger,
      routes: { ...view.routes, agentSlotMap: dictionary(view.routes.agentSlotMap) },
      slots: view.slots.map(projectSlot), audit: view.audit.map(a => cleanAudit(a, secrets))
    }
  }

  function commit(next) {
    if (storageError) return fail(409, storageError)
    next.revision = state.revision + 1
    const secrets = secretsOf(next, secretsOf(state))
    next.audit = next.audit.map(a => cleanAudit(a, secrets))
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file + '.tmp', JSON.stringify({ ...next, digest: checksum(next) }), { flush: true, mode: 0o600 })
      renameSync(file + '.tmp', file)
      state = next
      for (const set of activeSecrets) for (const secret of secrets) set.add(secret)
      return { ok: true, status: 200 }
    } catch {
      storageError = '引擎配置写入失败，已停止写入。请检查存储后重启服务。'
      return { ...fail(500, storageError), snapshot: snapshot() }
    }
  }

  function edit(input, keys, change) {
    if (storageError) return fail(409, storageError)
    if (!only(input, keys)) return fail()
    const next = structuredClone(syncUsageDate())
    next.deletedSlotUsageByDate = dictionary(next.deletedSlotUsageByDate)
    let id
    try {
      id = change(next)
      if (id?.ok === false) return id
      validateState(next, options, secretsOf(state))
    } catch { return fail() }
    const saved = commit(next)
    if (!saved.ok) return saved
    const view = snapshot()
    const slot = view.slots.find(s => s.id === id)
    return { ...saved, snapshot: view, ...(slot && { slot }) }
  }

  function saveSlot(next, id, input, compat = false) {
    check(validId(id))
    const existing = find(next, id)
    check(compat || id !== LEGACY || existing)
    const s = existing || (compat ? next.legacyDraft : emptySlot(id, now()))
    const previous = { ...s }
    if (!existing) s.usedToday = next.deletedSlotUsageByDate[id] ?? s.usedToday
    delete next.deletedSlotUsageByDate[id]
    if ('protocol' in input) {
      check(!existing || input.protocol === s.protocol)
      s.protocol = input.protocol
    }
    if ('provider' in input) s.protocol = input.provider
    check(compat || s.protocol !== 'none')
    if ('enabled' in input) check(typeof input.enabled === 'boolean')
    for (const key of ['enabled', 'dailyLimit', 'timeoutMs']) if (key in input) s[key] = input[key]
    for (const key of ['name', 'model', 'cliCommand']) if (key in input) s[key] = input[key].trim()
    if ('baseUrl' in input || 'endpoint' in input) {
      const normalize = raw => {
        if (raw === '') return ''
        if (id === LEGACY && raw === previous.endpoint) return raw
        return normalizeOpenAiEndpoint(raw, options)
      }
      const raw = 'baseUrl' in input ? input.baseUrl : input.endpoint
      s.endpoint = normalize(raw)
      if ('endpoint' in input) check(normalize(input.endpoint) === s.endpoint)
      s.baseUrl = raw.trim()
    }
    if ('clearApiKey' in input) check(typeof input.clearApiKey === 'boolean')
    if ('apiKey' in input) check(text(input.apiKey, 512))
    if (previous.apiKey && (s.protocol !== previous.protocol || s.endpoint !== previous.endpoint) &&
        !input.clearApiKey && !input.apiKey?.trim()) {
      return fail(400, '变更密钥目的地请重新填写或清除密钥。')
    }
    if (input.clearApiKey) s.apiKey = ''
    else if (input.apiKey?.trim()) s.apiKey = input.apiKey.trim()
    if (!compat && s.protocol === OPENAI && (!existing || s.enabled)) check(s.model)
    if (compat) {
      if ('enabled' in input) next.enabled = input.enabled
      if ('dailyLimit' in input && !next.slots.some(slot => slot.id !== LEGACY)) next.globalDailyLimit = s.dailyLimit
      if (s.protocol === 'none') {
        if ('provider' in input) next.enabled = false
        s.enabled = false
        next.slots = next.slots.filter(slot => slot.id !== LEGACY)
        next.legacyDraft = s
        clearRoutes(next.routes, LEGACY)
      } else {
        next.legacyDraft = null
        if (!existing && !next.routes.defaultSlotId) next.routes.defaultSlotId = LEGACY
      }
    }
    if (!existing && s.protocol !== 'none') next.slots.push(s)
    s.configGen++
    s.updatedAt = now()
    s.lastTest = null
    return id
  }

  function configure(input) {
    return edit(input, CONFIG_KEYS, next => saveSlot(next, LEGACY, input, true))
  }

  function upsertSlot(input) {
    return edit(input, ['id', ...SLOT_FIELDS], next =>
      saveSlot(next, 'id' in input ? input.id : 'slot-' + randomUUID().slice(0, 8), input))
  }

  function toggleSlot(input) {
    return edit(input, ['slotId', 'enabled'], next => {
      check(validId(input.slotId) && typeof input.enabled === 'boolean')
      if (!find(next, input.slotId)) return fail(404, '槽位不存在。')
      return saveSlot(next, input.slotId, { enabled: input.enabled })
    })
  }

  function deleteSlot(input) {
    return edit(input, ['slotId'], next => {
      const { slotId } = input
      check(validId(slotId))
      const s = find(next, slotId)
      if (!s) return fail(404, '槽位不存在。')
      next.deletedSlotUsageByDate[slotId] = s.usedToday
      next.slots = next.slots.filter(slot => slot !== s)
      if (slotId === LEGACY) next.legacyDraft = emptySlot(LEGACY, now())
      clearRoutes(next.routes, slotId)
    })
  }

  function setRoutes(input) {
    return edit(input, [...ROUTES, 'agentSlotMap'], next => {
      for (const key of ROUTES) if (key in input) next.routes[key] = input[key] === '' ? null : input[key]
      if ('agentSlotMap' in input) next.routes.agentSlotMap = input.agentSlotMap
    })
  }

  function setGlobalBudget(input) {
    return edit(input, ['enabled', 'globalDailyLimit'], next => {
      check(Object.keys(input).length)
      Object.assign(next, input)
    })
  }

  function runCli({ cliCommand, model, prompt, systemPrompt, timeoutMs }) {
    return new Promise((resolve, reject) => {
      const args = cliArgsFor(cliCommand, model)
      // Only the legacy HTTP adapter needs the engine's bearer token.
      const env = { ...process.env }
      for (const key of Object.keys(env)) if (key.toUpperCase() === 'SELF_OS_ENGINE_API_KEY') delete env[key]
      const child = spawnImpl(cliCommand, args, { shell: false, env })
      const stdoutChunks = []
      let stdoutBytes = 0
      let settled = false
      let truncated = false

      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        try { child.kill() } catch {}
        reject(new Error('本机 CLI 执行超时。'))
      }, timeoutMs)

      child.stdout?.on('data', chunk => {
        if (settled) return
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
        // Allow a complete key spanning the output boundary before redaction.
        const remaining = MAX_OUTPUT_BYTES + 2048 - stdoutBytes
        if (remaining <= 0) {
          truncated = true
          try { child.kill() } catch {}
          return
        }
        if (buf.length > remaining) {
          stdoutChunks.push(buf.subarray(0, remaining))
          stdoutBytes += remaining
          truncated = true
          try { child.kill() } catch {}
          return
        }
        stdoutChunks.push(buf)
        stdoutBytes += buf.length
      })

      child.stderr?.resume?.()

      child.stdin?.on?.('error', () => {})
      child.on('error', () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(new Error('无法启动指定的本机 CLI 命令。'))
      })

      child.on('close', code => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (code !== 0 && !truncated) {
          reject(new Error('本机 CLI 返回异常退出码。'))
          return
        }
        resolve({ content: Buffer.concat(stdoutChunks).toString('utf8'), truncated })
      })

      const fullPrompt = systemPrompt ? `${systemPrompt}\n\n${prompt}` : prompt
      try {
        child.stdin?.write(fullPrompt)
        child.stdin?.end()
      } catch {
        // Ignore broken pipe if child exits early
      }
    })
  }

  // No awaits before the durable reservation. A completion never commits this copy.
  function reserveCall(kind, input) {
    if (storageError) return fail(409, storageError)
    const current = syncUsageDate()
    const probe = kind === 'test'
    if (probe && (!only(input, ['slotId']) || !validId(input.slotId))) return fail()
    if (!plain(input) || !['macro', 'micro'].includes(input.tier ?? 'macro')) return fail()
    if (kind === 'execute' && (typeof input.prompt !== 'string' || !input.prompt.trim())) return fail()
    if (kind === 'chat') {
      const { messages, tools } = input
      if (!Array.isArray(messages) || !integer(messages.length, 1, 64) ||
          !messages.every(m => ['system', 'user', 'assistant', 'tool'].includes(m?.role)) ||
          (tools !== undefined && !Array.isArray(tools))) return fail()
    }
    const tier = probe ? 'test' : input.tier ?? 'macro'
    const s = probe ? find(current, input.slotId) : selectSlot(current, { ...input, tier })
    if (probe && !s) return fail(404, '槽位不存在。')
    if (kind !== 'execute' && s?.protocol === 'local-cli') return fail(400, '本机 CLI 不支持自动探活或对话。')
    if (probe && s.protocol === OPENAI && (!s.endpoint || !s.model.trim())) return fail()
    if (!current.enabled || !s?.enabled) return fail(403, '本机引擎或所选槽位未启用。')
    if (probe) {
      if (testing.has(s.id)) return fail(409, '此槽位正在测试。')
      if (testing.size >= 2 || Date.now() < cooldown.get(s.id)) return fail(429, '测试过于频繁。')
    }
    if (current.globalUsedToday >= current.globalDailyLimit || s.usedToday >= s.dailyLimit) {
      return fail(429, '已达到今日推理预算上限，按本机自然日重置。')
    }
    const saved = commit({
      ...current, globalUsedToday: current.globalUsedToday + 1,
      slots: current.slots.map(slot => slot === s ? { ...s, usedToday: s.usedToday + 1 } : slot)
    })
    if (!saved.ok) return saved
    if (probe) testing.add(s.id)
    const startSecrets = new Set(secretsOf(state))
    activeSecrets.add(startSecrets)
    return Object.freeze({
      ok: true, tier, kind, slot: Object.freeze({ ...s }), startSecrets,
      key: s.apiKey || (s.id === LEGACY ? envKey() : ''),
      usageDateAtStart: current.usageDate, testSeq: state.revision, started: Date.now()
    })
  }

  async function invoke({ slot, key, kind }, input) {
    const { model, protocol, endpoint, timeoutMs, cliCommand } = slot
    const prompt = kind === 'test' ? 'ping' : input.prompt
    if (protocol === 'mock') {
      const content = await mockExecute({ ...input, model, prompt })
      return { choices: [{ message: { content: String(content) } }] }
    }
    if (protocol === 'local-cli') {
      return runCli({ cliCommand, model, timeoutMs, prompt, systemPrompt: input.systemPrompt })
    }
    const body = { model: model || 'default' }
    if (kind === 'chat') {
      Object.assign(body, {
        messages: input.messages, tools: input.tools, tool_choice: input.toolChoice,
        temperature: input.temperature, max_tokens: input.maxTokens
      })
    } else {
      body.messages = [{ role: 'user', content: prompt }]
      if (input.systemPrompt) body.messages.unshift({ role: 'system', content: input.systemPrompt })
      if (kind === 'test') body.max_tokens = 16
    }
    return safePostJson({
      url: endpoint, body, headers: key ? { Authorization: 'Bearer ' + key } : {},
      timeoutMs, fetchImpl, lookupImpl, requestImpl, blockedLoopbackPort
    })
  }

  function complete(ctx, input, data, error) {
    const { slot, kind, testSeq, tier, started, startSecrets } = ctx
    const secrets = secretsOf(state, startSecrets)
    let parsed
    if (!error) {
      try {
        if (slot.protocol === 'local-cli') {
          parsed = { content: truncate(scrub(data.content, secrets, data.truncated)) }
        } else parsed = parseChat(data, secrets)
        if (kind === 'execute') check(typeof parsed.content === 'string')
      } catch { error = Error('无效的推理响应') }
    }
    const durationMs = Math.max(0, Date.now() - started)
    const ok = !error
    const timedOut = error?.name === 'TimeoutError' || ['TIMEOUT', 'ETIMEDOUT'].includes(error?.code)
    const status = ok ? 200 : integer(error.status, 300, 599) ? error.status :
      timedOut ? 504 : error.code === 'POLICY' ? 403 : 502
    const message = ok ? TEST_MESSAGES[0] : error.code === 'POLICY' ? TEST_MESSAGES[4] :
      status === 401 ? TEST_MESSAGES[1] : status === 404 ? TEST_MESSAGES[2] :
      status === 504 ? TEST_MESSAGES[3] : TEST_MESSAGES[5]
    const at = now()
    const meta = {
      provider: slot.protocol, model: scrub(slot.model || slot.cliCommand || (slot.protocol === OPENAI ? 'default' : slot.protocol), secrets),
      slotId: slot.id, slotName: scrub(slot.name, secrets), tier, durationMs
    }
    const entry = cleanAudit({
      ...meta, id: randomUUID(), at, ok, status, agentId: String(input.agentId ?? ''),
      skillId: kind === 'test' ? 'test_slot' : String(input.skillId ?? 'chat'),
      promptChars: input.prompt?.length ?? 0, outputChars: parsed?.content?.length ?? 0,
      ...(!ok && { error: message })
    }, secrets)
    const latest = syncUsageDate()
    const next = { ...latest, audit: [entry, ...latest.audit].slice(0, 100) }
    let test
    if (kind === 'test') {
      test = { seq: testSeq, at, ok, status, latencyMs: durationMs, message }
      const current = find(latest, slot.id)
      if (current?.instanceId === slot.instanceId && current.configGen === slot.configGen &&
          testSeq > (current.lastTest?.seq ?? 0)) {
        next.slots = latest.slots.map(s => s === current ? { ...s, lastTest: test } : s)
      }
    }
    const saved = commit(next)
    if (!saved.ok) return saved
    if (test) return { ...saved, test: { ...test }, snapshot: snapshot() }
    if (!ok) return { ...fail(502, message), ...meta }
    return { ...saved, ...meta, ...(kind === 'execute' ? { output: parsed.content } : parsed) }
  }

  async function call(kind, input) {
    const ctx = reserveCall(kind, input)
    if (!ctx.ok) return ctx
    try {
      let data, error
      try { data = await invoke(ctx, input) }
      catch (cause) { error = cause || Error('上游返回异常') }
      return complete(ctx, input, data, error)
    } finally {
      activeSecrets.delete(ctx.startSecrets)
      if (kind === 'test') {
        testing.delete(ctx.slot.id)
        cooldown.set(ctx.slot.id, Date.now() + testCooldownMs)
        for (const [id, until] of cooldown) if (until <= Date.now()) cooldown.delete(id)
      }
    }
  }

  return {
    snapshot, configure, upsertSlot, toggleSlot, deleteSlot, setRoutes, setGlobalBudget,
    execute: input => call('execute', input),
    testSlot: input => call('test', input),
    chatCompletion: input => call('chat', input),
    sanitizeText: value => scrub(value, secretsOf(state))
  }
}
