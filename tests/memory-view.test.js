import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isRuntimeEnabled,
  validateSafeHttpUrl,
  validateImportFile,
  formatMemoryBadge,
  createMemoryController,
  createMemoryView
} from '../src/memory-view.js'

function makeSnapshot(overrides = {}) {
  const sources = overrides.sources ?? [
    {
      sourceId: 'source-share',
      name: '主动分享',
      scope: '仅处理你手动提交的文本与 http(s) 链接元信息',
      allowedKinds: ['text', 'link'],
      status: 'authorized',
      authorized: true,
      policy: null,
      updatedAt: null
    },
    {
      sourceId: 'source-file',
      name: '本地文件导入',
      scope: '仅读取你单次手动选择的 .md / .txt 纯文本文件内容',
      allowedKinds: ['file'],
      status: 'authorized',
      authorized: true,
      policy: null,
      updatedAt: null
    },
    {
      sourceId: 'source-inbox',
      name: '想法收件箱桥接',
      scope: '仅在你点击同步时读取当前浏览器 self.os.inbox.v1 待处理条目',
      allowedKinds: ['inbox'],
      status: 'authorized',
      authorized: true,
      policy: null,
      updatedAt: null
    }
  ]
  const events = overrides.events ?? []
  const inferences = overrides.inferences ?? []
  return {
    version: 1,
    revision: 0,
    storageBlocked: false,
    error: null,
    sources,
    events,
    inferences,
    stats: {
      eventCount: events.length,
      activeEventCount: events.filter(e => e.factStatus !== 'stale').length,
      correctedEventCount: events.filter(e => e.factStatus === 'corrected').length,
      staleEventCount: events.filter(e => e.factStatus === 'stale').length,
      inferenceCount: inferences.length,
      topicCount: inferences.filter(i => i.kind === 'topic').length,
      relationCount: inferences.filter(i => i.kind === 'relation').length,
      conflictCount: inferences.filter(i => i.kind === 'conflict' && i.status !== 'rejected').length,
      confirmedCount: inferences.filter(i => i.status === 'confirmed').length,
      rejectedCount: inferences.filter(i => i.status === 'rejected').length,
      authorizedSourceCount: sources.filter(s => s.status !== 'revoked').length,
      revokedSourceCount: sources.filter(s => s.status === 'revoked').length
    },
    ...overrides
  }
}

function makeEvent(overrides = {}) {
  return {
    id: 'ev-1',
    sourceId: 'source-share',
    kind: 'text',
    externalId: null,
    dedupeKey: 'source-share:abc',
    title: '采用本地存储',
    rawContent: '建议采用本地文件存储方案',
    url: '',
    factText: '建议采用本地文件存储方案',
    factStatus: 'active',
    correctionNote: '',
    createdAt: '2026-12-30T10:00:00.000Z',
    capturedAt: '2026-12-30T10:00:00.000Z',
    updatedAt: '2026-12-30T10:00:00.000Z',
    ...overrides
  }
}

function makeInference(overrides = {}) {
  return {
    key: 'conflict:ev-1:ev-2',
    kind: 'conflict',
    label: '潜在冲突：围绕「本地存储」存在「采用」与「避免」的对立表述',
    signature: 'sig-1',
    evidenceEventIds: ['ev-1', 'ev-2'],
    confidence: 0.7,
    status: 'inferred',
    overrideText: null,
    reviewDecision: null,
    updatedAt: '2026-12-30T10:00:00.000Z',
    ...overrides
  }
}

function makeResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return typeof body === 'string' ? JSON.parse(body) : body
    }
  }
}

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeTimers() {
  let nextId = 1
  const pending = new Map()
  return {
    setTimeout(fn, delay) {
      const id = nextId++
      pending.set(id, { fn, delay })
      return id
    },
    clearTimeout(id) {
      pending.delete(id)
    },
    get count() {
      return pending.size
    },
    lastDelay() {
      const vals = [...pending.values()]
      return vals.length ? vals[vals.length - 1].delay : null
    },
    flushNext() {
      const first = pending.entries().next()
      if (first.done) return false
      const [id, entry] = first.value
      pending.delete(id)
      entry.fn()
      return true
    }
  }
}

async function flushMicrotasks(n = 8) {
  for (let i = 0; i < n; i++) await Promise.resolve()
}

function makeFakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: k => map.has(k) ? map.get(k) : null,
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) }
  }
}

function makeFakeElement(tag, doc) {
  const classes = new Set()
  const el = {
    tagName: tag.toUpperCase(),
    _className: '',
    get className() {
      return classes.size ? [...classes].join(' ') : this._className
    },
    set className(v) {
      classes.clear()
      this._className = String(v ?? '')
      for (const c of this._className.split(/\s+/).filter(Boolean)) classes.add(c)
    },
    classList: {
      add(...names) { names.forEach(n => classes.add(n)) },
      remove(...names) { names.forEach(n => classes.delete(n)) },
      toggle(n, force) {
        const should = force === undefined ? !classes.has(n) : Boolean(force)
        if (should) classes.add(n)
        else classes.delete(n)
        return should
      },
      contains(n) { return classes.has(n) }
    },
    textContent: '',
    value: '',
    type: '',
    accept: '',
    placeholder: '',
    href: '',
    target: '',
    rel: '',
    rows: 0,
    hidden: false,
    disabled: false,
    open: false,
    files: [],
    dataset: {},
    style: {},
    attributes: {},
    children: [],
    parentNode: null,
    listeners: new Map(),
    setAttribute(k, v) { this.attributes[k] = String(v) },
    getAttribute(k) { return this.attributes[k] ?? null },
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, [])
      this.listeners.get(type).push(fn)
    },
    dispatchEvent(event) {
      event.target = event.target ?? this
      event.preventDefault = event.preventDefault ?? (() => {})
      for (const fn of this.listeners.get(event.type) ?? []) fn(event)
    },
    click() { this.dispatchEvent({ type: 'click' }) },
    focus() { if (doc) doc.activeElement = this },
    scrollIntoView() { this._scrolled = true },
    append(...nodes) {
      for (const n of nodes) {
        if (n && typeof n === 'object') {
          if (n.parentNode && n.parentNode !== this) n.remove()
          n.parentNode = this
          this.children.push(n)
        }
      }
    },
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null
      this.children = []
      this.append(...nodes)
    },
    contains(node) {
      if (node === this) return true
      return this.children.some(c => typeof c.contains === 'function' && c.contains(node))
    },
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this)
        if (idx >= 0) this.parentNode.children.splice(idx, 1)
        this.parentNode = null
      }
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] ?? null
    },
    querySelectorAll(sel) {
      const results = []
      const attrMatch = sel.match(/^\[([a-zA-Z0-9-]+)(?:="([^"]*)")?\]$/)
      const classMatch = sel.match(/^\.([a-zA-Z0-9_-]+)$/)
      const walk = node => {
        for (const c of node.children) {
          let hit = false
          if (attrMatch) {
            const [, attr, val] = attrMatch
            const actual = attr.startsWith('data-')
              ? c.dataset[attr.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())]
              : c.attributes[attr]
            hit = val === undefined ? actual !== undefined : actual === val
          } else if (classMatch) {
            hit = c.classList.contains(classMatch[1])
          } else {
            hit = c.tagName === sel.toUpperCase()
          }
          if (hit) results.push(c)
          walk(c)
        }
      }
      walk(this)
      return results
    }
  }
  return el
}

function makeFakeDoc() {
  const doc = {
    activeElement: null,
    createElement(tag) {
      return makeFakeElement(tag, doc)
    }
  }
  return doc
}

test('gate disables memory runtime without spark-v1 meta or in preview=1 mode', async () => {
  const withMeta = {
    querySelector: sel => sel === 'meta[name="self-os-runtime"][content="spark-v1"]' ? {} : null
  }
  const withoutMeta = { querySelector: () => null }
  assert.equal(isRuntimeEnabled({ doc: withMeta, preview: false }), true)
  assert.equal(isRuntimeEnabled({ doc: withoutMeta, preview: false }), false)
  assert.equal(isRuntimeEnabled({ doc: withMeta, preview: true }), false)
  assert.equal(isRuntimeEnabled({ doc: withMeta, preview: false, search: '?preview=1' }), false)

  let calls = 0
  const timers = makeTimers()
  const labels = makeFakeElement('div')
  const view = createMemoryView({
    enabled: false,
    doc: makeFakeDoc(),
    labelsContainer: labels,
    fetch: () => { calls++; return Promise.resolve(makeResponse(200, makeSnapshot())) },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })
  view.start()
  await view.refresh()
  const sent = await view.send({ action: 'ingest', sourceId: 'source-share', kind: 'text', content: 'hi' })
  await flushMicrotasks()
  assert.equal(calls, 0)
  assert.equal(timers.count, 0)
  assert.equal(sent, false)
  assert.equal(labels.children.length, 0)
  assert.equal(view.getBadge('agent-yaya'), null)
  assert.equal(view.getBadge('agent-pudding'), null)
})

test('validateSafeHttpUrl and validateImportFile enforce allowlists', () => {
  assert.equal(validateSafeHttpUrl('https://example.com/a'), 'https://example.com/a')
  assert.equal(validateSafeHttpUrl('http://localhost:5174/x'), 'http://localhost:5174/x')
  assert.equal(validateSafeHttpUrl('javascript:alert(1)'), null)
  assert.equal(validateSafeHttpUrl('data:text/html,hi'), null)
  assert.equal(validateSafeHttpUrl('file:///etc/passwd'), null)
  assert.equal(validateSafeHttpUrl(''), null)

  assert.equal(validateImportFile({ name: 'notes.md', size: 100 }).ok, true)
  assert.equal(validateImportFile({ name: 'notes.TXT', size: 100 }).ok, true)
  assert.equal(validateImportFile({ name: 'notes.pdf', size: 100 }).ok, false)
  assert.equal(validateImportFile({ name: 'big.md', size: 131073 }).ok, false)
})

test('controller filters out-of-order GET responses and prevents concurrent POST', async () => {
  const timers = makeTimers()
  const g1 = deferred()
  const g2 = deferred()
  const postGate = deferred()
  const requests = []
  let getCount = 0

  const ctrl = createMemoryController({
    enabled: true,
    fetch(url, init) {
      const method = init?.method || 'GET'
      requests.push({ url, method, body: init?.body })
      if (method === 'POST') return postGate.promise
      getCount++
      return getCount === 1 ? g1.promise : g2.promise
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  ctrl.start()
  const second = ctrl.refresh()
  assert.equal(timers.count, 0)
  g2.resolve(makeResponse(200, makeSnapshot({ revision: 5, events: [makeEvent({ id: 'ev-new' })] })))
  await second
  assert.equal(ctrl.getState().snapshot.revision, 5)

  // Stale response arrives later and must be ignored
  g1.resolve(makeResponse(200, makeSnapshot({ revision: 1, events: [] })))
  await flushMicrotasks()
  assert.equal(ctrl.getState().snapshot.revision, 5)
  assert.equal(ctrl.getState().snapshot.events.length, 1)

  // Duplicate write clicks only issue one POST
  const p1 = ctrl.send({ action: 'ingest', sourceId: 'source-share', kind: 'text', content: '测试' })
  const p2 = ctrl.send({ action: 'ingest', sourceId: 'source-share', kind: 'text', content: '测试' })
  assert.equal(ctrl.getState().busy, true)
  assert.equal(requests.filter(r => r.method === 'POST').length, 1)

  postGate.resolve(makeResponse(200, {
    deduplicated: true,
    event: makeEvent({ id: 'ev-new' }),
    snapshot: makeSnapshot({ revision: 5, events: [makeEvent({ id: 'ev-new' })] })
  }))
  const [ok1, ok2] = await Promise.all([p1, p2])
  assert.equal(ok1, true)
  assert.equal(ok2, false)
  assert.match(ctrl.getState().notice, /已去重/)
  ctrl.dispose()
})

test('controller handles network disconnect, auto-recovery, 403 revocation, and 500 storageBlocked', async () => {
  const timers = makeTimers()
  let mode = 'online'
  const ctrl = createMemoryController({
    enabled: true,
    fetch(url, init) {
      if (mode === 'offline') return Promise.reject(new TypeError('network down'))
      if (mode === 'revoked' && init?.method === 'POST') {
        return Promise.resolve(makeResponse(403, { error: '该来源授权已撤销，已停止新增读取。' }))
      }
      if (mode === 'write-fail' && init?.method === 'POST') {
        return Promise.resolve(makeResponse(500, {
          error: '记忆库写入失败，已停止写入。',
          snapshot: makeSnapshot({
            revision: 2,
            storageBlocked: true,
            error: '记忆库写入失败，已停止写入。'
          })
        }))
      }
      return Promise.resolve(makeResponse(200, makeSnapshot({ revision: 2 })))
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  ctrl.start()
  await flushMicrotasks()
  assert.equal(ctrl.getState().online, true)
  assert.equal(timers.lastDelay(), 3000)

  // Offline disables writes
  mode = 'offline'
  timers.flushNext()
  await flushMicrotasks()
  assert.equal(ctrl.getState().online, false)
  assert.equal(await ctrl.send({ action: 'ingest', sourceId: 'source-share', kind: 'text', content: 'x' }), false)

  // Next poll recovers
  mode = 'online'
  timers.flushNext()
  await flushMicrotasks()
  assert.equal(ctrl.getState().online, true)

  // 403 revocation message
  mode = 'revoked'
  const revokedOk = await ctrl.send({ action: 'ingest', sourceId: 'source-share', kind: 'text', content: 'x' })
  assert.equal(revokedOk, false)
  assert.equal(ctrl.getState().online, true)
  assert.match(ctrl.getState().error, /撤销/)

  // 500 with snapshot enables storageBlocked and disables writes
  mode = 'write-fail'
  const failOk = await ctrl.send({ action: 'ingest', sourceId: 'source-share', kind: 'text', content: 'x' })
  assert.equal(failOk, false)
  assert.equal(ctrl.getState().snapshot.storageBlocked, true)
  assert.equal(ctrl.getState().canWrite, false)
  assert.equal(await ctrl.send({ action: 'ingest', sourceId: 'source-share', kind: 'text', content: 'y' }), false)
  ctrl.dispose()
})

test('formatMemoryBadge renders concise desktop and compact labels', () => {
  const s = {
    enabled: true,
    online: true,
    snapshot: makeSnapshot({
      events: [makeEvent()],
      inferences: [makeInference({ kind: 'conflict', status: 'inferred' })]
    })
  }
  assert.equal(formatMemoryBadge('agent-yaya', s, { compact: false }).text, '感知 · 1')
  assert.equal(formatMemoryBadge('agent-yaya', s, { compact: true }).text, '感知 1')
  assert.equal(formatMemoryBadge('agent-pudding', s, { compact: false }).text, '记忆 · 1 · 1冲突')
  assert.equal(formatMemoryBadge('agent-pudding', s, { compact: true }).text, '记忆 1!')
  assert.equal(formatMemoryBadge('agent-yaya', { enabled: true, online: false, snapshot: null }).tone, 'offline')
  assert.equal(formatMemoryBadge('agent-pudding', {
    enabled: true,
    online: true,
    snapshot: makeSnapshot({ storageBlocked: true })
  }).tone, 'blocked')
})

test('yaya panel supports share form, file validation, read-only inbox bridge, and source revocation policy', async () => {
  const doc = makeFakeDoc()
  const labels = makeFakeElement('div', doc)
  const container = makeFakeElement('div', doc)
  const timers = makeTimers()
  const inboxItems = [
    { id: 'idea-1', text: '第一条待处理想法', source: 'manual', status: 'pending', createdAt: '2026-12-30T09:00:00.000Z' },
    { id: 'idea-2', text: '第二条已归档想法', source: 'manual', status: 'archived', createdAt: '2026-12-30T09:01:00.000Z' }
  ]
  const storage = makeFakeStorage({ 'self.os.inbox.v1': JSON.stringify(inboxItems) })
  const posts = []
  let snap = makeSnapshot()

  const view = createMemoryView({
    enabled: true,
    stations: { 'agent-yaya': 'station-y', 'agent-pudding': 'station-p' },
    doc,
    labelsContainer: labels,
    getStorage: () => storage,
    fetch(url, init) {
      if (init?.method === 'POST') {
        const body = JSON.parse(init.body)
        posts.push(body)
        if (body.action === 'ingest') {
          const ev = makeEvent({ id: 'ev-' + posts.length, sourceId: body.sourceId, kind: body.kind, title: body.title || 't', rawContent: body.content, factText: body.content, url: body.url || '' })
          snap = makeSnapshot({ revision: posts.length, events: [...snap.events, ev] })
          return Promise.resolve(makeResponse(200, { deduplicated: false, event: ev, snapshot: snap }))
        }
        if (body.action === 'ingest_batch') {
          return Promise.resolve(makeResponse(200, { addedCount: body.items.length, deduplicatedCount: 0, snapshot: snap }))
        }
        if (body.action === 'set_source_auth') {
          snap = makeSnapshot({
            revision: posts.length,
            sources: snap.sources.map(s => s.sourceId === body.sourceId
              ? { ...s, status: body.authorized ? 'authorized' : 'revoked', authorized: body.authorized, policy: body.authorized ? null : body.policy }
              : s)
          })
          return Promise.resolve(makeResponse(200, { snapshot: snap }))
        }
      }
      return Promise.resolve(makeResponse(200, snap))
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  assert.equal(view.getBadge('agent-yaya').dataset.stationId, 'station-y')
  assert.equal(view.getBadge('agent-pudding').dataset.stationId, 'station-p')

  view.mount(container, 'agent-yaya')
  view.start()
  await flushMicrotasks()

  // 1. Share form with URL submits kind='link'
  const titleInput = container.querySelector('[data-memory-input="title"]')
  const contentInput = container.querySelector('[data-memory-input="content"]')
  const urlInput = container.querySelector('[data-memory-input="url"]')
  const shareForm = container.querySelector('[data-memory-form="share"]')
  titleInput.value = '设计笔记'
  contentInput.value = '优先采用本地规则'
  urlInput.value = 'https://example.com/note'
  shareForm.dispatchEvent({ type: 'submit' })
  await flushMicrotasks()
  assert.equal(posts[0].action, 'ingest')
  assert.equal(posts[0].sourceId, 'source-share')
  assert.equal(posts[0].kind, 'link')
  assert.equal(posts[0].url, 'https://example.com/note')

  // 2. File input rejects invalid extension and accepts .md
  const fileInput = container.querySelector('[data-memory-file="true"]')
  fileInput.files = [{ name: 'bad.exe', size: 10, async text() { return 'nope' } }]
  fileInput.dispatchEvent({ type: 'change' })
  await flushMicrotasks()
  assert.equal(posts.length, 1)

  fileInput.files = [{ name: 'memo.md', size: 24, async text() { return '# 备忘\n正文内容' } }]
  fileInput.dispatchEvent({ type: 'change' })
  await flushMicrotasks()
  assert.equal(posts[1].action, 'ingest')
  assert.equal(posts[1].sourceId, 'source-file')
  assert.equal(posts[1].kind, 'file')
  assert.equal(posts[1].externalId, 'memo.md')

  // 3. Inbox bridge reads pending items only and does not mutate localStorage
  const bridgeBtn = container.querySelector('[data-memory-action="bridge-inbox"]')
  bridgeBtn.click()
  await flushMicrotasks()
  assert.equal(posts[2].action, 'ingest_batch')
  assert.equal(posts[2].sourceId, 'source-inbox')
  assert.equal(posts[2].items.length, 1)
  assert.equal(posts[2].items[0].externalId, 'idea-1')
  assert.equal(JSON.parse(storage.getItem('self.os.inbox.v1')).length, 2)

  // 4. Revoke source with selected policy
  const policySelect = container.querySelector('[data-policy-source="source-file"]')
  policySelect.value = 'delete_all'
  policySelect.dispatchEvent({ type: 'change' })
  const revokeBtn = container.querySelector('[data-revoke-source="source-file"]')
  revokeBtn.click()
  await flushMicrotasks()
  assert.deepEqual(posts[3], {
    action: 'set_source_auth',
    sourceId: 'source-file',
    authorized: false,
    policy: 'delete_all'
  })
  view.dispose()
})

test('pudding panel separates facts and inferences, jumps to evidence, corrects/expires, and preserves focus across polling', async () => {
  const doc = makeFakeDoc()
  const labels = makeFakeElement('div', doc)
  const container = makeFakeElement('div', doc)
  const timers = makeTimers()
  const posts = []
  let snap = makeSnapshot({
    revision: 1,
    events: [
      makeEvent({ id: 'ev-1', title: '采用规则', factText: '采用本地规则', url: 'https://example.com/a' }),
      makeEvent({ id: 'ev-2', title: '避免规则', factText: '避免本地规则', url: 'javascript:alert(1)' })
    ],
    inferences: [
      makeInference({ key: 'conflict:ev-1:ev-2', kind: 'conflict', evidenceEventIds: ['ev-1', 'ev-2'], status: 'inferred' }),
      makeInference({ key: 'topic:规则', kind: 'topic', label: '规则', evidenceEventIds: ['ev-1'], status: 'rejected' })
    ]
  })

  const view = createMemoryView({
    enabled: true,
    doc,
    labelsContainer: labels,
    fetch(url, init) {
      if (init?.method === 'POST') {
        const body = JSON.parse(init.body)
        posts.push(body)
        return Promise.resolve(makeResponse(200, { snapshot: snap }))
      }
      return Promise.resolve(makeResponse(200, snap))
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  view.mount(container, 'agent-pudding')
  view.start()
  await flushMicrotasks()

  // Unsafe javascript: URL must NOT render as an anchor link
  const links = container.querySelectorAll('a')
  assert.equal(links.length, 1)
  assert.equal(links[0].href, 'https://example.com/a')
  assert.equal(links[0].rel, 'noopener noreferrer')

  // Focus preservation: open inline correction draft and trigger poll refresh
  const openCorrectBtn = container.querySelector('[data-open-correct="ev-1"]')
  openCorrectBtn.click()
  const draftInput = container.querySelector('[data-correct-text="ev-1"]')
  draftInput.value = '正在编辑的草稿'
  draftInput.focus()

  snap = makeSnapshot({ ...snap, revision: 2 })
  await view.refresh()
  const draftAfter = container.querySelector('[data-correct-text="ev-1"]')
  assert.equal(draftAfter, draftInput)
  assert.equal(doc.activeElement, draftInput)
  assert.equal(draftAfter.value, '正在编辑的草稿')

  // Switch to inferences tab, click evidence jump back to facts tab
  const infTab = container.querySelector('[data-memory-tab="inferences"]')
  infTab.click()
  const evJumpBtn = container.querySelector('[data-evidence-id="ev-2"]')
  evJumpBtn.click()
  const ev2Card = container.querySelector('[data-event-id="ev-2"]')
  assert.equal(ev2Card.classList.contains('memory-highlight'), true)
  assert.equal(container.querySelector('[data-memory-tab="facts"]').attributes['aria-pressed'], 'true')

  // Review inference confirm / reject / edit
  infTab.click()
  const confirmBtn = container.querySelector('[data-review-action="confirm:conflict:ev-1:ev-2"]')
  confirmBtn.click()
  await flushMicrotasks()
  assert.deepEqual(posts[0], {
    action: 'review_inference',
    inferenceKey: 'conflict:ev-1:ev-2',
    decision: 'confirm'
  })

  // Stale toggle on fact
  container.querySelector('[data-memory-tab="facts"]').click()
  const staleBtn = container.querySelector('[data-toggle-stale="ev-1"]')
  staleBtn.click()
  await flushMicrotasks()
  assert.deepEqual(posts[1], {
    action: 'set_event_status',
    eventId: 'ev-1',
    status: 'stale'
  })

  view.dispose()
})

test('regression B1: reopening fact correction and inference edit uses latest snapshot values, not stale closures', async () => {
  const doc = makeFakeDoc()
  const labels = makeFakeElement('div', doc)
  const container = makeFakeElement('div', doc)
  const timers = makeTimers()
  let snap = makeSnapshot({
    revision: 1,
    events: [makeEvent({ id: 'ev-1', factText: '初始事实', correctionNote: '' })],
    inferences: [makeInference({ key: 'conflict:ev-1:ev-2', label: '初始推断', overrideText: null })]
  })

  const view = createMemoryView({
    enabled: true,
    doc,
    labelsContainer: labels,
    fetch(url, init) {
      if (init?.method === 'POST') {
        const body = JSON.parse(init.body)
        if (body.action === 'correct_event') {
          snap = makeSnapshot({
            revision: snap.revision + 1,
            events: [makeEvent({ id: 'ev-1', factText: body.factText, factStatus: 'corrected', correctionNote: body.note || '' })],
            inferences: snap.inferences
          })
        } else if (body.action === 'review_inference' && body.decision === 'edit') {
          snap = makeSnapshot({
            revision: snap.revision + 1,
            events: snap.events,
            inferences: [makeInference({ key: 'conflict:ev-1:ev-2', label: '初始推断', overrideText: body.text, status: 'confirmed' })]
          })
        }
        return Promise.resolve(makeResponse(200, { snapshot: snap }))
      }
      return Promise.resolve(makeResponse(200, snap))
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  view.mount(container, 'agent-pudding')
  view.start()
  await flushMicrotasks()

  // First correction save
  container.querySelector('[data-open-correct="ev-1"]').click()
  const textInput = container.querySelector('[data-correct-text="ev-1"]')
  const noteInput = container.querySelector('[data-correct-note="ev-1"]')
  textInput.value = '已更新的事实'
  textInput.dispatchEvent({ type: 'input' })
  noteInput.value = '最新说明'
  noteInput.dispatchEvent({ type: 'input' })
  textInput.parentNode.dispatchEvent({ type: 'submit' })
  await flushMicrotasks()

  // Second open must prefill latest factText & correctionNote
  container.querySelector('[data-open-correct="ev-1"]').click()
  assert.equal(container.querySelector('[data-correct-text="ev-1"]').value, '已更新的事实')
  assert.equal(container.querySelector('[data-correct-note="ev-1"]').value, '最新说明')

  // First inference edit save
  container.querySelector('[data-memory-tab="inferences"]').click()
  container.querySelector('[data-review-action="edit:conflict:ev-1:ev-2"]').click()
  const editInput = container.querySelector('[data-review-text="conflict:ev-1:ev-2"]')
  editInput.value = '已修正的推断'
  editInput.dispatchEvent({ type: 'input' })
  editInput.parentNode.dispatchEvent({ type: 'submit' })
  await flushMicrotasks()

  // Second open must prefill latest overrideText
  container.querySelector('[data-review-action="edit:conflict:ev-1:ev-2"]').click()
  assert.equal(container.querySelector('[data-review-text="conflict:ev-1:ev-2"]').value, '已修正的推断')
  view.dispose()
})

test('regression B2: 409 conflict message remains visible after automatic refresh completes', async () => {
  const timers = makeTimers()
  const methods = []
  const ctrl = createMemoryController({
    enabled: true,
    fetch(url, init) {
      const method = init?.method || 'GET'
      methods.push(method)
      if (method === 'POST') {
        return Promise.resolve(makeResponse(409, { error: '请先恢复该条目再更正事实。' }))
      }
      return Promise.resolve(makeResponse(200, makeSnapshot({ revision: 2 })))
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  ctrl.start()
  await flushMicrotasks()
  const ok = await ctrl.correctEvent({ eventId: 'ev-1', factText: '新内容' })
  await flushMicrotasks()

  assert.equal(ok, false)
  assert.deepEqual(methods, ['GET', 'POST', 'GET'])
  assert.equal(ctrl.getState().online, true)
  const visibleMsg = ctrl.getState().notice || ctrl.getState().error
  assert.match(visibleMsg, /请先恢复该条目再更正事实/)
  ctrl.dispose()
})

