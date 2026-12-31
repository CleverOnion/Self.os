import { EXTENDED_CAPABILITY_CATALOG } from './capability-registry.js'

const SKILLS_API = '/api/skills'
const RUNS_API = '/api/runs'
const ENGINE_API = '/api/engine'
const FEED_API = '/api/feed'
const RUNTIME_API = '/api/runtime'

const CAP_LABEL_MAP = new Map(EXTENDED_CAPABILITY_CATALOG.map(c => [c.id, c.label]))

const COLOR_PRESETS = [
  { value: '0x388bff', label: '蔚蓝' },
  { value: '0x49bc94', label: '青绿' },
  { value: '0xae8aff', label: '丁香' },
  { value: '0xff712c', label: '暖橙' },
  { value: '0xffb51b', label: '琥珀' },
  { value: '0xff6582', label: '珊瑚' }
]

const ACCESSORY_PRESETS = [
  { value: 'antenna', label: '单天线' },
  { value: 'ears', label: '双圆耳' },
  { value: 'halo', label: '顶环' },
  { value: 'none', label: '极简' }
]

const CLI_COMMANDS = [
  { value: '', label: '未选择' },
  { value: 'codex', label: 'codex' },
  { value: 'claude', label: 'claude' },
  { value: 'gemini', label: 'gemini' },
  { value: 'ollama', label: 'ollama' }
]

const FEED_TYPE_LABELS = {
  runtime: '成员',
  run: '运行',
  memory: '记忆',
  engine: '引擎',
  system: '系统'
}

const TIER_LABELS = {
  micro: '微观',
  macro: '宏观',
  test: '测试'
}

const ROUTE_FIELDS = [
  { key: 'default', field: 'defaultSlotId', label: '默认模型' },
  { key: 'micro', field: 'microSlotId', label: '微观高频轻量' },
  { key: 'macro', field: 'macroSlotId', label: '宏观深度造物' }
]

function createEmptySlotDraft() {
  return {
    editingSlotId: null,
    editingProtocol: 'openai-compatible',
    name: '',
    baseUrl: '',
    model: '',
    dailyLimit: '20',
    timeoutMs: '30000',
    enabled: true,
    clearApiKey: false,
    dirty: false
  }
}

function hasPoolData(snap) {
  return Boolean(
    snap && (
      Array.isArray(snap.slots) ||
      (snap.routes && typeof snap.routes === 'object') ||
      (snap.ledger && typeof snap.ledger === 'object')
    )
  )
}

function formatEndpointSummary(slot) {
  if (!slot) return ''
  if (slot.protocol === 'local-cli') return slot.cliCommand ? `本机 CLI · ${slot.cliCommand}` : '本机 CLI'
  if (slot.protocol === 'mock') return '内置 Mock'
  const raw = slot.baseUrl || slot.endpoint || ''
  if (!raw) return 'OpenAI 兼容 · 未填端点'
  try {
    const u = new URL(raw)
    return `OpenAI 兼容 · ${u.host}`
  } catch {
    return `OpenAI 兼容 · ${raw}`
  }
}

function formatLastTest(lastTest) {
  if (!lastTest || typeof lastTest !== 'object') return '尚未测试'
  const msg = String(lastTest.message || (lastTest.ok ? '连通成功' : '测试失败'))
  const ms = Number.isFinite(lastTest.latencyMs) ? ` · ${lastTest.latencyMs}ms` : ''
  return `${msg}${ms}`
}

function el(doc, tag, className, text) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function formatTime(iso) {
  if (typeof iso !== 'string' || !iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 19)
  const pad = n => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function makeEmergentId() {
  const stamp = Date.now().toString(36)
  const rand = Math.random().toString(36).slice(2, 6)
  return `agent-em-${stamp}${rand}`.slice(0, 38)
}

export function renderSchemaForm(doc, skill, { onSubmit = () => {}, disabled = false, draft = null } = {}) {
  const form = el(doc, 'form', 'uh-schema-form')
  form.dataset.skillForm = skill?.id || ''

  const fields = Array.isArray(skill?.inputSchema) ? skill.inputSchema : []
  const draftObj = draft && typeof draft === 'object' ? draft : {}
  const controls = new Map()

  const errBox = el(doc, 'p', 'uh-form-error')
  errBox.dataset.schemaError = 'true'
  errBox.setAttribute('role', 'alert')
  errBox.hidden = true

  for (const field of fields) {
    const wrap = el(doc, 'label', 'uh-field')
    const labelText = field.required ? `${field.label} *` : field.label
    wrap.append(el(doc, 'span', 'uh-field-label', labelText))

    let input
    const initialValue = Object.hasOwn(draftObj, field.key)
      ? String(draftObj[field.key] ?? '')
      : String(field.defaultValue ?? '')

    if (field.type === 'textarea') {
      input = el(doc, 'textarea', 'uh-textarea')
      input.rows = 3
      input.value = initialValue
      if (field.placeholder) input.placeholder = field.placeholder
      if (Number.isInteger(field.maxLength)) input.setAttribute('maxlength', String(field.maxLength))
    } else if (field.type === 'select') {
      input = el(doc, 'select', 'uh-select')
      for (const opt of field.options ?? []) {
        const optionEl = el(doc, 'option', '', opt.label ?? opt.value)
        optionEl.value = String(opt.value)
        input.append(optionEl)
      }
      input.value = initialValue || String(field.options?.[0]?.value ?? '')
    } else if (field.type === 'number') {
      input = el(doc, 'input', 'uh-input')
      input.type = 'number'
      input.value = initialValue
      if (field.placeholder) input.placeholder = field.placeholder
      if (field.min !== undefined) input.setAttribute('min', String(field.min))
      if (field.max !== undefined) input.setAttribute('max', String(field.max))
      if (field.step !== undefined) input.setAttribute('step', String(field.step))
    } else {
      input = el(doc, 'input', 'uh-input')
      input.type = 'text'
      input.value = initialValue
      if (field.placeholder) input.placeholder = field.placeholder
      if (Number.isInteger(field.maxLength)) input.setAttribute('maxlength', String(field.maxLength))
    }

    input.name = field.key
    input.dataset.fieldKey = field.key
    input.disabled = Boolean(disabled)
    if (field.required) input.required = true

    const syncDraft = () => {
      draftObj[field.key] = String(input.value ?? '')
      if (!errBox.hidden) {
        errBox.hidden = true
        errBox.textContent = ''
      }
    }
    input.addEventListener('input', syncDraft)
    input.addEventListener('change', syncDraft)

    controls.set(field.key, { field, input })
    wrap.append(input)
    form.append(wrap)
  }

  const actions = el(doc, 'div', 'uh-form-actions')
  const submitBtn = el(doc, 'button', 'cta uh-submit-btn', '执行技能')
  submitBtn.type = 'submit'
  submitBtn.dataset.skillSubmit = skill?.id || ''
  submitBtn.disabled = Boolean(disabled)
  actions.append(submitBtn)

  form.append(errBox, actions)

  form.addEventListener('submit', async e => {
    e.preventDefault()
    if (disabled) return
    const values = {}
    for (const { field, input } of controls.values()) {
      const raw = String(input.value ?? '')
      draftObj[field.key] = raw
      const val = field.type === 'select' ? raw : raw.trim()
      if (field.required && !val) {
        errBox.textContent = `请填写必填参数：${field.label}。`
        errBox.hidden = false
        return
      }
      if (field.type !== 'select' && Number.isInteger(field.maxLength) && val.length > field.maxLength) {
        errBox.textContent = `参数「${field.label}」长度不能超过 ${field.maxLength} 字符。`
        errBox.hidden = false
        return
      }
      values[field.key] = val
    }
    errBox.hidden = true
    errBox.textContent = ''
    await onSubmit(values)
  })

  return form
}

export function renderRunResult(doc, run) {
  const box = el(doc, 'div', 'uh-run-result')
  const status = run?.status === 'failed' ? 'failed' : 'completed'
  const kind = run?.outputKind || 'markdown'
  box.dataset.runStatus = status
  box.dataset.outputKind = kind

  const head = el(doc, 'div', 'uh-run-head')
  const badge = el(doc, 'span', 'uh-run-pill', status === 'failed' ? '执行未完成' : '已完成')
  badge.dataset.status = status
  head.append(badge)
  if (run?.finishedAt || run?.createdAt) {
    head.append(el(doc, 'small', 'uh-run-time', formatTime(run.finishedAt || run.createdAt)))
  }
  box.append(head)

  if (status === 'failed') {
    const err = el(doc, 'p', 'uh-run-error', String(run?.error || '技能执行失败。'))
    err.setAttribute('role', 'alert')
    box.append(err)
    return box
  }

  if (kind === 'sandbox-app') {
    const placeholder = el(
      doc,
      'div',
      'uh-sandbox-placeholder',
      '沙箱应用视口占位（将在 Phase 4 接入隔离渲染）。'
    )
    box.append(placeholder)
    return box
  }

  if (kind === 'metrics') {
    const grid = el(doc, 'div', 'uh-metrics-grid')
    const out = run?.output && typeof run.output === 'object' ? run.output : {}
    for (const [k, v] of Object.entries(out)) {
      const card = el(doc, 'div', 'uh-metric-card')
      card.append(el(doc, 'small', '', k), el(doc, 'strong', '', String(v)))
      grid.append(card)
    }
    if (!Object.keys(out).length) {
      grid.append(el(doc, 'small', '', '暂无指标数据。'))
    }
    box.append(grid)
    return box
  }

  if (kind === 'json') {
    const pre = el(doc, 'pre', 'uh-run-pre')
    let formatted = ''
    try {
      formatted = typeof run?.output === 'string'
        ? run.output
        : JSON.stringify(run?.output ?? {}, null, 2)
    } catch {
      formatted = String(run?.output ?? '')
    }
    pre.textContent = formatted
    box.append(pre)
    return box
  }

  if (kind === 'log') {
    const pre = el(doc, 'pre', 'uh-run-pre uh-run-log')
    const lines = Array.isArray(run?.output)
      ? run.output.map(item => String(item)).join('\n')
      : String(run?.output ?? '')
    pre.textContent = lines
    box.append(pre)
    return box
  }

  // Default: safe plain-text markdown presentation
  const body = el(doc, 'pre', 'uh-run-markdown')
  body.textContent = String(run?.output ?? '')
  box.append(body)
  return box
}

export function createUniversalHost({
  enabled = false,
  doc = typeof document !== 'undefined' ? document : null,
  readInboxPending = null,
  getMemoryView = () => null,
  getRuntimeState = () => null,
  onRegisterEmergent = null,
  onRetireEmergent = null,
  onSkillsLoaded = null,
  onRuntimeRefresh = null,
  fetch: fetchImpl = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null,
  setTimeout: setTimeoutImpl = globalThis.setTimeout?.bind(globalThis),
  clearTimeout: clearTimeoutImpl = globalThis.clearTimeout?.bind(globalThis)
} = {}) {
  let disposed = false
  let skillsCache = []
  let skillsLoaded = false
  let skillsPromise = null

  let engineSnapshot = null
  let engineError = ''
  let engineNotice = ''
  let engineGetSeq = 0
  let engineGetBusy = false
  let engineWriteBusy = false
  let engineWriteChain = Promise.resolve()
  const testingSlotIds = new Set()
  let slotDraft = createEmptySlotDraft()
  let legacyOpen = false
  let legacyOpenExplicit = false
  let engineShell = null

  let feedSnapshot = null
  let feedError = ''
  let feedBusy = false

  let hubContainer = null
  let hubTab = 'memory'
  let hubNodes = null

  const skillDrafts = new Map()
  const skillStates = new Map()
  const mountedSkillSlots = new Map()
  let emergenceContainer = null
  let emergenceSignature = ''

  async function readJsonSafe(res) {
    try {
      return await res.json()
    } catch {
      return null
    }
  }

  async function ensureSkillsLoaded() {
    if (!enabled || !fetchImpl || disposed) return []
    if (skillsLoaded) return skillsCache
    if (skillsPromise) return skillsPromise
    skillsPromise = (async () => {
      try {
        const res = await fetchImpl(SKILLS_API, { cache: 'no-store' })
        const data = await readJsonSafe(res)
        if (res.ok && Array.isArray(data?.skills)) {
          skillsCache = data.skills
          skillsLoaded = true
          if (typeof onSkillsLoaded === 'function') onSkillsLoaded(skillsCache)
        }
      } catch {
        // Keep skills cache empty and retry next time
      } finally {
        skillsPromise = null
      }
      return skillsCache
    })()
    return skillsPromise
  }

  function getSkillById(skillId) {
    return skillsCache.find(s => s.id === skillId) || null
  }

  function isFocusInside(node) {
    const active = doc?.activeElement
    return Boolean(active && node && typeof node.contains === 'function' && node.contains(active))
  }

  function isStorageBlocked() {
    return Boolean(engineSnapshot?.storageBlocked)
  }

  function applyEngineSnapshot(incoming, { isGet = false, reqSeq = 0 } = {}) {
    if (!incoming || typeof incoming !== 'object') return false
    if (isGet && reqSeq !== engineGetSeq) return false
    const curRev = Number.isInteger(engineSnapshot?.revision) ? engineSnapshot.revision : -1
    const nextRev = Number.isInteger(incoming.revision) ? incoming.revision : -1
    if (engineSnapshot && nextRev >= 0 && curRev >= 0 && nextRev < curRev) {
      return false
    }
    if (!isGet) {
      engineGetSeq += 1
    }
    engineSnapshot = incoming
    if (incoming.storageBlocked) {
      engineError = incoming.error || '引擎配置处于保护状态。'
    } else if (isGet) {
      engineError = ''
    }
    return true
  }

  function enqueueEngineWrite(task) {
    const run = () => task()
    const next = engineWriteChain.then(run, run)
    engineWriteChain = next.catch(() => {})
    return next
  }

  async function loadEngine() {
    if (!enabled || !fetchImpl || disposed) return
    const reqSeq = ++engineGetSeq
    engineGetBusy = true
    engineError = engineSnapshot?.storageBlocked ? (engineSnapshot.error || '引擎配置处于保护状态。') : ''
    renderEnginePane()
    try {
      const res = await fetchImpl(ENGINE_API, { cache: 'no-store' })
      const data = await readJsonSafe(res)
      if (disposed || reqSeq !== engineGetSeq) return
      if (res.ok && data && typeof data === 'object') {
        applyEngineSnapshot(data, { isGet: true, reqSeq })
      } else {
        engineError = data?.error || `引擎状态读取失败（${res.status}）。`
      }
    } catch {
      if (disposed || reqSeq !== engineGetSeq) return
      engineError = '无法连接本地引擎配置接口。'
    } finally {
      if (reqSeq === engineGetSeq) {
        engineGetBusy = false
        renderEnginePane()
      }
    }
  }

  async function runEngineAction(payload, { notice = '', rebuildSlotForm = false, clearSlotPassword = false, isTestSlotId = null, onSuccess = null } = {}) {
    if (!enabled || !fetchImpl || disposed) return { ok: false, data: null }
    return enqueueEngineWrite(async () => {
      if (disposed) return { ok: false, data: null }
      engineWriteBusy = true
      engineError = ''
      engineNotice = ''
      let succeeded = false
      let shouldRebuildSlotForm = false
      if (isTestSlotId) testingSlotIds.add(isTestSlotId)
      renderEnginePane()
      try {
        const res = await fetchImpl(ENGINE_API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          cache: 'no-store'
        })
        const data = await readJsonSafe(res)
        if (disposed) return { ok: false, data }
        const incomingSnap = data && typeof data === 'object'
          ? (data.snapshot && typeof data.snapshot === 'object' ? data.snapshot : null)
          : null
        if (incomingSnap) {
          applyEngineSnapshot(incomingSnap)
        }
        if (res.ok && data && data.ok !== false) {
          succeeded = true
          if (payload.action === 'test_slot' && data.test) {
            const label = formatLastTest(data.test)
            if (data.test.ok) {
              engineNotice = `连通测试完成：${label}`
            } else {
              engineError = `连通测试未通过：${label}`
            }
          } else if (notice) {
            engineNotice = notice
          }
          if (clearSlotPassword) {
            slotDraft = createEmptySlotDraft()
            shouldRebuildSlotForm = Boolean(rebuildSlotForm)
          }
          if (typeof onSuccess === 'function') {
            if (onSuccess(data) === true) shouldRebuildSlotForm = true
          }
          return { ok: true, data }
        }
        engineError = data?.error || engineSnapshot?.error || `操作失败（${res.status}）。`
        return { ok: false, data }
      } catch {
        engineError = '无法连接本地引擎配置接口。'
        return { ok: false, data: null }
      } finally {
        if (isTestSlotId) testingSlotIds.delete(isTestSlotId)
        engineWriteBusy = false
        if (!disposed) {
          renderEnginePane({ rebuildSlotForm: Boolean(succeeded && shouldRebuildSlotForm) })
        }
      }
    })
  }

  async function saveEngine(payload) {
    if (!enabled || !fetchImpl || disposed) return false
    return enqueueEngineWrite(async () => {
      if (disposed) return false
      engineWriteBusy = true
      engineError = ''
      engineNotice = ''
      renderEnginePane()
      try {
        const res = await fetchImpl(ENGINE_API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          cache: 'no-store'
        })
        const data = await readJsonSafe(res)
        if (disposed) return false
        if (res.ok && data && typeof data === 'object') {
          applyEngineSnapshot(data)
          engineNotice = payload.clearApiKey ? '已清除已存密钥。' : '引擎配置已保存。'
          return true
        }
        if (data?.snapshot && typeof data.snapshot === 'object') {
          applyEngineSnapshot(data.snapshot)
        }
        engineError = data?.error || `保存失败（${res.status}）。`
        return false
      } catch {
        engineError = '无法连接本地引擎配置接口。'
        return false
      } finally {
        engineWriteBusy = false
        if (!disposed) renderEnginePane()
      }
    })
  }

  async function loadFeed() {
    if (!enabled || !fetchImpl || disposed) return
    feedBusy = true
    feedError = ''
    renderFeedPane()
    try {
      const res = await fetchImpl(FEED_API, { cache: 'no-store' })
      const data = await readJsonSafe(res)
      if (res.ok && data && Array.isArray(data.items)) {
        feedSnapshot = data
        feedError = data.storageBlocked ? (data.error || '动态存储处于保护状态。') : ''
      } else {
        feedError = data?.error || `动态读取失败（${res.status}）。`
      }
    } catch {
      feedError = '无法连接世界动态接口。'
    } finally {
      feedBusy = false
      renderFeedPane()
    }
  }

  function unmountMemoryPane() {
    const mv = getMemoryView?.()
    if (!mv) return
    try { mv.unmountMode?.('intake') } catch {}
    try { mv.unmountMode?.('curate') } catch {}
  }

  function renderMemoryPane() {
    if (!hubNodes) return
    const pane = hubNodes.memoryPane
    pane.replaceChildren()
    const mv = getMemoryView?.()
    if (!mv) {
      pane.append(el(doc, 'p', 'uh-empty', '共享记忆视图尚未就绪，请先确认本地运行时已连接。'))
      return
    }
    const intakeCard = el(doc, 'div', 'uh-memory-slot')
    intakeCard.dataset.hubMemorySlot = 'intake'
    const curateCard = el(doc, 'div', 'uh-memory-slot')
    curateCard.dataset.hubMemorySlot = 'curate'
    pane.append(intakeCard, curateCard)
    mv.mountMode?.(intakeCard, 'intake')
    mv.mountMode?.(curateCard, 'curate')
  }

  function ensureEngineShell() {
    if (!hubNodes) return null
    const pane = hubNodes.enginePane
    if (engineShell && engineShell.pane === pane) return engineShell

    pane.replaceChildren()
    const budgetSection = el(doc, 'div', 'uh-budget-section')
    const alertSection = el(doc, 'div', 'uh-alert-section')
    const routesSection = el(doc, 'div', 'uh-routes-section')
    const poolSection = el(doc, 'div', 'uh-pool-section-wrap')
    const slotFormSection = el(doc, 'div', 'uh-slot-form-wrap')
    const legacySection = el(doc, 'div', 'uh-legacy-wrap')
    const auditSection = el(doc, 'div', 'uh-audit-section')

    pane.append(
      budgetSection,
      alertSection,
      routesSection,
      poolSection,
      slotFormSection,
      legacySection,
      auditSection
    )

    engineShell = {
      pane,
      budgetSection,
      alertSection,
      routesSection,
      poolSection,
      slotFormSection,
      legacySection,
      auditSection,
      globalForm: null,
      globalEnabledCheck: null,
      globalLimitInput: null,
      globalSaveBtn: null,
      slotFormNodes: null,
      legacyDetails: null,
      legacyNodes: null
    }
    return engineShell
  }

  function renderBudgetSection(shell, snap, { poolMode, blocked, disabled }) {
    const used = poolMode && Number.isInteger(snap?.ledger?.globalUsedToday)
      ? snap.ledger.globalUsedToday
      : (Number.isInteger(snap?.usedToday) ? snap.usedToday : 0)
    const limit = poolMode && Number.isInteger(snap?.ledger?.globalDailyLimit)
      ? snap.ledger.globalDailyLimit
      : (Number.isInteger(snap?.dailyLimit) ? snap.dailyLimit : 20)
    const slots = Array.isArray(snap?.slots) ? snap.slots : []
    const anyKey = Boolean(snap?.hasApiKey || slots.some(s => s?.hasApiKey))

    if (shell.globalForm && isFocusInside(shell.globalForm)) {
      if (shell.budgetSummaryText) {
        shell.budgetSummaryText.textContent = `今日已用 ${used} / ${limit}（按本机自然日重置）`
      }
      if (shell.keyBadgeEl) {
        shell.keyBadgeEl.textContent = anyKey ? '已配置密钥' : '未配置密钥'
        shell.keyBadgeEl.dataset.configured = anyKey ? 'true' : 'false'
      }
      if (shell.globalEnabledCheck) shell.globalEnabledCheck.disabled = disabled
      if (shell.globalLimitInput) shell.globalLimitInput.disabled = disabled
      if (shell.globalSaveBtn) shell.globalSaveBtn.disabled = disabled
      return
    }

    const sec = shell.budgetSection
    sec.replaceChildren()

    const budgetCard = el(doc, 'div', 'uh-budget-card')
    const budgetSummaryText = el(doc, 'strong', '', `今日已用 ${used} / ${limit}（按本机自然日重置）`)
    const keyBadgeEl = el(doc, 'span', 'uh-key-badge', anyKey ? '已配置密钥' : '未配置密钥')
    keyBadgeEl.dataset.configured = anyKey ? 'true' : 'false'
    budgetCard.append(budgetSummaryText, keyBadgeEl)
    sec.append(budgetCard)
    shell.budgetSummaryText = budgetSummaryText
    shell.keyBadgeEl = keyBadgeEl

    if (poolMode) {
      const globalForm = el(doc, 'form', 'uh-global-form')
      globalForm.dataset.poolGlobalForm = 'true'

      const enabledLabel = el(doc, 'label', 'uh-check-row')
      const enabledCheck = el(doc, 'input')
      enabledCheck.type = 'checkbox'
      enabledCheck.dataset.poolGlobalEnabled = 'true'
      enabledCheck.checked = Boolean(snap?.enabled)
      enabledCheck.disabled = disabled
      enabledLabel.append(enabledCheck, el(doc, 'span', '', '启用全局推理总开关'))

      const limitWrap = el(doc, 'label', 'uh-global-limit-wrap')
      limitWrap.append(el(doc, 'span', '', '全局日预算（1~500）'))
      const limitInput = el(doc, 'input', 'uh-input')
      limitInput.type = 'number'
      limitInput.dataset.poolGlobalLimit = 'true'
      limitInput.setAttribute('min', '1')
      limitInput.setAttribute('max', '500')
      limitInput.value = String(limit)
      limitInput.disabled = disabled
      limitWrap.append(limitInput)

      const saveBtn = el(doc, 'button', 'cta uh-btn-sm', '保存总控')
      saveBtn.type = 'submit'
      saveBtn.disabled = disabled

      globalForm.append(enabledLabel, limitWrap, saveBtn)
      globalForm.addEventListener('submit', async e => {
        e.preventDefault()
        if (isStorageBlocked() || engineWriteBusy) return
        const parsedLimit = Number.parseInt(String(limitInput.value || '').trim(), 10)
        const payload = {
          action: 'set_global_budget',
          enabled: Boolean(enabledCheck.checked),
          globalDailyLimit: Number.isInteger(parsedLimit) ? parsedLimit : limit
        }
        await runEngineAction(payload, { notice: '全局总控与日预算已更新。' })
      })

      sec.append(globalForm)
      shell.globalForm = globalForm
      shell.globalEnabledCheck = enabledCheck
      shell.globalLimitInput = limitInput
      shell.globalSaveBtn = saveBtn
    } else {
      shell.globalForm = null
      shell.globalEnabledCheck = null
      shell.globalLimitInput = null
      shell.globalSaveBtn = null
    }

    const authGuide = el(doc, 'div', 'uh-budget-card')
    authGuide.append(el(doc, 'small', 'uh-subhead', '数据来源授权可在「记忆」页集中管理与撤销'))
    const gotoMemBtn = el(doc, 'button', 'cta ghost uh-btn-sm', '前往记忆来源授权')
    gotoMemBtn.type = 'button'
    gotoMemBtn.dataset.hubGotoMemory = 'true'
    gotoMemBtn.addEventListener('click', () => applyHubTab('memory'))
    authGuide.append(gotoMemBtn)
    sec.append(authGuide)
  }

  function renderAlertSection(shell) {
    const sec = shell.alertSection
    sec.replaceChildren()
    const displayError = engineSnapshot?.storageBlocked
      ? (engineSnapshot.error || engineError || '引擎配置处于保护状态。')
      : engineError
    if (displayError) {
      const err = el(doc, 'p', 'uh-form-error', displayError)
      err.setAttribute('role', 'alert')
      sec.append(err)
    }
    if (engineNotice) {
      const note = el(doc, 'p', 'uh-form-notice', engineNotice)
      note.setAttribute('role', 'status')
      sec.append(note)
    }
  }

  function renderRoutesSection(shell, snap, { showRoutes, disabled, blocked }) {
    const sec = shell.routesSection
    sec.replaceChildren()
    if (!showRoutes) {
      sec.hidden = true
      return
    }
    sec.hidden = false
    const slots = Array.isArray(snap?.slots) ? snap.slots : []
    const routes = snap?.routes && typeof snap.routes === 'object' ? snap.routes : {}

    const card = el(doc, 'div', 'uh-routes-card')
    card.dataset.modelRoutes = 'true'
    card.append(el(doc, 'small', 'uh-subhead', '分层路由热切换（修改即生效）'))

    const grid = el(doc, 'div', 'uh-routes-grid')
    for (const def of ROUTE_FIELDS) {
      const wrap = el(doc, 'label', 'uh-field')
      wrap.append(el(doc, 'span', 'uh-field-label', def.label))
      const sel = el(doc, 'select', 'uh-select')
      sel.dataset.routeSelect = def.key
      const emptyOpt = el(doc, 'option', '', '未指定（自动回退）')
      emptyOpt.value = ''
      sel.append(emptyOpt)
      for (const s of slots) {
        const modelText = s.model ? ` · ${s.model}` : ''
        const stateText = s.enabled ? '' : '（已停用）'
        const opt = el(doc, 'option', '', `${s.name || s.id}${modelText}${stateText}`)
        opt.value = s.id
        sel.append(opt)
      }
      sel.value = typeof routes[def.field] === 'string' ? routes[def.field] : ''
      sel.disabled = disabled || slots.length === 0
      sel.addEventListener('change', async () => {
        if (blocked || engineWriteBusy) return
        const nextVal = String(sel.value || '')
        await runEngineAction(
          { action: 'set_routes', [def.field]: nextVal },
          { notice: `已更新「${def.label}」路由。` }
        )
      })
      wrap.append(sel)
      grid.append(wrap)
    }

    card.append(grid)
    sec.append(card)
  }

  function renderPoolSection(shell, snap, { showPool, disabled, blocked }) {
    const sec = shell.poolSection
    sec.replaceChildren()
    if (!showPool) {
      sec.hidden = true
      return
    }
    sec.hidden = false

    const wrap = el(doc, 'div', 'uh-pool-section')
    wrap.dataset.modelPool = 'true'
    wrap.append(el(doc, 'small', 'uh-subhead', '热插拔模型槽位'))

    const slots = Array.isArray(snap?.slots) ? snap.slots : []
    if (!slots.length) {
      wrap.append(el(doc, 'p', 'uh-empty', '尚未配置模型槽位，可在下方添加 OpenAI 兼容 API Key。'))
      sec.append(wrap)
      return
    }

    const list = el(doc, 'div', 'uh-pool-list')
    const globalEnabled = Boolean(snap?.enabled)

    for (const slot of slots) {
      const card = el(doc, 'div', 'uh-slot-card')
      card.dataset.slotCard = slot.id
      card.dataset.enabled = slot.enabled ? 'true' : 'false'

      const top = el(doc, 'div', 'uh-slot-top')
      const titleWrap = el(doc, 'div', 'uh-slot-title-wrap')
      titleWrap.append(
        el(doc, 'strong', '', slot.name || slot.id),
        el(doc, 'span', 'uh-slot-model', slot.model || slot.cliCommand || slot.protocol || '')
      )
      const stateBadge = el(doc, 'span', 'uh-slot-state', slot.enabled ? '已启用' : '已停用')
      stateBadge.dataset.enabled = slot.enabled ? 'true' : 'false'
      top.append(titleWrap, stateBadge)
      card.append(top)

      const meta = el(doc, 'div', 'uh-slot-meta')
      const keyLabel = slot.hasApiKey ? `已存 (${slot.keyFingerprint || '***'})` : '未存密钥'
      meta.append(
        el(doc, 'span', '', formatEndpointSummary(slot)),
        el(doc, 'span', '', keyLabel),
        el(doc, 'span', '', `今日 ${slot.usedToday ?? 0} / ${slot.dailyLimit ?? 20}`)
      )
      card.append(meta)

      const testText = formatLastTest(slot.lastTest)
      const testBadge = el(doc, 'small', 'uh-slot-test-badge', testText)
      if (slot.lastTest) {
        testBadge.dataset.ok = slot.lastTest.ok ? 'true' : 'false'
      }
      card.append(testBadge)

      const actions = el(doc, 'div', 'uh-slot-actions')

      const toggleBtn = el(doc, 'button', 'cta ghost uh-btn-sm', slot.enabled ? '停用' : '启用')
      toggleBtn.type = 'button'
      toggleBtn.dataset.slotToggle = slot.id
      toggleBtn.disabled = disabled
      toggleBtn.addEventListener('click', async () => {
        if (blocked || engineWriteBusy) return
        await runEngineAction(
          { action: 'toggle_slot', slotId: slot.id, enabled: !slot.enabled },
          { notice: slot.enabled ? `已停用槽位「${slot.name || slot.id}」。` : `已启用槽位「${slot.name || slot.id}」。` }
        )
      })
      actions.append(toggleBtn)

      const isCli = slot.protocol === 'local-cli'
      const isTesting = testingSlotIds.has(slot.id)
      const canTest = !isCli && globalEnabled && Boolean(slot.enabled)
      const testBtn = el(doc, 'button', 'cta ghost uh-btn-sm', isTesting ? '测试中…' : '测试连通')
      testBtn.type = 'button'
      testBtn.dataset.slotTest = slot.id
      testBtn.disabled = disabled || isTesting || !canTest
      if (isCli) {
        testBtn.setAttribute('title', 'CLI 暂不支持自动探活')
      } else if (!globalEnabled || !slot.enabled) {
        testBtn.setAttribute('title', '请先启用全局总开关与该槽位')
      }
      testBtn.addEventListener('click', async () => {
        if (blocked || engineWriteBusy || !canTest) return
        await runEngineAction(
          { action: 'test_slot', slotId: slot.id },
          { isTestSlotId: slot.id }
        )
      })
      actions.append(testBtn)

      const editBtn = el(doc, 'button', 'cta ghost uh-btn-sm', '编辑')
      editBtn.type = 'button'
      editBtn.dataset.slotEdit = slot.id
      editBtn.disabled = disabled
      if (isCli) {
        editBtn.setAttribute('title', '请前往下方折叠兼容区编辑 CLI')
      }
      editBtn.addEventListener('click', () => {
        if (blocked || engineWriteBusy) return
        if (isCli) {
          legacyOpen = true
          legacyOpenExplicit = true
          engineNotice = '本机 CLI 槽位请在下方折叠兼容区编辑（不可跨协议改写）。'
          engineError = ''
          renderEnginePane()
          return
        }
        slotDraft = {
          editingSlotId: slot.id,
          editingProtocol: slot.protocol || 'openai-compatible',
          name: String(slot.name || ''),
          baseUrl: String(slot.baseUrl || slot.endpoint || ''),
          model: String(slot.model || ''),
          dailyLimit: String(slot.dailyLimit ?? 20),
          timeoutMs: String(slot.timeoutMs ?? 30000),
          enabled: Boolean(slot.enabled),
          clearApiKey: false,
          dirty: false
        }
        engineNotice = `正在编辑槽位「${slot.name || slot.id}」（API Key 留空则保留原密钥）。`
        engineError = ''
        renderEnginePane({ rebuildSlotForm: true })
      })
      actions.append(editBtn)

      const deleteBtn = el(doc, 'button', 'cta ghost danger uh-btn-sm', '删除')
      deleteBtn.type = 'button'
      deleteBtn.dataset.slotDelete = slot.id
      deleteBtn.disabled = disabled
      deleteBtn.addEventListener('click', async () => {
        if (blocked || engineWriteBusy) return
        const wasEditing = slotDraft.editingSlotId === slot.id
        await runEngineAction(
          { action: 'delete_slot', slotId: slot.id },
          {
            notice: `已删除槽位「${slot.name || slot.id}」。`,
            onSuccess: () => {
              if (wasEditing) {
                slotDraft = createEmptySlotDraft()
                return true
              }
              return false
            }
          }
        )
      })
      actions.append(deleteBtn)

      card.append(actions)
      list.append(card)
    }

    wrap.append(list)
    sec.append(wrap)
  }

  function renderSlotFormSection(shell, snap, { showSlotForm, inputsDisabled, actionsDisabled, rebuildSlotForm }) {
    const sec = shell.slotFormSection
    if (!showSlotForm) {
      sec.hidden = true
      return
    }
    sec.hidden = false

    const editingSlot = slotDraft.editingSlotId && Array.isArray(snap?.slots)
      ? snap.slots.find(s => s.id === slotDraft.editingSlotId) || null
      : null
    const isEditing = Boolean(slotDraft.editingSlotId)
    const showClearKey = Boolean(isEditing && editingSlot?.hasApiKey)

    // Preserve DOM node, focus, and in-progress password value unless explicitly rebuilding
    if (shell.slotFormNodes && !rebuildSlotForm) {
      const n = shell.slotFormNodes
      n.nameInput.disabled = inputsDisabled
      n.baseUrlInput.disabled = inputsDisabled
      n.modelInput.disabled = inputsDisabled
      n.apiKeyInput.disabled = inputsDisabled
      n.clearApiKeyCheck.disabled = inputsDisabled
      n.clearApiKeyRow.hidden = !showClearKey
      n.dailyLimitInput.disabled = inputsDisabled
      n.timeoutMsInput.disabled = inputsDisabled
      n.enabledCheck.disabled = inputsDisabled
      n.submitBtn.disabled = actionsDisabled
      if (n.cancelBtn) n.cancelBtn.disabled = actionsDisabled
      return
    }

    sec.replaceChildren()
    const card = el(doc, 'div', 'uh-slot-form-card')

    const head = el(doc, 'div', 'uh-slot-form-head')
    head.append(el(doc, 'small', 'uh-subhead', isEditing ? `编辑模型槽位：${editingSlot?.name || slotDraft.editingSlotId}` : '新增 OpenAI 兼容模型槽位'))
    let cancelBtn = null
    if (isEditing) {
      cancelBtn = el(doc, 'button', 'cta ghost uh-btn-sm', '取消编辑')
      cancelBtn.type = 'button'
      cancelBtn.dataset.slotCancelEdit = 'true'
      cancelBtn.disabled = actionsDisabled
      cancelBtn.addEventListener('click', () => {
        slotDraft = createEmptySlotDraft()
        renderEnginePane({ rebuildSlotForm: true })
      })
      head.append(cancelBtn)
    }
    card.append(head)

    const form = el(doc, 'form', 'uh-slot-form')
    form.dataset.modelSlotForm = 'true'

    const nameWrap = el(doc, 'label', 'uh-field')
    nameWrap.append(el(doc, 'span', 'uh-field-label', '槽位名称 *'))
    const nameInput = el(doc, 'input', 'uh-input')
    nameInput.type = 'text'
    nameInput.dataset.slotField = 'name'
    nameInput.placeholder = '例如：DeepSeek 主力'
    nameInput.setAttribute('maxlength', '40')
    nameInput.value = slotDraft.name
    nameInput.disabled = inputsDisabled
    nameInput.addEventListener('input', () => { slotDraft.name = String(nameInput.value || ''); slotDraft.dirty = true })
    nameWrap.append(nameInput)

    const baseUrlWrap = el(doc, 'label', 'uh-field')
    baseUrlWrap.append(el(doc, 'span', 'uh-field-label', 'Base URL（https 或本机环回） *'))
    const baseUrlInput = el(doc, 'input', 'uh-input')
    baseUrlInput.type = 'text'
    baseUrlInput.dataset.slotField = 'baseUrl'
    baseUrlInput.placeholder = 'https://api.openai.com/v1'
    baseUrlInput.setAttribute('maxlength', '512')
    baseUrlInput.value = slotDraft.baseUrl
    baseUrlInput.disabled = inputsDisabled
    baseUrlInput.addEventListener('input', () => { slotDraft.baseUrl = String(baseUrlInput.value || ''); slotDraft.dirty = true })
    baseUrlWrap.append(baseUrlInput)

    const modelWrap = el(doc, 'label', 'uh-field')
    modelWrap.append(el(doc, 'span', 'uh-field-label', 'Model ID *'))
    const modelInput = el(doc, 'input', 'uh-input')
    modelInput.type = 'text'
    modelInput.dataset.slotField = 'model'
    modelInput.placeholder = 'gpt-4o-mini / deepseek-chat'
    modelInput.setAttribute('maxlength', '120')
    modelInput.value = slotDraft.model
    modelInput.disabled = inputsDisabled
    modelInput.addEventListener('input', () => { slotDraft.model = String(modelInput.value || ''); slotDraft.dirty = true })
    modelWrap.append(modelInput)

    const keyWrap = el(doc, 'label', 'uh-field')
    keyWrap.append(el(doc, 'span', 'uh-field-label', isEditing ? 'API Key（留空保留已存密钥）' : 'API Key（仅本机保存）'))
    const apiKeyInput = el(doc, 'input', 'uh-input')
    apiKeyInput.type = 'password'
    apiKeyInput.dataset.slotField = 'apiKey'
    apiKeyInput.placeholder = isEditing && editingSlot?.hasApiKey ? '已保存，输入新值可覆盖' : 'sk-...'
    apiKeyInput.value = ''
    apiKeyInput.disabled = inputsDisabled
    keyWrap.append(apiKeyInput)

    const clearApiKeyRow = el(doc, 'label', 'uh-check-row')
    clearApiKeyRow.hidden = !showClearKey
    const clearApiKeyCheck = el(doc, 'input')
    clearApiKeyCheck.type = 'checkbox'
    clearApiKeyCheck.dataset.slotField = 'clearApiKey'
    clearApiKeyCheck.checked = Boolean(slotDraft.clearApiKey)
    clearApiKeyCheck.disabled = inputsDisabled
    clearApiKeyCheck.addEventListener('change', () => { slotDraft.clearApiKey = Boolean(clearApiKeyCheck.checked); slotDraft.dirty = true })
    clearApiKeyRow.append(clearApiKeyCheck, el(doc, 'span', '', '清除已存密钥'))

    const grid = el(doc, 'div', 'uh-slot-form-grid')
    const limitWrap = el(doc, 'label', 'uh-field')
    limitWrap.append(el(doc, 'span', 'uh-field-label', '单槽日上限（1~500）'))
    const dailyLimitInput = el(doc, 'input', 'uh-input')
    dailyLimitInput.type = 'number'
    dailyLimitInput.dataset.slotField = 'dailyLimit'
    dailyLimitInput.setAttribute('min', '1')
    dailyLimitInput.setAttribute('max', '500')
    dailyLimitInput.value = String(slotDraft.dailyLimit || '20')
    dailyLimitInput.disabled = inputsDisabled
    dailyLimitInput.addEventListener('input', () => { slotDraft.dailyLimit = String(dailyLimitInput.value || ''); slotDraft.dirty = true })
    limitWrap.append(dailyLimitInput)

    const timeoutWrap = el(doc, 'label', 'uh-field')
    timeoutWrap.append(el(doc, 'span', 'uh-field-label', '超时毫秒（1000~120000）'))
    const timeoutMsInput = el(doc, 'input', 'uh-input')
    timeoutMsInput.type = 'number'
    timeoutMsInput.dataset.slotField = 'timeoutMs'
    timeoutMsInput.setAttribute('min', '1000')
    timeoutMsInput.setAttribute('max', '120000')
    timeoutMsInput.value = String(slotDraft.timeoutMs || '30000')
    timeoutMsInput.disabled = inputsDisabled
    timeoutMsInput.addEventListener('input', () => { slotDraft.timeoutMs = String(timeoutMsInput.value || ''); slotDraft.dirty = true })
    timeoutWrap.append(timeoutMsInput)
    grid.append(limitWrap, timeoutWrap)

    const enabledLabel = el(doc, 'label', 'uh-check-row')
    const enabledCheck = el(doc, 'input')
    enabledCheck.type = 'checkbox'
    enabledCheck.dataset.slotField = 'enabled'
    enabledCheck.checked = Boolean(slotDraft.enabled)
    enabledCheck.disabled = inputsDisabled
    enabledCheck.addEventListener('change', () => { slotDraft.enabled = Boolean(enabledCheck.checked); slotDraft.dirty = true })
    enabledLabel.append(enabledCheck, el(doc, 'span', '', '保存后立即启用此槽位'))

    const actions = el(doc, 'div', 'uh-form-actions')
    const submitBtn = el(doc, 'button', 'cta', isEditing ? '保存槽位修改' : '添加模型槽位')
    submitBtn.type = 'submit'
    submitBtn.disabled = actionsDisabled
    actions.append(submitBtn)

    form.append(nameWrap, baseUrlWrap, modelWrap, keyWrap, clearApiKeyRow, grid, enabledLabel, actions)
    form.addEventListener('submit', async e => {
      e.preventDefault()
      if (isStorageBlocked() || engineWriteBusy) return
      const name = String(nameInput.value || '').trim()
      const baseUrl = String(baseUrlInput.value || '').trim()
      const model = String(modelInput.value || '').trim()
      const dailyLimit = Number.parseInt(String(dailyLimitInput.value || '').trim(), 10)
      const timeoutMs = Number.parseInt(String(timeoutMsInput.value || '').trim(), 10)
      const keyVal = String(apiKeyInput.value || '').trim()
      const clearKey = Boolean(clearApiKeyCheck.checked && !clearApiKeyRow.hidden)

      const payload = {
        action: 'upsert_slot',
        name,
        protocol: isEditing ? (slotDraft.editingProtocol || 'openai-compatible') : 'openai-compatible',
        baseUrl,
        model,
        enabled: Boolean(enabledCheck.checked),
        dailyLimit: Number.isInteger(dailyLimit) ? dailyLimit : 20,
        timeoutMs: Number.isInteger(timeoutMs) ? timeoutMs : 30000
      }
      if (isEditing) payload.id = slotDraft.editingSlotId
      if (clearKey) {
        payload.clearApiKey = true
      } else if (keyVal) {
        payload.apiKey = keyVal
      }

      const res = await runEngineAction(payload, {
        notice: isEditing ? '槽位配置已更新。' : '模型槽位已添加。',
        clearSlotPassword: true,
        rebuildSlotForm: true
      })
      if (res.ok) {
        apiKeyInput.value = ''
      }
    })

    card.append(form)
    sec.append(card)

    shell.slotFormNodes = {
      form,
      nameInput,
      baseUrlInput,
      modelInput,
      apiKeyInput,
      clearApiKeyRow,
      clearApiKeyCheck,
      dailyLimitInput,
      timeoutMsInput,
      enabledCheck,
      submitBtn,
      cancelBtn
    }
  }

  function renderLegacySection(shell, snap, { showPool, disabled, blocked }) {
    const limit = Number.isInteger(snap?.dailyLimit) ? snap.dailyLimit : 20
    const shouldBeOpen = legacyOpenExplicit ? legacyOpen : !showPool

    if (!shell.legacyDetails) {
      const details = el(doc, 'details', 'uh-legacy-details')
      details.dataset.legacyEngineDetails = 'true'
      details.open = shouldBeOpen
      details.addEventListener('toggle', () => {
        legacyOpen = Boolean(details.open)
        legacyOpenExplicit = true
      })
      details.append(el(doc, 'summary', 'uh-legacy-summary', '兼容配置（本机 CLI 与旧版单引擎表单）'))

      const form = el(doc, 'form', 'uh-engine-form')
      form.dataset.engineForm = 'true'

      const enabledLabel = el(doc, 'label', 'uh-check-row')
      const enabledCheck = el(doc, 'input')
      enabledCheck.type = 'checkbox'
      enabledCheck.dataset.engineField = 'enabled'
      enabledLabel.append(enabledCheck, el(doc, 'span', '', '启用本机推理引擎'))
      form.append(enabledLabel)

      const providerWrap = el(doc, 'label', 'uh-field')
      providerWrap.append(el(doc, 'span', 'uh-field-label', '引擎模式'))
      const providerSelect = el(doc, 'select', 'uh-select')
      providerSelect.dataset.engineField = 'provider'
      for (const opt of [
        { value: 'none', label: '关闭（none）' },
        { value: 'local-cli', label: '本机 CLI（local-cli）' },
        { value: 'openai-compatible', label: 'OpenAI 兼容接口（openai-compatible）' }
      ]) {
        const o = el(doc, 'option', '', opt.label)
        o.value = opt.value
        providerSelect.append(o)
      }
      providerWrap.append(providerSelect)
      form.append(providerWrap)

      const cliWrap = el(doc, 'label', 'uh-field')
      cliWrap.append(el(doc, 'span', 'uh-field-label', 'CLI 命令白名单'))
      const cliSelect = el(doc, 'select', 'uh-select')
      cliSelect.dataset.engineField = 'cliCommand'
      for (const opt of CLI_COMMANDS) {
        const o = el(doc, 'option', '', opt.label)
        o.value = opt.value
        cliSelect.append(o)
      }
      cliWrap.append(cliSelect)
      form.append(cliWrap)

      const endpointWrap = el(doc, 'label', 'uh-field')
      endpointWrap.append(el(doc, 'span', 'uh-field-label', '接口地址（仅 https 或本机环回）'))
      const endpointInput = el(doc, 'input', 'uh-input')
      endpointInput.type = 'text'
      endpointInput.dataset.engineField = 'endpoint'
      endpointInput.placeholder = 'http://127.0.0.1:11434/v1/chat/completions'
      endpointWrap.append(endpointInput)
      form.append(endpointWrap)

      const modelWrap = el(doc, 'label', 'uh-field')
      modelWrap.append(el(doc, 'span', 'uh-field-label', '模型名称'))
      const modelInput = el(doc, 'input', 'uh-input')
      modelInput.type = 'text'
      modelInput.dataset.engineField = 'model'
      modelInput.placeholder = '例如：llama3 / gpt-4o-mini'
      modelWrap.append(modelInput)
      form.append(modelWrap)

      const keyWrap = el(doc, 'label', 'uh-field')
      keyWrap.append(el(doc, 'span', 'uh-field-label', 'API 密钥（留空保留已存密钥）'))
      const keyInput = el(doc, 'input', 'uh-input')
      keyInput.type = 'password'
      keyInput.dataset.engineField = 'apiKey'
      keyWrap.append(keyInput)
      form.append(keyWrap)

      const limitWrap = el(doc, 'label', 'uh-field')
      limitWrap.append(el(doc, 'span', 'uh-field-label', '每日预算上限（1 ~ 500）'))
      const limitInput = el(doc, 'input', 'uh-input')
      limitInput.type = 'number'
      limitInput.dataset.engineField = 'dailyLimit'
      limitInput.setAttribute('min', '1')
      limitInput.setAttribute('max', '500')
      limitWrap.append(limitInput)
      form.append(limitWrap)

      const actions = el(doc, 'div', 'uh-form-actions')
      const saveBtn = el(doc, 'button', 'cta', '保存配置')
      saveBtn.type = 'submit'
      actions.append(saveBtn)

      const clearBtn = el(doc, 'button', 'cta ghost danger', '清除已存密钥')
      clearBtn.type = 'button'
      clearBtn.dataset.engineClearKey = 'true'
      clearBtn.addEventListener('click', () => {
        if (isStorageBlocked() || engineWriteBusy) return
        saveEngine({ clearApiKey: true })
      })
      actions.append(clearBtn)

      form.append(actions)
      form.addEventListener('submit', async e => {
        e.preventDefault()
        if (isStorageBlocked() || engineWriteBusy) return
        const curLimit = Number.isInteger(engineSnapshot?.dailyLimit) ? engineSnapshot.dailyLimit : 20
        const parsedLimit = Number.parseInt(String(limitInput.value || '').trim(), 10)
        const payload = {
          enabled: Boolean(enabledCheck.checked),
          provider: providerSelect.value,
          cliCommand: cliSelect.value,
          endpoint: String(endpointInput.value || '').trim(),
          model: String(modelInput.value || '').trim(),
          dailyLimit: Number.isInteger(parsedLimit) ? parsedLimit : curLimit
        }
        const keyVal = String(keyInput.value || '').trim()
        if (keyVal) payload.apiKey = keyVal
        const ok = await saveEngine(payload)
        if (ok) keyInput.value = ''
      })

      details.append(form)
      shell.legacySection.replaceChildren(details)
      shell.legacyDetails = details
      shell.legacyNodes = {
        form,
        enabledCheck,
        providerSelect,
        cliSelect,
        endpointInput,
        modelInput,
        keyInput,
        limitInput,
        saveBtn,
        clearBtn
      }
    }

    const n = shell.legacyNodes
    shell.legacyDetails.open = shouldBeOpen
    n.enabledCheck.disabled = disabled
    n.providerSelect.disabled = disabled
    n.cliSelect.disabled = disabled
    n.endpointInput.disabled = disabled
    n.modelInput.disabled = disabled
    n.keyInput.disabled = disabled
    n.limitInput.disabled = disabled
    n.saveBtn.disabled = disabled
    n.clearBtn.disabled = disabled
    n.clearBtn.hidden = !snap?.hasApiKey

    if (!isFocusInside(n.form)) {
      n.enabledCheck.checked = Boolean(snap?.enabled)
      n.providerSelect.value = snap?.provider && ['none', 'local-cli', 'openai-compatible'].includes(snap.provider)
        ? snap.provider
        : 'none'
      n.cliSelect.value = snap?.cliCommand || ''
      n.endpointInput.value = snap?.endpoint || ''
      n.modelInput.value = snap?.model || ''
      n.keyInput.placeholder = snap?.hasApiKey ? '已保存，输入新值可覆盖' : '可选，仅本地保存'
      n.keyInput.value = ''
      n.limitInput.value = String(limit)
    }
  }

  function renderAuditSection(shell, snap) {
    const auditSec = shell.auditSection
    auditSec.replaceChildren()
    auditSec.append(el(doc, 'small', 'uh-subhead', '最近推理审计记录（脱敏）'))
    const auditList = Array.isArray(snap?.audit) ? snap.audit : []
    if (!auditList.length) {
      auditSec.append(el(doc, 'p', 'uh-empty', '暂无推理调用记录。'))
      return
    }
    const ul = el(doc, 'ul', 'uh-audit-list')
    for (const entry of auditList.slice(0, 15)) {
      const li = el(doc, 'li', 'uh-audit-item')
      li.dataset.ok = entry.ok ? 'true' : 'false'
      const top = el(doc, 'div', 'uh-audit-top')
      const titleParts = []
      if (entry.slotName) titleParts.push(entry.slotName)
      if (entry.tier) titleParts.push(TIER_LABELS[entry.tier] || entry.tier)
      titleParts.push(entry.skillId || 'skill')
      if (entry.model || entry.provider) titleParts.push(entry.model || entry.provider)
      top.append(
        el(doc, 'strong', '', titleParts.join(' · ')),
        el(doc, 'small', '', formatTime(entry.at))
      )
      const meta = entry.ok
        ? `成功 · ${entry.durationMs ?? 0}ms · ${entry.promptChars ?? 0}/${entry.outputChars ?? 0} 字符`
        : `失败 · ${entry.error || '执行异常'}`
      li.append(top, el(doc, 'small', '', meta))
      ul.append(li)
    }
    auditSec.append(ul)
  }

  function renderEnginePane({ rebuildSlotForm = false } = {}) {
    const shell = ensureEngineShell()
    if (!shell) return
    const snap = engineSnapshot
    const poolMode = hasPoolData(snap)
    const showPool = Array.isArray(snap?.slots)
    const showRoutes = Boolean(snap?.routes && typeof snap.routes === 'object') || showPool
    const blocked = isStorageBlocked()
    const inputsDisabled = blocked || (engineGetBusy && !snap)
    const actionsDisabled = blocked || engineWriteBusy || (engineGetBusy && !snap)

    renderBudgetSection(shell, snap, { poolMode, blocked, disabled: actionsDisabled })
    renderAlertSection(shell)
    renderRoutesSection(shell, snap, { showRoutes, disabled: actionsDisabled, blocked })
    renderPoolSection(shell, snap, { showPool, disabled: actionsDisabled, blocked })
    renderSlotFormSection(shell, snap, { showSlotForm: showPool, inputsDisabled, actionsDisabled, rebuildSlotForm })
    renderLegacySection(shell, snap, { showPool, disabled: actionsDisabled, blocked })
    renderAuditSection(shell, snap)
  }

  function renderFeedPane() {
    if (!hubNodes) return
    const pane = hubNodes.feedPane
    pane.replaceChildren()

    const head = el(doc, 'div', 'uh-feed-head')
    head.append(el(doc, 'small', 'uh-subhead', '世界动态时间线'))
    const refreshBtn = el(doc, 'button', 'cta ghost uh-btn-sm', feedBusy ? '刷新中…' : '刷新动态')
    refreshBtn.type = 'button'
    refreshBtn.dataset.feedRefresh = 'true'
    refreshBtn.disabled = feedBusy
    refreshBtn.addEventListener('click', () => loadFeed())
    head.append(refreshBtn)
    pane.append(head)

    if (feedError) {
      const err = el(doc, 'p', 'uh-form-error', feedError)
      err.setAttribute('role', 'alert')
      pane.append(err)
    }

    const items = Array.isArray(feedSnapshot?.items) ? feedSnapshot.items : []
    if (!items.length) {
      pane.append(el(doc, 'p', 'uh-empty', feedBusy ? '正在读取动态…' : '暂无世界动态记录。'))
      return
    }

    const ul = el(doc, 'ul', 'uh-feed-list')
    for (const item of items.slice(0, 50)) {
      const li = el(doc, 'li', 'uh-feed-item')
      li.dataset.tone = item.tone || 'info'
      const top = el(doc, 'div', 'uh-feed-top')
      top.append(
        el(doc, 'span', 'uh-feed-type', FEED_TYPE_LABELS[item.type] || item.type || '事件'),
        el(doc, 'strong', '', String(item.title || '')),
        el(doc, 'small', '', formatTime(item.at))
      )
      li.append(top)
      if (item.detail) {
        li.append(el(doc, 'p', 'uh-feed-detail', String(item.detail)))
      }
      ul.append(li)
    }
    pane.append(ul)
  }

  function applyHubTab(nextTab) {
    if (!hubNodes) return
    const prevTab = hubTab
    hubTab = ['memory', 'engine', 'feed'].includes(nextTab) ? nextTab : 'memory'

    for (const [tabId, btn] of hubNodes.tabs.entries()) {
      btn.setAttribute('aria-selected', tabId === hubTab ? 'true' : 'false')
      btn.classList.toggle('sel', tabId === hubTab)
    }
    hubNodes.memoryPane.hidden = hubTab !== 'memory'
    hubNodes.enginePane.hidden = hubTab !== 'engine'
    hubNodes.feedPane.hidden = hubTab !== 'feed'

    if (prevTab === 'memory' && hubTab !== 'memory') {
      unmountMemoryPane()
    }
    if (hubTab === 'memory') {
      renderMemoryPane()
    } else if (hubTab === 'engine') {
      renderEnginePane()
      loadEngine()
    } else if (hubTab === 'feed') {
      renderFeedPane()
      loadFeed()
    }
  }

  function mountHubCenter(container, initialTab = 'memory') {
    if (!enabled || !doc || !container) return
    hubContainer = container
    const root = el(doc, 'div', 'uh-hub')

    const header = el(doc, 'div', 'uh-hub-head')
    header.append(el(doc, 'h2', '', '工作室中枢'))

    const tabBar = el(doc, 'div', 'uh-hub-tabs')
    tabBar.setAttribute('role', 'tablist')
    const tabs = new Map()
    for (const [id, label] of [
      ['memory', '记忆'],
      ['engine', '授权与模型池'],
      ['feed', '动态']
    ]) {
      const btn = el(doc, 'button', 'uh-hub-tab', label)
      btn.type = 'button'
      btn.dataset.hubTab = id
      btn.setAttribute('role', 'tab')
      btn.addEventListener('click', () => applyHubTab(id))
      tabBar.append(btn)
      tabs.set(id, btn)
    }

    const memoryPane = el(doc, 'div', 'uh-hub-pane')
    memoryPane.dataset.hubPane = 'memory'
    const enginePane = el(doc, 'div', 'uh-hub-pane')
    enginePane.dataset.hubPane = 'engine'
    const feedPane = el(doc, 'div', 'uh-hub-pane')
    feedPane.dataset.hubPane = 'feed'

    root.append(header, tabBar, memoryPane, enginePane, feedPane)
    container.replaceChildren(root)
    hubNodes = { root, tabs, memoryPane, enginePane, feedPane }
    applyHubTab(initialTab)
  }

  function unmountHubCenter() {
    unmountMemoryPane()
    hubContainer = null
    hubNodes = null
    engineShell = null
  }

  function skillKey(agentId, skillId) {
    return `${agentId}:${skillId}`
  }

  function renderSkillSlotView(slot, agentId, skillId) {
    if (!enabled || !doc || !slot) return
    const key = skillKey(agentId, skillId)
    const state = skillStates.get(key) || { busy: false, lastRun: null, error: '' }
    const skill = getSkillById(skillId)

    slot.replaceChildren()
    const card = el(doc, 'div', 'uh-skill-card')
    card.dataset.skillId = skillId

    const head = el(doc, 'div', 'uh-skill-head')
    head.append(el(doc, 'strong', '', skill?.name || skillId))
    if (skill?.requiresEngine) {
      head.append(el(doc, 'span', 'uh-engine-tag', '需本机引擎'))
    }
    card.append(head)
    if (skill?.description) {
      card.append(el(doc, 'small', 'uh-skill-desc', skill.description))
    }

    if (!skill) {
      card.append(el(doc, 'p', 'uh-empty', '正在加载技能清单…'))
      slot.append(card)
      return
    }

    if (!skillDrafts.has(key)) skillDrafts.set(key, {})
    const draft = skillDrafts.get(key)

    const form = renderSchemaForm(doc, skill, {
      disabled: state.busy,
      draft,
      onSubmit: async values => {
        await runSkill(agentId, skillId, values)
      }
    })
    card.append(form)

    const resultSlot = el(doc, 'div', 'uh-skill-result-slot')
    resultSlot.dataset.skillResultSlot = skillId
    if (state.lastRun) {
      resultSlot.append(renderRunResult(doc, state.lastRun))
    } else if (state.error) {
      resultSlot.append(renderRunResult(doc, { status: 'failed', outputKind: skill.outputKind, error: state.error }))
    }
    card.append(resultSlot)

    slot.append(card)
  }

  function updateSkillResultSlot(slot, agentId, skillId) {
    if (!slot || !doc) return
    const key = skillKey(agentId, skillId)
    const state = skillStates.get(key) || { busy: false, lastRun: null, error: '' }
    const skill = getSkillById(skillId)
    const resultSlot = slot.querySelector('[data-skill-result-slot]')
    if (!resultSlot) {
      renderSkillSlotView(slot, agentId, skillId)
      return
    }
    resultSlot.replaceChildren()
    if (state.lastRun) {
      resultSlot.append(renderRunResult(doc, state.lastRun))
    } else if (state.error) {
      resultSlot.append(renderRunResult(doc, { status: 'failed', outputKind: skill?.outputKind || 'markdown', error: state.error }))
    }
    const submitBtn = slot.querySelector('[data-skill-submit]')
    if (submitBtn) submitBtn.disabled = Boolean(state.busy)
  }

  async function loadSkillHistory(agentId, skillId) {
    if (!enabled || !fetchImpl || disposed) return
    const key = skillKey(agentId, skillId)
    try {
      const url = `${RUNS_API}?agentId=${encodeURIComponent(agentId)}&skillId=${encodeURIComponent(skillId)}`
      const res = await fetchImpl(url, { cache: 'no-store' })
      const data = await readJsonSafe(res)
      if (res.ok && Array.isArray(data?.history) && data.history.length > 0) {
        const prev = skillStates.get(key) || { busy: false, lastRun: null, error: '' }
        if (!prev.lastRun) {
          skillStates.set(key, { ...prev, lastRun: data.history[0] })
          const entry = mountedSkillSlots.get(key)
          if (entry?.container) updateSkillResultSlot(entry.container, agentId, skillId)
        }
      }
    } catch {
      // Non-fatal
    }
  }

  async function runSkill(agentId, skillId, inputs) {
    if (!enabled || !fetchImpl || disposed) return false
    const key = skillKey(agentId, skillId)
    const prev = skillStates.get(key) || { busy: false, lastRun: null, error: '' }
    skillStates.set(key, { ...prev, busy: true, error: '' })
    const activeEntry = mountedSkillSlots.get(key)
    if (activeEntry?.container) updateSkillResultSlot(activeEntry.container, agentId, skillId)

    try {
      const res = await fetchImpl(RUNS_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId, skillId, inputs }),
        cache: 'no-store'
      })
      const data = await readJsonSafe(res)
      if (res.ok && data?.run) {
        skillStates.set(key, { busy: false, lastRun: data.run, error: '' })
        return true
      }
      const errMsg = data?.error || `技能执行失败（${res.status}）。`
      const failedRun = data?.run || { status: 'failed', outputKind: getSkillById(skillId)?.outputKind || 'markdown', error: errMsg }
      skillStates.set(key, { busy: false, lastRun: failedRun, error: errMsg })
      return false
    } catch {
      const errMsg = '无法连接本地运行接口。'
      skillStates.set(key, {
        busy: false,
        lastRun: { status: 'failed', outputKind: getSkillById(skillId)?.outputKind || 'markdown', error: errMsg },
        error: errMsg
      })
      return false
    } finally {
      const entry = mountedSkillSlots.get(key)
      if (entry?.container && !disposed) updateSkillResultSlot(entry.container, agentId, skillId)
    }
  }

  function mountSkillSlot(container, agentId, skillId) {
    if (!enabled || !doc || !container || !agentId || !skillId) return
    const key = skillKey(agentId, skillId)
    const prev = mountedSkillSlots.get(key)
    if (
      prev &&
      prev.container === container &&
      prev.agentId === agentId &&
      prev.skillId === skillId &&
      prev.skillsLoaded === skillsLoaded
    ) {
      return
    }
    mountedSkillSlots.set(key, { container, agentId, skillId, skillsLoaded })
    renderSkillSlotView(container, agentId, skillId)
    if (!skillsLoaded) {
      ensureSkillsLoaded().then(() => {
        const cur = mountedSkillSlots.get(key)
        if (!disposed && cur && cur.container === container) {
          mountedSkillSlots.set(key, { container, agentId, skillId, skillsLoaded })
          renderSkillSlotView(container, agentId, skillId)
        }
      })
    }
    if (!prev || prev.container !== container) {
      loadSkillHistory(agentId, skillId)
    }
  }

  function unmountSkillSlot(agentId, skillId) {
    if (agentId && skillId) {
      mountedSkillSlots.delete(skillKey(agentId, skillId))
    }
  }

  function mountEmergenceControls(container, agentRecord) {
    if (!enabled || !doc || !container || !agentRecord) return
    const caps = Array.isArray(agentRecord.capabilities) ? agentRecord.capabilities : []
    const signature = [
      agentRecord.id || '',
      agentRecord.origin || '',
      agentRecord.status || '',
      caps.join(',')
    ].join('|')
    if (emergenceContainer === container && emergenceSignature === signature) {
      return
    }
    emergenceContainer = container
    emergenceSignature = signature
    container.replaceChildren()

    const wrap = el(doc, 'div', 'uh-emergence')
    const isEmergent = agentRecord.origin === 'emergent'

    if (agentRecord.status !== 'retired' && caps.length > 0) {
      const details = el(doc, 'details', 'uh-emerge-details')
      const summary = el(doc, 'summary', 'uh-emerge-summary', '派生涌现成员')
      details.append(summary)

      const form = el(doc, 'form', 'uh-emerge-form')
      form.dataset.emergeForm = agentRecord.id

      const errBox = el(doc, 'p', 'uh-form-error')
      errBox.setAttribute('role', 'alert')
      errBox.hidden = true

      const nameWrap = el(doc, 'label', 'uh-field')
      nameWrap.append(el(doc, 'span', 'uh-field-label', '成员名字 *'))
      const nameInput = el(doc, 'input', 'uh-input')
      nameInput.type = 'text'
      nameInput.dataset.emergeField = 'name'
      nameInput.placeholder = '例如：小探'
      nameInput.setAttribute('maxlength', '38')
      nameInput.required = true
      nameWrap.append(nameInput)

      const roleWrap = el(doc, 'label', 'uh-field')
      roleWrap.append(el(doc, 'span', 'uh-field-label', '职责定位 *'))
      const roleInput = el(doc, 'input', 'uh-input')
      roleInput.type = 'text'
      roleInput.dataset.emergeField = 'role'
      roleInput.placeholder = '例如：检索助手'
      roleInput.required = true
      roleWrap.append(roleInput)

      const descWrap = el(doc, 'label', 'uh-field')
      descWrap.append(el(doc, 'span', 'uh-field-label', '职责说明'))
      const descInput = el(doc, 'input', 'uh-input')
      descInput.type = 'text'
      descInput.dataset.emergeField = 'desc'
      descInput.placeholder = '简短说明协作范围…'
      descWrap.append(descInput)

      const styleRow = el(doc, 'div', 'uh-style-row')
      const colorWrap = el(doc, 'label', 'uh-field')
      colorWrap.append(el(doc, 'span', 'uh-field-label', '配色'))
      const colorSelect = el(doc, 'select', 'uh-select')
      colorSelect.dataset.emergeField = 'color'
      for (const preset of COLOR_PRESETS) {
        const o = el(doc, 'option', '', preset.label)
        o.value = preset.value
        colorSelect.append(o)
      }
      colorWrap.append(colorSelect)

      const accWrap = el(doc, 'label', 'uh-field')
      accWrap.append(el(doc, 'span', 'uh-field-label', '配饰'))
      const accSelect = el(doc, 'select', 'uh-select')
      accSelect.dataset.emergeField = 'accessory'
      for (const preset of ACCESSORY_PRESETS) {
        const o = el(doc, 'option', '', preset.label)
        o.value = preset.value
        accSelect.append(o)
      }
      accWrap.append(accSelect)
      styleRow.append(colorWrap, accWrap)

      const capsBox = el(doc, 'div', 'uh-emerge-caps')
      capsBox.append(el(doc, 'small', 'uh-subhead', '继承能力子集（仅父级当前持有）'))
      const capInputs = []
      for (const capId of caps) {
        const label = el(doc, 'label', 'uh-check-row')
        const cb = el(doc, 'input')
        cb.type = 'checkbox'
        cb.dataset.emergeCap = capId
        label.append(cb, el(doc, 'span', '', CAP_LABEL_MAP.get(capId) || capId))
        capsBox.append(label)
        capInputs.push({ capId, cb })
      }

      const actions = el(doc, 'div', 'uh-form-actions')
      const submitBtn = el(doc, 'button', 'cta', '生成成员与工坊')
      submitBtn.type = 'submit'
      actions.append(submitBtn)

      form.append(nameWrap, roleWrap, descWrap, styleRow, capsBox, errBox, actions)
      form.addEventListener('submit', async e => {
        e.preventDefault()
        const name = String(nameInput.value || '').trim()
        const role = String(roleInput.value || '').trim()
        const desc = String(descInput.value || '').trim()
        if (!name || !role) {
          errBox.textContent = '请填写成员名字和职责定位。'
          errBox.hidden = false
          return
        }
        const selectedCaps = capInputs.filter(c => c.cb.checked).map(c => c.capId)
        const colorNum = Number.parseInt(String(colorSelect.value || '0x388bff'), 16)
        const accessory = accSelect.value || 'antenna'
        const newId = makeEmergentId()

        let spec = {
          id: newId,
          name,
          role,
          desc,
          parentAgentId: agentRecord.id,
          capabilities: selectedCaps,
          avatar: { color: Number.isInteger(colorNum) ? colorNum : 0x388bff, accessory }
        }

        submitBtn.disabled = true
        errBox.hidden = true
        try {
          if (typeof onRegisterEmergent === 'function') {
            const planned = await onRegisterEmergent(spec)
            if (!planned) {
              errBox.textContent = '空间已满或无法规划新工坊坐标。'
              errBox.hidden = false
              return
            }
            spec = planned
          }
          const body = {
            action: 'register_agent',
            id: spec.id,
            name: spec.name,
            role: spec.role,
            desc: spec.desc,
            parentAgentId: spec.parentAgentId,
            capabilities: spec.capabilities,
            avatar: spec.avatar
          }
          if (spec.workshop) {
            body.workshop = spec.workshop
            body.stationId = spec.workshop.stationId
          } else if (spec.stationId) {
            body.stationId = spec.stationId
          }
          const res = await fetchImpl(RUNTIME_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            cache: 'no-store'
          })
          const data = await readJsonSafe(res)
          if (!res.ok) {
            errBox.textContent = data?.error || `派生失败（${res.status}）。`
            errBox.hidden = false
            return
          }
          nameInput.value = ''
          roleInput.value = ''
          descInput.value = ''
          for (const c of capInputs) c.cb.checked = false
          if (typeof onRuntimeRefresh === 'function') await onRuntimeRefresh()
        } catch {
          errBox.textContent = '无法连接本地运行时服务。'
          errBox.hidden = false
        } finally {
          submitBtn.disabled = false
        }
      })

      details.append(form)
      wrap.append(details)
    }

    if (isEmergent && agentRecord.status !== 'retired') {
      const retireBtn = el(doc, 'button', 'cta danger uh-retire-btn', '退休成员')
      retireBtn.type = 'button'
      retireBtn.dataset.retireAgent = agentRecord.id
      retireBtn.addEventListener('click', async () => {
        retireBtn.disabled = true
        try {
          const res = await fetchImpl(RUNTIME_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'retire_agent', agentId: agentRecord.id }),
            cache: 'no-store'
          })
          if (res.ok) {
            if (typeof onRetireEmergent === 'function') await onRetireEmergent(agentRecord.id)
            if (typeof onRuntimeRefresh === 'function') await onRuntimeRefresh()
          }
        } catch {
          // Leave button disabled only during request
        } finally {
          retireBtn.disabled = false
        }
      })
      wrap.append(retireBtn)
    }

    if (wrap.children.length > 0) {
      container.append(wrap)
    }
  }

  function unmountEmergenceControls() {
    if (emergenceContainer) {
      emergenceContainer.replaceChildren()
      emergenceContainer = null
    }
    emergenceSignature = ''
  }

  function start() {
    if (!enabled || disposed) return
    ensureSkillsLoaded()
  }

  function dispose() {
    disposed = true
    unmountHubCenter()
    unmountEmergenceControls()
    mountedSkillSlots.clear()
  }

  return {
    enabled: Boolean(enabled),
    start,
    getSkills: () => skillsCache,
    ensureSkillsLoaded,
    mountHubCenter,
    unmountHubCenter,
    mountSkillSlot,
    unmountSkillSlot,
    mountEmergenceControls,
    unmountEmergenceControls,
    dispose
  }
}
