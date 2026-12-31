import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const VERSION = 1
const VALID_TONES = new Set(['info', 'success', 'warn', 'error'])

function checksum(state) {
  return createHash('sha256').update(JSON.stringify(state)).digest('hex')
}

function createInitialState() {
  return {
    version: VERSION,
    revision: 0,
    items: []
  }
}

function restore(file) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return createInitialState()
    throw error
  }
  const parsed = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Error('Invalid world feed')
  }
  const { digest, ...state } = parsed
  if (
    state.version !== VERSION ||
    digest !== checksum(state) ||
    !Number.isSafeInteger(state.revision) || state.revision < 0 ||
    !Array.isArray(state.items)
  ) {
    throw Error('Invalid world feed')
  }
  return state
}

export function createWorldFeed({ file, now = () => new Date().toISOString(), maxItems = 100 }) {
  let state
  let storageError = null

  try {
    state = restore(file)
  } catch {
    state = createInitialState()
    storageError = '世界动态读取或校验失败，已停止写入并保护原文件。'
  }

  function snapshot() {
    return {
      version: VERSION,
      revision: state.revision,
      storageBlocked: storageError !== null,
      error: storageError,
      items: structuredClone(state.items)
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
      storageError = '世界动态写入失败，已停止写入。请检查存储后重启服务。'
      return { ok: false, status: 500, error: storageError, snapshot: snapshot() }
    }
  }

  function append({ type = 'system', agentId = null, title, detail = '', tone = 'info' }) {
    if (storageError) return { ok: false, status: 409, error: storageError }
    const safeTitle = String(title ?? '').trim().slice(0, 120)
    if (!safeTitle) return { ok: false, status: 400, error: '动态标题不能为空。' }
    const item = {
      id: randomUUID(),
      at: now(),
      type: String(type).slice(0, 40),
      agentId: typeof agentId === 'string' && agentId ? agentId : null,
      title: safeTitle,
      detail: String(detail ?? '').trim().slice(0, 300),
      tone: VALID_TONES.has(tone) ? tone : 'info'
    }
    const items = [item, ...state.items].slice(0, maxItems)
    const saved = commit({ ...state, revision: state.revision + 1, items })
    if (!saved.ok) return saved
    return { ok: true, item: structuredClone(item), snapshot: snapshot() }
  }

  return {
    append,
    snapshot
  }
}
