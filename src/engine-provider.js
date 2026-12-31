import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const VERSION = 1
const MAX_OUTPUT_BYTES = 65536
const MAX_AUDIT = 100
const ALLOWED_PROVIDERS = new Set(['none', 'local-cli', 'openai-compatible', 'mock'])
const ALLOWED_CLI_COMMANDS = new Set(['codex', 'claude', 'gemini', 'ollama'])
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
const CONFIG_KEYS = new Set([
  'enabled', 'provider', 'model', 'endpoint', 'cliCommand',
  'apiKey', 'clearApiKey', 'dailyLimit', 'timeoutMs'
])

function checksum(state) {
  return createHash('sha256').update(JSON.stringify(state)).digest('hex')
}

function hasOnlyKeys(obj, allowed) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return false
  }
  return true
}

function localDate(iso) {
  const d = iso ? new Date(iso) : new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function sanitizeText(text, secret) {
  let out = String(text ?? '')
  if (secret) out = out.split(secret).join('***')
  out = out.replace(/[A-Za-z]:\\[^\s"'`]+/g, '<path>')
  out = out.replace(/\/(?:Users|home|tmp|var|etc)\/[^\s"'`]+/g, '<path>')
  return out.slice(0, 300)
}

function validateEndpoint(endpoint) {
  if (typeof endpoint !== 'string') return { ok: false, error: '接口地址必须是文本。' }
  const trimmed = endpoint.trim()
  if (!trimmed) return { ok: true, value: '' }
  if (trimmed.length > 512) return { ok: false, error: '接口地址过长。' }
  let url
  try {
    url = new URL(trimmed)
  } catch {
    return { ok: false, error: '接口地址格式无效。' }
  }
  if (url.username || url.password) {
    return { ok: false, error: '接口地址禁止内嵌账号密码凭据。' }
  }
  if (url.protocol === 'https:') {
    return { ok: true, value: url.href }
  }
  if (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) {
    return { ok: true, value: url.href }
  }
  return { ok: false, error: '仅允许 https:// 或本机环回地址（127.0.0.1 / localhost / ::1）的 http:// 接口。' }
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

function createInitialState(now) {
  return {
    version: VERSION,
    revision: 0,
    enabled: false,
    provider: 'none',
    model: '',
    endpoint: '',
    cliCommand: '',
    apiKey: '',
    dailyLimit: 20,
    usedToday: 0,
    usageDate: localDate(now()),
    timezone: 'local',
    timeoutMs: 30000,
    audit: []
  }
}

function restore(file, now) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return createInitialState(now)
    throw error
  }
  const parsed = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Error('Invalid engine state')
  }
  const { digest, ...state } = parsed
  if (
    state.version !== VERSION ||
    digest !== checksum(state) ||
    !Number.isSafeInteger(state.revision) || state.revision < 0 ||
    typeof state.enabled !== 'boolean' ||
    !ALLOWED_PROVIDERS.has(state.provider) ||
    typeof state.model !== 'string' ||
    typeof state.endpoint !== 'string' ||
    typeof state.cliCommand !== 'string' ||
    typeof state.apiKey !== 'string' ||
    !Number.isInteger(state.dailyLimit) || state.dailyLimit < 1 || state.dailyLimit > 500 ||
    !Number.isInteger(state.usedToday) || state.usedToday < 0 ||
    typeof state.usageDate !== 'string' ||
    !Number.isInteger(state.timeoutMs) || state.timeoutMs < 1000 || state.timeoutMs > 120000 ||
    !Array.isArray(state.audit)
  ) {
    throw Error('Invalid engine state')
  }
  return state
}

export function createEngineProvider({
  file,
  now = () => new Date().toISOString(),
  allowMock = false,
  mockExecute,
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn
}) {
  let state
  let storageError = null

  try {
    state = restore(file, now)
  } catch {
    state = createInitialState(now)
    storageError = '引擎配置读取或校验失败，已回退为默认关闭并保护原文件。'
  }

  function effectiveApiKey() {
    return state.apiKey || process.env.SELF_OS_ENGINE_API_KEY || ''
  }

  function syncUsageDate() {
    const today = localDate(now())
    if (state.usageDate !== today) {
      return { ...state, usageDate: today, usedToday: 0 }
    }
    return state
  }

  function snapshot() {
    const view = syncUsageDate()
    return {
      version: VERSION,
      revision: view.revision,
      storageBlocked: storageError !== null,
      error: storageError,
      enabled: view.enabled,
      provider: view.provider,
      model: view.model,
      endpoint: view.endpoint,
      cliCommand: view.cliCommand,
      hasApiKey: Boolean(effectiveApiKey()),
      dailyLimit: view.dailyLimit,
      usedToday: view.usedToday,
      usageDate: view.usageDate,
      timezone: 'local',
      timeoutMs: view.timeoutMs,
      audit: structuredClone(view.audit)
    }
  }

  function commit(next) {
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file + '.tmp', JSON.stringify({ ...next, digest: checksum(next) }), { flush: true })
      renameSync(file + '.tmp', file)
      state = next
      return { ok: true }
    } catch {
      storageError = '引擎配置写入失败，已停止写入。请检查存储后重启服务。'
      return { ok: false, status: 500, error: storageError, snapshot: snapshot() }
    }
  }

  function pushAudit(entry) {
    if (storageError) return
    const nextAudit = [entry, ...state.audit].slice(0, MAX_AUDIT)
    commit({ ...state, revision: state.revision + 1, audit: nextAudit })
  }

  function configure(input) {
    if (storageError) return { ok: false, status: 409, error: storageError }
    if (!hasOnlyKeys(input, CONFIG_KEYS)) {
      return { ok: false, status: 400, error: '包含未允许的引擎配置字段。' }
    }
    const base = syncUsageDate()
    let { enabled, provider, model, endpoint, cliCommand, apiKey, dailyLimit, timeoutMs } = base

    if (input.enabled !== undefined) {
      if (typeof input.enabled !== 'boolean') {
        return { ok: false, status: 400, error: 'enabled 必须是布尔值。' }
      }
      enabled = input.enabled
    }
    if (input.provider !== undefined) {
      if (typeof input.provider !== 'string' || !ALLOWED_PROVIDERS.has(input.provider)) {
        return { ok: false, status: 400, error: '不支持的引擎模式。' }
      }
      if (input.provider === 'mock' && !allowMock) {
        return { ok: false, status: 400, error: '当前运行模式不允许启用 mock 引擎。' }
      }
      provider = input.provider
    }
    if (input.model !== undefined) {
      if (typeof input.model !== 'string' || input.model.trim().length > 120) {
        return { ok: false, status: 400, error: '模型名称无效或过长。' }
      }
      model = input.model.trim()
    }
    if (input.endpoint !== undefined) {
      const checked = validateEndpoint(input.endpoint)
      if (!checked.ok) return { ok: false, status: 400, error: checked.error }
      endpoint = checked.value
    }
    if (input.cliCommand !== undefined) {
      if (typeof input.cliCommand !== 'string') {
        return { ok: false, status: 400, error: 'CLI 命令必须是文本。' }
      }
      const trimmed = input.cliCommand.trim()
      if (trimmed && !ALLOWED_CLI_COMMANDS.has(trimmed)) {
        return { ok: false, status: 400, error: 'CLI 命令仅允许白名单：codex、claude、gemini、ollama。' }
      }
      cliCommand = trimmed
    }
    if (input.clearApiKey === true) {
      apiKey = ''
    } else if (input.apiKey !== undefined) {
      if (typeof input.apiKey !== 'string' || input.apiKey.length > 512) {
        return { ok: false, status: 400, error: '密钥格式无效或过长。' }
      }
      apiKey = input.apiKey.trim()
    }
    if (input.dailyLimit !== undefined) {
      if (!Number.isInteger(input.dailyLimit) || input.dailyLimit < 1 || input.dailyLimit > 500) {
        return { ok: false, status: 400, error: '每日预算上限须在 1 到 500 之间。' }
      }
      dailyLimit = input.dailyLimit
    }
    if (input.timeoutMs !== undefined) {
      if (!Number.isInteger(input.timeoutMs) || input.timeoutMs < 1000 || input.timeoutMs > 120000) {
        return { ok: false, status: 400, error: '超时时间须在 1000 到 120000 毫秒之间。' }
      }
      timeoutMs = input.timeoutMs
    }

    if (enabled && provider === 'openai-compatible') {
      const ep = validateEndpoint(endpoint)
      if (!ep.ok || !ep.value) {
        return { ok: false, status: 400, error: ep.ok ? '启用 openai-compatible 模式必须填写合法接口地址。' : ep.error }
      }
    }
    if (enabled && provider === 'local-cli' && !ALLOWED_CLI_COMMANDS.has(cliCommand)) {
      return { ok: false, status: 400, error: '启用 local-cli 模式必须选择白名单命令。' }
    }

    const saved = commit({
      ...base,
      revision: base.revision + 1,
      enabled,
      provider,
      model,
      endpoint,
      cliCommand,
      apiKey,
      dailyLimit,
      timeoutMs
    })
    if (!saved.ok) return saved
    return { ok: true, status: 200, snapshot: snapshot() }
  }

  function runCli({ cliCommand, model, prompt, systemPrompt, timeoutMs }) {
    return new Promise((resolve, reject) => {
      const args = cliArgsFor(cliCommand, model)
      const child = spawnImpl(cliCommand, args, { shell: false })
      const stdoutChunks = []
      const stderrChunks = []
      let stdoutBytes = 0
      let stderrBytes = 0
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
        const remaining = MAX_OUTPUT_BYTES - stdoutBytes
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

      child.stderr?.on('data', chunk => {
        if (stderrBytes >= 4096) return
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
        stderrChunks.push(buf.subarray(0, 4096 - stderrBytes))
        stderrBytes += Math.min(buf.length, 4096 - stderrBytes)
      })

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
        resolve(Buffer.concat(stdoutChunks).toString('utf8'))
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

  async function execute({ agentId, skillId, prompt, systemPrompt = '' }) {
    if (storageError) return { ok: false, status: 409, error: storageError }
    const current = syncUsageDate()
    if (!current.enabled || current.provider === 'none') {
      return { ok: false, status: 403, error: '本地推理引擎当前处于关闭状态，请在「中枢 → 授权与引擎」中启用。' }
    }
    if (current.provider === 'mock' && !allowMock) {
      return { ok: false, status: 403, error: '当前运行模式不允许使用 mock 引擎。' }
    }
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return { ok: false, status: 400, error: '推理任务说明不能为空。' }
    }
    if (current.usedToday >= current.dailyLimit) {
      return { ok: false, status: 429, error: `已达到今日推理预算上限（${current.dailyLimit} 次），按本机自然日重置。` }
    }

    // Reserve-before-execute: atomically reserve budget synchronously before any async call
    const reserved = commit({
      ...current,
      revision: current.revision + 1,
      usedToday: current.usedToday + 1
    })
    if (!reserved.ok) return reserved

    const startedAt = Date.now()
    const secret = effectiveApiKey()
    const provider = current.provider
    const model = current.model
    const endpoint = current.endpoint
    const cliCommand = current.cliCommand
    const timeoutMs = current.timeoutMs

    try {
      let output = ''
      if (provider === 'mock') {
        if (typeof mockExecute !== 'function') {
          throw new Error('Mock 引擎未配置执行器。')
        }
        output = String(await mockExecute({ agentId, skillId, prompt, systemPrompt, model }))
      } else if (provider === 'openai-compatible') {
        const messages = []
        if (systemPrompt) messages.push({ role: 'system', content: systemPrompt })
        messages.push({ role: 'user', content: prompt })
        const headers = { 'Content-Type': 'application/json' }
        if (secret) headers.Authorization = `Bearer ${secret}`
        const res = await fetchImpl(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
          headers,
          body: JSON.stringify({ model: model || 'default', messages })
        })
        if (!res || !res.ok) {
          throw new Error(`推理接口返回异常状态（${res?.status ?? 'unknown'}）。`)
        }
        const data = await res.json()
        const content = data?.choices?.[0]?.message?.content
        if (typeof content !== 'string') {
          throw new Error('推理接口响应缺少有效的 choices[0].message.content。')
        }
        output = content
      } else if (provider === 'local-cli') {
        output = await runCli({ cliCommand, model, prompt, systemPrompt, timeoutMs })
      }

      if (Buffer.byteLength(output, 'utf8') > MAX_OUTPUT_BYTES) {
        output = Buffer.from(output, 'utf8').subarray(0, MAX_OUTPUT_BYTES).toString('utf8')
      }

      const durationMs = Date.now() - startedAt
      pushAudit({
        id: randomUUID(),
        at: now(),
        agentId: String(agentId ?? ''),
        skillId: String(skillId ?? ''),
        provider,
        model: model || cliCommand || provider,
        ok: true,
        durationMs,
        promptChars: prompt.length,
        outputChars: output.length
      })
      return { ok: true, status: 200, provider, model: model || cliCommand || provider, output, durationMs }
    } catch (error) {
      const durationMs = Date.now() - startedAt
      const safeError = sanitizeText(error?.message || '推理执行失败。', secret)
      pushAudit({
        id: randomUUID(),
        at: now(),
        agentId: String(agentId ?? ''),
        skillId: String(skillId ?? ''),
        provider,
        model: model || cliCommand || provider,
        ok: false,
        durationMs,
        promptChars: prompt.length,
        outputChars: 0,
        error: safeError
      })
      return { ok: false, status: 502, error: safeError, provider, durationMs }
    }
  }

  return {
    snapshot,
    configure,
    execute
  }
}
