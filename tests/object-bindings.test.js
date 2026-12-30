import test from 'node:test'
import assert from 'node:assert/strict'
import {
  OBJECT_NOTES_KEY,
  OBJECT_EXPERIMENTS_KEY,
  BINDING_APPS,
  getBindingApp,
  listBindingApps,
  defaultBindingForKind,
  resolveObjectBinding,
  createObjectNotesStore,
  simulateMazeExperiment,
  createExperimentStore
} from '../src/object-bindings.js'

const INBOX_KEY = 'self.os.inbox.v1'
const LAYOUT_DESKTOP_KEY = 'self.os.layout.v1.desktop'
const CUSTOM_WORLD_KEY = 'self.os.world.custom.v1'

function createMemoryStorage(initial = {}, hooks = {}) {
  const map = new Map(Object.entries(initial))
  const ops = []
  return {
    map,
    ops,
    getItem(k) {
      ops.push({ type: 'get', key: k })
      if (hooks.getItem) return hooks.getItem(k, map)
      return map.has(k) ? map.get(k) : null
    },
    setItem(k, v) {
      ops.push({ type: 'set', key: k, value: v })
      if (hooks.setItem) return hooks.setItem(k, v, map)
      map.set(k, String(v))
    },
    removeItem(k) {
      ops.push({ type: 'remove', key: k })
      map.delete(k)
    }
  }
}

test('exports expected storage keys and deeply frozen BINDING_APPS with prototype guards', () => {
  assert.equal(OBJECT_NOTES_KEY, 'self.os.object.notes.v1')
  assert.equal(OBJECT_EXPERIMENTS_KEY, 'self.os.object.experiments.v1')

  assert.deepEqual(Object.keys(BINDING_APPS).sort(), ['experiment', 'inbox', 'notes'])
  assert.equal(Object.isFrozen(BINDING_APPS), true)
  for (const app of ['inbox', 'notes', 'experiment']) {
    const spec = BINDING_APPS[app]
    assert.equal(Object.isFrozen(spec), true)
    assert.equal(spec.app, app)
    assert.equal(typeof spec.label, 'string')
    assert.equal(typeof spec.cta, 'string')
    assert.equal(typeof spec.description, 'string')
    assert.equal(getBindingApp(app), spec)
  }

  assert.throws(() => { BINDING_APPS.custom = {} }, TypeError)
  assert.throws(() => { BINDING_APPS.inbox.label = '被改写' }, TypeError)

  for (const bad of ['toString', '__proto__', 'constructor', 'hasOwnProperty', 'unknown', '', null, undefined, 42, {}]) {
    assert.equal(getBindingApp(bad), null)
  }

  const list = listBindingApps()
  assert.equal(list.length, 3)
  list[0].label = '局部修改'
  list.push({ app: 'fake' })
  assert.equal(listBindingApps().length, 3)
  assert.notEqual(BINDING_APPS[list[0].app].label, '局部修改')
})

test('defaultBindingForKind and resolveObjectBinding handle defaults, explicit null, overrides, and prototype keys', () => {
  assert.deepEqual(defaultBindingForKind('terminal'), { app: 'experiment' })
  assert.deepEqual(defaultBindingForKind('noticeboard'), { app: 'inbox' })
  assert.deepEqual(defaultBindingForKind('workbench'), { app: 'notes' })

  const d1 = defaultBindingForKind('terminal')
  d1.app = 'notes'
  assert.deepEqual(defaultBindingForKind('terminal'), { app: 'experiment' })

  for (const kind of ['bookshelf', 'cabinet', 'plant', 'lamp', 'poster', 'toString', '__proto__', 'constructor', null, undefined, 1]) {
    assert.equal(defaultBindingForKind(kind), null)
  }

  // Explicit null disables default binding
  assert.equal(resolveObjectBinding({ kind: 'terminal', binding: null }), null)
  assert.equal(resolveObjectBinding({ kind: 'noticeboard', binding: null }), null)

  // Explicit valid binding overrides default and returns fresh copy
  const explicit = { app: 'notes' }
  const resolved = resolveObjectBinding({ kind: 'terminal', binding: explicit })
  assert.deepEqual(resolved, { app: 'notes' })
  assert.notEqual(resolved, explicit)

  // Absent / invalid binding falls back to kind default
  assert.deepEqual(resolveObjectBinding({ kind: 'terminal' }), { app: 'experiment' })
  assert.deepEqual(resolveObjectBinding({ kind: 'noticeboard', binding: undefined }), { app: 'inbox' })
  assert.deepEqual(resolveObjectBinding({ kind: 'workbench', binding: { app: 'unknown' } }), { app: 'notes' })
  assert.deepEqual(resolveObjectBinding({ kind: 'workbench', binding: { app: 'toString' } }), { app: 'notes' })
  assert.deepEqual(resolveObjectBinding({ kind: 'workbench', binding: Object.create({ app: 'inbox' }) }), { app: 'notes' })
  assert.equal(resolveObjectBinding({ kind: 'plant' }), null)
  assert.equal(resolveObjectBinding(null), null)
})

test('createObjectNotesStore handles empty state, add/list/remove, isolation, validation, and never touches other keys', () => {
  const initial = {
    [INBOX_KEY]: '[{"id":"i1","text":"原想法"}]',
    [LAYOUT_DESKTOP_KEY]: '{"version":1}',
    [CUSTOM_WORLD_KEY]: '{"version":1}'
  }
  const storage = createMemoryStorage(initial)
  const store = createObjectNotesStore(() => storage)

  const loaded = store.load()
  assert.equal(loaded.source, 'empty')
  assert.equal(loaded.canSave, true)
  assert.equal(loaded.protected, false)
  assert.deepEqual(store.list('obj-a'), [])
  assert.deepEqual(store.summary('obj-a'), { count: 0, latest: null, protected: false, canSave: true })
  assert.equal(storage.ops.filter(op => op.type === 'set').length, 0)

  // Validation rejects blank / overlong text and blank objectId
  assert.equal(store.add('', 'hi').ok, false)
  assert.equal(store.add('   ', 'hi').ok, false)
  assert.equal(store.add('obj-a', '').ok, false)
  assert.equal(store.add('obj-a', '   \n\t ').ok, false)
  assert.equal(store.add('obj-a', '字'.repeat(201)).ok, false)
  assert.equal(storage.ops.filter(op => op.type === 'set').length, 0)

  // Boundary: 200 chars trimmed succeeds; newest first
  const longText = ' ' + '记'.repeat(200) + ' '
  const r1 = store.add('obj-a', '第一条线索')
  const r2 = store.add('obj-a', longText)
  const r3 = store.add('obj-b', '属于物件 B')

  assert.equal(r1.ok, true)
  assert.equal(r2.ok, true)
  assert.equal(r3.ok, true)

  const listA = store.list('obj-a')
  assert.equal(listA.length, 2)
  assert.equal(listA[0].text, '记'.repeat(200))
  assert.equal(listA[1].text, '第一条线索')
  assert.equal(typeof listA[0].id, 'string')
  assert.ok(Number.isFinite(Date.parse(listA[0].createdAt)))

  // Returned notes are isolated copies
  listA[0].text = '篡改'
  assert.equal(store.list('obj-a')[0].text, '记'.repeat(200))

  // Isolation across object IDs
  assert.deepEqual(store.list('obj-b').map(n => n.text), ['属于物件 B'])
  assert.equal(store.summary('obj-a').count, 2)
  assert.equal(store.summary('obj-a').latest.id, r2.note.id)

  // Remove unknown note returns ok: false without corrupting list
  const miss = store.remove('obj-a', 'missing-id')
  assert.equal(miss.ok, false)
  assert.equal(store.list('obj-a').length, 2)

  // Remove valid note
  const rem = store.remove('obj-a', r2.note.id)
  assert.equal(rem.ok, true)
  assert.deepEqual(store.list('obj-a').map(n => n.text), ['第一条线索'])

  // Reload from a fresh store instance persists cleanly
  const store2 = createObjectNotesStore(() => storage)
  assert.equal(store2.load().source, 'storage')
  assert.deepEqual(store2.list('obj-a').map(n => n.text), ['第一条线索'])
  assert.deepEqual(store2.list('obj-b').map(n => n.text), ['属于物件 B'])

  // Only OBJECT_NOTES_KEY was ever touched
  assert.ok(storage.ops.every(op => op.key === OBJECT_NOTES_KEY))
  assert.equal(storage.map.get(INBOX_KEY), initial[INBOX_KEY])
  assert.equal(storage.map.get(LAYOUT_DESKTOP_KEY), initial[LAYOUT_DESKTOP_KEY])
  assert.equal(storage.map.get(CUSTOM_WORLD_KEY), initial[CUSTOM_WORLD_KEY])
})

test('createObjectNotesStore enters strict protected state on corrupt payloads and storage errors', () => {
  const corruptPayloads = [
    '{',
    '',
    'null',
    '[]',
    '{"version":2,"byObject":{}}',
    '{"version":1,"byObject":[]}',
    '{"version":1,"byObject":{},"extra":1}',
    '{"version":1,"byObject":{"a":[{"id":"1","text":""}]}}',
    '{"version":1,"byObject":{"a":"not-array"}}'
  ]

  for (const raw of corruptPayloads) {
    const storage = createMemoryStorage({ [OBJECT_NOTES_KEY]: raw })
    const store = createObjectNotesStore(() => storage)
    const loaded = store.load()
    assert.equal(loaded.protected, true, `Expected protected for ${raw}`)
    assert.equal(loaded.canSave, false)
    assert.deepEqual(store.list('a'), [])

    const addRes = store.add('a', '新记录')
    assert.equal(addRes.ok, false)
    assert.equal(addRes.protected, true)
    assert.equal(typeof addRes.message, 'string')
    assert.ok(addRes.message.length > 0)

    const remRes = store.remove('a', '1')
    assert.equal(remRes.ok, false)
    assert.equal(remRes.protected, true)

    assert.equal(storage.ops.filter(op => op.type === 'set').length, 0)
    assert.equal(storage.map.get(OBJECT_NOTES_KEY), raw)
  }

  // getStorage throwing / returning null enters protected state safely
  const noStorageStore = createObjectNotesStore(() => { throw new Error('denied') })
  assert.equal(noStorageStore.load().protected, true)
  assert.equal(noStorageStore.add('a', 'hi').protected, true)

  // getItem throwing enters protected state
  const readFailStorage = createMemoryStorage({}, {
    getItem() { throw new Error('read boom') }
  })
  const readFailStore = createObjectNotesStore(() => readFailStorage)
  assert.equal(readFailStore.load().protected, true)
  assert.equal(readFailStore.add('a', 'hi').protected, true)

  // Write failure preserves previous archive and does not corrupt state
  let failWrite = false
  const writeFailStorage = createMemoryStorage({}, {
    setItem(k, v, map) {
      if (failWrite) throw new Error('quota exceeded')
      map.set(k, v)
    }
  })
  const writeFailStore = createObjectNotesStore(() => writeFailStorage)
  assert.equal(writeFailStore.add('a', '原记录').ok, true)
  failWrite = true
  const failed = writeFailStore.add('a', '写失败')
  assert.equal(failed.ok, false)
  assert.equal(failed.protected, false)
  assert.deepEqual(writeFailStore.list('a').map(n => n.text), ['原记录'])
  failWrite = false
  assert.equal(writeFailStore.add('a', '重试成功').ok, true)
  assert.equal(writeFailStore.list('a').length, 2)
})

test('simulateMazeExperiment is strictly deterministic, validates params, and responds to goalReward, stepPenalty, and exploreRate', () => {
  // Invalid params throw
  for (const bad of [
    null,
    'bad',
    [],
    { goalReward: 0.9 },
    { goalReward: 20.1 },
    { goalReward: NaN },
    { stepPenalty: 0.09 },
    { stepPenalty: 5.1 },
    { stepPenalty: Infinity },
    { exploreRate: -0.01 },
    { exploreRate: 1.01 },
    { exploreRate: '0.2' }
  ]) {
    assert.throws(() => simulateMazeExperiment(bad))
  }

  // Deterministic across repeated calls without Math.random
  const origRandom = Math.random
  Math.random = () => { throw new Error('Math.random must not be used') }
  try {
    const a = simulateMazeExperiment()
    const b = simulateMazeExperiment()
    assert.deepEqual(a, b)
    assert.equal(a.gridSize, 6)
    assert.deepEqual(a.start, { x: 0, y: 0 })
    assert.deepEqual(a.goal, { x: 5, y: 5 })
    assert.ok(a.walls.length >= 5)
    assert.ok(a.hazards.length >= 2)
    assert.equal(a.reachedGoal, true)
    assert.equal(a.steps, a.path.length - 1)
    assert.deepEqual(a.path[0], a.start)
    assert.deepEqual(a.path[a.path.length - 1], a.goal)
    assert.ok(a.successRate >= 0 && a.successRate <= 1)
    assert.equal(typeof a.strategyLabel, 'string')

    // Mutating returned arrays must not affect subsequent calls
    a.path.push({ x: 99, y: 99 })
    a.walls.push({ x: 99, y: 99 })
    const c = simulateMazeExperiment()
    assert.notEqual(c.path.length, a.path.length)
    assert.notEqual(c.walls.length, a.walls.length)

    // Path steps must be valid orthogonal moves and never enter walls
    const wallSet = new Set(c.walls.map(w => `${w.x},${w.y}`))
    for (let i = 0; i < c.path.length; i++) {
      const p = c.path[i]
      assert.ok(p.x >= 0 && p.x < 6 && p.y >= 0 && p.y < 6)
      assert.equal(wallSet.has(`${p.x},${p.y}`), false)
      if (i > 0) {
        const prev = c.path[i - 1]
        assert.equal(Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y), 1)
      }
    }

    // Low stepPenalty chooses safe detour (longer, avoids hazards, higher successRate)
    const safeRun = simulateMazeExperiment({ goalReward: 10, stepPenalty: 0.1, exploreRate: 0 })
    // High stepPenalty / high goalReward chooses risky shortcut (shorter, crosses hazard)
    const riskyRun = simulateMazeExperiment({ goalReward: 10, stepPenalty: 2.0, exploreRate: 0 })
    const lowGoalRun = simulateMazeExperiment({ goalReward: 2, stepPenalty: 0.5, exploreRate: 0 })
    const highGoalRun = simulateMazeExperiment({ goalReward: 20, stepPenalty: 0.5, exploreRate: 0 })

    assert.equal(safeRun.reachedGoal, true)
    assert.equal(riskyRun.reachedGoal, true)
    assert.ok(safeRun.steps > riskyRun.steps, `Expected safe detour (${safeRun.steps}) > risky shortcut (${riskyRun.steps})`)
    assert.ok(safeRun.successRate > riskyRun.successRate, `Expected safe successRate (${safeRun.successRate}) > risky (${riskyRun.successRate})`)
    assert.notEqual(safeRun.strategyLabel, riskyRun.strategyLabel)

    // Changing goalReward shifts policy and totalReward
    assert.ok(lowGoalRun.steps > highGoalRun.steps, `Expected low goal (${lowGoalRun.steps}) > high goal (${highGoalRun.steps})`)
    assert.notEqual(lowGoalRun.totalReward, highGoalRun.totalReward)

    // Increasing exploreRate reduces successRate on safe policy
    const exp0 = simulateMazeExperiment({ goalReward: 10, stepPenalty: 0.1, exploreRate: 0 })
    const expMid = simulateMazeExperiment({ goalReward: 10, stepPenalty: 0.1, exploreRate: 0.25 })
    const expHigh = simulateMazeExperiment({ goalReward: 10, stepPenalty: 0.1, exploreRate: 0.85 })
    assert.ok(exp0.successRate > expMid.successRate)
    assert.ok(expMid.successRate > expHigh.successRate)

    // Extreme boundary parameters still terminate validly
    const minExtreme = simulateMazeExperiment({ goalReward: 1, stepPenalty: 5, exploreRate: 1 })
    assert.equal(minExtreme.gridSize, 6)
    assert.ok(minExtreme.successRate >= 0 && minExtreme.successRate <= 1)
  } finally {
    Math.random = origRandom
  }
})

test('createExperimentStore persists runs per objectId, supports reset, handles write failures, and enforces protected state', () => {
  const initial = { [INBOX_KEY]: '[{"id":"keep"}]' }
  const storage = createMemoryStorage(initial)
  const store = createExperimentStore(() => storage)

  const emptyGet = store.get('term-1')
  assert.equal(emptyGet.ok, true)
  assert.equal(emptyGet.protected, false)
  assert.equal(emptyGet.entry, null)
  assert.equal(storage.ops.filter(op => op.type === 'set').length, 0)

  const r1 = store.run('term-1', { goalReward: 10, stepPenalty: 0.1, exploreRate: 0 })
  assert.equal(r1.ok, true)
  assert.equal(r1.protected, false)
  assert.equal(r1.entry.runs, 1)
  assert.equal(r1.entry.goalReward, 10)
  assert.equal(r1.entry.stepPenalty, 0.1)
  assert.equal(r1.entry.exploreRate, 0)
  assert.equal(r1.entry.lastSummary.steps, r1.result.steps)

  const r2 = store.run('term-1', { goalReward: 15, stepPenalty: 2.0, exploreRate: 0.1 })
  assert.equal(r2.ok, true)
  assert.equal(r2.entry.runs, 2)
  assert.equal(r2.entry.goalReward, 15)

  const other = store.run('term-2', { goalReward: 6, stepPenalty: 0.5, exploreRate: 0.2 })
  assert.equal(other.ok, true)
  assert.equal(other.entry.runs, 1)

  // Reload from fresh store instance
  const store2 = createExperimentStore(() => storage)
  assert.equal(store2.get('term-1').entry.runs, 2)
  assert.equal(store2.get('term-2').entry.runs, 1)

  // Reset only clears specified objectId
  const resetRes = store2.reset('term-1')
  assert.equal(resetRes.ok, true)
  assert.equal(store2.get('term-1').entry, null)
  assert.equal(store2.get('term-2').entry.runs, 1)

  // Never touches other keys
  assert.ok(storage.ops.every(op => op.key === OBJECT_EXPERIMENTS_KEY))
  assert.equal(storage.map.get(INBOX_KEY), initial[INBOX_KEY])

  // Corrupt payload enters protected state and still returns simulated result without overwriting
  const corruptRaw = '{"version":9,"byObject":{}}'
  const corruptStorage = createMemoryStorage({ [OBJECT_EXPERIMENTS_KEY]: corruptRaw })
  const corruptStore = createExperimentStore(() => corruptStorage)
  assert.equal(corruptStore.get('term-1').protected, true)
  const blockedRun = corruptStore.run('term-1', { goalReward: 12, stepPenalty: 1, exploreRate: 0.1 })
  assert.equal(blockedRun.ok, false)
  assert.equal(blockedRun.protected, true)
  assert.equal(blockedRun.result.reachedGoal, true)
  assert.equal(corruptStore.reset('term-1').protected, true)
  assert.equal(corruptStorage.ops.filter(op => op.type === 'set').length, 0)
  assert.equal(corruptStorage.map.get(OBJECT_EXPERIMENTS_KEY), corruptRaw)

  // Write failure still returns computed result and keeps previous archive intact
  let failWrite = false
  const writeFailStorage = createMemoryStorage({}, {
    setItem(k, v, map) {
      if (failWrite) throw new Error('disk full')
      map.set(k, v)
    }
  })
  const writeFailStore = createExperimentStore(() => writeFailStorage)
  assert.equal(writeFailStore.run('term-1', { goalReward: 10, stepPenalty: 0.2, exploreRate: 0 }).ok, true)
  failWrite = true
  const failedRun = writeFailStore.run('term-1', { goalReward: 18, stepPenalty: 2.0, exploreRate: 0.05 })
  assert.equal(failedRun.ok, false)
  assert.equal(failedRun.protected, false)
  assert.equal(failedRun.result.params.goalReward, 18)
  assert.equal(writeFailStore.get('term-1').entry.runs, 1)
  assert.equal(writeFailStore.get('term-1').entry.goalReward, 10)
})
