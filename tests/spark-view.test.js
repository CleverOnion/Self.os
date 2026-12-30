import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isRuntimeEnabled,
  getAvailableActions,
  formatExploreRate,
  formatPercent,
  createSparkController,
  createSparkView,
  buildResultViewModel
} from '../src/spark-view.js'

function makeSnapshot(overrides = {}) {
  return {
    agentId: 'agent-spark',
    runId: null,
    revision: 0,
    controlVersion: 0,
    status: 'idle',
    completed: 0,
    total: 1050,
    storageBlocked: false,
    result: null,
    error: null,
    ...overrides
  }
}

function makeResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      if (typeof body === 'string') return JSON.parse(body)
      return body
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

async function flushMicrotasks(n = 6) {
  for (let i = 0; i < n; i++) await Promise.resolve()
}

test('isRuntimeEnabled requires spark-v1 meta tag and non-preview mode', () => {
  const withMeta = {
    querySelector: sel => sel === 'meta[name="self-os-runtime"][content="spark-v1"]' ? {} : null
  }
  const withoutMeta = {
    querySelector: () => null
  }
  assert.equal(isRuntimeEnabled({ doc: withMeta, preview: false }), true)
  assert.equal(isRuntimeEnabled({ doc: withMeta, preview: true }), false)
  assert.equal(isRuntimeEnabled({ doc: withMeta, preview: false, search: '?preview=1' }), false)
  assert.equal(isRuntimeEnabled({ doc: withMeta, preview: false, search: '?foo=bar&preview=1' }), false)
  assert.equal(isRuntimeEnabled({ doc: withMeta, preview: false, search: '?preview=0' }), true)
  assert.equal(isRuntimeEnabled({ doc: withoutMeta, preview: false }), false)
  assert.equal(isRuntimeEnabled({ doc: null, preview: false }), false)
})

test('disabled controller performs zero requests and schedules zero timers', async () => {
  let calls = 0
  const timers = makeTimers()
  const ctrl = createSparkController({
    enabled: false,
    fetch: () => { calls++; return Promise.resolve(makeResponse(200, makeSnapshot())) },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })
  ctrl.start()
  await ctrl.refresh()
  const res = await ctrl.send('start')
  await flushMicrotasks()
  assert.equal(calls, 0)
  assert.equal(timers.count, 0)
  assert.equal(res, false)
  assert.deepEqual(ctrl.getState().actions, [])
})

test('getAvailableActions matches runtime state transitions and guards', () => {
  assert.deepEqual(getAvailableActions(makeSnapshot({ status: 'idle' }), true), ['start'])
  assert.deepEqual(getAvailableActions(makeSnapshot({ status: 'running' }), true), ['pause', 'cancel'])
  assert.deepEqual(getAvailableActions(makeSnapshot({ status: 'paused' }), true), ['resume', 'cancel'])
  assert.deepEqual(getAvailableActions(makeSnapshot({ status: 'completed' }), true), ['start'])
  assert.deepEqual(getAvailableActions(makeSnapshot({ status: 'cancelled' }), true), ['start'])
  assert.deepEqual(getAvailableActions(makeSnapshot({ status: 'failed' }), true), ['start'])
  assert.deepEqual(getAvailableActions(makeSnapshot({ status: 'failed', storageBlocked: true }), true), [])
  assert.deepEqual(getAvailableActions(makeSnapshot({ status: 'running' }), false), [])
  assert.deepEqual(getAvailableActions(null, true), [])
})

test('duplicate clicks only send one POST and serialize actions', async () => {
  const timers = makeTimers()
  const postGate = deferred()
  const requests = []
  const runId = '11111111-1111-4111-8111-111111111111'
  const ctrl = createSparkController({
    enabled: true,
    fetch(url, init) {
      requests.push({ url, method: init?.method || 'GET', body: init?.body })
      if (init?.method === 'POST') return postGate.promise
      return Promise.resolve(makeResponse(200, makeSnapshot()))
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  ctrl.start()
  await flushMicrotasks()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].method, 'GET')

  const p1 = ctrl.send('start')
  const p2 = ctrl.send('start')
  assert.equal(ctrl.getState().busy, true)
  assert.equal(requests.filter(r => r.method === 'POST').length, 1)
  assert.deepEqual(JSON.parse(requests[1].body), {
    action: 'start',
    runId: null,
    controlVersion: 0
  })

  postGate.resolve(makeResponse(200, makeSnapshot({
    runId, revision: 1, controlVersion: 1, status: 'running'
  })))
  const [ok1, ok2] = await Promise.all([p1, p2])
  assert.equal(ok1, true)
  assert.equal(ok2, false)
  assert.equal(ctrl.getState().busy, false)
  assert.equal(ctrl.getState().snapshot.status, 'running')
  assert.equal(ctrl.getState().snapshot.runId, runId)
  ctrl.dispose()
})

test('out-of-order GET responses do not overwrite newer state', async () => {
  const timers = makeTimers()
  const g1 = deferred()
  const g2 = deferred()
  let n = 0
  const ctrl = createSparkController({
    enabled: true,
    fetch() {
      n++
      return n === 1 ? g1.promise : g2.promise
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  ctrl.start()
  const second = ctrl.refresh()
  g2.resolve(makeResponse(200, makeSnapshot({
    runId: '22222222-2222-4222-8222-222222222222', revision: 5, controlVersion: 1, status: 'running', completed: 25
  })))
  await second
  assert.equal(ctrl.getState().snapshot.completed, 25)

  g1.resolve(makeResponse(200, makeSnapshot({
    runId: '22222222-2222-4222-8222-222222222222', revision: 1, controlVersion: 1, status: 'running', completed: 5
  })))
  await flushMicrotasks()
  assert.equal(ctrl.getState().snapshot.completed, 25)
  assert.equal(ctrl.getState().snapshot.revision, 5)
  ctrl.dispose()
})

test('GET started before POST cannot overwrite POST response', async () => {
  const timers = makeTimers()
  const slowGet = deferred()
  const runId = '33333333-3333-4333-8333-333333333333'
  let getCount = 0
  const ctrl = createSparkController({
    enabled: true,
    fetch(url, init) {
      if (init?.method === 'POST') {
        return Promise.resolve(makeResponse(200, makeSnapshot({
          runId, revision: 2, controlVersion: 2, status: 'paused', completed: 10
        })))
      }
      getCount++
      if (getCount === 1) {
        return Promise.resolve(makeResponse(200, makeSnapshot({
          runId, revision: 1, controlVersion: 1, status: 'running', completed: 5
        })))
      }
      return slowGet.promise
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  ctrl.start()
  await flushMicrotasks()
  const getInFlight = ctrl.refresh()
  await ctrl.send('pause')
  assert.equal(ctrl.getState().snapshot.status, 'paused')

  slowGet.resolve(makeResponse(200, makeSnapshot({
    runId, revision: 1, controlVersion: 1, status: 'running', completed: 5
  })))
  await getInFlight
  await flushMicrotasks()
  assert.equal(ctrl.getState().snapshot.status, 'paused')
  assert.equal(ctrl.getState().snapshot.completed, 10)
  ctrl.dispose()
})

test('same-revision write failure sets storageBlocked, disables controls, and recovers on restart', async () => {
  const timers = makeTimers()
  const runId = '44444444-4444-4444-8444-444444444444'
  let phase = 'running'
  const ctrl = createSparkController({
    enabled: true,
    fetch(url, init) {
      if (phase === 'running') {
        return Promise.resolve(makeResponse(200, makeSnapshot({
          runId, revision: 2, controlVersion: 1, status: 'running', completed: 1049
        })))
      }
      if (phase === 'write-fail') {
        return Promise.resolve(makeResponse(init?.method === 'POST' ? 500 : 200, makeSnapshot({
          runId, revision: 2, controlVersion: 1, status: 'failed', completed: 1049,
          storageBlocked: true, error: '检查点写入失败，已停止。请检查存储后重启服务。'
        })))
      }
      return Promise.resolve(makeResponse(200, makeSnapshot({
        runId, revision: 2, controlVersion: 1, status: 'running', completed: 1049,
        storageBlocked: false, error: null
      })))
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  ctrl.start()
  await flushMicrotasks()
  assert.equal(ctrl.getState().snapshot.revision, 2)
  assert.equal(ctrl.getState().snapshot.storageBlocked, false)

  phase = 'write-fail'
  const ok = await ctrl.send('pause')
  assert.equal(ok, false)
  assert.equal(ctrl.getState().snapshot.revision, 2)
  assert.equal(ctrl.getState().snapshot.status, 'failed')
  assert.equal(ctrl.getState().snapshot.storageBlocked, true)
  assert.deepEqual(ctrl.getState().actions, [])
  assert.match(ctrl.getState().snapshot.error, /重启/)

  // Cannot retry while storageBlocked
  assert.equal(await ctrl.send('start'), false)

  // Process restarts with same revision and healthy storage
  phase = 'restarted'
  await ctrl.refresh()
  assert.equal(ctrl.getState().snapshot.storageBlocked, false)
  assert.equal(ctrl.getState().snapshot.status, 'running')
  assert.deepEqual(ctrl.getState().actions, ['pause', 'cancel'])
  ctrl.dispose()
})

test('read failure with revision 0 recovers when new process serves checkpoint', async () => {
  const timers = makeTimers()
  const newRunId = '55555555-5555-4555-8555-555555555555'
  let step = 0
  const ctrl = createSparkController({
    enabled: true,
    fetch() {
      step++
      if (step === 1) {
        return Promise.resolve(makeResponse(200, makeSnapshot({
          runId: null, revision: 0, controlVersion: 0, status: 'failed',
          storageBlocked: true, error: '检查点读取或校验失败，已停止并保护原文件。'
        })))
      }
      if (step === 2) {
        return Promise.resolve(makeResponse(200, makeSnapshot({
          runId: newRunId, revision: 12, controlVersion: 2, status: 'paused', completed: 50,
          storageBlocked: false, error: null
        })))
      }
      return Promise.resolve(makeResponse(200, makeSnapshot({
        runId: '66666666-6666-4666-8666-666666666666', revision: 1, controlVersion: 1, status: 'running', completed: 0,
        storageBlocked: false, error: null
      })))
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  ctrl.start()
  await flushMicrotasks()
  assert.equal(ctrl.getState().snapshot.revision, 0)
  assert.equal(ctrl.getState().snapshot.storageBlocked, true)
  assert.deepEqual(ctrl.getState().actions, [])

  await ctrl.refresh()
  assert.equal(ctrl.getState().snapshot.revision, 12)
  assert.equal(ctrl.getState().snapshot.status, 'paused')
  assert.equal(ctrl.getState().snapshot.storageBlocked, false)
  assert.deepEqual(ctrl.getState().actions, ['resume', 'cancel'])

  // Switching to another process with lower revision also accepted
  await ctrl.refresh()
  assert.equal(ctrl.getState().snapshot.revision, 1)
  assert.equal(ctrl.getState().snapshot.runId, '66666666-6666-4666-8666-666666666666')
  ctrl.dispose()
})

test('409 conflict does not retry POST and refreshes latest state', async () => {
  const timers = makeTimers()
  const runId = '77777777-7777-4777-8777-777777777777'
  const methods = []
  let getN = 0
  const ctrl = createSparkController({
    enabled: true,
    fetch(url, init) {
      const method = init?.method || 'GET'
      methods.push(method)
      if (method === 'POST') {
        return Promise.resolve(makeResponse(409, { error: '当前状态不允许此操作，请刷新任务状态。' }))
      }
      getN++
      if (getN === 1) {
        return Promise.resolve(makeResponse(200, makeSnapshot({ status: 'idle' })))
      }
      return Promise.resolve(makeResponse(200, makeSnapshot({
        runId, revision: 1, controlVersion: 1, status: 'running', completed: 5
      })))
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  ctrl.start()
  await flushMicrotasks()
  const ok = await ctrl.send('start')
  await flushMicrotasks()
  assert.equal(ok, false)
  assert.deepEqual(methods, ['GET', 'POST', 'GET'])
  assert.equal(ctrl.getState().snapshot.status, 'running')
  assert.match(ctrl.getState().notice, /不允许此操作/)
  ctrl.dispose()
})

test('500 without snapshot shows error and recovers on next poll', async () => {
  const timers = makeTimers()
  let failPost = true
  const ctrl = createSparkController({
    enabled: true,
    fetch(url, init) {
      if (init?.method === 'POST' && failPost) {
        return Promise.resolve(makeResponse(500, { error: '本地服务错误。' }))
      }
      return Promise.resolve(makeResponse(200, makeSnapshot({ status: 'idle' })))
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  ctrl.start()
  await flushMicrotasks()
  const ok = await ctrl.send('start')
  assert.equal(ok, false)
  assert.match(ctrl.getState().error, /本地服务错误/)
  assert.equal(ctrl.getState().busy, false)

  await ctrl.refresh()
  assert.equal(ctrl.getState().error, null)
  assert.equal(ctrl.getState().online, true)
  ctrl.dispose()
})

test('network disconnection disables controls and auto-recovers on next poll', async () => {
  const timers = makeTimers()
  let offline = false
  const ctrl = createSparkController({
    enabled: true,
    fetch() {
      if (offline) return Promise.reject(new TypeError('Failed to fetch'))
      return Promise.resolve(makeResponse(200, makeSnapshot({
        runId: '88888888-8888-4888-8888-888888888888', revision: 1, controlVersion: 1, status: 'running', completed: 10
      })))
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  ctrl.start()
  await flushMicrotasks()
  assert.equal(ctrl.getState().online, true)

  offline = true
  timers.flushNext()
  await flushMicrotasks()
  assert.equal(ctrl.getState().online, false)
  assert.deepEqual(ctrl.getState().actions, [])
  assert.equal(await ctrl.send('pause'), false)

  offline = false
  timers.flushNext()
  await flushMicrotasks()
  assert.equal(ctrl.getState().online, true)
  assert.deepEqual(ctrl.getState().actions, ['pause', 'cancel'])
  ctrl.dispose()
})

test('formatters and result view model convert 21 explore rates and strategy ratios accurately', () => {
  assert.equal(formatExploreRate(0), '0%')
  assert.equal(formatExploreRate(0.05), '5%')
  assert.equal(formatExploreRate(0.15), '15%')
  assert.equal(formatExploreRate(1), '100%')
  assert.equal(formatPercent(0.43619), '43.6%')
  assert.equal(formatPercent(1), '100.0%')
  assert.equal(formatPercent(0), '0.0%')

  const byExploreRate = Array.from({ length: 21 }, (_, i) => ({
    exploreRate: i / 20,
    successRate: 1 - i / 40
  }))
  const vm = buildResultViewModel({
    strategies: { 稳健绕行: 458, 激进捷径: 453, 未抵达终点: 139 },
    byExploreRate,
    example: {
      params: { goalReward: 2, stepPenalty: 0.1, exploreRate: 0 },
      strategyLabel: '稳健绕行',
      reachedGoal: true,
      successRate: 1
    }
  }, 1050)

  assert.equal(vm.strategies.length, 3)
  assert.deepEqual(vm.strategies[0], { label: '稳健绕行', count: 458, percentText: '43.6%' })
  assert.deepEqual(vm.strategies[1], { label: '激进捷径', count: 453, percentText: '43.1%' })
  assert.deepEqual(vm.strategies[2], { label: '未抵达终点', count: 139, percentText: '13.2%' })
  assert.equal(vm.rates.length, 21)
  assert.equal(vm.rates[0].exploreText, '0%')
  assert.equal(vm.rates[0].successText, '100.0%')
  assert.equal(vm.rates[0].barWidth, '100%')
  assert.equal(vm.rates[20].exploreText, '100%')
  assert.equal(vm.rates[20].successText, '50.0%')
  assert.equal(vm.rates[20].barWidth, '50%')
  assert.equal(vm.example.reachedText, '是')
  assert.equal(vm.example.successText, '100.0%')
  assert.equal(vm.example.exploreText, '0%')
})

test('POST network failure does not auto-retry and recovers via polling', async () => {
  const timers = makeTimers()
  const requests = []
  let failPost = true
  const runId = '99999999-9999-4999-8999-999999999999'
  const ctrl = createSparkController({
    enabled: true,
    fetch(url, init) {
      const method = init?.method || 'GET'
      requests.push(method)
      if (method === 'POST' && failPost) {
        return Promise.reject(new TypeError('network down'))
      }
      return Promise.resolve(makeResponse(200, makeSnapshot({
        runId, revision: 1, controlVersion: 1, status: 'running', completed: 15
      })))
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  ctrl.start()
  await flushMicrotasks()
  assert.deepEqual(requests, ['GET'])

  const ok = await ctrl.send('pause')
  assert.equal(ok, false)
  assert.deepEqual(requests, ['GET', 'POST'])
  assert.equal(ctrl.getState().online, false)
  assert.deepEqual(ctrl.getState().actions, [])

  // Next poll recovers cleanly without retrying POST
  timers.flushNext()
  await flushMicrotasks()
  assert.deepEqual(requests, ['GET', 'POST', 'GET'])
  assert.equal(ctrl.getState().online, true)
  assert.equal(ctrl.getState().snapshot.status, 'running')
  assert.deepEqual(ctrl.getState().actions, ['pause', 'cancel'])
  ctrl.dispose()
})

test('refresh clears pending timer before issuing GET', async () => {
  const timers = makeTimers()
  let calls = 0
  const ctrl = createSparkController({
    enabled: true,
    fetch() {
      calls++
      return Promise.resolve(makeResponse(200, makeSnapshot()))
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  ctrl.start()
  await flushMicrotasks()
  assert.equal(calls, 1)
  assert.equal(timers.count, 1)

  const pending = ctrl.refresh()
  assert.equal(timers.count, 0)
  await pending
  assert.equal(calls, 2)
  assert.equal(timers.count, 1)
  ctrl.dispose()
})

function makeFakeElement(tag) {
  const el = {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    hidden: false,
    disabled: false,
    type: '',
    dataset: {},
    style: {},
    attributes: {},
    children: [],
    listeners: new Map(),
    setAttribute(k, v) { this.attributes[k] = String(v) },
    getAttribute(k) { return this.attributes[k] },
    addEventListener(type, fn) { this.listeners.set(type, fn) },
    append(...nodes) { this.children.push(...nodes) },
    replaceChildren(...nodes) { this.children = [...nodes] },
    contains(node) { return this.children.includes(node) },
    remove() {}
  }
  return el
}

test('createSparkView uses passed stationId, updates buttons in place, and formats total dynamically', async () => {
  const doc = { createElement: makeFakeElement }
  const labels = makeFakeElement('div')
  const container = makeFakeElement('div')
  const timers = makeTimers()
  let snap = makeSnapshot({ status: 'idle', total: 210 })

  const view = createSparkView({
    enabled: true,
    stationId: 'station-custom-lab',
    doc,
    labelsContainer: labels,
    fetch: () => Promise.resolve(makeResponse(200, snap)),
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })

  const badge = view.getBadge()
  assert.equal(badge.dataset.stationId, 'station-custom-lab')

  view.mount(container)
  view.start()
  await flushMicrotasks()

  const panel = container.children[0]
  const actionsDiv = panel.children[5]
  const startBtn = actionsDiv.children.find(b => b.dataset.sparkAction === 'start')
  assert.equal(startBtn.textContent, '开始实验')
  assert.equal(startBtn.hidden, false)
  assert.equal(startBtn.disabled, false)

  snap = makeSnapshot({
    runId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    revision: 2,
    controlVersion: 1,
    status: 'completed',
    completed: 210,
    total: 210,
    result: {
      strategies: { 稳健绕行: 100, 激进捷径: 80, 未抵达终点: 30 },
      byExploreRate: [{ exploreRate: 0, successRate: 0.5 }],
      example: {
        params: { goalReward: 2, stepPenalty: 0.1, exploreRate: 0 },
        strategyLabel: '稳健绕行',
        reachedGoal: true,
        successRate: 0.5
      }
    }
  })
  await view.refresh()

  // Same button instance reused (preserves focus) with updated label
  const startBtnAfter = actionsDiv.children.find(b => b.dataset.sparkAction === 'start')
  assert.equal(startBtnAfter, startBtn)
  assert.equal(startBtnAfter.textContent, '重新开始')

  const resultBox = panel.children[6]
  assert.equal(resultBox.hidden, false)
  assert.equal(resultBox.children[0].textContent, '策略分布（210 组）')
  view.dispose()
})
