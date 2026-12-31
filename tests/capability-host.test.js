import test from 'node:test'
import assert from 'node:assert/strict'
import { createCapabilityHost } from '../src/capability-host.js'
import { createWorld, indexWorld } from '../src/world.js'

class FakeClassList {
  constructor(el) {
    this.el = el
    this.set = new Set()
  }
  add(...names) { for (const n of names) if (n) this.set.add(n) }
  remove(...names) { for (const n of names) this.set.delete(n) }
  contains(n) { return this.set.has(n) }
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
    this.value = ''
    this.type = ''
    this.id = ''
    this._text = ''
    this.classList = new FakeClassList(this)
    this.offsetWidth = 90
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
  setAttribute(name, val) {
    const str = String(val)
    this.attributes.set(name, str)
    if (name === 'id') this.id = str
    if (name.startsWith('data-')) this.dataset[toDataKey(name)] = str
  }
  getAttribute(name) {
    if (name === 'id' && this.id) return this.id
    if (name.startsWith('data-')) {
      const k = toDataKey(name)
      if (k in this.dataset) return String(this.dataset[k])
    }
    return this.attributes.has(name) ? this.attributes.get(name) : null
  }
  append(...nodes) {
    for (const node of nodes) {
      if (!node) continue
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
      preventDefault() {},
      ...event
    }
    const list = this.listeners.get(type) ?? []
    for (const fn of list) await fn(ev)
  }
  focus() {
    this.ownerDocument.activeElement = this
  }
  querySelectorAll(selector) {
    const results = []
    const walk = node => {
      for (const child of node.children) {
        if (matchesSelector(child, selector)) results.push(child)
        walk(child)
      }
    }
    walk(this)
    return results
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null
  }
}

function createFakeDoc() {
  const doc = {
    activeElement: null,
    createElement(tag) { return new FakeElement(tag, doc) },
    querySelector() { return null }
  }
  return doc
}

function createFakeTimers() {
  let seq = 0
  const timers = new Map()
  return {
    timers,
    setTimeout(fn, delay) {
      const id = ++seq
      timers.set(id, { fn, delay })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    },
    count() {
      return timers.size
    }
  }
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return structuredClone(body) }
  }
}

function makeRuntimeSnapshot(agents, { revision = 1, storageBlocked = false, error = null } = {}) {
  return {
    version: 1,
    revision,
    storageBlocked,
    error,
    capabilities: [],
    executors: [{ id: 'maze-batch', label: '迷宫批量实验', total: 1050 }],
    agents
  }
}

function makeTaskSnapshot(agentId, executorId, overrides = {}) {
  return {
    agentId,
    executorId,
    runId: null,
    revision: 0,
    controlVersion: 0,
    status: 'idle',
    completed: 0,
    total: 1050,
    storageBlocked: false,
    error: null,
    result: null,
    ...overrides
  }
}

function makeMemorySnapshot(overrides = {}) {
  return {
    version: 1,
    revision: 1,
    storageBlocked: false,
    error: null,
    sources: [
      { sourceId: 'source-share', name: '主动分享', scope: '主动输入', status: 'authorized', policy: 'keep_history' }
    ],
    events: [],
    inferences: [],
    stats: { eventCount: 0, inferenceCount: 0, conflictCount: 0 },
    ...overrides
  }
}

function seedRuntimeAgents() {
  const world = createWorld()
  const seedCaps = {
    'agent-yaya': ['memory.intake'],
    'agent-pudding': ['memory.curate'],
    'agent-spark': ['task.runner:maze-batch'],
    'agent-grape': [],
    'agent-orange': [],
    'agent-whale': []
  }
  return world.agents.map(a => ({
    id: a.id,
    name: a.name,
    role: a.role,
    desc: a.desc,
    stationId: a.stationId,
    origin: 'seed',
    parentAgentId: null,
    capabilities: [...(seedCaps[a.id] ?? [])],
    status: 'active'
  }))
}

async function flushMicrotasks(times = 6) {
  for (let i = 0; i < times; i++) await Promise.resolve()
}

test('disabled capability host makes zero requests and creates zero badges', async () => {
  const world = createWorld()
  const index = indexWorld(world)
  const doc = createFakeDoc()
  const labels = doc.createElement('div')
  const panel = doc.createElement('div')
  const calls = []
  const timers = createFakeTimers()

  const host = createCapabilityHost({
    enabled: false,
    index,
    doc,
    labelsContainer: labels,
    fetch: async (url, opts) => {
      calls.push({ url, opts })
      return jsonResponse({})
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  host.start()
  host.mountInspector(panel, 'agent-spark')
  await flushMicrotasks()

  assert.equal(calls.length, 0)
  assert.equal(labels.children.length, 0)
  assert.equal(host.getBadgeEntries().length, 0)
  assert.equal(timers.count(), 0)
  assert.equal(host.getStationVisual(index.agents.get('agent-spark').stationId).active, false)
  assert.equal(host.isAgentWorking('agent-spark'), null)
  host.dispose()
})

test('dynamically binding task.runner:maze-batch to agent-whale creates badge, station visual, and task panel', async () => {
  const world = createWorld()
  const index = indexWorld(world)
  const doc = createFakeDoc()
  const labels = doc.createElement('div')
  const panel = doc.createElement('div')
  const timers = createFakeTimers()
  const agents = seedRuntimeAgents()
  let rev = 1
  const requests = []
  const taskState = new Map([
    ['agent-spark:maze-batch', makeTaskSnapshot('agent-spark', 'maze-batch')],
    ['agent-whale:maze-batch', makeTaskSnapshot('agent-whale', 'maze-batch', {
      runId: '11111111-1111-4111-8111-111111111111',
      status: 'running',
      completed: 120,
      revision: 3,
      controlVersion: 1
    })]
  ])

  const host = createCapabilityHost({
    enabled: true,
    index,
    doc,
    labelsContainer: labels,
    fetch: async (url, opts = {}) => {
      requests.push({ url: String(url), method: opts.method ?? 'GET', body: opts.body ? JSON.parse(opts.body) : null })
      if (url === '/api/runtime' && (!opts.method || opts.method === 'GET')) {
        return jsonResponse(makeRuntimeSnapshot(agents, { revision: rev }))
      }
      if (url === '/api/runtime' && opts.method === 'POST') {
        const body = JSON.parse(opts.body)
        if (body.action === 'set_agent_capabilities') {
          const target = agents.find(a => a.id === body.agentId)
          target.capabilities = [...body.capabilities]
          rev++
          return jsonResponse({
            agent: target,
            removedTaskExecutors: [],
            addedTaskExecutors: body.capabilities.filter(c => c.startsWith('task.runner:')).map(c => c.slice(12)),
            snapshot: makeRuntimeSnapshot(agents, { revision: rev })
          })
        }
      }
      if (String(url).startsWith('/api/tasks?')) {
        const u = new URL('http://127.0.0.1' + url)
        const key = `${u.searchParams.get('agentId')}:${u.searchParams.get('executorId')}`
        return jsonResponse(taskState.get(key) ?? makeTaskSnapshot(u.searchParams.get('agentId'), u.searchParams.get('executorId')))
      }
      if (url === '/api/tasks' && opts.method === 'POST') {
        const body = JSON.parse(opts.body)
        const key = `${body.agentId}:${body.executorId}`
        const current = taskState.get(key)
        const next = { ...current, status: 'paused', revision: current.revision + 1, controlVersion: current.controlVersion + 1 }
        taskState.set(key, next)
        return jsonResponse(next)
      }
      if (url === '/api/memory') return jsonResponse(makeMemorySnapshot())
      return jsonResponse({ error: 'unexpected' }, 404)
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  host.start()
  await flushMicrotasks()

  const whaleStationId = index.agents.get('agent-whale').stationId
  assert.equal(host.getStationVisual(whaleStationId).active, false)
  assert.equal(host.isAgentWorking('agent-whale'), null)
  assert.equal(host.getBadgeEntries().some(e => e.agentId === 'agent-whale'), false)

  host.mountInspector(panel, 'agent-whale')
  const toggle = panel.querySelector('[data-cap-toggle="task.runner:maze-batch"]')
  assert.ok(toggle)
  assert.equal(toggle.checked, false)

  toggle.checked = true
  await toggle.dispatch('change')
  await flushMicrotasks(12)

  assert.equal(requests.some(r => r.url === '/api/runtime' && r.method === 'POST' && r.body.agentId === 'agent-whale'), true)
  assert.equal(requests.some(r => r.url === '/api/tasks?agentId=agent-whale&executorId=maze-batch'), true)
  assert.equal(host.getBadgeEntries().some(e => e.agentId === 'agent-whale'), true)
  assert.equal(host.getStationVisual(whaleStationId).active, true)
  assert.equal(host.getStationVisual(whaleStationId).color, 0xf36324)
  assert.equal(host.getStationVisual(whaleStationId).pulse, true)
  assert.equal(host.isAgentWorking('agent-whale'), true)

  const slot = panel.querySelector('div[data-capability="task.runner:maze-batch"]')
  assert.ok(slot)
  assert.ok(slot.querySelector('.spark-panel'))

  // Triggering pause sends agentId and executorId to /api/tasks
  const pauseBtn = slot.querySelector('[data-spark-action="pause"]')
  assert.ok(pauseBtn)
  await pauseBtn.dispatch('click')
  await flushMicrotasks(10)

  const taskPost = requests.find(r => r.url === '/api/tasks' && r.method === 'POST')
  assert.ok(taskPost)
  assert.deepEqual(taskPost.body, {
    action: 'pause',
    agentId: 'agent-whale',
    executorId: 'maze-batch',
    runId: '11111111-1111-4111-8111-111111111111',
    controlVersion: 1
  })
  assert.equal(host.isAgentWorking('agent-whale'), false)

  host.dispose()
})

test('single agent holding memory.intake + memory.curate + task.runner:maze-batch keeps all slots isolated and preserves focus with +2 badge', async () => {
  const world = createWorld()
  const index = indexWorld(world)
  const doc = createFakeDoc()
  const labels = doc.createElement('div')
  const panel = doc.createElement('div')
  const timers = createFakeTimers()
  const agents = seedRuntimeAgents()
  const whale = agents.find(a => a.id === 'agent-whale')
  whale.capabilities = ['memory.intake', 'memory.curate', 'task.runner:maze-batch']

  const host = createCapabilityHost({
    enabled: true,
    index,
    doc,
    labelsContainer: labels,
    fetch: async url => {
      if (url === '/api/runtime') return jsonResponse(makeRuntimeSnapshot(agents))
      if (String(url).startsWith('/api/tasks?')) {
        const u = new URL('http://127.0.0.1' + url)
        return jsonResponse(makeTaskSnapshot(u.searchParams.get('agentId'), u.searchParams.get('executorId')))
      }
      if (url === '/api/memory') return jsonResponse(makeMemorySnapshot({ events: [{ id: 'ev-1', title: '笔记', rawContent: '内容', factText: '内容', factStatus: 'active', sourceId: 'source-share', createdAt: '2026-12-31T00:00:00.000Z', updatedAt: '2026-12-31T00:00:00.000Z' }], stats: { eventCount: 1, inferenceCount: 0, conflictCount: 0 } }))
      return jsonResponse({ error: 'unexpected' }, 404)
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  host.start()
  await flushMicrotasks(10)

  host.mountInspector(panel, 'agent-whale')
  await flushMicrotasks(6)

  const intakeSlot = panel.querySelector('div[data-capability="memory.intake"]')
  const curateSlot = panel.querySelector('div[data-capability="memory.curate"]')
  const taskSlot = panel.querySelector('div[data-capability="task.runner:maze-batch"]')
  assert.ok(intakeSlot, 'intake slot should exist')
  assert.ok(curateSlot, 'curate slot should exist')
  assert.ok(taskSlot, 'task slot should exist')
  assert.ok(intakeSlot.querySelector('[data-memory-form="share"]'))
  assert.ok(curateSlot.querySelector('[data-memory-list="facts"]'))
  assert.ok(taskSlot.querySelector('.spark-panel'))

  // Preserve draft & focus across re-mount/refresh
  const shareContent = intakeSlot.querySelector('[data-memory-input="content"]')
  shareContent.value = '草稿未丢失'
  shareContent.focus()
  await host.refreshRuntime()
  await flushMicrotasks(6)
  assert.equal(doc.activeElement, shareContent)
  assert.equal(shareContent.value, '草稿未丢失')

  // Desktop badge shows +2 for 3 capabilities
  const badgeEntry = host.getBadgeEntries().find(e => e.agentId === 'agent-whale')
  assert.ok(badgeEntry)
  host.updateBadgePosition('agent-whale', { x: 100, y: 100, visible: true, compact: false })
  assert.match(badgeEntry.element.textContent, /\+2/)

  host.dispose()
})

test('removing task capability disposes task polling and hides empty-capability badge', async () => {
  const world = createWorld()
  const index = indexWorld(world)
  const doc = createFakeDoc()
  const labels = doc.createElement('div')
  const panel = doc.createElement('div')
  const timers = createFakeTimers()
  const agents = seedRuntimeAgents()
  let rev = 1
  let sparkTaskPolls = 0

  const host = createCapabilityHost({
    enabled: true,
    index,
    doc,
    labelsContainer: labels,
    fetch: async (url, opts = {}) => {
      if (url === '/api/runtime' && (!opts.method || opts.method === 'GET')) {
        return jsonResponse(makeRuntimeSnapshot(agents, { revision: rev }))
      }
      if (url === '/api/runtime' && opts.method === 'POST') {
        const body = JSON.parse(opts.body)
        const target = agents.find(a => a.id === body.agentId)
        target.capabilities = [...body.capabilities]
        rev++
        return jsonResponse({
          agent: target,
          removedTaskExecutors: ['maze-batch'],
          addedTaskExecutors: [],
          snapshot: makeRuntimeSnapshot(agents, { revision: rev })
        })
      }
      if (String(url).startsWith('/api/tasks?')) {
        sparkTaskPolls++
        return jsonResponse(makeTaskSnapshot('agent-spark', 'maze-batch'))
      }
      if (url === '/api/memory') return jsonResponse(makeMemorySnapshot())
      return jsonResponse({ error: 'unexpected' }, 404)
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  host.start()
  await flushMicrotasks(10)
  assert.equal(host.getBadgeEntries().some(e => e.agentId === 'agent-spark'), true)
  const pollsBefore = sparkTaskPolls
  assert.ok(pollsBefore >= 1)

  host.mountInspector(panel, 'agent-spark')
  const ok = await host.setAgentCapabilities('agent-spark', [])
  assert.equal(ok, true)
  await flushMicrotasks(8)

  assert.equal(host.getBadgeEntries().some(e => e.agentId === 'agent-spark'), false)
  assert.equal(panel.querySelector('div[data-capability="task.runner:maze-batch"]'), null)
  assert.equal(host.isAgentWorking('agent-spark'), null)
  const pollsAfter = sparkTaskPolls
  // Trigger all remaining scheduled timers — none should poll agent-spark tasks
  for (const [, t] of [...timers.timers.entries()]) {
    t.fn()
  }
  await flushMicrotasks(8)
  assert.equal(sparkTaskPolls, pollsAfter)

  host.dispose()
})

test('offline and storageBlocked disable capability toggles and recover on reconnect', async () => {
  const world = createWorld()
  const index = indexWorld(world)
  const doc = createFakeDoc()
  const labels = doc.createElement('div')
  const panel = doc.createElement('div')
  const timers = createFakeTimers()
  const agents = seedRuntimeAgents()
  let mode = 'online'

  const host = createCapabilityHost({
    enabled: true,
    index,
    doc,
    labelsContainer: labels,
    fetch: async url => {
      if (url === '/api/runtime') {
        if (mode === 'offline') throw new Error('network down')
        if (mode === 'blocked') {
          return jsonResponse(makeRuntimeSnapshot(agents, {
            revision: 2,
            storageBlocked: true,
            error: '运行时存档校验失败，已进入保护态。'
          }))
        }
        return jsonResponse(makeRuntimeSnapshot(agents, { revision: 3 }))
      }
      if (String(url).startsWith('/api/tasks?')) {
        return jsonResponse(makeTaskSnapshot('agent-spark', 'maze-batch'))
      }
      if (url === '/api/memory') return jsonResponse(makeMemorySnapshot())
      return jsonResponse({ error: 'unexpected' }, 404)
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  host.start()
  await flushMicrotasks(8)
  host.mountInspector(panel, 'agent-whale')

  const getToggle = () => panel.querySelector('[data-cap-toggle="task.runner:maze-batch"]')
  assert.equal(getToggle().disabled, false)

  mode = 'offline'
  await host.refreshRuntime()
  await flushMicrotasks(6)
  assert.equal(getToggle().disabled, true)
  assert.equal(host.getStationVisual(index.agents.get('agent-spark').stationId).color, 0xc4442b)

  mode = 'blocked'
  await host.refreshRuntime()
  await flushMicrotasks(6)
  assert.equal(getToggle().disabled, true)
  assert.match(panel.querySelector('[data-capability-error]').textContent, /保护/)

  mode = 'online'
  await host.refreshRuntime()
  await flushMicrotasks(6)
  assert.equal(getToggle().disabled, false)
  assert.equal(panel.querySelector('[data-capability-error]').hidden, true)

  host.dispose()
})
