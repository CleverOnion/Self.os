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
  let engineBusy = false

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

  async function loadEngine() {
    if (!enabled || !fetchImpl || disposed) return
    engineBusy = true
    engineError = ''
    renderEnginePane()
    try {
      const res = await fetchImpl(ENGINE_API, { cache: 'no-store' })
      const data = await readJsonSafe(res)
      if (res.ok && data && typeof data === 'object') {
        engineSnapshot = data
        engineError = data.storageBlocked ? (data.error || '引擎配置处于保护状态。') : ''
      } else {
        engineError = data?.error || `引擎状态读取失败（${res.status}）。`
      }
    } catch {
      engineError = '无法连接本地引擎配置接口。'
    } finally {
      engineBusy = false
      renderEnginePane()
    }
  }

  async function saveEngine(payload) {
    if (!enabled || !fetchImpl || disposed) return false
    engineBusy = true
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
      if (res.ok && data && typeof data === 'object') {
        engineSnapshot = data
        engineNotice = payload.clearApiKey ? '已清除已存密钥。' : '引擎配置已保存。'
        return true
      }
      engineError = data?.error || `保存失败（${res.status}）。`
      return false
    } catch {
      engineError = '无法连接本地引擎配置接口。'
      return false
    } finally {
      engineBusy = false
      renderEnginePane()
    }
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

  function renderEnginePane() {
    if (!hubNodes) return
    const pane = hubNodes.enginePane
    pane.replaceChildren()

    const snap = engineSnapshot
    const used = Number.isInteger(snap?.usedToday) ? snap.usedToday : 0
    const limit = Number.isInteger(snap?.dailyLimit) ? snap.dailyLimit : 20

    const budgetCard = el(doc, 'div', 'uh-budget-card')
    budgetCard.append(
      el(doc, 'strong', '', `今日已用 ${used} / ${limit}（按本机自然日重置）`),
      el(
        doc,
        'span',
        'uh-key-badge',
        snap?.hasApiKey ? '已配置密钥' : '未配置密钥'
      )
    )
    pane.append(budgetCard)

    const authGuide = el(doc, 'div', 'uh-budget-card')
    authGuide.append(el(doc, 'small', 'uh-subhead', '数据来源授权可在「记忆」页集中管理与撤销'))
    const gotoMemBtn = el(doc, 'button', 'cta ghost uh-btn-sm', '前往记忆来源授权')
    gotoMemBtn.type = 'button'
    gotoMemBtn.dataset.hubGotoMemory = 'true'
    gotoMemBtn.addEventListener('click', () => applyHubTab('memory'))
    authGuide.append(gotoMemBtn)
    pane.append(authGuide)

    if (engineError) {
      const err = el(doc, 'p', 'uh-form-error', engineError)
      err.setAttribute('role', 'alert')
      pane.append(err)
    }
    if (engineNotice) {
      const note = el(doc, 'p', 'uh-form-notice', engineNotice)
      note.setAttribute('role', 'status')
      pane.append(note)
    }

    const form = el(doc, 'form', 'uh-engine-form')
    form.dataset.engineForm = 'true'

    const enabledLabel = el(doc, 'label', 'uh-check-row')
    const enabledCheck = el(doc, 'input')
    enabledCheck.type = 'checkbox'
    enabledCheck.dataset.engineField = 'enabled'
    enabledCheck.checked = Boolean(snap?.enabled)
    enabledCheck.disabled = engineBusy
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
    providerSelect.value = snap?.provider && ['none', 'local-cli', 'openai-compatible'].includes(snap.provider)
      ? snap.provider
      : 'none'
    providerSelect.disabled = engineBusy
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
    cliSelect.value = snap?.cliCommand || ''
    cliSelect.disabled = engineBusy
    cliWrap.append(cliSelect)
    form.append(cliWrap)

    const endpointWrap = el(doc, 'label', 'uh-field')
    endpointWrap.append(el(doc, 'span', 'uh-field-label', '接口地址（仅 https 或本机环回）'))
    const endpointInput = el(doc, 'input', 'uh-input')
    endpointInput.type = 'text'
    endpointInput.dataset.engineField = 'endpoint'
    endpointInput.placeholder = 'http://127.0.0.1:11434/v1/chat/completions'
    endpointInput.value = snap?.endpoint || ''
    endpointInput.disabled = engineBusy
    endpointWrap.append(endpointInput)
    form.append(endpointWrap)

    const modelWrap = el(doc, 'label', 'uh-field')
    modelWrap.append(el(doc, 'span', 'uh-field-label', '模型名称'))
    const modelInput = el(doc, 'input', 'uh-input')
    modelInput.type = 'text'
    modelInput.dataset.engineField = 'model'
    modelInput.placeholder = '例如：llama3 / gpt-4o-mini'
    modelInput.value = snap?.model || ''
    modelInput.disabled = engineBusy
    modelWrap.append(modelInput)
    form.append(modelWrap)

    const keyWrap = el(doc, 'label', 'uh-field')
    keyWrap.append(el(doc, 'span', 'uh-field-label', 'API 密钥（留空保留已存密钥）'))
    const keyInput = el(doc, 'input', 'uh-input')
    keyInput.type = 'password'
    keyInput.dataset.engineField = 'apiKey'
    keyInput.placeholder = snap?.hasApiKey ? '已保存，输入新值可覆盖' : '可选，仅本地保存'
    keyInput.value = ''
    keyInput.disabled = engineBusy
    keyWrap.append(keyInput)
    form.append(keyWrap)

    const limitWrap = el(doc, 'label', 'uh-field')
    limitWrap.append(el(doc, 'span', 'uh-field-label', '每日预算上限（1 ~ 500）'))
    const limitInput = el(doc, 'input', 'uh-input')
    limitInput.type = 'number'
    limitInput.dataset.engineField = 'dailyLimit'
    limitInput.setAttribute('min', '1')
    limitInput.setAttribute('max', '500')
    limitInput.value = String(limit)
    limitInput.disabled = engineBusy
    limitWrap.append(limitInput)
    form.append(limitWrap)

    const actions = el(doc, 'div', 'uh-form-actions')
    const saveBtn = el(doc, 'button', 'cta', '保存配置')
    saveBtn.type = 'submit'
    saveBtn.disabled = engineBusy
    actions.append(saveBtn)

    if (snap?.hasApiKey) {
      const clearBtn = el(doc, 'button', 'cta ghost danger', '清除已存密钥')
      clearBtn.type = 'button'
      clearBtn.dataset.engineClearKey = 'true'
      clearBtn.disabled = engineBusy
      clearBtn.addEventListener('click', () => saveEngine({ clearApiKey: true }))
      actions.append(clearBtn)
    }

    form.append(actions)
    form.addEventListener('submit', async e => {
      e.preventDefault()
      const parsedLimit = Number.parseInt(String(limitInput.value || '').trim(), 10)
      const payload = {
        enabled: Boolean(enabledCheck.checked),
        provider: providerSelect.value,
        cliCommand: cliSelect.value,
        endpoint: String(endpointInput.value || '').trim(),
        model: String(modelInput.value || '').trim(),
        dailyLimit: Number.isInteger(parsedLimit) ? parsedLimit : limit
      }
      const keyVal = String(keyInput.value || '').trim()
      if (keyVal) payload.apiKey = keyVal
      await saveEngine(payload)
    })
    pane.append(form)

    // Sanitized audit log
    const auditSec = el(doc, 'div', 'uh-audit-section')
    auditSec.append(el(doc, 'small', 'uh-subhead', '最近推理审计记录（脱敏）'))
    const auditList = Array.isArray(snap?.audit) ? snap.audit : []
    if (!auditList.length) {
      auditSec.append(el(doc, 'p', 'uh-empty', '暂无推理调用记录。'))
    } else {
      const ul = el(doc, 'ul', 'uh-audit-list')
      for (const entry of auditList.slice(0, 15)) {
        const li = el(doc, 'li', 'uh-audit-item')
        li.dataset.ok = entry.ok ? 'true' : 'false'
        const top = el(doc, 'div', 'uh-audit-top')
        top.append(
          el(doc, 'strong', '', `${entry.skillId || 'skill'} · ${entry.model || entry.provider || ''}`),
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
    pane.append(auditSec)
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
      ['engine', '授权与引擎'],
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
