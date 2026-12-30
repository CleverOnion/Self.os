import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createObjectNotesStore,
  createExperimentStore,
  simulateMazeExperiment,
  OBJECT_NOTES_KEY,
  OBJECT_EXPERIMENTS_KEY
} from '../src/object-bindings.js'
import {
  drawMazeCanvas,
  bindObjectNotesView,
  bindExperimentView
} from '../src/object-app-view.js'

function memoryStorage() {
  const data = new Map()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    raw: key => data.get(key) ?? null
  }
}

function makeFakeElement(tag = 'div') {
  const el = Object.assign(new EventTarget(), {
    tagName: tag.toUpperCase(),
    textContent: '',
    value: '',
    disabled: false,
    type: '',
    children: [],
    append(...nodes) { this.children.push(...nodes) },
    replaceChildren(...nodes) { this.children = [...nodes] },
    focus() { this.focused = true },
    click() { this.dispatchEvent(new Event('click')) }
  })
  Object.defineProperty(el, 'innerHTML', {
    get() { return '' },
    set() { throw new Error('innerHTML must not be used for user content') }
  })
  return el
}

function makeFakeCanvas(width = 240, height = 240) {
  const ops = []
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: '',
    lineJoin: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    clearRect(...args) { ops.push(['clearRect', ...args]) },
    fillRect(...args) { ops.push(['fillRect', this.fillStyle, ...args]) },
    strokeRect(...args) { ops.push(['strokeRect', this.strokeStyle, ...args]) },
    beginPath() { ops.push(['beginPath']) },
    moveTo(...args) { ops.push(['moveTo', ...args]) },
    lineTo(...args) { ops.push(['lineTo', ...args]) },
    arc(...args) { ops.push(['arc', ...args]) },
    fill() { ops.push(['fill', this.fillStyle]) },
    stroke() { ops.push(['stroke', this.strokeStyle, this.lineWidth]) },
    fillText(...args) { ops.push(['fillText', args[0]]) }
  }
  return {
    width,
    height,
    ops,
    getContext: type => (type === '2d' ? ctx : null)
  }
}

function openNotesHarness(store) {
  const title = makeFakeElement('h2')
  const input = makeFakeElement('textarea')
  const submit = makeFakeElement('button')
  const message = makeFakeElement('p')
  const form = Object.assign(makeFakeElement('form'), {
    elements: { note: input }
  })
  const list = Object.assign(makeFakeElement('ul'), {
    ownerDocument: {
      createElement: tag => makeFakeElement(tag)
    }
  })
  const view = bindObjectNotesView({ title, form, input, submit, message, list }, store)
  function sendSubmit() {
    const event = new Event('submit', { cancelable: true })
    form.dispatchEvent(event)
    assert.equal(event.defaultPrevented, true)
  }
  return { view, title, input, submit, message, form, list, sendSubmit }
}

function openExperimentHarness(store) {
  const title = makeFakeElement('h2')
  const canvas = makeFakeCanvas(240, 240)
  const goalReward = makeFakeElement('input')
  const stepPenalty = makeFakeElement('input')
  const exploreRate = makeFakeElement('input')
  const goalRewardValue = makeFakeElement('span')
  const stepPenaltyValue = makeFakeElement('span')
  const exploreRateValue = makeFakeElement('span')
  const strategy = makeFakeElement('strong')
  const steps = makeFakeElement('strong')
  const successRate = makeFakeElement('strong')
  const totalReward = makeFakeElement('strong')
  const runs = makeFakeElement('strong')
  const message = makeFakeElement('p')
  const reset = makeFakeElement('button')
  const form = Object.assign(makeFakeElement('form'), {
    elements: { goalReward, stepPenalty, exploreRate }
  })
  const view = bindExperimentView({
    title,
    canvas,
    form,
    goalReward,
    stepPenalty,
    exploreRate,
    goalRewardValue,
    stepPenaltyValue,
    exploreRateValue,
    strategy,
    steps,
    successRate,
    totalReward,
    runs,
    message,
    reset
  }, store)
  function sendSubmit() {
    const event = new Event('submit', { cancelable: true })
    form.dispatchEvent(event)
    assert.equal(event.defaultPrevented, true)
  }
  return {
    view,
    title,
    canvas,
    form,
    goalReward,
    stepPenalty,
    exploreRate,
    goalRewardValue,
    stepPenaltyValue,
    exploreRateValue,
    strategy,
    steps,
    successRate,
    totalReward,
    runs,
    message,
    reset,
    sendSubmit
  }
}

test('drawMazeCanvas renders walls, hazards, path, and markers and skips invalid canvases safely', () => {
  assert.doesNotThrow(() => drawMazeCanvas(null, null, false))
  assert.doesNotThrow(() => drawMazeCanvas({}, simulateMazeExperiment(), false))
  assert.doesNotThrow(() => drawMazeCanvas({ getContext: () => null }, simulateMazeExperiment(), false))

  const result = simulateMazeExperiment({ goalReward: 10, stepPenalty: 1, exploreRate: 0.15 })
  const dayCanvas = makeFakeCanvas(240, 240)
  drawMazeCanvas(dayCanvas, result, false)
  assert.ok(dayCanvas.ops.some(op => op[0] === 'clearRect'))
  assert.ok(dayCanvas.ops.filter(op => op[0] === 'lineTo').length >= result.path.length - 1)
  assert.ok(dayCanvas.ops.some(op => op[0] === 'stroke'))
  assert.ok(dayCanvas.ops.some(op => op[0] === 'fillText' && op[1] === '起'))
  assert.ok(dayCanvas.ops.some(op => op[0] === 'fillText' && op[1] === '终'))

  const nightCanvas = makeFakeCanvas(240, 240)
  drawMazeCanvas(nightCanvas, result, true)
  const dayBg = dayCanvas.ops.find(op => op[0] === 'fillRect')?.[1]
  const nightBg = nightCanvas.ops.find(op => op[0] === 'fillRect')?.[1]
  assert.notEqual(dayBg, nightBg)
})

test('bindObjectNotesView supports add, plain-text rendering against HTML injection, isolation, and remove', () => {
  const storage = memoryStorage()
  const store = createObjectNotesStore(() => storage)
  const h = openNotesHarness(store)

  h.view.open('obj-a', '研究便签')
  assert.equal(h.title.textContent, '研究便签')
  assert.equal(h.submit.disabled, false)
  assert.equal(h.list.children.length, 0)
  assert.match(h.message.textContent, /暂无/)

  // Blank input rejected without clearing draft
  h.input.value = '   \n\t '
  h.sendSubmit()
  assert.equal(h.input.value, '   \n\t ')
  assert.match(h.message.textContent, /输入|空白|1 至 200/)
  assert.equal(h.list.children.length, 0)

  // HTML injection rendered strictly as textContent (innerHTML setter would throw)
  const xss = '<img src=x onerror=alert(1)> & "线索"'
  h.input.value = xss
  h.sendSubmit()
  assert.equal(h.input.value, '')
  assert.equal(h.list.children.length, 1)
  assert.equal(h.list.children[0].children[0].textContent, xss)

  // Object isolation
  h.view.open('obj-b', '另一块便签')
  assert.equal(h.list.children.length, 0)

  // Switch back and delete note
  h.view.open('obj-a', '研究便签')
  assert.equal(h.list.children.length, 1)
  const removeBtn = h.list.children[0].children[1].children[1]
  assert.equal(removeBtn.textContent, '删除')
  removeBtn.click()
  assert.equal(h.list.children.length, 0)
})

test('bindObjectNotesView disables submit and keeps corrupt storage untouched in protected mode', () => {
  const storage = memoryStorage()
  storage.setItem(OBJECT_NOTES_KEY, '{broken-json')
  const store = createObjectNotesStore(() => storage)
  const h = openNotesHarness(store)

  h.view.open('obj-a', '研究便签')
  assert.equal(h.submit.disabled, true)
  assert.match(h.message.textContent, /保护/)
  assert.equal(h.list.children.length, 0)

  h.input.value = '尝试覆盖'
  h.sendSubmit()
  assert.equal(h.input.value, '尝试覆盖')
  assert.equal(storage.raw(OBJECT_NOTES_KEY), '{broken-json')
})

test('bindExperimentView loads defaults and saved runs, runs tuned params, redraws, resets, and degrades on write failure', () => {
  const storage = memoryStorage()
  const store = createExperimentStore(() => storage)
  const h = openExperimentHarness(store)

  h.view.open('obj-term-1', '迷宫策略实验台', false)
  assert.equal(h.title.textContent, '迷宫策略实验台')
  assert.equal(h.goalReward.value, '10')
  assert.equal(h.stepPenalty.value, '1')
  assert.equal(h.exploreRate.value, '0.15')
  assert.equal(h.runs.textContent, '0 次')
  assert.ok(h.canvas.ops.length > 0)

  // Tune to aggressive stepPenalty and run
  h.stepPenalty.value = '3.5'
  h.goalReward.value = '16'
  h.exploreRate.value = '0.05'
  h.stepPenalty.dispatchEvent(new Event('input'))
  assert.equal(h.stepPenaltyValue.textContent, '3.5')
  h.sendSubmit()
  const aggressiveStrategy = h.strategy.textContent
  const aggressiveSteps = h.steps.textContent
  assert.equal(h.runs.textContent, '1 次')

  // Reopen restores saved parameters and run count
  const h2 = openExperimentHarness(store)
  h2.view.open('obj-term-1', '迷宫策略实验台', true)
  assert.equal(h2.stepPenalty.value, '3.5')
  assert.equal(h2.goalReward.value, '16')
  assert.equal(h2.exploreRate.value, '0.05')
  assert.equal(h2.runs.textContent, '1 次')
  assert.equal(h2.strategy.textContent, aggressiveStrategy)

  // Low stepPenalty produces safer / different trajectory
  h2.stepPenalty.value = '0.2'
  h2.goalReward.value = '10'
  h2.exploreRate.value = '0.15'
  h2.sendSubmit()
  assert.equal(h2.runs.textContent, '2 次')
  assert.ok(
    h2.strategy.textContent !== aggressiveStrategy || h2.steps.textContent !== aggressiveSteps,
    'expected low vs high stepPenalty to alter strategy or steps'
  )

  // Write failure still displays simulation result and warning message
  const origSetItem = storage.setItem
  storage.setItem = () => { throw new Error('quota exceeded') }
  const opsBefore = h2.canvas.ops.length
  h2.stepPenalty.value = '4'
  h2.sendSubmit()
  assert.ok(h2.canvas.ops.length > opsBefore)
  assert.match(h2.message.textContent, /失败|未保存|保留/)
  assert.equal(h2.runs.textContent, '2 次')
  storage.setItem = origSetItem

  // Reset restores defaults and clears stored runs
  h2.reset.click()
  assert.equal(h2.goalReward.value, '10')
  assert.equal(h2.stepPenalty.value, '1')
  assert.equal(h2.exploreRate.value, '0.15')
  assert.equal(h2.runs.textContent, '0 次')
  assert.equal(store.get('obj-term-1').entry, null)

  // Protected storage still allows visual run without overwriting corrupt data
  const corrupt = memoryStorage()
  corrupt.setItem(OBJECT_EXPERIMENTS_KEY, '{corrupt')
  const h3 = openExperimentHarness(createExperimentStore(() => corrupt))
  h3.view.open('obj-term-1', '迷宫策略实验台', false)
  assert.match(h3.message.textContent, /保护/)
  h3.stepPenalty.value = '3.2'
  h3.sendSubmit()
  assert.match(h3.message.textContent, /保护/)
  assert.equal(corrupt.raw(OBJECT_EXPERIMENTS_KEY), '{corrupt')
  assert.ok(h3.strategy.textContent.length > 0)

  // Redraw updates theme background without re-running persistence
  const redrawOpsBefore = h3.canvas.ops.length
  h3.view.redraw(true)
  assert.ok(h3.canvas.ops.length > redrawOpsBefore)
})
