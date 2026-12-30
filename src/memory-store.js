import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { deriveInferences } from './memory-inference.js'

const VERSION = 1
const MAX_CONTENT_LEN = 32768
const MAX_TITLE_LEN = 120
const MAX_URL_LEN = 2048
const MAX_NOTE_LEN = 500
const MAX_REVIEW_TEXT_LEN = 500
const MAX_BATCH_SIZE = 50
const MAX_EXTERNAL_ID_LEN = 200

const SOURCE_KINDS = {
  'source-share': new Set(['text', 'link']),
  'source-file': new Set(['file']),
  'source-inbox': new Set(['inbox'])
}
const VALID_POLICIES = new Set(['keep_history', 'purge_derived', 'delete_all'])
const VALID_EVENT_STATUS = new Set(['active', 'stale'])
const VALID_DECISIONS = new Set(['confirm', 'reject', 'edit'])

function createDefaultSources() {
  return [
    {
      sourceId: 'source-share',
      name: '主动分享',
      scope: '仅处理你手动提交的文本与 http(s) 链接元信息，用于记录灵感与研究线索',
      allowedKinds: ['text', 'link'],
      status: 'authorized',
      authorized: true,
      policy: null,
      updatedAt: null
    },
    {
      sourceId: 'source-file',
      name: '本地文件导入',
      scope: '仅读取你单次手动选择的 .md / .txt 纯文本文件内容，不扫描目录',
      allowedKinds: ['file'],
      status: 'authorized',
      authorized: true,
      policy: null,
      updatedAt: null
    },
    {
      sourceId: 'source-inbox',
      name: '想法收件箱桥接',
      scope: '仅在你点击同步时读取当前浏览器 self.os.inbox.v1 待处理条目，不改写原收件箱',
      allowedKinds: ['inbox'],
      status: 'authorized',
      authorized: true,
      policy: null,
      updatedAt: null
    }
  ]
}

function createInitialState() {
  return {
    version: VERSION,
    revision: 0,
    sources: createDefaultSources(),
    events: [],
    reviews: []
  }
}

function checksum(state) {
  return createHash('sha256').update(JSON.stringify(state)).digest('hex')
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function hasOnlyKeys(obj, allowed) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return false
  }
  return true
}

function normalizeText(value) {
  return value.replace(/\r\n?/g, '\n').trim()
}

function normalizeUrl(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, url: '' }
  if (typeof raw !== 'string') return { ok: false, error: '链接格式无效。' }
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, url: '' }
  if (trimmed.length > MAX_URL_LEN) return { ok: false, error: '链接长度超出上限。' }
  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, error: '链接必须是有效的 http 或 https 地址。' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: '仅允许 http 或 https 协议链接。' }
  }
  if (parsed.href.length > MAX_URL_LEN) return { ok: false, error: '链接长度超出上限。' }
  return { ok: true, url: parsed.href }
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
    throw Error('Invalid memory archive')
  }
  const { digest, ...state } = parsed
  const requiredSourceIds = Object.keys(SOURCE_KINDS)
  if (state.version !== VERSION ||
      typeof digest !== 'string' ||
      digest !== checksum(state) ||
      !Number.isSafeInteger(state.revision) || state.revision < 0 ||
      !Array.isArray(state.sources) ||
      !Array.isArray(state.events) ||
      !Array.isArray(state.reviews)) {
    throw Error('Invalid memory archive')
  }
  const seenSources = new Set(state.sources.map(s => s && s.sourceId))
  if (seenSources.size !== requiredSourceIds.length || !requiredSourceIds.every(id => seenSources.has(id))) {
    throw Error('Invalid memory sources')
  }
  return state
}

function computeStats(events, sources, inferences) {
  let activeEventCount = 0
  let correctedEventCount = 0
  let staleEventCount = 0
  for (const ev of events) {
    if (ev.factStatus === 'stale') staleEventCount++
    else {
      activeEventCount++
      if (ev.factStatus === 'corrected') correctedEventCount++
    }
  }
  let topicCount = 0
  let relationCount = 0
  let conflictCount = 0
  let confirmedCount = 0
  let rejectedCount = 0
  for (const inf of inferences) {
    if (inf.kind === 'topic') topicCount++
    else if (inf.kind === 'relation') relationCount++
    else if (inf.kind === 'conflict') conflictCount++
    if (inf.status === 'confirmed') confirmedCount++
    else if (inf.status === 'rejected') rejectedCount++
  }
  let authorizedSourceCount = 0
  let revokedSourceCount = 0
  for (const s of sources) {
    if (s.status === 'revoked') revokedSourceCount++
    else authorizedSourceCount++
  }
  return {
    eventCount: events.length,
    activeEventCount,
    correctedEventCount,
    staleEventCount,
    inferenceCount: inferences.length,
    topicCount,
    relationCount,
    conflictCount,
    confirmedCount,
    rejectedCount,
    authorizedSourceCount,
    revokedSourceCount
  }
}

function validateIngestEntry(input, requireSourceAndKind = true) {
  const allowed = requireSourceAndKind
    ? new Set(['sourceId', 'kind', 'title', 'content', 'url', 'externalId', 'createdAt'])
    : new Set(['externalId', 'title', 'content', 'createdAt'])
  if (!hasOnlyKeys(input, allowed)) {
    return { ok: false, error: '包含未允许的字段。' }
  }
  const sourceId = requireSourceAndKind ? input.sourceId : 'source-inbox'
  const kind = requireSourceAndKind ? input.kind : 'inbox'
  if (typeof sourceId !== 'string' || !Object.hasOwn(SOURCE_KINDS, sourceId)) {
    return { ok: false, error: '未知来源。' }
  }
  if (typeof kind !== 'string' || !SOURCE_KINDS[sourceId].has(kind)) {
    return { ok: false, error: '来源与条目类型不匹配。' }
  }
  if (typeof input.content !== 'string') {
    return { ok: false, error: '内容必须为文本。' }
  }
  const rawContent = normalizeText(input.content)
  if (!rawContent || rawContent.length > MAX_CONTENT_LEN) {
    return { ok: false, error: '内容长度须在 1 到 32768 字符之间。' }
  }

  let title
  if (input.title === undefined) {
    const firstLine = rawContent.split('\n')[0].trim()
    title = firstLine.slice(0, MAX_TITLE_LEN)
  } else {
    if (typeof input.title !== 'string') return { ok: false, error: '标题必须为文本。' }
    title = normalizeText(input.title)
    if (!title || title.length > MAX_TITLE_LEN) {
      return { ok: false, error: '标题长度须在 1 到 120 字符之间。' }
    }
  }

  const urlCheck = normalizeUrl(input.url)
  if (!urlCheck.ok) return urlCheck
  const url = urlCheck.url
  if (kind === 'link' && !url) {
    return { ok: false, error: '链接类型必须提供合法的 http 或 https 地址。' }
  }

  let externalId = null
  if (input.externalId !== undefined && input.externalId !== null) {
    if (typeof input.externalId !== 'string') return { ok: false, error: 'externalId 必须为文本。' }
    const trimmedId = input.externalId.trim()
    if (trimmedId.length > MAX_EXTERNAL_ID_LEN) return { ok: false, error: 'externalId 过长。' }
    externalId = trimmedId || null
  }
  if (sourceId === 'source-inbox' && !externalId) {
    return { ok: false, error: '收件箱条目必须提供 externalId。' }
  }

  let createdAt = null
  if (input.createdAt !== undefined && input.createdAt !== null) {
    if (typeof input.createdAt !== 'string' || Number.isNaN(Date.parse(input.createdAt))) {
      return { ok: false, error: '创建时间格式无效。' }
    }
    createdAt = new Date(input.createdAt).toISOString()
  }

  const dedupeKey = sourceId === 'source-inbox'
    ? 'source-inbox:' + externalId
    : sourceId + ':' + sha256(title + '\n' + rawContent + '\n' + url)

  return {
    ok: true,
    value: { sourceId, kind, title, rawContent, url, externalId, createdAt, dedupeKey }
  }
}

export function createMemoryStore({ file, now = () => new Date().toISOString() }) {
  let state
  let storageError = null

  try {
    state = restore(file)
  } catch {
    state = createInitialState()
    storageError = '记忆库读取或校验失败，已停止并保护原文件。'
  }

  function snapshotFrom(targetState) {
    const sources = structuredClone(targetState.sources)
    const events = structuredClone(targetState.events)
    const inferences = deriveInferences(events, sources, targetState.reviews)
    return {
      version: VERSION,
      revision: targetState.revision,
      storageBlocked: storageError !== null,
      error: storageError,
      sources,
      events,
      inferences,
      stats: computeStats(events, sources, inferences)
    }
  }

  function snapshot() {
    return snapshotFrom(state)
  }

  function blockedError() {
    return { ok: false, status: 409, error: storageError }
  }

  function findSource(targetState, sourceId) {
    return targetState.sources.find(s => s.sourceId === sourceId) || null
  }

  function commit(nextState) {
    const candidate = { ...nextState, revision: state.revision + 1 }
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file + '.tmp', JSON.stringify({ ...candidate, digest: checksum(candidate) }), { flush: true })
      renameSync(file + '.tmp', file)
      state = candidate
      return { ok: true }
    } catch {
      storageError = '记忆库写入失败，已停止写入。请检查存储后重启服务。'
      return { ok: false, status: 500, error: storageError, snapshot: snapshot() }
    }
  }

  function pruneMismatchedReviews(events, sources, reviews) {
    const inferences = deriveInferences(events, sources, reviews)
    const activeByKey = new Map(inferences.map(inf => [inf.key, inf]))
    const purgedEventIds = new Set(
      events
        .filter(ev => {
          const src = sources.find(s => s.sourceId === ev.sourceId)
          return src && src.status === 'revoked' && src.policy === 'purge_derived'
        })
        .map(ev => ev.id)
    )
    return reviews.filter(review => {
      const current = activeByKey.get(review.key)
      if (current && current.signature === review.signature) return true
      // Keep reviews tied to purge_derived events so re-authorization can restore them
      if (Array.isArray(review.evidenceEventIds) && review.evidenceEventIds.some(id => purgedEventIds.has(id))) {
        return true
      }
      return false
    })
  }

  function ingest(input) {
    if (storageError) return blockedError()
    const checked = validateIngestEntry(input, true)
    if (!checked.ok) return { ok: false, status: 400, error: checked.error }
    const entry = checked.value
    const source = findSource(state, entry.sourceId)
    if (source.status === 'revoked') {
      return { ok: false, status: 403, error: '该来源授权已撤销，已停止新增读取。' }
    }
    const existing = state.events.find(ev => ev.dedupeKey === entry.dedupeKey)
    if (existing) {
      return { ok: true, status: 200, deduplicated: true, event: structuredClone(existing), snapshot: snapshot() }
    }
    const ts = now()
    const event = {
      id: randomUUID(),
      sourceId: entry.sourceId,
      kind: entry.kind,
      externalId: entry.externalId,
      dedupeKey: entry.dedupeKey,
      title: entry.title,
      rawContent: entry.rawContent,
      url: entry.url,
      factText: entry.rawContent,
      factStatus: 'active',
      correctionNote: '',
      createdAt: entry.createdAt || ts,
      capturedAt: ts,
      updatedAt: ts
    }
    const write = commit({
      ...state,
      events: [...state.events, event]
    })
    if (!write.ok) return write
    return { ok: true, status: 200, deduplicated: false, event: structuredClone(event), snapshot: snapshot() }
  }

  function ingestBatch(input) {
    if (storageError) return blockedError()
    if (!hasOnlyKeys(input, new Set(['sourceId', 'items']))) {
      return { ok: false, status: 400, error: '批量导入参数无效。' }
    }
    if (input.sourceId !== 'source-inbox') {
      return { ok: false, status: 400, error: '批量导入仅支持收件箱来源。' }
    }
    if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > MAX_BATCH_SIZE) {
      return { ok: false, status: 400, error: '批量导入条目数须在 1 到 50 之间。' }
    }
    const source = findSource(state, 'source-inbox')
    if (source.status === 'revoked') {
      return { ok: false, status: 403, error: '该来源授权已撤销，已停止新增读取。' }
    }
    // Validate ALL items before mutating or persisting anything
    const validated = []
    for (let i = 0; i < input.items.length; i++) {
      const checked = validateIngestEntry(input.items[i], false)
      if (!checked.ok) {
        return { ok: false, status: 400, error: `第 ${i + 1} 条无效：${checked.error}` }
      }
      validated.push(checked.value)
    }

    const existingKeys = new Set(state.events.map(ev => ev.dedupeKey))
    const ts = now()
    const additions = []
    let deduplicatedCount = 0

    for (const entry of validated) {
      if (existingKeys.has(entry.dedupeKey)) {
        deduplicatedCount++
        continue
      }
      existingKeys.add(entry.dedupeKey)
      additions.push({
        id: randomUUID(),
        sourceId: entry.sourceId,
        kind: entry.kind,
        externalId: entry.externalId,
        dedupeKey: entry.dedupeKey,
        title: entry.title,
        rawContent: entry.rawContent,
        url: entry.url,
        factText: entry.rawContent,
        factStatus: 'active',
        correctionNote: '',
        createdAt: entry.createdAt || ts,
        capturedAt: ts,
        updatedAt: ts
      })
    }

    if (additions.length === 0) {
      return {
        ok: true,
        status: 200,
        addedCount: 0,
        deduplicatedCount,
        snapshot: snapshot()
      }
    }

    const write = commit({
      ...state,
      events: [...state.events, ...additions]
    })
    if (!write.ok) return write
    return {
      ok: true,
      status: 200,
      addedCount: additions.length,
      deduplicatedCount,
      snapshot: snapshot()
    }
  }

  function correctEvent(input) {
    if (storageError) return blockedError()
    if (!hasOnlyKeys(input, new Set(['eventId', 'factText', 'note']))) {
      return { ok: false, status: 400, error: '更正参数无效。' }
    }
    if (typeof input.eventId !== 'string' || !input.eventId.trim()) {
      return { ok: false, status: 400, error: '缺少事件标识。' }
    }
    if (typeof input.factText !== 'string') {
      return { ok: false, status: 400, error: '更正内容必须为文本。' }
    }
    const factText = normalizeText(input.factText)
    if (!factText || factText.length > MAX_CONTENT_LEN) {
      return { ok: false, status: 400, error: '更正内容长度须在 1 到 32768 字符之间。' }
    }
    let note = ''
    if (input.note !== undefined && input.note !== null) {
      if (typeof input.note !== 'string') return { ok: false, status: 400, error: '更正说明必须为文本。' }
      note = normalizeText(input.note)
      if (note.length > MAX_NOTE_LEN) return { ok: false, status: 400, error: '更正说明长度超出 500 字符。' }
    }

    const index = state.events.findIndex(ev => ev.id === input.eventId)
    if (index === -1) return { ok: false, status: 404, error: '未找到对应记忆条目。' }
    const target = state.events[index]
    if (target.factStatus === 'stale') {
      return { ok: false, status: 409, error: '请先恢复该条目再更正事实。' }
    }
    const updated = {
      ...target,
      factText,
      factStatus: 'corrected',
      correctionNote: note,
      updatedAt: now()
    }
    const events = state.events.slice()
    events[index] = updated
    const reviews = pruneMismatchedReviews(events, state.sources, state.reviews)
    const write = commit({ ...state, events, reviews })
    if (!write.ok) return write
    return { ok: true, status: 200, event: structuredClone(updated), snapshot: snapshot() }
  }

  function setEventStatus(input) {
    if (storageError) return blockedError()
    if (!hasOnlyKeys(input, new Set(['eventId', 'status']))) {
      return { ok: false, status: 400, error: '状态参数无效。' }
    }
    if (typeof input.eventId !== 'string' || !input.eventId.trim()) {
      return { ok: false, status: 400, error: '缺少事件标识。' }
    }
    if (!VALID_EVENT_STATUS.has(input.status)) {
      return { ok: false, status: 400, error: '无效的条目状态。' }
    }
    const index = state.events.findIndex(ev => ev.id === input.eventId)
    if (index === -1) return { ok: false, status: 404, error: '未找到对应记忆条目。' }
    const target = state.events[index]
    const nextFactStatus = input.status === 'stale'
      ? 'stale'
      : (target.factText !== target.rawContent ? 'corrected' : 'active')
    const updated = {
      ...target,
      factStatus: nextFactStatus,
      updatedAt: now()
    }
    const events = state.events.slice()
    events[index] = updated
    const reviews = pruneMismatchedReviews(events, state.sources, state.reviews)
    const write = commit({ ...state, events, reviews })
    if (!write.ok) return write
    return { ok: true, status: 200, event: structuredClone(updated), snapshot: snapshot() }
  }

  function reviewInference(input) {
    if (storageError) return blockedError()
    if (!hasOnlyKeys(input, new Set(['inferenceKey', 'decision', 'text']))) {
      return { ok: false, status: 400, error: '审阅参数无效。' }
    }
    if (typeof input.inferenceKey !== 'string' || !input.inferenceKey.trim()) {
      return { ok: false, status: 400, error: '缺少推断标识。' }
    }
    if (!VALID_DECISIONS.has(input.decision)) {
      return { ok: false, status: 400, error: '无效的审阅决定。' }
    }
    let overrideText = null
    if (input.decision === 'edit') {
      if (typeof input.text !== 'string') return { ok: false, status: 400, error: '修正文案必须为文本。' }
      const trimmed = normalizeText(input.text)
      if (!trimmed || trimmed.length > MAX_REVIEW_TEXT_LEN) {
        return { ok: false, status: 400, error: '修正文案长度须在 1 到 500 字符之间。' }
      }
      overrideText = trimmed
    } else if (input.text !== undefined && input.text !== null) {
      if (typeof input.text !== 'string' || input.text.trim() !== '') {
        return { ok: false, status: 400, error: '确认或否决操作不应附带修正文案。' }
      }
    }

    const currentInferences = deriveInferences(state.events, state.sources, state.reviews)
    const target = currentInferences.find(inf => inf.key === input.inferenceKey)
    if (!target) {
      return { ok: false, status: 404, error: '未找到对应的活跃推断。' }
    }
    const reviewRecord = {
      key: target.key,
      signature: target.signature,
      evidenceEventIds: target.evidenceEventIds.slice(),
      decision: input.decision,
      overrideText,
      updatedAt: now()
    }
    const reviews = state.reviews.filter(r => r.key !== target.key)
    reviews.push(reviewRecord)
    const write = commit({ ...state, reviews })
    if (!write.ok) return write
    return { ok: true, status: 200, snapshot: snapshot() }
  }

  function setSourceAuth(input) {
    if (storageError) return blockedError()
    if (!hasOnlyKeys(input, new Set(['sourceId', 'authorized', 'policy']))) {
      return { ok: false, status: 400, error: '来源授权参数无效。' }
    }
    if (typeof input.sourceId !== 'string' || !Object.hasOwn(SOURCE_KINDS, input.sourceId)) {
      return { ok: false, status: 400, error: '未知来源。' }
    }
    if (typeof input.authorized !== 'boolean') {
      return { ok: false, status: 400, error: 'authorized 必须为布尔值。' }
    }
    if (!input.authorized) {
      if (typeof input.policy !== 'string' || !VALID_POLICIES.has(input.policy)) {
        return { ok: false, status: 400, error: '撤销授权时必须指定有效策略。' }
      }
    } else if (input.policy !== undefined && input.policy !== null) {
      return { ok: false, status: 400, error: '恢复授权时不接受策略参数。' }
    }

    const ts = now()
    const sources = state.sources.map(s => {
      if (s.sourceId !== input.sourceId) return s
      return input.authorized
        ? { ...s, status: 'authorized', authorized: true, policy: null, updatedAt: ts }
        : { ...s, status: 'revoked', authorized: false, policy: input.policy, updatedAt: ts }
    })

    let events = state.events
    let reviews = state.reviews
    if (!input.authorized && input.policy === 'delete_all') {
      const removedIds = new Set(events.filter(ev => ev.sourceId === input.sourceId).map(ev => ev.id))
      events = events.filter(ev => ev.sourceId !== input.sourceId)
      // First drop any review referencing deleted events
      reviews = reviews.filter(r => !Array.isArray(r.evidenceEventIds) || !r.evidenceEventIds.some(id => removedIds.has(id)))
      // Then prune reviews whose topic/inference no longer matches any remaining evidence
      reviews = pruneMismatchedReviews(events, sources, reviews)
    }

    const write = commit({ ...state, sources, events, reviews })
    if (!write.ok) return write
    return { ok: true, status: 200, snapshot: snapshot() }
  }

  return {
    snapshot,
    ingest,
    ingestBatch,
    correctEvent,
    setEventStatus,
    reviewInference,
    setSourceAuth
  }
}
