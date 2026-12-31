import { createInbox } from './inbox.js'
import { isRuntimeEnabled } from './spark-view.js'

export { isRuntimeEnabled }

export const MEMORY_API_PATH = '/api/memory'
export const YAYA_AGENT_ID = 'agent-yaya'
export const PUDDING_AGENT_ID = 'agent-pudding'
export const DEFAULT_POLL_INTERVAL = 3000
export const MAX_FILE_BYTES = 131072
export const MAX_FILE_CHARS = 32768
export const MAX_INBOX_BATCH = 50
export const MAX_URL_LEN = 2048

const SOURCE_LABELS = {
  'source-share': '主动分享',
  'source-file': '本地文件',
  'source-inbox': '收件箱'
}

const FACT_STATUS_LABELS = {
  active: '本人原文',
  corrected: '已更正',
  stale: '已过期'
}

const INFERENCE_KIND_LABELS = {
  conflict: '冲突提示',
  relation: '跨条关联',
  topic: '主题标签'
}

const INFERENCE_STATUS_LABELS = {
  inferred: '系统推断',
  confirmed: '本人确认',
  rejected: '已否决'
}

const POLICY_LABELS = {
  keep_history: '保留历史',
  purge_derived: '清除衍生推断',
  delete_all: '彻底删除'
}

const ALLOWED_EXT_RE = /\.(md|txt)$/i

export function validateSafeHttpUrl(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_URL_LEN) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (parsed.href.length > MAX_URL_LEN) return null
    return parsed.href
  } catch {
    return null
  }
}

export function validateImportFile(file) {
  if (!file || typeof file.name !== 'string') {
    return { ok: false, error: '未选择有效文件。' }
  }
  if (!ALLOWED_EXT_RE.test(file.name.trim())) {
    return { ok: false, error: '仅支持导入 .md 或 .txt 纯文本文件。' }
  }
  if (typeof file.size === 'number' && file.size > MAX_FILE_BYTES) {
    return { ok: false, error: '文件体积超出 128 KiB 上限。' }
  }
  return { ok: true }
}

function isValidSnapshot(data) {
  return Boolean(
    data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    Number.isSafeInteger(data.revision) && data.revision >= 0 &&
    typeof data.storageBlocked === 'boolean' &&
    Array.isArray(data.sources) &&
    Array.isArray(data.events) &&
    Array.isArray(data.inferences) &&
    data.stats && typeof data.stats === 'object'
  )
}

export function getActiveConflictCount(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.inferences)) return 0
  return snapshot.inferences.filter(inf => inf?.kind === 'conflict' && inf?.status !== 'rejected').length
}

export function formatMemoryBadge(agentId, state, { compact = false } = {}) {
  const isYaya = agentId === YAYA_AGENT_ID
  const roleWord = isYaya ? '感知' : '记忆'
  if (!state?.enabled) return { text: '', tone: 'idle', ariaLabel: roleWord }
  const snap = state.snapshot
  if (!state.online) {
    return {
      text: compact ? `${roleWord} 离线` : `${roleWord} · 离线`,
      tone: 'offline',
      ariaLabel: `${isYaya ? '芽芽' : '布丁'} · 记忆服务离线`
    }
  }
  if (!snap) {
    return {
      text: compact ? `${roleWord} …` : `${roleWord} · 连接中`,
      tone: 'idle',
      ariaLabel: `${isYaya ? '芽芽' : '布丁'} · 正在连接记忆服务`
    }
  }
  if (snap.storageBlocked) {
    return {
      text: compact ? `${roleWord} 保护` : `${roleWord} · 保护`,
      tone: 'blocked',
      ariaLabel: `${isYaya ? '芽芽' : '布丁'} · 记忆库存储保护`
    }
  }
  const eventCount = Number.isInteger(snap.stats?.eventCount) ? snap.stats.eventCount : snap.events.length
  const conflicts = getActiveConflictCount(snap)
  if (isYaya) {
    return {
      text: compact ? `感知 ${eventCount}` : `感知 · ${eventCount}`,
      tone: eventCount > 0 ? 'active' : 'idle',
      ariaLabel: `芽芽 · 感知记录 ${eventCount} 条`
    }
  }
  if (conflicts > 0) {
    return {
      text: compact ? `记忆 ${eventCount}!` : `记忆 · ${eventCount} · ${conflicts}冲突`,
      tone: 'conflict',
      ariaLabel: `布丁 · 记忆 ${eventCount} 条，含 ${conflicts} 条待审冲突`
    }
  }
  return {
    text: compact ? `记忆 ${eventCount}` : `记忆 · ${eventCount}`,
    tone: eventCount > 0 ? 'active' : 'idle',
    ariaLabel: `布丁 · 记忆 ${eventCount} 条`
  }
}

export function createMemoryController({
  enabled = false,
  fetch: fetchImpl = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null,
  setTimeout: setTimeoutImpl = globalThis.setTimeout?.bind(globalThis),
  clearTimeout: clearTimeoutImpl = globalThis.clearTimeout?.bind(globalThis),
  onChange = () => {},
  apiPath = MEMORY_API_PATH,
  pollInterval = DEFAULT_POLL_INTERVAL
} = {}) {
  let disposed = false
  let timer = null
  let requestSeq = 0
  let acceptedSeq = 0
  let minSeq = 0
  let inFlightWrite = false
  let loading = false
  let online = true
  let snapshot = null
  let error = null
  let notice = null
  let lastAction = null

  function canWriteNow() {
    return Boolean(enabled && online && !inFlightWrite && snapshot && !snapshot.storageBlocked)
  }

  function getState() {
    return {
      enabled: Boolean(enabled),
      online,
      loading,
      busy: inFlightWrite,
      canWrite: canWriteNow(),
      lastAction,
      snapshot,
      error,
      notice
    }
  }

  function emit() {
    if (disposed) return
    onChange(getState())
  }

  function clearTimer() {
    if (timer !== null && clearTimeoutImpl) {
      clearTimeoutImpl(timer)
      timer = null
    }
  }

  function schedule() {
    clearTimer()
    if (disposed || !enabled || !setTimeoutImpl) return
    timer = setTimeoutImpl(() => {
      timer = null
      refresh()
    }, pollInterval)
  }

  async function readJsonSafe(res) {
    try {
      return await res.json()
    } catch {
      return null
    }
  }

  function formatWriteNotice(action, data) {
    if (action === 'ingest') {
      return data?.deduplicated ? '已去重（沿用原记录）' : '已写入本地记忆库。'
    }
    if (action === 'ingest_batch') {
      const added = Number(data?.addedCount ?? 0)
      const dedup = Number(data?.deduplicatedCount ?? 0)
      return `已同步收件箱：新增 ${added} 条，去重 ${dedup} 条。`
    }
    if (action === 'correct_event') return '已更正事实并重算下游推断。'
    if (action === 'set_event_status') {
      return data?.event?.factStatus === 'stale' ? '已标记过期并更新下游推断。' : '已恢复条目并更新下游推断。'
    }
    if (action === 'review_inference') return '已保存推断审阅结果。'
    if (action === 'set_source_auth') return '已更新来源授权状态。'
    return '已更新。'
  }

  async function refresh({ keepNotice = false } = {}) {
    if (disposed || !enabled || !fetchImpl || inFlightWrite) return false
    clearTimer()
    const seq = ++requestSeq
    if (!snapshot) loading = true
    try {
      const res = await fetchImpl(apiPath, { cache: 'no-store' })
      if (disposed || seq < acceptedSeq || seq < minSeq) return false
      const data = await readJsonSafe(res)
      if (disposed || seq < acceptedSeq || seq < minSeq) return false
      if (res.ok && isValidSnapshot(data)) {
        acceptedSeq = seq
        online = true
        loading = false
        snapshot = data
        if (data.storageBlocked) {
          error = data.error || '记忆库读取或校验失败，已停止并保护原文件。'
          if (!keepNotice) notice = null
        } else {
          error = null
          if (!keepNotice) notice = null
        }
        emit()
        schedule()
        return true
      }
      if (res.status === 500 && isValidSnapshot(data?.snapshot || data)) {
        const snap = isValidSnapshot(data?.snapshot) ? data.snapshot : data
        acceptedSeq = seq
        online = true
        loading = false
        snapshot = snap
        error = data?.error || snap.error || '记忆服务错误。'
        emit()
        schedule()
        return false
      }
      loading = false
      online = false
      error = data?.error || `记忆服务读取失败（${res.status}），正在尝试重连…`
      emit()
      schedule()
      return false
    } catch {
      if (disposed || seq < acceptedSeq || seq < minSeq) return false
      loading = false
      online = false
      error = '无法连接本地记忆服务，正在尝试重连…'
      emit()
      schedule()
      return false
    }
  }

  async function send(payload) {
    if (disposed || !enabled || !fetchImpl || inFlightWrite) return false
    if (!online || (snapshot && snapshot.storageBlocked)) return false
    clearTimer()
    const seq = ++requestSeq
    minSeq = seq
    inFlightWrite = true
    lastAction = payload?.action ?? null
    error = null
    notice = null
    emit()

    let shouldRefresh = false
    try {
      const res = await fetchImpl(apiPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        cache: 'no-store'
      })
      if (disposed) return false
      const data = await readJsonSafe(res)
      if (disposed) return false

      if (res.ok && isValidSnapshot(data?.snapshot)) {
        acceptedSeq = seq
        online = true
        snapshot = data.snapshot
        if (snapshot.storageBlocked) {
          error = snapshot.error || '记忆库写入失败，已停止写入。'
          notice = null
        } else {
          error = null
          notice = formatWriteNotice(payload?.action, data)
        }
        return true
      }

      if (res.status === 403) {
        acceptedSeq = seq
        online = true
        error = data?.error || '该来源授权已撤销，已停止新增读取。'
        return false
      }

      if (res.status === 409) {
        acceptedSeq = seq
        online = true
        notice = data?.error || '当前状态不允许此操作，请刷新后重试。'
        error = null
        shouldRefresh = true
        return false
      }

      if (res.status === 400 || res.status === 404) {
        acceptedSeq = seq
        online = true
        error = data?.error || `操作未执行（${res.status}）。`
        return false
      }

      if (res.status === 500 && isValidSnapshot(data?.snapshot)) {
        acceptedSeq = seq
        online = true
        snapshot = data.snapshot
        error = data?.error || snapshot.error || '记忆库写入失败，已停止写入。'
        return false
      }

      online = true
      error = data?.error || `操作失败（${res.status}）。`
      return false
    } catch {
      if (disposed) return false
      online = false
      error = '无法连接本地记忆服务，操作未确认；正在尝试重连…'
      return false
    } finally {
      inFlightWrite = false
      lastAction = null
      if (!disposed) {
        emit()
        if (shouldRefresh) refresh({ keepNotice: true })
        else schedule()
      }
    }
  }

  function start() {
    if (disposed || !enabled) return
    refresh()
  }

  function dispose() {
    disposed = true
    clearTimer()
    inFlightWrite = false
  }

  return {
    start,
    refresh,
    send,
    ingest: p => send({ action: 'ingest', ...p }),
    ingestBatch: p => send({ action: 'ingest_batch', ...p }),
    correctEvent: p => send({ action: 'correct_event', ...p }),
    setEventStatus: p => send({ action: 'set_event_status', ...p }),
    reviewInference: p => send({ action: 'review_inference', ...p }),
    setSourceAuth: p => send({ action: 'set_source_auth', ...p }),
    getState,
    dispose
  }
}

function el(doc, tag, className, text) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function formatTime(iso) {
  if (!iso || typeof iso !== 'string') return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function clearHighlightClasses(node) {
  if (node?.classList) node.classList.remove('memory-highlight')
}

export function createMemoryView({
  enabled = false,
  createBadges = true,
  stations = {},
  doc = typeof document !== 'undefined' ? document : null,
  labelsContainer = null,
  getStorage = () => (typeof window !== 'undefined' ? window.localStorage : null),
  onSelectAgent = () => {},
  onChange = () => {},
  fetch: fetchImpl,
  setTimeout: setTimeoutImpl,
  clearTimeout: clearTimeoutImpl,
  apiPath = MEMORY_API_PATH,
  pollInterval = DEFAULT_POLL_INTERVAL
} = {}) {
  let intakeContainer = null
  let curateContainer = null
  let activeTab = 'facts'
  let localMessage = null
  let highlightEventId = null

  // Draft & UI state kept strictly outside snapshot re-renders
  const policyDrafts = new Map()
  const correctionDrafts = new Map()
  const reviewEditDrafts = new Map()

  let yayaNodes = null
  let puddingNodes = null
  const badges = new Map()

  const controller = createMemoryController({
    enabled,
    fetch: fetchImpl,
    setTimeout: setTimeoutImpl,
    clearTimeout: clearTimeoutImpl,
    apiPath,
    pollInterval,
    onChange: state => {
      render()
      onChange(state)
    }
  })

  if (enabled && createBadges && doc && labelsContainer) {
    for (const agentId of [YAYA_AGENT_ID, PUDDING_AGENT_ID]) {
      const badge = el(doc, 'button', 'badge memory-badge')
      badge.type = 'button'
      badge.dataset.memoryBadge = agentId
      badge.dataset.agentId = agentId
      if (stations?.[agentId]) badge.dataset.stationId = stations[agentId]
      badge.hidden = true
      badge.addEventListener('click', () => onSelectAgent(agentId))
      labelsContainer.append(badge)
      badges.set(agentId, badge)
    }
  }

  function showLocalMessage(text) {
    localMessage = text || null
    render()
  }

  function updateFeedback(nodes, state) {
    const noticeText = localMessage || state.notice || ''
    nodes.noticeBox.hidden = !noticeText
    nodes.noticeBox.textContent = noticeText

    const errText = state.error || ''
    nodes.errorBox.hidden = !errText
    nodes.errorBox.textContent = errText
    nodes.errorBox.dataset.blocked = state.snapshot?.storageBlocked ? 'true' : 'false'
  }

  function ensureYayaNodes() {
    if (yayaNodes) return yayaNodes
    const root = el(doc, 'section', 'memory-panel')
    root.dataset.memoryPanel = YAYA_AGENT_ID
    root.setAttribute('aria-label', '芽芽 · 感知输入与来源授权')

    const head = el(doc, 'div', 'memory-head')
    head.append(el(doc, 'strong', 'memory-title', '感知输入'))
    const pill = el(doc, 'span', 'memory-pill', '连接中')
    pill.setAttribute('role', 'status')
    head.append(pill)

    const noticeBox = el(doc, 'p', 'memory-notice')
    noticeBox.setAttribute('role', 'status')
    noticeBox.hidden = true

    const errorBox = el(doc, 'p', 'memory-error')
    errorBox.setAttribute('role', 'alert')
    errorBox.hidden = true

    // 1. Active share form (never destroyed by polling)
    const shareSection = el(doc, 'div', 'memory-card')
    shareSection.append(el(doc, 'small', 'memory-subhead', '主动分享（文本 / 链接）'))
    const shareForm = el(doc, 'form', 'memory-form')
    shareForm.dataset.memoryForm = 'share'

    const titleInput = el(doc, 'input', 'memory-input')
    titleInput.type = 'text'
    titleInput.placeholder = '标题（可选，120 字内）'
    titleInput.dataset.memoryInput = 'title'

    const contentInput = el(doc, 'textarea', 'memory-textarea')
    contentInput.rows = 3
    contentInput.placeholder = '输入想让工作室记住的笔记、结论或线索…'
    contentInput.dataset.memoryInput = 'content'

    const urlInput = el(doc, 'input', 'memory-input')
    urlInput.type = 'url'
    urlInput.placeholder = '可选 http(s) 链接'
    urlInput.dataset.memoryInput = 'url'

    const submitBtn = el(doc, 'button', 'cta', '存入记忆')
    submitBtn.type = 'submit'
    submitBtn.dataset.memoryAction = 'submit-share'

    shareForm.append(titleInput, contentInput, urlInput, submitBtn)
    shareForm.addEventListener('submit', async e => {
      e.preventDefault?.()
      const content = String(contentInput.value ?? '').trim()
      if (!content) {
        showLocalMessage('请先填写正文内容。')
        return
      }
      const rawUrl = String(urlInput.value ?? '').trim()
      let url = ''
      if (rawUrl) {
        const safe = validateSafeHttpUrl(rawUrl)
        if (!safe) {
          showLocalMessage('仅允许有效的 http:// 或 https:// 链接。')
          return
        }
        url = safe
      }
      const title = String(titleInput.value ?? '').trim()
      localMessage = null
      const payload = {
        sourceId: 'source-share',
        kind: url ? 'link' : 'text',
        content
      }
      if (title) payload.title = title
      if (url) payload.url = url
      const ok = await controller.ingest(payload)
      if (ok) {
        titleInput.value = ''
        contentInput.value = ''
        urlInput.value = ''
      }
    })
    shareSection.append(shareForm)

    // 2. Local file import & inbox bridge
    const importSection = el(doc, 'div', 'memory-card memory-import-row')
    const fileLabel = el(doc, 'label', 'memory-file-label', '导入 .md / .txt 文件')
    const fileInput = el(doc, 'input', 'memory-file-input')
    fileInput.type = 'file'
    fileInput.accept = '.md,.txt,text/plain,text/markdown'
    fileInput.dataset.memoryFile = 'true'
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0]
      if (!file) return
      const check = validateImportFile(file)
      if (!check.ok) {
        showLocalMessage(check.error)
        fileInput.value = ''
        return
      }
      let text = ''
      try {
        text = await file.text()
      } catch {
        showLocalMessage('读取文件失败，请确认文件为 UTF-8 纯文本。')
        fileInput.value = ''
        return
      }
      const trimmed = text.replace(/\r\n?/g, '\n').trim()
      if (!trimmed) {
        showLocalMessage('文件内容为空，未写入记忆库。')
        fileInput.value = ''
        return
      }
      if (trimmed.length > MAX_FILE_CHARS) {
        showLocalMessage('文件字符数超出 32,768 上限。')
        fileInput.value = ''
        return
      }
      localMessage = null
      await controller.ingest({
        sourceId: 'source-file',
        kind: 'file',
        title: file.name.slice(0, 120),
        content: trimmed,
        externalId: file.name.slice(0, 200)
      })
      fileInput.value = ''
    })
    fileLabel.append(fileInput)

    const bridgeBtn = el(doc, 'button', 'cta ghost', '同步收件箱待处理想法')
    bridgeBtn.type = 'button'
    bridgeBtn.dataset.memoryAction = 'bridge-inbox'
    bridgeBtn.addEventListener('click', async () => {
      let pending = []
      try {
        const storage = getStorage?.()
        if (!storage) {
          showLocalMessage('当前环境无法读取浏览器收件箱。')
          return
        }
        pending = createInbox(storage).list('pending')
      } catch {
        showLocalMessage('收件箱读取失败，原数据未受影响。')
        return
      }
      if (!pending.length) {
        showLocalMessage('收件箱暂无待处理想法。')
        return
      }
      const items = pending.slice(0, MAX_INBOX_BATCH).map(item => ({
        externalId: item.id,
        content: item.text,
        createdAt: item.createdAt
      }))
      localMessage = null
      await controller.ingestBatch({ sourceId: 'source-inbox', items })
    })

    importSection.append(fileLabel, bridgeBtn)

    // 3. Sources auth list (updated in place by sourceId)
    const sourcesWrap = el(doc, 'div', 'memory-sources')
    sourcesWrap.dataset.memorySources = 'true'
    const sourcesHead = el(doc, 'small', 'memory-subhead', '来源授权与保留策略')
    const sourcesList = el(doc, 'div', 'memory-sources-list')
    sourcesWrap.append(sourcesHead, sourcesList)

    root.append(head, noticeBox, errorBox, shareSection, importSection, sourcesWrap)
    yayaNodes = {
      root,
      pill,
      noticeBox,
      errorBox,
      titleInput,
      contentInput,
      urlInput,
      submitBtn,
      fileInput,
      bridgeBtn,
      sourcesList,
      sourceCardMap: new Map()
    }
    return yayaNodes
  }

  function renderYaya(state) {
    const nodes = ensureYayaNodes()
    const snap = state.snapshot
    const canWrite = state.canWrite

    if (!state.online) {
      nodes.pill.textContent = '离线'
      nodes.pill.dataset.status = 'offline'
    } else if (snap?.storageBlocked) {
      nodes.pill.textContent = '存储保护'
      nodes.pill.dataset.status = 'blocked'
    } else if (!snap) {
      nodes.pill.textContent = '连接中'
      nodes.pill.dataset.status = 'idle'
    } else {
      const n = snap.stats?.eventCount ?? snap.events.length
      nodes.pill.textContent = `已记录 ${n} 条`
      nodes.pill.dataset.status = n > 0 ? 'active' : 'idle'
    }

    updateFeedback(nodes, state)

    nodes.submitBtn.disabled = !canWrite
    nodes.fileInput.disabled = !canWrite
    nodes.bridgeBtn.disabled = !canWrite

    const sources = snap?.sources ?? []
    const liveIds = new Set(sources.map(s => s.sourceId))
    for (const [id, entry] of [...nodes.sourceCardMap.entries()]) {
      if (!liveIds.has(id)) {
        entry.card.remove()
        nodes.sourceCardMap.delete(id)
      }
    }

    for (const source of sources) {
      const sid = source.sourceId
      let entry = nodes.sourceCardMap.get(sid)
      if (!entry) {
        const card = el(doc, 'div', 'memory-source-card')
        card.dataset.sourceId = sid

        const top = el(doc, 'div', 'memory-card-top')
        const name = el(doc, 'strong', 'memory-source-name', source.name)
        const statusPill = el(doc, 'span', 'memory-badge-pill')
        top.append(name, statusPill)

        const scope = el(doc, 'small', 'memory-source-scope', source.scope)

        const controls = el(doc, 'div', 'memory-source-controls')
        const select = el(doc, 'select', 'memory-select')
        select.dataset.policySource = sid
        select.setAttribute('aria-label', `${source.name} 撤销保留策略`)
        for (const [value, label] of Object.entries(POLICY_LABELS)) {
          const opt = el(doc, 'option', '', label)
          opt.value = value
          select.append(opt)
        }
        const initialPolicy = policyDrafts.get(sid) ?? source.policy ?? 'keep_history'
        select.value = initialPolicy
        policyDrafts.set(sid, initialPolicy)
        select.addEventListener('change', () => {
          policyDrafts.set(sid, select.value)
        })

        const revokeBtn = el(doc, 'button', 'cta danger memory-btn-sm', '撤销授权')
        revokeBtn.type = 'button'
        revokeBtn.dataset.revokeSource = sid
        revokeBtn.addEventListener('click', async () => {
          const policy = policyDrafts.get(sid) ?? select.value ?? 'keep_history'
          localMessage = null
          await controller.setSourceAuth({ sourceId: sid, authorized: false, policy })
        })

        const restoreBtn = el(doc, 'button', 'cta ghost memory-btn-sm', '重新授权')
        restoreBtn.type = 'button'
        restoreBtn.dataset.restoreSource = sid
        restoreBtn.addEventListener('click', async () => {
          localMessage = null
          await controller.setSourceAuth({ sourceId: sid, authorized: true })
        })

        controls.append(select, revokeBtn, restoreBtn)
        card.append(top, scope, controls)
        nodes.sourcesList.append(card)
        entry = { card, statusPill, select, revokeBtn, restoreBtn }
        nodes.sourceCardMap.set(sid, entry)
      }

      const revoked = source.status === 'revoked'
      entry.card.dataset.status = revoked ? 'revoked' : 'authorized'
      entry.statusPill.textContent = revoked
        ? `已撤销 · ${POLICY_LABELS[source.policy] ?? ''}`
        : '已授权'
      entry.statusPill.dataset.status = revoked ? 'revoked' : 'authorized'
      if (doc.activeElement !== entry.select) {
        entry.select.value = policyDrafts.get(sid) ?? source.policy ?? 'keep_history'
      }
      entry.select.disabled = !canWrite
      entry.revokeBtn.textContent = revoked ? '更新策略' : '撤销授权'
      entry.revokeBtn.disabled = !canWrite
      entry.restoreBtn.hidden = !revoked
      entry.restoreBtn.disabled = !canWrite
    }
  }

  function ensurePuddingNodes() {
    if (puddingNodes) return puddingNodes
    const root = el(doc, 'section', 'memory-panel')
    root.dataset.memoryPanel = PUDDING_AGENT_ID
    root.setAttribute('aria-label', '布丁 · 记忆库与纠错传播')

    const head = el(doc, 'div', 'memory-head')
    head.append(el(doc, 'strong', 'memory-title', '记忆库'))
    const pill = el(doc, 'span', 'memory-pill', '连接中')
    pill.setAttribute('role', 'status')
    head.append(pill)

    const noticeBox = el(doc, 'p', 'memory-notice')
    noticeBox.setAttribute('role', 'status')
    noticeBox.hidden = true

    const errorBox = el(doc, 'p', 'memory-error')
    errorBox.setAttribute('role', 'alert')
    errorBox.hidden = true

    const tabs = el(doc, 'div', 'memory-tabs')
    const factsTab = el(doc, 'button', 'memory-tab', '原文事实')
    factsTab.type = 'button'
    factsTab.dataset.memoryTab = 'facts'
    factsTab.addEventListener('click', () => {
      activeTab = 'facts'
      renderPudding(controller.getState())
    })

    const infTab = el(doc, 'button', 'memory-tab', '系统推断')
    infTab.type = 'button'
    infTab.dataset.memoryTab = 'inferences'
    infTab.addEventListener('click', () => {
      activeTab = 'inferences'
      renderPudding(controller.getState())
    })
    tabs.append(factsTab, infTab)

    const factsList = el(doc, 'div', 'memory-list')
    factsList.dataset.memoryList = 'facts'
    const factsEmpty = el(doc, 'p', 'memory-empty', '暂无记忆条目，可在「芽芽」处主动分享或导入文件。')
    factsList.append(factsEmpty)

    const infWrap = el(doc, 'div', 'memory-list')
    infWrap.dataset.memoryList = 'inferences'
    infWrap.hidden = true
    const infActiveList = el(doc, 'div', 'memory-inf-active')
    const infEmpty = el(doc, 'p', 'memory-empty', '暂无系统推断。')
    const rejectedDetails = el(doc, 'details', 'memory-rejected-box')
    const rejectedSummary = el(doc, 'summary', '', '已否决推断（0）')
    const rejectedList = el(doc, 'div', 'memory-inf-rejected')
    rejectedDetails.append(rejectedSummary, rejectedList)
    rejectedDetails.hidden = true
    infWrap.append(infActiveList, infEmpty, rejectedDetails)

    root.append(head, noticeBox, errorBox, tabs, factsList, infWrap)
    puddingNodes = {
      root,
      pill,
      noticeBox,
      errorBox,
      factsTab,
      infTab,
      factsList,
      factsEmpty,
      infWrap,
      infActiveList,
      infEmpty,
      rejectedDetails,
      rejectedSummary,
      rejectedList,
      factCardMap: new Map(),
      infCardMap: new Map()
    }
    return puddingNodes
  }

  function jumpToEvidence(eventId) {
    activeTab = 'facts'
    highlightEventId = eventId
    renderPudding(controller.getState())
    const entry = puddingNodes?.factCardMap.get(eventId)
    if (entry?.card) {
      entry.card.classList.add('memory-highlight')
      entry.card.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
    }
  }

  function renderPudding(state) {
    const nodes = ensurePuddingNodes()
    const snap = state.snapshot
    const canWrite = state.canWrite
    const events = snap?.events ?? []
    const inferences = snap?.inferences ?? []
    const conflicts = getActiveConflictCount(snap)

    if (!state.online) {
      nodes.pill.textContent = '离线'
      nodes.pill.dataset.status = 'offline'
    } else if (snap?.storageBlocked) {
      nodes.pill.textContent = '存储保护'
      nodes.pill.dataset.status = 'blocked'
    } else if (!snap) {
      nodes.pill.textContent = '连接中'
      nodes.pill.dataset.status = 'idle'
    } else {
      nodes.pill.textContent = conflicts > 0 ? `${events.length} 条 · ${conflicts} 冲突` : `${events.length} 条`
      nodes.pill.dataset.status = conflicts > 0 ? 'conflict' : (events.length > 0 ? 'active' : 'idle')
    }

    updateFeedback(nodes, state)

    nodes.factsTab.textContent = `原文事实（${events.length}）`
    nodes.factsTab.setAttribute('aria-pressed', activeTab === 'facts' ? 'true' : 'false')
    nodes.infTab.textContent = `系统推断（${inferences.length}）`
    nodes.infTab.setAttribute('aria-pressed', activeTab === 'inferences' ? 'true' : 'false')
    nodes.factsList.hidden = activeTab !== 'facts'
    nodes.infWrap.hidden = activeTab !== 'inferences'

    // Facts list (node-reused by event.id so editing never loses focus)
    nodes.factsEmpty.hidden = events.length > 0
    const liveEventIds = new Set(events.map(e => e.id))
    for (const [id, entry] of [...nodes.factCardMap.entries()]) {
      if (!liveEventIds.has(id)) {
        entry.card.remove()
        nodes.factCardMap.delete(id)
        correctionDrafts.delete(id)
      }
    }
    const eventTitleMap = new Map(events.map(e => [e.id, e.title]))

    for (const ev of events) {
      let entry = nodes.factCardMap.get(ev.id)
      if (!entry) {
        const card = el(doc, 'article', 'memory-card memory-fact-card')
        card.dataset.eventId = ev.id

        const top = el(doc, 'div', 'memory-card-top')
        const title = el(doc, 'strong', 'memory-fact-title')
        const badgesRow = el(doc, 'div', 'memory-badges')
        const sourceBadge = el(doc, 'span', 'memory-badge-pill memory-source-tag')
        const statusBadge = el(doc, 'span', 'memory-badge-pill memory-status-tag')
        badgesRow.append(sourceBadge, statusBadge)
        top.append(title, badgesRow)

        const body = el(doc, 'p', 'memory-body-text')
        const meta = el(doc, 'small', 'memory-meta-row')

        const link = el(doc, 'a', 'memory-link')
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.hidden = true

        const linkSlot = el(doc, 'div', 'memory-link-slot')

        const rawDetails = el(doc, 'details', 'memory-raw-box')
        rawDetails.append(el(doc, 'summary', '', '查看本人原文与更正说明'))
        const rawText = el(doc, 'p', 'memory-raw-text')
        const noteText = el(doc, 'small', 'memory-note-text')
        rawDetails.append(rawText, noteText)
        rawDetails.hidden = true

        const actions = el(doc, 'div', 'memory-item-actions')
        const openCorrectBtn = el(doc, 'button', 'memory-mini-btn', '更正事实')
        openCorrectBtn.type = 'button'
        openCorrectBtn.dataset.openCorrect = ev.id
        openCorrectBtn.addEventListener('click', () => {
          const prev = correctionDrafts.get(ev.id)
          if (prev?.open) {
            correctionDrafts.set(ev.id, { ...prev, open: false })
          } else {
            const currentEv = controller.getState().snapshot?.events?.find(item => item.id === ev.id) ?? ev
            correctionDrafts.set(ev.id, {
              open: true,
              text: currentEv.factText,
              note: prev?.note ?? currentEv.correctionNote ?? ''
            })
          }
          renderPudding(controller.getState())
          if (correctionDrafts.get(ev.id)?.open) {
            nodes.factCardMap.get(ev.id)?.draftText?.focus()
          }
        })

        const staleBtn = el(doc, 'button', 'memory-mini-btn')
        staleBtn.type = 'button'
        staleBtn.dataset.toggleStale = ev.id
        staleBtn.addEventListener('click', async () => {
          const currentEv = controller.getState().snapshot?.events?.find(item => item.id === ev.id) ?? ev
          const nextStatus = currentEv.factStatus === 'stale' ? 'active' : 'stale'
          localMessage = null
          await controller.setEventStatus({ eventId: ev.id, status: nextStatus })
        })
        actions.append(openCorrectBtn, staleBtn)

        const draftForm = el(doc, 'form', 'memory-draft-form')
        draftForm.hidden = true
        const draftText = el(doc, 'textarea', 'memory-textarea')
        draftText.rows = 2
        draftText.placeholder = '输入更正后的事实文本…'
        draftText.dataset.correctText = ev.id
        draftText.addEventListener('input', () => {
          const d = correctionDrafts.get(ev.id) ?? { open: true, text: '', note: '' }
          correctionDrafts.set(ev.id, { ...d, text: draftText.value })
        })

        const draftNote = el(doc, 'input', 'memory-input')
        draftNote.type = 'text'
        draftNote.placeholder = '更正说明（可选）'
        draftNote.dataset.correctNote = ev.id
        draftNote.addEventListener('input', () => {
          const d = correctionDrafts.get(ev.id) ?? { open: true, text: '', note: '' }
          correctionDrafts.set(ev.id, { ...d, note: draftNote.value })
        })

        const draftActions = el(doc, 'div', 'memory-item-actions')
        const saveBtn = el(doc, 'button', 'cta memory-btn-sm', '保存更正')
        saveBtn.type = 'submit'
        const cancelBtn = el(doc, 'button', 'cta ghost memory-btn-sm', '取消')
        cancelBtn.type = 'button'
        cancelBtn.addEventListener('click', () => {
          correctionDrafts.delete(ev.id)
          renderPudding(controller.getState())
        })
        draftActions.append(saveBtn, cancelBtn)
        draftForm.append(draftText, draftNote, draftActions)
        draftForm.addEventListener('submit', async e => {
          e.preventDefault?.()
          const d = correctionDrafts.get(ev.id)
          const factText = String(d?.text ?? draftText.value ?? '').trim()
          if (!factText) {
            showLocalMessage('更正内容不能为空。')
            return
          }
          localMessage = null
          const payload = { eventId: ev.id, factText }
          const noteVal = String(d?.note ?? draftNote.value ?? '').trim()
          if (noteVal) payload.note = noteVal
          const ok = await controller.correctEvent(payload)
          if (ok) {
            correctionDrafts.delete(ev.id)
            renderPudding(controller.getState())
          }
        })

        card.append(top, body, linkSlot, rawDetails, meta, actions, draftForm)
        nodes.factsList.append(card)
        entry = {
          card,
          title,
          sourceBadge,
          statusBadge,
          body,
          meta,
          link,
          linkSlot,
          rawDetails,
          rawText,
          noteText,
          openCorrectBtn,
          staleBtn,
          draftForm,
          draftText,
          draftNote,
          saveBtn
        }
        nodes.factCardMap.set(ev.id, entry)
      }

      entry.card.dataset.status = ev.factStatus
      if (highlightEventId === ev.id) entry.card.classList.add('memory-highlight')
      else clearHighlightClasses(entry.card)

      if (entry.title.textContent !== ev.title) entry.title.textContent = ev.title
      entry.sourceBadge.textContent = SOURCE_LABELS[ev.sourceId] ?? ev.sourceId
      entry.statusBadge.textContent = FACT_STATUS_LABELS[ev.factStatus] ?? ev.factStatus
      entry.statusBadge.dataset.status = ev.factStatus
      if (entry.body.textContent !== ev.factText) entry.body.textContent = ev.factText

      const safeUrl = validateSafeHttpUrl(ev.url)
      if (safeUrl) {
        entry.link.hidden = false
        entry.link.href = safeUrl
        entry.link.textContent = safeUrl
        if (entry.link.parentNode !== entry.linkSlot) entry.linkSlot.replaceChildren(entry.link)
      } else {
        entry.link.hidden = true
        entry.link.href = ''
        entry.link.textContent = ''
        if (entry.link.parentNode) entry.linkSlot.replaceChildren()
      }

      const showRaw = ev.factStatus === 'corrected' || (ev.factText !== ev.rawContent)
      entry.rawDetails.hidden = !showRaw
      if (showRaw) {
        entry.rawText.textContent = `原文：${ev.rawContent}`
        entry.noteText.textContent = ev.correctionNote ? `说明：${ev.correctionNote}` : ''
        entry.noteText.hidden = !ev.correctionNote
      }

      entry.meta.textContent = formatTime(ev.updatedAt || ev.createdAt)
      const isStale = ev.factStatus === 'stale'
      entry.openCorrectBtn.disabled = !canWrite || isStale
      entry.staleBtn.textContent = isStale ? '恢复活跃' : '标记过期'
      entry.staleBtn.disabled = !canWrite

      const draft = correctionDrafts.get(ev.id)
      const draftOpen = Boolean(draft?.open && !isStale)
      entry.draftForm.hidden = !draftOpen
      if (draftOpen) {
        if (doc.activeElement !== entry.draftText && entry.draftText.value !== draft.text) {
          entry.draftText.value = draft.text
        }
        if (doc.activeElement !== entry.draftNote && entry.draftNote.value !== draft.note) {
          entry.draftNote.value = draft.note
        }
        entry.draftText.disabled = !canWrite
        entry.draftNote.disabled = !canWrite
        entry.saveBtn.disabled = !canWrite
      }
    }

    // Inferences list (node-reused by inference.key)
    const activeInfs = inferences.filter(i => i.status !== 'rejected')
    const rejectedInfs = inferences.filter(i => i.status === 'rejected')
    nodes.infEmpty.hidden = activeInfs.length > 0
    nodes.rejectedDetails.hidden = rejectedInfs.length === 0
    nodes.rejectedSummary.textContent = `已否决推断（${rejectedInfs.length}）`

    const liveInfKeys = new Set(inferences.map(i => i.key))
    for (const [key, entry] of [...nodes.infCardMap.entries()]) {
      if (!liveInfKeys.has(key)) {
        entry.card.remove()
        nodes.infCardMap.delete(key)
        reviewEditDrafts.delete(key)
      }
    }

    for (const inf of inferences) {
      let entry = nodes.infCardMap.get(inf.key)
      if (!entry) {
        const card = el(doc, 'article', 'memory-card memory-inf-card')
        card.dataset.inferenceKey = inf.key

        const top = el(doc, 'div', 'memory-card-top')
        const kindBadge = el(doc, 'span', 'memory-badge-pill memory-kind-tag')
        const statusBadge = el(doc, 'span', 'memory-badge-pill memory-status-tag')
        const conf = el(doc, 'small', 'memory-conf')
        top.append(kindBadge, statusBadge, conf)

        const body = el(doc, 'p', 'memory-body-text')
        const evidenceRow = el(doc, 'div', 'memory-evidence-row')

        const actions = el(doc, 'div', 'memory-item-actions')
        const confirmBtn = el(doc, 'button', 'memory-mini-btn', '确认')
        confirmBtn.type = 'button'
        confirmBtn.dataset.reviewAction = `confirm:${inf.key}`
        confirmBtn.addEventListener('click', async () => {
          localMessage = null
          await controller.reviewInference({ inferenceKey: inf.key, decision: 'confirm' })
        })

        const editBtn = el(doc, 'button', 'memory-mini-btn', '修正')
        editBtn.type = 'button'
        editBtn.dataset.reviewAction = `edit:${inf.key}`
        editBtn.addEventListener('click', () => {
          const prev = reviewEditDrafts.get(inf.key)
          if (prev?.open) {
            reviewEditDrafts.set(inf.key, { ...prev, open: false })
          } else {
            const currentInf = controller.getState().snapshot?.inferences?.find(item => item.key === inf.key) ?? inf
            reviewEditDrafts.set(inf.key, { open: true, text: currentInf.overrideText || currentInf.label })
          }
          renderPudding(controller.getState())
          if (reviewEditDrafts.get(inf.key)?.open) {
            nodes.infCardMap.get(inf.key)?.editInput?.focus()
          }
        })

        const rejectBtn = el(doc, 'button', 'memory-mini-btn', '否决')
        rejectBtn.type = 'button'
        rejectBtn.dataset.reviewAction = `reject:${inf.key}`
        rejectBtn.addEventListener('click', async () => {
          localMessage = null
          await controller.reviewInference({ inferenceKey: inf.key, decision: 'reject' })
        })
        actions.append(confirmBtn, editBtn, rejectBtn)

        const editForm = el(doc, 'form', 'memory-draft-form')
        editForm.hidden = true
        const editInput = el(doc, 'textarea', 'memory-textarea')
        editInput.rows = 2
        editInput.placeholder = '输入修正后的推断文案…'
        editInput.dataset.reviewText = inf.key
        editInput.addEventListener('input', () => {
          reviewEditDrafts.set(inf.key, { open: true, text: editInput.value })
        })
        const editActions = el(doc, 'div', 'memory-item-actions')
        const saveEditBtn = el(doc, 'button', 'cta memory-btn-sm', '保存修正')
        saveEditBtn.type = 'submit'
        const cancelEditBtn = el(doc, 'button', 'cta ghost memory-btn-sm', '取消')
        cancelEditBtn.type = 'button'
        cancelEditBtn.addEventListener('click', () => {
          reviewEditDrafts.delete(inf.key)
          renderPudding(controller.getState())
        })
        editActions.append(saveEditBtn, cancelEditBtn)
        editForm.append(editInput, editActions)
        editForm.addEventListener('submit', async e => {
          e.preventDefault?.()
          const text = String(reviewEditDrafts.get(inf.key)?.text ?? editInput.value ?? '').trim()
          if (!text) {
            showLocalMessage('修正文案不能为空。')
            return
          }
          localMessage = null
          const ok = await controller.reviewInference({
            inferenceKey: inf.key,
            decision: 'edit',
            text
          })
          if (ok) {
            reviewEditDrafts.delete(inf.key)
            renderPudding(controller.getState())
          }
        })

        card.append(top, body, evidenceRow, actions, editForm)
        entry = {
          card,
          kindBadge,
          statusBadge,
          conf,
          body,
          evidenceRow,
          evidenceSig: '',
          confirmBtn,
          editBtn,
          rejectBtn,
          editForm,
          editInput,
          saveEditBtn
        }
        nodes.infCardMap.set(inf.key, entry)
      }

      const targetContainer = inf.status === 'rejected' ? nodes.rejectedList : nodes.infActiveList
      if (entry.card.parentNode !== targetContainer) targetContainer.append(entry.card)

      entry.card.dataset.kind = inf.kind
      entry.card.dataset.status = inf.status
      entry.kindBadge.textContent = INFERENCE_KIND_LABELS[inf.kind] ?? inf.kind
      entry.kindBadge.dataset.kind = inf.kind
      entry.statusBadge.textContent = INFERENCE_STATUS_LABELS[inf.status] ?? inf.status
      entry.statusBadge.dataset.status = inf.status
      entry.conf.textContent = Number.isFinite(inf.confidence) ? `${Math.round(inf.confidence * 100)}%` : ''

      const displayText = inf.overrideText || inf.label
      if (entry.body.textContent !== displayText) entry.body.textContent = displayText

      const evIds = Array.isArray(inf.evidenceEventIds) ? inf.evidenceEventIds : []
      const evSig = evIds.map(id => `${id}:${eventTitleMap.get(id) ?? ''}`).join('|')
      if (evSig !== entry.evidenceSig) {
        entry.evidenceSig = evSig
        entry.evidenceRow.replaceChildren()
        for (const evId of evIds) {
          const btn = el(doc, 'button', 'memory-evidence-btn', `出处：${(eventTitleMap.get(evId) || evId).slice(0, 14)}`)
          btn.type = 'button'
          btn.dataset.evidenceId = evId
          btn.addEventListener('click', () => jumpToEvidence(evId))
          entry.evidenceRow.append(btn)
        }
      }

      entry.confirmBtn.disabled = !canWrite || inf.status === 'confirmed'
      entry.editBtn.disabled = !canWrite
      entry.rejectBtn.disabled = !canWrite || inf.status === 'rejected'

      const editDraft = reviewEditDrafts.get(inf.key)
      const editOpen = Boolean(editDraft?.open)
      entry.editForm.hidden = !editOpen
      if (editOpen) {
        if (doc.activeElement !== entry.editInput && entry.editInput.value !== editDraft.text) {
          entry.editInput.value = editDraft.text
        }
        entry.editInput.disabled = !canWrite
        entry.saveEditBtn.disabled = !canWrite
      }
    }
  }

  function renderBadges(state) {
    for (const [agentId, badge] of badges.entries()) {
      const compact = badge.dataset.compact === 'true'
      const vm = formatMemoryBadge(agentId, state, { compact })
      badge.dataset.status = vm.tone
      badge.textContent = vm.text
      badge.setAttribute('aria-label', vm.ariaLabel)
    }
  }

  function render() {
    if (!enabled) return
    const state = controller.getState()
    renderBadges(state)
    if (intakeContainer) renderYaya(state)
    if (curateContainer) renderPudding(state)
  }

  function mountMode(container, mode) {
    if (!enabled || !doc || !container) return
    if (mode !== 'intake' && mode !== 'curate') return
    const nodes = mode === 'intake' ? ensureYayaNodes() : ensurePuddingNodes()
    const current = mode === 'intake' ? intakeContainer : curateContainer
    if (current === container && container.contains(nodes.root)) {
      if (mode === 'intake') renderYaya(controller.getState())
      else renderPudding(controller.getState())
      return
    }
    if (mode === 'intake') intakeContainer = container
    else curateContainer = container
    localMessage = null
    container.replaceChildren(nodes.root)
    if (mode === 'intake') renderYaya(controller.getState())
    else renderPudding(controller.getState())
  }

  function unmountMode(mode) {
    if (mode === 'intake') intakeContainer = null
    else if (mode === 'curate') curateContainer = null
  }

  function mount(container, agentId) {
    if (!enabled || !doc || !container) return
    if (agentId !== YAYA_AGENT_ID && agentId !== PUDDING_AGENT_ID) return
    if (agentId === YAYA_AGENT_ID) {
      if (curateContainer === container) curateContainer = null
      mountMode(container, 'intake')
    } else {
      if (intakeContainer === container) intakeContainer = null
      mountMode(container, 'curate')
    }
  }

  function unmount() {
    intakeContainer = null
    curateContainer = null
  }

  function getBadge(agentId) {
    return badges.get(agentId) ?? null
  }

  function updateBadgePosition(agentId, { x, y, visible, compact = false }) {
    const badge = badges.get(agentId)
    if (!badge) return
    const nextCompact = compact ? 'true' : 'false'
    if (badge.dataset.compact !== nextCompact) {
      badge.dataset.compact = nextCompact
      const vm = formatMemoryBadge(agentId, controller.getState(), { compact })
      badge.textContent = vm.text
      badge.dataset.status = vm.tone
      badge.setAttribute('aria-label', vm.ariaLabel)
    }
    badge.hidden = !visible
    if (visible) {
      badge.style.transform = `translate3d(${Math.round(x)}px,${Math.round(y)}px,0) translate(-50%,-100%)`
    }
  }

  function start() {
    controller.start()
  }

  function dispose() {
    controller.dispose()
    for (const badge of badges.values()) badge.remove()
    badges.clear()
    intakeContainer = null
    curateContainer = null
    yayaNodes = null
    puddingNodes = null
  }

  return {
    enabled: Boolean(enabled),
    start,
    refresh: () => controller.refresh(),
    send: payload => controller.send(payload),
    getState: () => controller.getState(),
    mount,
    unmount,
    mountMode,
    unmountMode,
    getBadge,
    updateBadgePosition,
    dispose
  }
}
