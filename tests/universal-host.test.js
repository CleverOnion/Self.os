import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  renderSchemaForm,
  renderRunResult,
  createUniversalHost
} from '../src/universal-host.js'
import { createCapabilityHost } from '../src/capability-host.js'
import { createMinimalWorld, indexWorld } from '../src/world.js'

class FakeClassList {
  constructor() {
    this.set = new Set()
  }
  add(...names) { for (const n of names) if (n) this.set.add(n) }
  remove(...names) { for (const n of names) this.set.delete(n) }
  contains(n) { return this.set.has(n) }
  toggle(n, force) {
    const next = force === undefined ? !this.set.has(n) : Boolean(force)
    if (next) this.set.add(n)
    else this.set.delete(n)
    return next
  }
}

function toDataKey(attr) {
  return attr.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
}

function matchesSelector(el, selector) {
  const s = selector.trim()
  if (s.startsWith('#')) return el.id === s.slice(1)
  if (s.startsWith('.')) return el.classList.contains(s.slice(1))
  const attrMatch = s.match(/^([a-z0-9-]+)?\[([a-z0-9-]+)(?:="([^"]*)")?\]$/i)
  if (attrMatch) {
    const [, tag, attr, val] = attrMatch
    if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false
    if (attr.startsWith('data-')) {
      const key = toDataKey(attr)
      if (!(key in el.dataset)) return false
      return val === undefined || String(el.dataset[key]) === val
    }
    const actual = el.getAttribute(attr)
    if (actual == null) return false
    return val === undefined || String(actual) === val
  }
  return el.tagName.toLowerCase() === s.toLowerCase()
}

class FakeElement {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase()
    this.ownerDocument = doc
    this.children = []
    this.parentNode = null
    this.attributes = new Map()
    this.dataset = {}
    this.style = {}
    this.listeners = new Map()
    this.hidden = false
    this.disabled = false
    this.checked = false
    this.required = false
    this.open = false
    this.value = ''
    this.type = ''
    this.name = ''
    this.id = ''
    this.placeholder = ''
    this.rows = 0
    this._text = ''
    this._innerHTML = ''
    this.classList = new FakeClassList()
  }
  set className(val) {
    this.classList.set = new Set(String(val ?? '').split(/\s+/).filter(Boolean))
  }
  get className() {
    return [...this.classList.set].join(' ')
  }
  set textContent(val) {
    this._text = String(val ?? '')
    this.children = []
  }
  get textContent() {
    if (this.children.length === 0) return this._text
    return this._text + this.children.map(c => c.textContent).join('')
  }
  set innerHTML(val) {
    this._innerHTML = String(val ?? '')
    throw new Error('innerHTML is forbidden in universal-host.js')
  }
  get innerHTML() {
    return this._innerHTML
  }
  setAttribute(name, val) {
    const str = String(val)
    this.attributes.set(name, str)
    if (name === 'id') this.id = str
    if (name === 'type') this.type = str
    if (name === 'name') this.name = str
    if (name === 'placeholder') this.placeholder = str
    if (name.startsWith('data-')) this.dataset[toDataKey(name)] = str
  }
  getAttribute(name) {
    if (name === 'id' && this.id) return this.id
    if (name === 'type' && this.type) return this.type
    if (name === 'name' && this.name) return this.name
    if (name.startsWith('data-')) {
      const k = toDataKey(name)
      if (k in this.dataset) return String(this.dataset[k])
    }
    return this.attributes.has(name) ? this.attributes.get(name) : null
  }
  append(...nodes) {
    for (const node of nodes) {
      if (!node) continue
      if (typeof node === 'string') {
        const txt = new FakeElement('#TEXT', this.ownerDocument)
        txt._text = node
        txt.parentNode = this
        this.children.push(txt)
        continue
      }
      if (node.parentNode) node.remove()
      node.parentNode = this
      this.children.push(node)
    }
  }
  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null
    this.children = []
    this._text = ''
    this.append(...nodes)
  }
  remove() {
    if (!this.parentNode) return
    const idx = this.parentNode.children.indexOf(this)
    if (idx >= 0) this.parentNode.children.splice(idx, 1)
    this.parentNode = null
  }
  contains(node) {
    if (node === this) return true
    return this.children.some(c => c.contains(node))
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? []
    list.push(fn)
    this.listeners.set(type, list)
  }
  async dispatch(type, event = {}) {
    const ev = {
      type,
      target: this,
      currentTarget: this,
      preventDefault() {},
      stopPropagation() {},
      ...event
    }
    const list = this.listeners.get(type) ?? []
    for (const fn of list) {
      await fn(ev)
    }
  }
  querySelectorAll(selector) {
    const out = []
    const walk = node => {
      for (const child of node.children) {
        if (child.tagName !== '#TEXT' && matchesSelector(child, selector)) out.push(child)
        walk(child)
      }
    }
    walk(this)
    return out
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null
  }
}

function createFakeDocument() {
  const doc = {
    createElement(tag) {
      return new FakeElement(tag, doc)
    }
  }
  return doc
}

function mockRes(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return structuredClone(body) }
  }
}

const SAMPLE_SKILLS = [
  {
    id: 'skill.memory-query',
    name: '记忆检索摘要',
    description: '按关键词确定性检索本地共享记忆库。',
    category: 'memory',
    capabilityId: 'skill.memory-query',
    resumable: false,
    outputKind: 'markdown',
    requiresEngine: false,
    inputSchema: [
      { key: 'query', label: '检索关键词', type: 'text', required: true, maxLength: 120, placeholder: '例如：迷宫' },
      {
        key: 'includeStale',
        label: '包含已过期条目',
        type: 'select',
        options: [
          { value: 'no', label: '仅活跃条目' },
          { value: 'yes', label: '包含已过期' }
        ],
        defaultValue: 'no'
      }
    ]
  },
  {
    id: 'skill.engine-prompt',
    name: '本地引擎推理',
    description: '调用受预算管控的本机推理引擎。',
    category: 'engine',
    capabilityId: 'skill.engine-prompt',
    resumable: false,
    outputKind: 'markdown',
    requiresEngine: true,
    inputSchema: [
      { key: 'prompt', label: '任务说明', type: 'textarea', required: true, maxLength: 4000, placeholder: '输入问题…' },
      {
        key: 'contextMode',
        label: '附加本地记忆事实',
        type: 'select',
        options: [
          { value: 'none', label: '不附加记忆' },
          { value: 'facts_only', label: '仅附加活跃事实标题（最多 5 条）' }
        ],
        defaultValue: 'none'
      }
    ]
  }
]

function flush() {
  return new Promise(resolve => setImmediate(resolve))
}

test('静态版与 preview 门禁：enabled=false 零请求，index.html 含隐藏中枢入口', async () => {
  const html = readFileSync('src/index.html', 'utf8')
  assert.match(html, /id="hub-center-btn"[^>]*hidden/)
  assert.match(html, /data-action="hub-center"/)
  assert.match(html, /id="hub-center"[^>]*hidden/)

  const calls = []
  const doc = createFakeDocument()
  const host = createUniversalHost({
    enabled: false,
    doc,
    fetch: async url => {
      calls.push(url)
      return mockRes(200, {})
    }
  })

  host.start()
  const box = doc.createElement('div')
  host.mountHubCenter(box, 'engine')
  host.mountSkillSlot(box, 'agent-core', 'skill.memory-query')
  host.mountEmergenceControls(box, { id: 'agent-core', origin: 'core', capabilities: ['skill.memory-query'] })
  await flush()

  assert.equal(calls.length, 0)
  host.dispose()
})

test('renderSchemaForm 动态生成 text/textarea/select/number 控件并支持草稿与必填校验', async () => {
  const doc = createFakeDocument()
  const submitted = []
  const skill = {
    id: 'skill.test',
    name: '测试技能',
    description: '验证所有输入类型。',
    inputSchema: [
      { key: 'title', label: '标题', type: 'text', required: true, maxLength: 50, placeholder: '请输入标题' },
      { key: 'notes', label: '说明', type: 'textarea', required: false, maxLength: 200 },
      {
        key: 'mode',
        label: '模式',
        type: 'select',
        options: [
          { value: 'fast', label: '快速' },
          { value: 'deep', label: '深入' }
        ],
        defaultValue: 'fast'
      },
      { key: 'count', label: '数量', type: 'number', required: false, defaultValue: '3' }
    ]
  }
  const draft = { title: '草稿标题' }
  const form = renderSchemaForm(doc, skill, {
    draft,
    onSubmit: values => submitted.push(values)
  })

  const titleInput = form.querySelector('[data-field-key="title"]')
  const notesInput = form.querySelector('[data-field-key="notes"]')
  const modeSelect = form.querySelector('[data-field-key="mode"]')
  const countInput = form.querySelector('[data-field-key="count"]')
  assert.ok(titleInput && notesInput && modeSelect && countInput)
  assert.equal(titleInput.value, '草稿标题')
  assert.equal(modeSelect.value, 'fast')
  assert.equal(countInput.type, 'number')

  // Clear required field -> client validation blocks submit
  titleInput.value = '   '
  await titleInput.dispatch('input')
  await form.dispatch('submit')
  assert.equal(submitted.length, 0)
  const errEl = form.querySelector('[data-schema-error]')
  assert.equal(errEl.hidden, false)
  assert.match(errEl.textContent, /标题/)

  // Fill required field -> submits cleanly
  titleInput.value = ' 迷宫探索 '
  notesInput.value = '记录参数'
  modeSelect.value = 'deep'
  countInput.value = '5'
  await form.dispatch('submit')
  assert.equal(submitted.length, 1)
  assert.deepEqual(submitted[0], {
    title: '迷宫探索',
    notes: '记录参数',
    mode: 'deep',
    count: '5'
  })
})

test('renderRunResult 纯文本安全渲染 markdown/metrics/json/log/sandbox-app 与错误', () => {
  const doc = createFakeDocument()
  const xss = '<img src=x onerror=alert(1)>'

  const md = renderRunResult(doc, {
    status: 'completed',
    outputKind: 'markdown',
    output: `## 结果\n${xss}`
  })
  assert.match(md.textContent, /结果/)
  assert.ok(md.textContent.includes(xss))
  assert.equal(md.querySelector('img'), null)

  const metrics = renderRunResult(doc, {
    status: 'completed',
    outputKind: 'metrics',
    output: { total: 1050, bestRate: '92.5%' }
  })
  assert.match(metrics.textContent, /1050/)
  assert.match(metrics.textContent, /92\.5%/)

  const jsonNode = renderRunResult(doc, {
    status: 'completed',
    outputKind: 'json',
    output: { ok: true, note: xss }
  })
  assert.match(jsonNode.textContent, /"ok": true/)
  assert.equal(jsonNode.querySelector('img'), null)

  const logNode = renderRunResult(doc, {
    status: 'completed',
    outputKind: 'log',
    output: ['step 1', xss]
  })
  assert.match(logNode.textContent, /step 1/)

  const sandboxNode = renderRunResult(doc, {
    status: 'completed',
    outputKind: 'sandbox-app',
    output: 'placeholder'
  })
  assert.match(sandboxNode.textContent, /沙箱|Phase 4/)

  const failedNode = renderRunResult(doc, {
    status: 'failed',
    outputKind: 'markdown',
    error: `已达到今日预算上限（20 次），429 ${xss}`
  })
  assert.equal(failedNode.dataset.runStatus, 'failed')
  assert.match(failedNode.textContent, /429/)
  assert.equal(failedNode.querySelector('img'), null)
})

test('中枢三 Tab 切换：记忆挂载共享双槽位、引擎配置脱敏保存与清除密钥、动态刷新', async () => {
  const doc = createFakeDocument()
  const fetchCalls = []
  let engineState = {
    version: 1,
    revision: 1,
    storageBlocked: false,
    error: null,
    enabled: true,
    provider: 'openai-compatible',
    model: 'gpt-local',
    endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
    cliCommand: '',
    hasApiKey: true,
    dailyLimit: 20,
    usedToday: 3,
    usageDate: '2026-12-31',
    timezone: 'local',
    timeoutMs: 30000,
    audit: [
      {
        id: 'a1',
        at: '2026-12-31T08:00:00.000Z',
        agentId: 'agent-core',
        skillId: 'skill.engine-prompt',
        provider: 'openai-compatible',
        model: 'gpt-local',
        ok: true,
        durationMs: 120,
        promptChars: 24,
        outputChars: 48
      }
    ]
  }
  let feedItems = [
    { id: 'f1', at: '2026-12-31T08:00:00.000Z', type: 'runtime', title: '涌现新成员：小探', detail: '检索助手', tone: 'info' }
  ]

  const mountedModes = []
  const fakeMemoryView = {
    mountMode(container, mode) {
      mountedModes.push(mode)
      const marker = doc.createElement('div')
      marker.dataset.mockMemoryMode = mode
      marker.textContent = `memory-${mode}`
      container.replaceChildren(marker)
    },
    unmountMode(mode) {
      mountedModes.push(`unmount:${mode}`)
    }
  }

  const host = createUniversalHost({
    enabled: true,
    doc,
    getMemoryView: () => fakeMemoryView,
    fetch: async (url, opts = {}) => {
      fetchCalls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null })
      if (url === '/api/skills') return mockRes(200, { version: 1, skills: SAMPLE_SKILLS })
      if (url === '/api/engine' && (!opts.method || opts.method === 'GET')) return mockRes(200, engineState)
      if (url === '/api/engine' && opts.method === 'POST') {
        const body = JSON.parse(opts.body)
        engineState = {
          ...engineState,
          revision: engineState.revision + 1,
          enabled: body.enabled ?? engineState.enabled,
          provider: body.provider ?? engineState.provider,
          model: body.model ?? engineState.model,
          endpoint: body.endpoint ?? engineState.endpoint,
          cliCommand: body.cliCommand ?? engineState.cliCommand,
          dailyLimit: body.dailyLimit ?? engineState.dailyLimit,
          hasApiKey: body.clearApiKey ? false : (body.apiKey ? true : engineState.hasApiKey)
        }
        return mockRes(200, engineState)
      }
      if (url === '/api/feed') return mockRes(200, { version: 1, revision: 1, storageBlocked: false, items: feedItems })
      return mockRes(404, { error: 'not found' })
    }
  })

  host.start()
  const container = doc.createElement('div')
  host.mountHubCenter(container, 'memory')
  await flush()

  // Memory tab mounts both intake & curate slots
  assert.ok(container.querySelector('[data-mock-memory-mode="intake"]'))
  assert.ok(container.querySelector('[data-mock-memory-mode="curate"]'))

  // Switch to engine tab
  const engineTab = container.querySelector('[data-hub-tab="engine"]')
  await engineTab.dispatch('click')
  await flush()
  assert.match(container.textContent, /今日已用 3 \/ 20（按本机自然日重置）/)
  assert.match(container.textContent, /已配置密钥/)
  const apiKeyInput = container.querySelector('[data-engine-field="apiKey"]')
  assert.equal(apiKeyInput.type, 'password')
  assert.equal(apiKeyInput.value, '')
  assert.match(container.textContent, /skill\.engine-prompt/)

  // Save without typing apiKey -> does NOT send apiKey field
  const limitInput = container.querySelector('[data-engine-field="dailyLimit"]')
  limitInput.value = '30'
  const engineForm = container.querySelector('[data-engine-form]')
  await engineForm.dispatch('submit')
  await flush()
  const postCall = fetchCalls.find(c => c.url === '/api/engine' && c.method === 'POST')
  assert.ok(postCall)
  assert.equal(postCall.body.dailyLimit, 30)
  assert.equal('apiKey' in postCall.body, false)

  // Clear saved apiKey button
  const clearBtn = container.querySelector('[data-engine-clear-key]')
  assert.ok(clearBtn)
  await clearBtn.dispatch('click')
  await flush()
  const clearCall = fetchCalls.filter(c => c.url === '/api/engine' && c.method === 'POST').at(-1)
  assert.equal(clearCall.body.clearApiKey, true)
  assert.match(container.textContent, /未配置密钥/)

  // Switch to feed tab and refresh
  const feedTab = container.querySelector('[data-hub-tab="feed"]')
  await feedTab.dispatch('click')
  await flush()
  assert.match(container.textContent, /涌现新成员：小探/)

  feedItems = [
    { id: 'f2', at: '2026-12-31T08:05:00.000Z', type: 'engine', title: '本机引擎已更新', detail: '日预算 30', tone: 'success' },
    ...feedItems
  ]
  const refreshBtn = container.querySelector('[data-feed-refresh]')
  assert.ok(refreshBtn)
  await refreshBtn.dispatch('click')
  await flush()
  assert.match(container.textContent, /本机引擎已更新/)

  host.unmountHubCenter()
  host.dispose()
})

test('实体内 Skill 槽位：加载运行记录并执行 skill.memory-query', async () => {
  const doc = createFakeDocument()
  const runsHistory = []
  const host = createUniversalHost({
    enabled: true,
    doc,
    fetch: async (url, opts = {}) => {
      if (url === '/api/skills') return mockRes(200, { version: 1, skills: SAMPLE_SKILLS })
      if (url.startsWith('/api/runs') && (!opts.method || opts.method === 'GET')) {
        return mockRes(200, { version: 1, revision: 0, storageBlocked: false, activeTasks: [], history: runsHistory })
      }
      if (url === '/api/runs' && opts.method === 'POST') {
        const body = JSON.parse(opts.body)
        if (body.skillId === 'skill.engine-prompt') {
          return mockRes(403, { error: '本地推理引擎当前处于关闭状态' })
        }
        const run = {
          id: 'r1',
          agentId: body.agentId,
          skillId: body.skillId,
          status: 'completed',
          outputKind: 'markdown',
          inputs: body.inputs,
          output: `## 记忆检索：${body.inputs.query}\n\n- 命中条目：**2** 条`,
          error: null
        }
        runsHistory.unshift(run)
        return mockRes(200, { run })
      }
      return mockRes(404, {})
    }
  })

  host.start()
  await flush()

  const slot = doc.createElement('div')
  host.mountSkillSlot(slot, 'agent-core', 'skill.memory-query')
  await flush()

  const queryInput = slot.querySelector('[data-field-key="query"]')
  assert.ok(queryInput)
  queryInput.value = '迷宫'
  const form = slot.querySelector('form')
  await form.dispatch('submit')
  await flush()

  assert.match(slot.textContent, /命中条目：\*\*2\*\* 条/)

  // Engine prompt 403 renders failed error safely
  const engSlot = doc.createElement('div')
  host.mountSkillSlot(engSlot, 'agent-core', 'skill.engine-prompt')
  await flush()
  const promptInput = engSlot.querySelector('[data-field-key="prompt"]')
  promptInput.value = '测试推理'
  await engSlot.querySelector('form').dispatch('submit')
  await flush()
  assert.match(engSlot.textContent, /本地推理引擎当前处于关闭状态/)

  host.dispose()
})

test('实体派生涌现成员（子集能力勾选）与退休成员触发', async () => {
  const doc = createFakeDocument()
  const runtimePosts = []
  let plannedWorkshop = {
    roomId: 'room-helper-1',
    name: '小探工坊',
    x: 0,
    z: 7.8,
    yaw: 0,
    width: 4.4,
    depth: 3.2,
    wallSide: 'right',
    wall: 0xdde5ef,
    accent: 0x388bff,
    stationId: 'station-helper-1',
    deskId: 'desk-helper-1'
  }
  const retiredIds = []

  const host = createUniversalHost({
    enabled: true,
    doc,
    onRegisterEmergent: async spec => ({ ...spec, workshop: plannedWorkshop }),
    onRetireEmergent: async agentId => { retiredIds.push(agentId) },
    fetch: async (url, opts = {}) => {
      if (url === '/api/skills') return mockRes(200, { version: 1, skills: SAMPLE_SKILLS })
      if (url === '/api/runtime' && opts.method === 'POST') {
        const body = JSON.parse(opts.body)
        runtimePosts.push(body)
        return mockRes(200, {
          ok: true,
          agent: body.action === 'register_agent'
            ? { id: body.id, name: body.name, role: body.role, origin: 'emergent', status: 'active', capabilities: body.capabilities, workshop: body.workshop }
            : { id: body.agentId, name: '小探', role: '检索助手', origin: 'emergent', status: 'retired', capabilities: [] },
          snapshot: { revision: 2, storageBlocked: false, agents: [] }
        })
      }
      return mockRes(200, {})
    }
  })

  host.start()
  const coreBox = doc.createElement('div')
  host.mountEmergenceControls(coreBox, {
    id: 'agent-core',
    name: '核心',
    origin: 'core',
    capabilities: ['memory.intake', 'skill.memory-query']
  })

  // Core agent has emergence form, NO retire button
  const emergeForm = coreBox.querySelector('[data-emerge-form]')
  assert.ok(emergeForm)
  assert.equal(coreBox.querySelector('[data-retire-agent]'), null)

  // Only parent's current capabilities are listed
  const capChecks = emergeForm.querySelectorAll('[data-emerge-cap]')
  assert.equal(capChecks.length, 2)
  assert.deepEqual(
    capChecks.map(c => c.dataset.emergeCap),
    ['memory.intake', 'skill.memory-query']
  )

  emergeForm.querySelector('[data-emerge-field="name"]').value = '小探'
  emergeForm.querySelector('[data-emerge-field="role"]').value = '检索助手'
  emergeForm.querySelector('[data-emerge-field="desc"]').value = '专门检索线索'
  emergeForm.querySelector('[data-emerge-field="accessory"]').value = 'ears'
  capChecks[1].checked = true
  await emergeForm.dispatch('submit')
  await flush()

  assert.equal(runtimePosts.length, 1)
  assert.equal(runtimePosts[0].action, 'register_agent')
  assert.equal(runtimePosts[0].name, '小探')
  assert.equal(runtimePosts[0].parentAgentId, 'agent-core')
  assert.deepEqual(runtimePosts[0].capabilities, ['skill.memory-query'])
  assert.equal(runtimePosts[0].avatar.accessory, 'ears')
  assert.deepEqual(runtimePosts[0].workshop, plannedWorkshop)

  // Emergent agent shows retire button
  const emBox = doc.createElement('div')
  host.mountEmergenceControls(emBox, {
    id: 'agent-helper-1',
    name: '小探',
    origin: 'emergent',
    capabilities: ['skill.memory-query']
  })
  const retireBtn = emBox.querySelector('[data-retire-agent]')
  assert.ok(retireBtn)
  await retireBtn.dispatch('click')
  await flush()

  assert.equal(runtimePosts.length, 2)
  assert.deepEqual(runtimePosts[1], { action: 'retire_agent', agentId: 'agent-helper-1' })
  assert.deepEqual(retiredIds, ['agent-helper-1'])

  host.dispose()
})

test('capability-host 兼容扩展：minimal 预设下动态渲染全部能力、委托 skill 槽位与 onAgentsSync', async () => {
  const doc = createFakeDocument()
  const labels = doc.createElement('div')
  const inspector = doc.createElement('div')
  const synced = []
  const delegatedSkills = []
  const emergenceMounted = []

  const fakeUniversalHost = {
    mountSkillSlot(slot, agentId, skillId) {
      delegatedSkills.push({ agentId, skillId })
      slot.textContent = `skill-slot:${skillId}`
    },
    unmountSkillSlot() {},
    mountEmergenceControls(container, agentRecord) {
      emergenceMounted.push(agentRecord.id)
      const marker = doc.createElement('div')
      marker.dataset.mockEmergence = agentRecord.id
      container.replaceChildren(marker)
    },
    unmountEmergenceControls() {}
  }

  const index = indexWorld(createMinimalWorld())
  const host = createCapabilityHost({
    enabled: true,
    preset: 'minimal',
    index,
    doc,
    labelsContainer: labels,
    universalHost: fakeUniversalHost,
    onAgentsSync: list => synced.push(list),
    setTimeout: () => 1,
    clearTimeout: () => {},
    fetch: async url => {
      if (url === '/api/runtime') {
        return mockRes(200, {
          version: 1,
          revision: 1,
          storageBlocked: false,
          error: null,
          capabilities: [
            { id: 'memory.intake', kind: 'memory', label: '感知输入与授权', shortLabel: '感知', description: '接收授权来源。' },
            { id: 'memory.curate', kind: 'memory', label: '记忆策展与纠错', shortLabel: '记忆', description: '审阅冲突推断。' },
            { id: 'task.runner:maze-batch', kind: 'task.runner', executorId: 'maze-batch', label: '迷宫批量实验', shortLabel: '实验', description: '批量实验。' },
            { id: 'skill.memory-query', kind: 'skill', skillId: 'skill.memory-query', label: '记忆检索摘要', shortLabel: '检索', description: '检索记忆。' },
            { id: 'skill.engine-prompt', kind: 'skill', skillId: 'skill.engine-prompt', label: '本地引擎推理', shortLabel: '推理', description: '本机推理。' }
          ],
          agents: [
            {
              id: 'agent-core',
              name: '核心',
              role: '调度内核',
              desc: '统筹调度。',
              stationId: 'station-core-main',
              origin: 'core',
              parentAgentId: null,
              capabilities: ['skill.memory-query', 'skill.engine-prompt'],
              status: 'active'
            },
            {
              id: 'agent-em-1',
              name: '小探',
              role: '检索员',
              desc: '涌现成员。',
              stationId: 'station-em-1',
              origin: 'emergent',
              parentAgentId: 'agent-core',
              capabilities: ['skill.memory-query'],
              status: 'active'
            }
          ]
        })
      }
      return mockRes(200, { version: 1, revision: 0, storageBlocked: false, sources: [], events: [], inferences: [], stats: {} })
    }
  })

  host.start()
  await flush()

  // onAgentsSync receives active emergent agents
  assert.equal(synced.length > 0, true)
  assert.equal(synced.at(-1).length, 1)
  assert.equal(synced.at(-1)[0].id, 'agent-em-1')

  // Mount inspector for agent-core
  host.mountInspector(inspector, 'agent-core')
  assert.equal(inspector.querySelectorAll('[data-cap-toggle]').length, 5)
  assert.ok(delegatedSkills.some(d => d.agentId === 'agent-core' && d.skillId === 'skill.memory-query'))
  assert.ok(delegatedSkills.some(d => d.agentId === 'agent-core' && d.skillId === 'skill.engine-prompt'))
  assert.ok(emergenceMounted.includes('agent-core'))
  assert.equal(typeof host.getMemoryView, 'function')

  host.dispose()
})

test('回归 B1：重复挂载 mountSkillSlot 与 mountEmergenceControls 保持表单引用、草稿、details 展开且不重发 /api/runs', async () => {
  const doc = createFakeDocument()
  let runGetCount = 0
  const host = createUniversalHost({
    enabled: true,
    doc,
    fetch: async url => {
      if (url === '/api/skills') return mockRes(200, { version: 1, skills: SAMPLE_SKILLS })
      if (url.startsWith('/api/runs')) {
        runGetCount++
        return mockRes(200, { version: 1, revision: 0, storageBlocked: false, activeTasks: [], history: [] })
      }
      return mockRes(200, {})
    }
  })

  host.start()
  await flush()

  // Skill slot idempotency across simulated 4s polls
  const skillSlot = doc.createElement('div')
  host.mountSkillSlot(skillSlot, 'agent-core', 'skill.memory-query')
  await flush()
  const form1 = skillSlot.querySelector('form')
  const queryInput1 = skillSlot.querySelector('[data-field-key="query"]')
  queryInput1.value = '正在输入的关键词'
  await queryInput1.dispatch('input')
  assert.equal(runGetCount, 1)

  // Simulate repeated polling calls
  host.mountSkillSlot(skillSlot, 'agent-core', 'skill.memory-query')
  host.mountSkillSlot(skillSlot, 'agent-core', 'skill.memory-query')
  await flush()
  const form2 = skillSlot.querySelector('form')
  const queryInput2 = skillSlot.querySelector('[data-field-key="query"]')
  assert.equal(form2, form1)
  assert.equal(queryInput2, queryInput1)
  assert.equal(queryInput2.value, '正在输入的关键词')
  assert.equal(runGetCount, 1)

  // Emergence controls idempotency across simulated 4s polls
  const emContainer = doc.createElement('div')
  const coreRecord = {
    id: 'agent-core',
    name: '核心',
    origin: 'core',
    status: 'active',
    capabilities: ['skill.memory-query']
  }
  host.mountEmergenceControls(emContainer, coreRecord)
  const details1 = emContainer.querySelector('details')
  const nameInput1 = emContainer.querySelector('[data-emerge-field="name"]')
  assert.equal(nameInput1.getAttribute('maxlength'), '38')
  details1.open = true
  nameInput1.value = '小助手草稿'

  // Poll again with identical signature -> keeps exact DOM nodes & open state
  host.mountEmergenceControls(emContainer, { ...coreRecord, capabilities: ['skill.memory-query'] })
  assert.equal(emContainer.querySelector('details'), details1)
  assert.equal(details1.open, true)
  assert.equal(emContainer.querySelector('[data-emerge-field="name"]'), nameInput1)
  assert.equal(nameInput1.value, '小助手草稿')

  // Signature change (new capability) -> re-renders form with updated subset checkboxes
  host.mountEmergenceControls(emContainer, {
    ...coreRecord,
    capabilities: ['skill.memory-query', 'skill.engine-prompt']
  })
  assert.equal(emContainer.querySelectorAll('[data-emerge-cap]').length, 2)

  host.dispose()
})

test('中枢授权与引擎 Tab 含数据来源授权引导按钮并可切回记忆 Tab', async () => {
  const doc = createFakeDocument()
  const fakeMemoryView = {
    mountMode(container, mode) {
      const m = doc.createElement('div')
      m.dataset.mockMem = mode
      container.replaceChildren(m)
    },
    unmountMode() {}
  }
  const host = createUniversalHost({
    enabled: true,
    doc,
    getMemoryView: () => fakeMemoryView,
    fetch: async url => {
      if (url === '/api/engine') {
        return mockRes(200, {
          version: 1,
          revision: 0,
          storageBlocked: false,
          enabled: false,
          provider: 'none',
          model: '',
          endpoint: '',
          cliCommand: '',
          hasApiKey: false,
          dailyLimit: 20,
          usedToday: 0,
          audit: []
        })
      }
      return mockRes(200, { skills: SAMPLE_SKILLS })
    }
  })

  host.start()
  const container = doc.createElement('div')
  host.mountHubCenter(container, 'engine')
  await flush()

  const guideBtn = container.querySelector('[data-hub-goto-memory]')
  assert.ok(guideBtn)
  await guideBtn.dispatch('click')
  await flush()
  assert.equal(container.querySelector('[data-hub-pane="memory"]').hidden, false)
  assert.equal(container.querySelector('[data-hub-pane="engine"]').hidden, true)

  host.dispose()
})

// ==================== E1.1-02: 模型池热插拔前端测试 ====================

function makeV2Snapshot(overrides = {}) {
  const slots = overrides.slots ?? [
    {
      id: 'slot-alpha',
      name: 'Alpha 轻量',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.alpha.example/v1',
      endpoint: 'https://api.alpha.example/v1/chat/completions',
      model: 'alpha-mini',
      cliCommand: '',
      enabled: true,
      dailyLimit: 30,
      usedToday: 4,
      timeoutMs: 25000,
      hasApiKey: true,
      keyFingerprint: '...abcd',
      lastTest: null,
      createdAt: '2026-12-31T08:00:00.000Z',
      updatedAt: '2026-12-31T08:00:00.000Z'
    },
    {
      id: 'slot-cli',
      name: '本地 CLI',
      protocol: 'local-cli',
      baseUrl: '',
      endpoint: '',
      model: 'codex',
      cliCommand: 'codex',
      enabled: true,
      dailyLimit: 10,
      usedToday: 1,
      timeoutMs: 30000,
      hasApiKey: false,
      keyFingerprint: '',
      lastTest: null,
      createdAt: '2026-12-31T08:00:00.000Z',
      updatedAt: '2026-12-31T08:00:00.000Z'
    }
  ]
  const globalDailyLimit = overrides.globalDailyLimit ?? 50
  const globalUsedToday = overrides.globalUsedToday ?? 5
  const usageDate = overrides.usageDate ?? '2026-12-31'
  return {
    version: 2,
    revision: overrides.revision ?? 1,
    storageBlocked: Boolean(overrides.storageBlocked),
    error: overrides.error ?? null,
    enabled: overrides.enabled ?? true,
    provider: 'none',
    model: '',
    endpoint: '',
    cliCommand: '',
    timeoutMs: 30000,
    hasApiKey: false,
    envApiKeyPresent: false,
    dailyLimit: 20,
    usedToday: 0,
    ledger: { globalDailyLimit, globalUsedToday, usageDate, timezone: 'local' },
    globalDailyLimit,
    globalUsedToday,
    usageDate,
    timezone: 'local',
    routes: overrides.routes ?? {
      defaultSlotId: 'slot-alpha',
      microSlotId: null,
      macroSlotId: null,
      agentSlotMap: {}
    },
    slots,
    audit: overrides.audit ?? []
  }
}

test('E1.1-02 模型池 CRUD：新增、编辑留空保密钥、清除密钥、热启停与删除', async () => {
  const doc = createFakeDocument()
  const posts = []
  let snap = makeV2Snapshot({ slots: [], routes: { defaultSlotId: null, microSlotId: null, macroSlotId: null, agentSlotMap: {} }, globalUsedToday: 0 })

  const host = createUniversalHost({
    enabled: true,
    doc,
    fetch: async (url, opts = {}) => {
      if (url === '/api/skills') return mockRes(200, { version: 1, skills: SAMPLE_SKILLS })
      if (url === '/api/engine' && (!opts.method || opts.method === 'GET')) return mockRes(200, snap)
      if (url === '/api/engine' && opts.method === 'POST') {
        const body = JSON.parse(opts.body)
        posts.push(body)
        if (body.action === 'upsert_slot') {
          const id = body.id || 'slot-new1'
          const existing = snap.slots.find(s => s.id === id)
          const nextHasKey = body.clearApiKey ? false : (body.apiKey ? true : Boolean(existing?.hasApiKey))
          const slot = {
            id,
            name: body.name,
            protocol: body.protocol || 'openai-compatible',
            baseUrl: body.baseUrl,
            endpoint: `${body.baseUrl.replace(/\/$/, '')}/chat/completions`,
            model: body.model,
            cliCommand: '',
            enabled: Boolean(body.enabled),
            dailyLimit: body.dailyLimit,
            usedToday: existing?.usedToday ?? 0,
            timeoutMs: body.timeoutMs,
            hasApiKey: nextHasKey,
            keyFingerprint: nextHasKey ? '...9876' : '',
            lastTest: null,
            createdAt: '2026-12-31T08:00:00.000Z',
            updatedAt: '2026-12-31T08:01:00.000Z'
          }
          snap = makeV2Snapshot({
            ...snap,
            revision: snap.revision + 1,
            slots: existing ? snap.slots.map(s => (s.id === id ? slot : s)) : [...snap.slots, slot]
          })
          return mockRes(200, { ok: true, slot, snapshot: snap })
        }
        if (body.action === 'toggle_slot') {
          const slot = { ...snap.slots.find(s => s.id === body.slotId), enabled: body.enabled }
          snap = makeV2Snapshot({
            ...snap,
            revision: snap.revision + 1,
            slots: snap.slots.map(s => (s.id === body.slotId ? slot : s))
          })
          return mockRes(200, { ok: true, slot, snapshot: snap })
        }
        if (body.action === 'delete_slot') {
          snap = makeV2Snapshot({
            ...snap,
            revision: snap.revision + 1,
            slots: snap.slots.filter(s => s.id !== body.slotId)
          })
          return mockRes(200, { ok: true, snapshot: snap })
        }
        if (body.action === 'set_global_budget') {
          snap = makeV2Snapshot({
            ...snap,
            revision: snap.revision + 1,
            enabled: body.enabled ?? snap.enabled,
            globalDailyLimit: body.globalDailyLimit ?? snap.globalDailyLimit
          })
          return mockRes(200, { ok: true, snapshot: snap })
        }
      }
      return mockRes(404, {})
    }
  })

  host.start()
  const container = doc.createElement('div')
  host.mountHubCenter(container, 'engine')
  await flush()

  // Empty state copy
  assert.match(container.textContent, /尚未配置模型槽位/)
  assert.match(container.textContent, /今日已用 0 \/ 50（按本机自然日重置）/)
  assert.match(container.textContent, /未配置密钥/)

  // Create new slot
  const slotForm = container.querySelector('[data-model-slot-form]')
  assert.ok(slotForm)
  container.querySelector('[data-slot-field="name"]').value = 'DeepSeek 主力'
  container.querySelector('[data-slot-field="baseUrl"]').value = 'https://api.deepseek.com/v1'
  container.querySelector('[data-slot-field="model"]').value = 'deepseek-chat'
  const keyInput = container.querySelector('[data-slot-field="apiKey"]')
  assert.equal(keyInput.type, 'password')
  keyInput.value = 'sk-secret-9876'
  container.querySelector('[data-slot-field="dailyLimit"]').value = '40'
  container.querySelector('[data-slot-field="timeoutMs"]').value = '20000'
  container.querySelector('[data-slot-field="enabled"]').checked = true
  await slotForm.dispatch('submit')
  await flush()

  assert.equal(posts[0].action, 'upsert_slot')
  assert.equal('id' in posts[0], false)
  assert.equal(posts[0].protocol, 'openai-compatible')
  assert.equal(posts[0].apiKey, 'sk-secret-9876')
  assert.equal(container.querySelector('[data-slot-field="apiKey"]').value, '')
  assert.ok(container.querySelector('[data-slot-card="slot-new1"]'))
  assert.match(container.textContent, /已存 \(\.\.\.9876\)/)
  assert.match(container.textContent, /已配置密钥/)

  // Edit slot with EMPTY password -> must NOT send apiKey field
  await container.querySelector('[data-slot-edit="slot-new1"]').dispatch('click')
  assert.ok(container.querySelector('[data-slot-cancel-edit]'))
  assert.equal(container.querySelector('[data-slot-field="name"]').value, 'DeepSeek 主力')
  assert.equal(container.querySelector('[data-slot-field="apiKey"]').value, '')
  container.querySelector('[data-slot-field="name"]').value = 'DeepSeek 改名'
  await container.querySelector('[data-model-slot-form]').dispatch('submit')
  await flush()

  const editPost = posts.at(-1)
  assert.equal(editPost.action, 'upsert_slot')
  assert.equal(editPost.id, 'slot-new1')
  assert.equal(editPost.name, 'DeepSeek 改名')
  assert.equal('apiKey' in editPost, false)
  assert.equal('clearApiKey' in editPost, false)

  // Edit slot and check clearApiKey -> sends clearApiKey: true
  await container.querySelector('[data-slot-edit="slot-new1"]').dispatch('click')
  container.querySelector('[data-slot-field="clearApiKey"]').checked = true
  await container.querySelector('[data-model-slot-form]').dispatch('submit')
  await flush()
  assert.equal(posts.at(-1).clearApiKey, true)
  assert.match(container.textContent, /未存密钥/)

  // Toggle slot
  await container.querySelector('[data-slot-toggle="slot-new1"]').dispatch('click')
  await flush()
  assert.deepEqual(posts.at(-1), { action: 'toggle_slot', slotId: 'slot-new1', enabled: false })

  // Global budget update
  container.querySelector('[data-pool-global-limit]').value = '120'
  container.querySelector('[data-pool-global-enabled]').checked = true
  await container.querySelector('[data-pool-global-form]').dispatch('submit')
  await flush()
  assert.deepEqual(posts.at(-1), { action: 'set_global_budget', enabled: true, globalDailyLimit: 120 })
  assert.match(container.textContent, /今日已用 0 \/ 120（按本机自然日重置）/)

  // Delete slot
  await container.querySelector('[data-slot-delete="slot-new1"]').dispatch('click')
  await flush()
  assert.deepEqual(posts.at(-1), { action: 'delete_slot', slotId: 'slot-new1' })
  assert.equal(container.querySelector('[data-slot-card="slot-new1"]'), null)

  host.dispose()
})

test('E1.1-02 热切分层路由、连通测试成功与 401 失败仍刷新账本、CLI 禁用自动探活', async () => {
  const doc = createFakeDocument()
  const posts = []
  let snap = makeV2Snapshot()

  const host = createUniversalHost({
    enabled: true,
    doc,
    fetch: async (url, opts = {}) => {
      if (url === '/api/skills') return mockRes(200, { version: 1, skills: SAMPLE_SKILLS })
      if (url === '/api/engine' && (!opts.method || opts.method === 'GET')) return mockRes(200, snap)
      if (url === '/api/engine' && opts.method === 'POST') {
        const body = JSON.parse(opts.body)
        posts.push(body)
        if (body.action === 'set_routes') {
          snap = makeV2Snapshot({
            ...snap,
            revision: snap.revision + 1,
            routes: {
              ...snap.routes,
              ...(Object.hasOwn(body, 'defaultSlotId') ? { defaultSlotId: body.defaultSlotId || null } : {}),
              ...(Object.hasOwn(body, 'microSlotId') ? { microSlotId: body.microSlotId || null } : {}),
              ...(Object.hasOwn(body, 'macroSlotId') ? { macroSlotId: body.macroSlotId || null } : {})
            }
          })
          return mockRes(200, { ok: true, snapshot: snap })
        }
        if (body.action === 'test_slot') {
          const isFail = posts.filter(p => p.action === 'test_slot').length === 2
          const test = isFail
            ? { seq: snap.revision + 1, at: '2026-12-31T08:05:00.000Z', ok: false, status: 401, latencyMs: 38, message: '鉴权失败（401）' }
            : { seq: snap.revision + 1, at: '2026-12-31T08:04:00.000Z', ok: true, status: 200, latencyMs: 42, message: '连通成功' }
          snap = makeV2Snapshot({
            ...snap,
            revision: snap.revision + 1,
            globalUsedToday: snap.globalUsedToday + 1,
            slots: snap.slots.map(s => s.id === body.slotId ? { ...s, usedToday: s.usedToday + 1, lastTest: test } : s)
          })
          return mockRes(200, { ok: true, test, snapshot: snap })
        }
      }
      return mockRes(404, {})
    }
  })

  host.start()
  const container = doc.createElement('div')
  host.mountHubCenter(container, 'engine')
  await flush()

  // CLI slot test button is disabled
  const cliTestBtn = container.querySelector('[data-slot-test="slot-cli"]')
  assert.ok(cliTestBtn)
  assert.equal(cliTestBtn.disabled, true)

  // Hot-switch micro/macro routes
  const microSelect = container.querySelector('[data-route-select="micro"]')
  microSelect.value = 'slot-alpha'
  await microSelect.dispatch('change')
  await flush()
  assert.deepEqual(posts.at(-1), { action: 'set_routes', microSlotId: 'slot-alpha' })

  // Test slot: success updates latency & ledger
  await container.querySelector('[data-slot-test="slot-alpha"]').dispatch('click')
  await flush()
  assert.match(container.textContent, /连通成功 · 42ms/)
  assert.match(container.textContent, /今日已用 6 \/ 50（按本机自然日重置）/)

  // Test slot: upstream 401 (HTTP 200 ok:true test.ok:false) STILL updates ledger & lastTest
  await container.querySelector('[data-slot-test="slot-alpha"]').dispatch('click')
  await flush()
  assert.match(container.textContent, /鉴权失败（401） · 38ms/)
  assert.match(container.textContent, /今日已用 7 \/ 50（按本机自然日重置）/)

  host.dispose()
})

test('E1.1-02 乱序 GET 响应丢弃不回退（P1-6）与编辑草稿期间切路由保草稿及密码框焦点', async () => {
  const doc = createFakeDocument()
  let resolveSlowGet
  let getCount = 0
  const freshSnap = makeV2Snapshot({ revision: 5, globalUsedToday: 9, globalDailyLimit: 50 })
  const staleSnap = makeV2Snapshot({ revision: 2, globalUsedToday: 1, globalDailyLimit: 20 })

  const host = createUniversalHost({
    enabled: true,
    doc,
    fetch: async (url, opts = {}) => {
      if (url === '/api/skills') return mockRes(200, { version: 1, skills: SAMPLE_SKILLS })
      if (url === '/api/engine' && (!opts.method || opts.method === 'GET')) {
        getCount++
        if (getCount === 1) {
          return new Promise(resolve => { resolveSlowGet = () => resolve(mockRes(200, staleSnap)) })
        }
        return mockRes(200, freshSnap)
      }
      if (url === '/api/engine' && opts.method === 'POST') {
        const body = JSON.parse(opts.body)
        if (body.action === 'set_routes') {
          return mockRes(200, {
            ok: true,
            snapshot: makeV2Snapshot({
              ...freshSnap,
              revision: 6,
              routes: { ...freshSnap.routes, macroSlotId: body.macroSlotId || null }
            })
          })
        }
      }
      return mockRes(404, {})
    }
  })

  host.start()
  const container = doc.createElement('div')
  host.mountHubCenter(container, 'engine')
  // Trigger first slow GET (rev 2), then switch tab away & back to trigger newer GET (rev 5)
  await flush()
  await container.querySelector('[data-hub-tab="feed"]').dispatch('click')
  await container.querySelector('[data-hub-tab="engine"]').dispatch('click')
  await flush()
  assert.match(container.textContent, /今日已用 9 \/ 50（按本机自然日重置）/)

  // Now user types draft + apiKey in slot form and simulates focus inside form
  const slotFormBefore = container.querySelector('[data-model-slot-form]')
  const nameInputBefore = container.querySelector('[data-slot-field="name"]')
  const keyInputBefore = container.querySelector('[data-slot-field="apiKey"]')
  nameInputBefore.value = '未提交草稿名称'
  await nameInputBefore.dispatch('input')
  keyInputBefore.value = 'sk-in-dom-only'
  doc.activeElement = nameInputBefore

  // Trigger route change while editing draft
  const macroSelect = container.querySelector('[data-route-select="macro"]')
  macroSelect.value = 'slot-alpha'
  await macroSelect.dispatch('change')
  await flush()

  // Form node, draft text, password DOM value, and focus target MUST be preserved!
  assert.equal(container.querySelector('[data-model-slot-form]'), slotFormBefore)
  assert.equal(container.querySelector('[data-slot-field="name"]'), nameInputBefore)
  assert.equal(nameInputBefore.value, '未提交草稿名称')
  assert.equal(keyInputBefore.value, 'sk-in-dom-only')
  assert.equal(doc.activeElement, nameInputBefore)

  // Now resolve the slow stale GET (rev 2) -> MUST be ignored, never roll back!
  resolveSlowGet()
  await flush()
  assert.match(container.textContent, /今日已用 9 \/ 50（按本机自然日重置）/)
  assert.equal(container.querySelector('[data-slot-field="name"]').value, '未提交草稿名称')

  host.dispose()
})

test('E1.1-02 storageBlocked 禁写与脱敏审计 XSS 纯文本防护', async () => {
  const doc = createFakeDocument()
  const xss = '<img src=x onerror=alert(1)>'
  const blockedSnap = makeV2Snapshot({
    storageBlocked: true,
    error: `引擎配置校验失败 ${xss}`,
    slots: [
      {
        id: 'slot-xss',
        name: `恶意槽 ${xss}`,
        protocol: 'openai-compatible',
        baseUrl: 'https://api.example.com/v1',
        endpoint: 'https://api.example.com/v1/chat/completions',
        model: `model-${xss}`,
        cliCommand: '',
        enabled: true,
        dailyLimit: 20,
        usedToday: 2,
        timeoutMs: 30000,
        hasApiKey: true,
        keyFingerprint: '...1234',
        lastTest: null,
        createdAt: '2026-12-31T08:00:00.000Z',
        updatedAt: '2026-12-31T08:00:00.000Z'
      }
    ],
    audit: [
      {
        id: 'aud-1',
        at: '2026-12-31T09:00:00.000Z',
        agentId: 'agent-core',
        skillId: 'skill.engine-prompt',
        provider: 'openai-compatible',
        model: `gpt-${xss}`,
        slotId: 'slot-xss',
        slotName: `槽位 ${xss}`,
        tier: 'macro',
        status: 200,
        ok: true,
        durationMs: 88,
        promptChars: 12,
        outputChars: 34
      }
    ]
  })

  const host = createUniversalHost({
    enabled: true,
    doc,
    fetch: async url => {
      if (url === '/api/skills') return mockRes(200, { version: 1, skills: SAMPLE_SKILLS })
      if (url === '/api/engine') return mockRes(200, blockedSnap)
      return mockRes(404, {})
    }
  })

  host.start()
  const container = doc.createElement('div')
  host.mountHubCenter(container, 'engine')
  await flush()

  // Storage blocked disables write controls & displays error
  assert.equal(container.querySelector('[data-pool-global-enabled]').disabled, true)
  assert.equal(container.querySelector('[data-route-select="default"]').disabled, true)
  assert.equal(container.querySelector('[data-slot-toggle="slot-xss"]').disabled, true)
  assert.equal(container.querySelector('[data-slot-delete="slot-xss"]').disabled, true)
  assert.equal(container.querySelector('[data-slot-test="slot-xss"]').disabled, true)
  assert.equal(container.querySelector('[data-slot-field="name"]').disabled, true)
  assert.match(container.textContent, /引擎配置校验失败/)

  // Audit displays slotName and tier label as plain text, zero img tags
  assert.match(container.textContent, /宏观/)
  assert.ok(container.textContent.includes(xss))
  assert.equal(container.querySelector('img'), null)

  host.dispose()
})

test('E1.1-02 回归：持久化 legacyForm 实时按最新 storageBlocked 阻止与放行提交（无陈旧闭包）', async () => {
  const doc = createFakeDocument()
  let postCount = 0
  let snap = makeV2Snapshot({ revision: 1, storageBlocked: false, error: null })

  const host = createUniversalHost({
    enabled: true,
    doc,
    fetch: async (url, opts = {}) => {
      if (url === '/api/skills') return mockRes(200, { version: 1, skills: SAMPLE_SKILLS })
      if (url === '/api/engine' && (!opts.method || opts.method === 'GET')) return mockRes(200, snap)
      if (url === '/api/engine' && opts.method === 'POST') {
        postCount++
        return mockRes(200, { ...snap, revision: snap.revision + 1 })
      }
      return mockRes(404, {})
    }
  })

  host.start()
  const container = doc.createElement('div')
  host.mountHubCenter(container, 'engine')
  await flush()

  // Initially not blocked
  const legacyForm = container.querySelector('[data-engine-form]')
  assert.ok(legacyForm)

  // Now server transitions to storageBlocked: true
  snap = makeV2Snapshot({ revision: 2, storageBlocked: true, error: '存储受保护' })
  await container.querySelector('[data-hub-tab="feed"]').dispatch('click')
  await container.querySelector('[data-hub-tab="engine"]').dispatch('click')
  await flush()
  assert.equal(container.querySelector('[data-engine-form]'), legacyForm)
  await legacyForm.dispatch('submit')
  await flush()
  assert.equal(postCount, 0)

  // Now server recovers to storageBlocked: false
  snap = makeV2Snapshot({ revision: 3, storageBlocked: false, error: null })
  await container.querySelector('[data-hub-tab="feed"]').dispatch('click')
  await container.querySelector('[data-hub-tab="engine"]').dispatch('click')
  await flush()
  await legacyForm.dispatch('submit')
  await flush()
  assert.equal(postCount, 1)

  host.dispose()
})

test('E1.1-02 回归：编辑无密钥槽位期间后台更新为 hasApiKey=true 后勾选清除密钥仍发送 clearApiKey', async () => {
  const doc = createFakeDocument()
  const posts = []
  let snap = makeV2Snapshot({
    revision: 1,
    slots: [
      {
        id: 'slot-nokey',
        name: '待配密钥槽',
        protocol: 'openai-compatible',
        baseUrl: 'https://api.example.com/v1',
        endpoint: 'https://api.example.com/v1/chat/completions',
        model: 'gpt-4o-mini',
        cliCommand: '',
        enabled: true,
        dailyLimit: 20,
        usedToday: 0,
        timeoutMs: 30000,
        hasApiKey: false,
        keyFingerprint: '',
        lastTest: null,
        createdAt: '2026-12-31T08:00:00.000Z',
        updatedAt: '2026-12-31T08:00:00.000Z'
      }
    ]
  })

  const host = createUniversalHost({
    enabled: true,
    doc,
    fetch: async (url, opts = {}) => {
      if (url === '/api/skills') return mockRes(200, { version: 1, skills: SAMPLE_SKILLS })
      if (url === '/api/engine' && (!opts.method || opts.method === 'GET')) return mockRes(200, snap)
      if (url === '/api/engine' && opts.method === 'POST') {
        const body = JSON.parse(opts.body)
        posts.push(body)
        if (body.action === 'upsert_slot') {
          snap = makeV2Snapshot({ ...snap, revision: snap.revision + 1 })
          return mockRes(200, { ok: true, slot: snap.slots[0], snapshot: snap })
        }
      }
      return mockRes(404, {})
    }
  })

  host.start()
  const container = doc.createElement('div')
  host.mountHubCenter(container, 'engine')
  await flush()

  // Enter edit mode while hasApiKey is false -> clearApiKey row is hidden
  await container.querySelector('[data-slot-edit="slot-nokey"]').dispatch('click')
  const slotForm = container.querySelector('[data-model-slot-form]')
  const clearCheck = container.querySelector('[data-slot-field="clearApiKey"]')
  assert.ok(clearCheck.parentNode.hidden)

  // Background refresh updates the slot to hasApiKey: true -> row becomes visible
  snap = makeV2Snapshot({
    revision: 2,
    slots: [{ ...snap.slots[0], hasApiKey: true, keyFingerprint: '...7777' }]
  })
  await container.querySelector('[data-hub-tab="feed"]').dispatch('click')
  await container.querySelector('[data-hub-tab="engine"]').dispatch('click')
  await flush()

  assert.equal(container.querySelector('[data-model-slot-form]'), slotForm)
  assert.equal(clearCheck.parentNode.hidden, false)
  clearCheck.checked = true
  await clearCheck.dispatch('change')
  await slotForm.dispatch('submit')
  await flush()

  assert.equal(posts.length, 1)
  assert.equal(posts[0].clearApiKey, true)

  host.dispose()
})

test('E1.1-02 回归：全局日预算 max=500、改址 400 保草稿与密码框、写请求期间槽位输入框保持可编辑', async () => {
  const doc = createFakeDocument()
  let resolveSlowTest
  const snap = makeV2Snapshot({ revision: 1 })

  const host = createUniversalHost({
    enabled: true,
    doc,
    fetch: async (url, opts = {}) => {
      if (url === '/api/skills') return mockRes(200, { version: 1, skills: SAMPLE_SKILLS })
      if (url === '/api/engine' && (!opts.method || opts.method === 'GET')) return mockRes(200, snap)
      if (url === '/api/engine' && opts.method === 'POST') {
        const body = JSON.parse(opts.body)
        if (body.action === 'test_slot') {
          return new Promise(resolve => {
            resolveSlowTest = () => resolve(mockRes(200, {
              ok: true,
              test: { seq: 2, at: '2026-12-31T08:05:00.000Z', ok: true, status: 200, latencyMs: 55, message: '连通成功' },
              snapshot: makeV2Snapshot({ revision: 2, globalUsedToday: 6 })
            }))
          })
        }
        if (body.action === 'upsert_slot') {
          return mockRes(400, { error: '变更密钥目的地请重新填写或清除密钥。' })
        }
      }
      return mockRes(404, {})
    }
  })

  host.start()
  const container = doc.createElement('div')
  host.mountHubCenter(container, 'engine')
  await flush()

  // Global daily limit max matches backend (500)
  const globalLimit = container.querySelector('[data-pool-global-limit]')
  assert.equal(globalLimit.getAttribute('max'), '500')

  // During slow test_slot write, slot form inputs MUST remain enabled (prevent blur in real browsers)
  const slotNameInput = container.querySelector('[data-slot-field="name"]')
  const testPromise = container.querySelector('[data-slot-test="slot-alpha"]').dispatch('click')
  await flush()
  assert.equal(slotNameInput.disabled, false)
  assert.equal(container.querySelector('[data-slot-field="baseUrl"]').disabled, false)
  assert.equal(container.querySelector('[data-slot-field="apiKey"]').disabled, false)
  resolveSlowTest()
  await testPromise
  await flush()

  // Edit existing keyed slot, change baseUrl without re-entering key -> 400 keeps draft & password
  await container.querySelector('[data-slot-edit="slot-alpha"]').dispatch('click')
  const baseUrlInput = container.querySelector('[data-slot-field="baseUrl"]')
  const keyInput = container.querySelector('[data-slot-field="apiKey"]')
  baseUrlInput.value = 'https://other.example/v1'
  keyInput.value = 'sk-draft-keep'
  await container.querySelector('[data-model-slot-form]').dispatch('submit')
  await flush()

  assert.match(container.textContent, /变更密钥目的地请重新填写或清除密钥/)
  assert.equal(container.querySelector('[data-slot-field="baseUrl"]').value, 'https://other.example/v1')
  assert.equal(container.querySelector('[data-slot-field="apiKey"]').value, 'sk-draft-keep')

  host.dispose()
})

