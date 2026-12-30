// Pure object binding protocol, isolated note storage, and deterministic maze simulation.
// Zero DOM and zero Three.js dependencies.

export const OBJECT_NOTES_KEY = 'self.os.object.notes.v1'
export const OBJECT_EXPERIMENTS_KEY = 'self.os.object.experiments.v1'

const STORAGE_VERSION = 1
const MAX_NOTE_LENGTH = 200

const MAZE_GRID_SIZE = 6
const MAZE_START = Object.freeze({ x: 0, y: 0 })
const MAZE_GOAL = Object.freeze({ x: 5, y: 5 })
const MAZE_WALLS = Object.freeze([
  Object.freeze({ x: 0, y: 1 }),
  Object.freeze({ x: 1, y: 1 }),
  Object.freeze({ x: 3, y: 1 }),
  Object.freeze({ x: 4, y: 1 }),
  Object.freeze({ x: 5, y: 1 }),
  Object.freeze({ x: 1, y: 3 }),
  Object.freeze({ x: 2, y: 3 }),
  Object.freeze({ x: 3, y: 3 })
])
const MAZE_HAZARDS = Object.freeze([
  Object.freeze({ x: 4, y: 3 }),
  Object.freeze({ x: 5, y: 3 })
])
const MAZE_ACTIONS = Object.freeze([
  Object.freeze({ dx: 1, dy: 0 }),
  Object.freeze({ dx: 0, dy: 1 }),
  Object.freeze({ dx: -1, dy: 0 }),
  Object.freeze({ dx: 0, dy: -1 })
])
const MAZE_GAMMA = 0.92
const MAZE_HAZARD_PENALTY = 4.5
const MAZE_HAZARD_FAIL_PROB = 0.35
const MAZE_VALUE_ITERATIONS = 400
const MAZE_CONVERGENCE_EPS = 1e-8
const MAZE_MAX_PATH_STEPS = 36
const MAZE_EVAL_HORIZON = 40

const DEFAULT_BINDINGS_BY_KIND = Object.freeze({
  terminal: 'experiment',
  noticeboard: 'inbox',
  workbench: 'notes'
})

const NOTE_MESSAGES = Object.freeze({
  storageUnavailable: '无法读取浏览器存储，当前无法保存便签',
  readFailed: '读取物件便签失败，已进入保护状态以保留原数据',
  unsupportedVersion: '物件便签版本不受支持，已进入保护状态以保留原数据',
  invalidData: '物件便签数据损坏，已进入保护状态以保留原数据',
  protected: '物件便签处于保护状态，本次无法写入',
  writeFailed: '便签写入失败，已保留原有记录',
  invalidInput: '便签内容需为 1 至 200 字，且必须指定有效物件 ID',
  notFound: '找不到对应的便签记录'
})

const EXPERIMENT_MESSAGES = Object.freeze({
  storageUnavailable: '无法读取浏览器存储，当前仅展示模拟结果',
  readFailed: '读取实验记录失败，已进入保护状态以保留原数据',
  unsupportedVersion: '实验记录版本不受支持，已进入保护状态以保留原数据',
  invalidData: '实验记录数据损坏，已进入保护状态以保留原数据',
  protected: '实验记录处于保护状态，本次仅展示模拟结果而不覆盖原存档',
  writeFailed: '实验记录保存失败，已保留原有存档',
  invalidInput: '必须指定有效的物件 ID'
})

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) {
      deepFreeze(child)
    }
  }
  return value
}

export const BINDING_APPS = deepFreeze({
  inbox: {
    app: 'inbox',
    label: '想法收件箱',
    cta: '打开收件箱',
    description: '直连工作室收件箱，录入、归档与恢复现实想法。'
  },
  notes: {
    app: 'notes',
    label: '研究便签',
    cta: '打开便签板',
    description: '按物件稳定 ID 独立保存记录与线索。'
  },
  experiment: {
    app: 'experiment',
    label: '迷宫策略实验台',
    cta: '启动实验台',
    description: '调节奖励与探索参数，观察策略路径与成功率变化。'
  }
})

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function setOwn(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true
  })
}

function resolveStorage(getStorage) {
  try {
    const storage = getStorage()
    if (
      storage === null
      || typeof storage !== 'object'
      || typeof storage.getItem !== 'function'
      || typeof storage.setItem !== 'function'
    ) {
      return null
    }
    return storage
  } catch {
    return null
  }
}

function isUnsupportedVersion(parsed) {
  return (
    isPlainObject(parsed)
    && Object.hasOwn(parsed, 'version')
    && parsed.version !== STORAGE_VERSION
  )
}

function roundTo(value, digits) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export function getBindingApp(app) {
  if (typeof app !== 'string' || !Object.hasOwn(BINDING_APPS, app)) return null
  return BINDING_APPS[app]
}

export function listBindingApps() {
  return Object.values(BINDING_APPS).map(spec => ({ ...spec }))
}

export function defaultBindingForKind(kind) {
  if (typeof kind !== 'string' || !Object.hasOwn(DEFAULT_BINDINGS_BY_KIND, kind)) return null
  return { app: DEFAULT_BINDINGS_BY_KIND[kind] }
}

export function resolveObjectBinding(item) {
  if (item === null || typeof item !== 'object') return null
  if (item.binding === null) return null
  if (
    item.binding !== undefined
    && item.binding !== null
    && typeof item.binding === 'object'
    && !Array.isArray(item.binding)
    && Object.hasOwn(item.binding, 'app')
  ) {
    const appSpec = getBindingApp(item.binding.app)
    if (appSpec) return { app: appSpec.app }
  }
  return defaultBindingForKind(item.kind)
}

function isValidNoteEntry(entry) {
  if (!isPlainObject(entry)) return false
  const keys = Object.keys(entry).sort()
  if (keys.length !== 3 || keys[0] !== 'createdAt' || keys[1] !== 'id' || keys[2] !== 'text') {
    return false
  }
  if (!isNonEmptyString(entry.id)) return false
  if (typeof entry.text !== 'string') return false
  const trimmed = entry.text.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_NOTE_LENGTH) return false
  if (typeof entry.createdAt !== 'string' || !Number.isFinite(Date.parse(entry.createdAt))) {
    return false
  }
  return true
}

function parseNotesPayload(parsed) {
  if (!isPlainObject(parsed)) return null
  const topKeys = Object.keys(parsed).sort()
  if (topKeys.length !== 2 || topKeys[0] !== 'byObject' || topKeys[1] !== 'version') {
    return null
  }
  if (parsed.version !== STORAGE_VERSION) return null
  if (!isPlainObject(parsed.byObject)) return null

  const byObject = {}
  for (const objectId of Object.keys(parsed.byObject)) {
    if (!isNonEmptyString(objectId)) return null
    const list = parsed.byObject[objectId]
    if (!Array.isArray(list)) return null
    const cloned = []
    for (const entry of list) {
      if (!isValidNoteEntry(entry)) return null
      cloned.push({ id: entry.id, text: entry.text, createdAt: entry.createdAt })
    }
    setOwn(byObject, objectId, cloned)
  }
  return { version: STORAGE_VERSION, byObject }
}

function cloneNotesData(data) {
  const byObject = {}
  for (const objectId of Object.keys(data.byObject)) {
    setOwn(byObject, objectId, data.byObject[objectId].map(note => ({ ...note })))
  }
  return { version: STORAGE_VERSION, byObject }
}

export function createObjectNotesStore(getStorage = () => window.localStorage) {
  let isProtected = false

  function protect(reason, message) {
    isProtected = true
    return {
      source: 'default',
      data: { version: STORAGE_VERSION, byObject: {} },
      canSave: false,
      protected: true,
      reason,
      message
    }
  }

  function load() {
    const storage = resolveStorage(getStorage)
    if (!storage) {
      return protect('storage-unavailable', NOTE_MESSAGES.storageUnavailable)
    }

    let raw
    try {
      raw = storage.getItem(OBJECT_NOTES_KEY)
    } catch {
      return protect('read-failed', NOTE_MESSAGES.readFailed)
    }

    if (raw === null) {
      isProtected = false
      return {
        source: 'empty',
        data: { version: STORAGE_VERSION, byObject: {} },
        canSave: true,
        protected: false,
        reason: null,
        message: ''
      }
    }

    if (typeof raw !== 'string') {
      return protect('invalid-data', NOTE_MESSAGES.invalidData)
    }

    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      return protect('invalid-data', NOTE_MESSAGES.invalidData)
    }

    const validated = parseNotesPayload(parsed)
    if (!validated) {
      const versionError = isUnsupportedVersion(parsed)
      return protect(
        versionError ? 'unsupported-version' : 'invalid-data',
        versionError ? NOTE_MESSAGES.unsupportedVersion : NOTE_MESSAGES.invalidData
      )
    }

    isProtected = false
    return {
      source: 'storage',
      data: cloneNotesData(validated),
      canSave: true,
      protected: false,
      reason: null,
      message: ''
    }
  }

  function list(objectId) {
    if (!isNonEmptyString(objectId)) return []
    const state = load()
    if (state.protected || !Object.hasOwn(state.data.byObject, objectId)) return []
    return state.data.byObject[objectId].map(note => ({ ...note }))
  }

  function summary(objectId) {
    const state = load()
    if (state.protected || !isNonEmptyString(objectId) || !Object.hasOwn(state.data.byObject, objectId)) {
      return {
        count: 0,
        latest: null,
        protected: state.protected,
        canSave: state.canSave
      }
    }
    const items = state.data.byObject[objectId]
    return {
      count: items.length,
      latest: items.length > 0 ? { ...items[0] } : null,
      protected: false,
      canSave: true
    }
  }

  function add(objectId, text) {
    if (isProtected) {
      return {
        ok: false,
        protected: true,
        reason: 'protected',
        message: NOTE_MESSAGES.protected
      }
    }

    const state = load()
    if (state.protected) {
      return {
        ok: false,
        protected: true,
        reason: state.reason,
        message: state.message
      }
    }

    if (!isNonEmptyString(objectId) || typeof text !== 'string') {
      return {
        ok: false,
        protected: false,
        reason: 'invalid-input',
        message: NOTE_MESSAGES.invalidInput
      }
    }
    const trimmed = text.trim()
    if (trimmed.length === 0 || trimmed.length > MAX_NOTE_LENGTH) {
      return {
        ok: false,
        protected: false,
        reason: 'invalid-input',
        message: NOTE_MESSAGES.invalidInput
      }
    }

    const note = {
      id: crypto.randomUUID(),
      text: trimmed,
      createdAt: new Date().toISOString()
    }
    const existing = Object.hasOwn(state.data.byObject, objectId)
      ? state.data.byObject[objectId]
      : []
    const nextList = [note, ...existing]
    const nextData = cloneNotesData(state.data)
    setOwn(nextData.byObject, objectId, nextList)

    const storage = resolveStorage(getStorage)
    if (!storage) {
      return {
        ok: false,
        protected: false,
        reason: 'storage-unavailable',
        message: NOTE_MESSAGES.writeFailed
      }
    }

    try {
      storage.setItem(OBJECT_NOTES_KEY, JSON.stringify(nextData))
      return {
        ok: true,
        protected: false,
        note: { ...note },
        notes: nextList.map(item => ({ ...item })),
        reason: null,
        message: ''
      }
    } catch {
      return {
        ok: false,
        protected: false,
        reason: 'write-failed',
        message: NOTE_MESSAGES.writeFailed
      }
    }
  }

  function remove(objectId, noteId) {
    if (isProtected) {
      return {
        ok: false,
        protected: true,
        reason: 'protected',
        message: NOTE_MESSAGES.protected
      }
    }

    const state = load()
    if (state.protected) {
      return {
        ok: false,
        protected: true,
        reason: state.reason,
        message: state.message
      }
    }

    if (!isNonEmptyString(objectId) || !isNonEmptyString(noteId)) {
      return {
        ok: false,
        protected: false,
        reason: 'invalid-input',
        message: NOTE_MESSAGES.invalidInput
      }
    }

    if (!Object.hasOwn(state.data.byObject, objectId)) {
      return {
        ok: false,
        protected: false,
        reason: 'not-found',
        message: NOTE_MESSAGES.notFound
      }
    }

    const existing = state.data.byObject[objectId]
    const nextList = existing.filter(entry => entry.id !== noteId)
    if (nextList.length === existing.length) {
      return {
        ok: false,
        protected: false,
        reason: 'not-found',
        message: NOTE_MESSAGES.notFound
      }
    }

    const nextData = cloneNotesData(state.data)
    if (nextList.length === 0) {
      delete nextData.byObject[objectId]
    } else {
      setOwn(nextData.byObject, objectId, nextList)
    }

    const storage = resolveStorage(getStorage)
    if (!storage) {
      return {
        ok: false,
        protected: false,
        reason: 'storage-unavailable',
        message: NOTE_MESSAGES.writeFailed
      }
    }

    try {
      storage.setItem(OBJECT_NOTES_KEY, JSON.stringify(nextData))
      return {
        ok: true,
        protected: false,
        removedId: noteId,
        notes: nextList.map(item => ({ ...item })),
        reason: null,
        message: ''
      }
    } catch {
      return {
        ok: false,
        protected: false,
        reason: 'write-failed',
        message: NOTE_MESSAGES.writeFailed
      }
    }
  }

  return { load, list, add, remove, summary }
}

function cellKey(x, y) {
  return `${x},${y}`
}

function cellIndex(x, y) {
  return y * MAZE_GRID_SIZE + x
}

const WALL_SET = new Set(MAZE_WALLS.map(cell => cellKey(cell.x, cell.y)))
const HAZARD_SET = new Set(MAZE_HAZARDS.map(cell => cellKey(cell.x, cell.y)))
const GOAL_IDX = cellIndex(MAZE_GOAL.x, MAZE_GOAL.y)
const START_IDX = cellIndex(MAZE_START.x, MAZE_START.y)

function isWall(x, y) {
  return WALL_SET.has(cellKey(x, y))
}

function isHazard(x, y) {
  return HAZARD_SET.has(cellKey(x, y))
}

function stepCell(x, y, action) {
  const nx = x + action.dx
  const ny = y + action.dy
  if (nx < 0 || nx >= MAZE_GRID_SIZE || ny < 0 || ny >= MAZE_GRID_SIZE || isWall(nx, ny)) {
    return { x, y }
  }
  return { x: nx, y: ny }
}

function validateParam(value, defaultValue, min, max, name) {
  const raw = value === undefined ? defaultValue : value
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max) {
    throw new Error(`Invalid experiment params: ${name}`)
  }
  return raw
}

function normalizeExperimentParams(params = {}) {
  if (!isPlainObject(params)) {
    throw new Error('Invalid experiment params: must be a plain object')
  }
  return {
    goalReward: validateParam(params.goalReward, 10, 1, 20, 'goalReward'),
    stepPenalty: validateParam(params.stepPenalty, 1, 0.1, 5, 'stepPenalty'),
    exploreRate: validateParam(params.exploreRate, 0.15, 0, 1, 'exploreRate')
  }
}

export function simulateMazeExperiment(params = {}) {
  const normalized = normalizeExperimentParams(params)
  const { goalReward, stepPenalty, exploreRate } = normalized
  const totalCells = MAZE_GRID_SIZE * MAZE_GRID_SIZE

  function actionValue(values, x, y, intendedActionIdx) {
    let expected = 0
    for (let a = 0; a < MAZE_ACTIONS.length; a++) {
      const prob = (a === intendedActionIdx ? 1 - exploreRate : 0) + exploreRate / MAZE_ACTIONS.length
      const next = stepCell(x, y, MAZE_ACTIONS[a])
      let reward = -stepPenalty
      let nextValue = 0
      if (next.x === MAZE_GOAL.x && next.y === MAZE_GOAL.y) {
        reward += goalReward
      } else {
        if (isHazard(next.x, next.y)) reward -= MAZE_HAZARD_PENALTY
        nextValue = values[cellIndex(next.x, next.y)]
      }
      expected += prob * (reward + MAZE_GAMMA * nextValue)
    }
    return expected
  }

  const values = new Float64Array(totalCells)
  const nextValues = new Float64Array(totalCells)

  for (let iter = 0; iter < MAZE_VALUE_ITERATIONS; iter++) {
    let maxDelta = 0
    for (let y = 0; y < MAZE_GRID_SIZE; y++) {
      for (let x = 0; x < MAZE_GRID_SIZE; x++) {
        const idx = cellIndex(x, y)
        if (idx === GOAL_IDX || isWall(x, y)) continue
        let best = -Infinity
        for (let a = 0; a < MAZE_ACTIONS.length; a++) {
          const q = actionValue(values, x, y, a)
          if (q > best) best = q
        }
        nextValues[idx] = best
        const delta = Math.abs(best - values[idx])
        if (delta > maxDelta) maxDelta = delta
      }
    }
    values.set(nextValues)
    if (maxDelta < MAZE_CONVERGENCE_EPS) break
  }

  const policy = new Int8Array(totalCells)
  for (let y = 0; y < MAZE_GRID_SIZE; y++) {
    for (let x = 0; x < MAZE_GRID_SIZE; x++) {
      const idx = cellIndex(x, y)
      if (idx === GOAL_IDX || isWall(x, y)) continue
      let bestAction = 0
      let bestQ = -Infinity
      for (let a = 0; a < MAZE_ACTIONS.length; a++) {
        const q = actionValue(values, x, y, a)
        if (q > bestQ) {
          bestQ = q
          bestAction = a
        }
      }
      policy[idx] = bestAction
    }
  }

  const path = [{ x: MAZE_START.x, y: MAZE_START.y }]
  let curX = MAZE_START.x
  let curY = MAZE_START.y
  let totalReward = 0
  let crossedHazard = false
  let reachedGoal = false

  for (let step = 0; step < MAZE_MAX_PATH_STEPS; step++) {
    const action = MAZE_ACTIONS[policy[cellIndex(curX, curY)]]
    const next = stepCell(curX, curY, action)
    path.push({ x: next.x, y: next.y })
    totalReward -= stepPenalty
    if (next.x === MAZE_GOAL.x && next.y === MAZE_GOAL.y) {
      totalReward += goalReward
      reachedGoal = true
      break
    }
    if (isHazard(next.x, next.y)) {
      totalReward -= MAZE_HAZARD_PENALTY
      crossedHazard = true
    }
    curX = next.x
    curY = next.y
  }

  // Exact deterministic Markov chain propagation under epsilon-greedy policy.
  let dist = new Float64Array(totalCells)
  let nextDist = new Float64Array(totalCells)
  dist[START_IDX] = 1
  let reachedProb = 0

  for (let t = 0; t < MAZE_EVAL_HORIZON; t++) {
    nextDist.fill(0)
    for (let y = 0; y < MAZE_GRID_SIZE; y++) {
      for (let x = 0; x < MAZE_GRID_SIZE; x++) {
        const idx = cellIndex(x, y)
        const p = dist[idx]
        if (p <= 0 || idx === GOAL_IDX || isWall(x, y)) continue
        const intended = policy[idx]
        for (let a = 0; a < MAZE_ACTIONS.length; a++) {
          const actionProb = (a === intended ? 1 - exploreRate : 0) + exploreRate / MAZE_ACTIONS.length
          const next = stepCell(x, y, MAZE_ACTIONS[a])
          const nextIdx = cellIndex(next.x, next.y)
          if (nextIdx === GOAL_IDX) {
            reachedProb += p * actionProb
          } else if (isHazard(next.x, next.y)) {
            nextDist[nextIdx] += p * actionProb * (1 - MAZE_HAZARD_FAIL_PROB)
          } else {
            nextDist[nextIdx] += p * actionProb
          }
        }
      }
    }
    const swap = dist
    dist = nextDist
    nextDist = swap
  }

  const successRate = roundTo(Math.min(1, Math.max(0, reachedProb)), 4)
  const strategyLabel = !reachedGoal
    ? '未抵达终点'
    : crossedHazard
      ? '激进捷径'
      : '稳健绕行'

  return {
    gridSize: MAZE_GRID_SIZE,
    start: { x: MAZE_START.x, y: MAZE_START.y },
    goal: { x: MAZE_GOAL.x, y: MAZE_GOAL.y },
    walls: MAZE_WALLS.map(cell => ({ x: cell.x, y: cell.y })),
    hazards: MAZE_HAZARDS.map(cell => ({ x: cell.x, y: cell.y })),
    params: { ...normalized },
    path,
    steps: path.length - 1,
    reachedGoal,
    totalReward: roundTo(totalReward, 2),
    successRate,
    strategyLabel
  }
}

function isValidExperimentSummary(summary) {
  if (!isPlainObject(summary)) return false
  const keys = Object.keys(summary).sort()
  if (
    keys.length !== 5
    || keys[0] !== 'reachedGoal'
    || keys[1] !== 'steps'
    || keys[2] !== 'strategyLabel'
    || keys[3] !== 'successRate'
    || keys[4] !== 'totalReward'
  ) {
    return false
  }
  return (
    typeof summary.reachedGoal === 'boolean'
    && Number.isInteger(summary.steps) && summary.steps >= 0
    && typeof summary.strategyLabel === 'string' && summary.strategyLabel.trim().length > 0
    && typeof summary.successRate === 'number' && Number.isFinite(summary.successRate)
    && summary.successRate >= 0 && summary.successRate <= 1
    && typeof summary.totalReward === 'number' && Number.isFinite(summary.totalReward)
  )
}

function isValidExperimentEntry(entry) {
  if (!isPlainObject(entry)) return false
  const keys = Object.keys(entry).sort()
  if (
    keys.length !== 5
    || keys[0] !== 'exploreRate'
    || keys[1] !== 'goalReward'
    || keys[2] !== 'lastSummary'
    || keys[3] !== 'runs'
    || keys[4] !== 'stepPenalty'
  ) {
    return false
  }
  try {
    normalizeExperimentParams({
      goalReward: entry.goalReward,
      stepPenalty: entry.stepPenalty,
      exploreRate: entry.exploreRate
    })
  } catch {
    return false
  }
  return Number.isInteger(entry.runs) && entry.runs >= 0 && isValidExperimentSummary(entry.lastSummary)
}

function parseExperimentsPayload(parsed) {
  if (!isPlainObject(parsed)) return null
  const topKeys = Object.keys(parsed).sort()
  if (topKeys.length !== 2 || topKeys[0] !== 'byObject' || topKeys[1] !== 'version') {
    return null
  }
  if (parsed.version !== STORAGE_VERSION) return null
  if (!isPlainObject(parsed.byObject)) return null

  const byObject = {}
  for (const objectId of Object.keys(parsed.byObject)) {
    if (!isNonEmptyString(objectId)) return null
    const entry = parsed.byObject[objectId]
    if (!isValidExperimentEntry(entry)) return null
    setOwn(byObject, objectId, {
      goalReward: entry.goalReward,
      stepPenalty: entry.stepPenalty,
      exploreRate: entry.exploreRate,
      runs: entry.runs,
      lastSummary: { ...entry.lastSummary }
    })
  }
  return { version: STORAGE_VERSION, byObject }
}

function cloneExperimentsData(data) {
  const byObject = {}
  for (const objectId of Object.keys(data.byObject)) {
    const entry = data.byObject[objectId]
    setOwn(byObject, objectId, {
      goalReward: entry.goalReward,
      stepPenalty: entry.stepPenalty,
      exploreRate: entry.exploreRate,
      runs: entry.runs,
      lastSummary: { ...entry.lastSummary }
    })
  }
  return { version: STORAGE_VERSION, byObject }
}

export function createExperimentStore(getStorage = () => window.localStorage) {
  let isProtected = false

  function readState() {
    const storage = resolveStorage(getStorage)
    if (!storage) {
      isProtected = true
      return {
        data: { version: STORAGE_VERSION, byObject: {} },
        canSave: false,
        protected: true,
        reason: 'storage-unavailable',
        message: EXPERIMENT_MESSAGES.storageUnavailable
      }
    }

    let raw
    try {
      raw = storage.getItem(OBJECT_EXPERIMENTS_KEY)
    } catch {
      isProtected = true
      return {
        data: { version: STORAGE_VERSION, byObject: {} },
        canSave: false,
        protected: true,
        reason: 'read-failed',
        message: EXPERIMENT_MESSAGES.readFailed
      }
    }

    if (raw === null) {
      isProtected = false
      return {
        data: { version: STORAGE_VERSION, byObject: {} },
        canSave: true,
        protected: false,
        reason: null,
        message: ''
      }
    }

    if (typeof raw !== 'string') {
      isProtected = true
      return {
        data: { version: STORAGE_VERSION, byObject: {} },
        canSave: false,
        protected: true,
        reason: 'invalid-data',
        message: EXPERIMENT_MESSAGES.invalidData
      }
    }

    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      isProtected = true
      return {
        data: { version: STORAGE_VERSION, byObject: {} },
        canSave: false,
        protected: true,
        reason: 'invalid-data',
        message: EXPERIMENT_MESSAGES.invalidData
      }
    }

    const validated = parseExperimentsPayload(parsed)
    if (!validated) {
      const versionError = isUnsupportedVersion(parsed)
      isProtected = true
      return {
        data: { version: STORAGE_VERSION, byObject: {} },
        canSave: false,
        protected: true,
        reason: versionError ? 'unsupported-version' : 'invalid-data',
        message: versionError ? EXPERIMENT_MESSAGES.unsupportedVersion : EXPERIMENT_MESSAGES.invalidData
      }
    }

    isProtected = false
    return {
      data: cloneExperimentsData(validated),
      canSave: true,
      protected: false,
      reason: null,
      message: ''
    }
  }

  function get(objectId) {
    const state = readState()
    if (state.protected) {
      return {
        ok: false,
        protected: true,
        canSave: false,
        entry: null,
        reason: state.reason,
        message: state.message
      }
    }
    if (!isNonEmptyString(objectId) || !Object.hasOwn(state.data.byObject, objectId)) {
      return {
        ok: true,
        protected: false,
        canSave: true,
        entry: null,
        reason: null,
        message: ''
      }
    }
    const entry = state.data.byObject[objectId]
    return {
      ok: true,
      protected: false,
      canSave: true,
      entry: { ...entry, lastSummary: { ...entry.lastSummary } },
      reason: null,
      message: ''
    }
  }

  function run(objectId, params = {}) {
    const result = simulateMazeExperiment(params)

    if (isProtected) {
      return {
        ok: false,
        protected: true,
        result,
        entry: null,
        reason: 'protected',
        message: EXPERIMENT_MESSAGES.protected
      }
    }

    const state = readState()
    if (state.protected) {
      return {
        ok: false,
        protected: true,
        result,
        entry: null,
        reason: state.reason,
        message: state.message
      }
    }

    if (!isNonEmptyString(objectId)) {
      return {
        ok: false,
        protected: false,
        result,
        entry: null,
        reason: 'invalid-input',
        message: EXPERIMENT_MESSAGES.invalidInput
      }
    }

    const prev = Object.hasOwn(state.data.byObject, objectId) ? state.data.byObject[objectId] : null
    const entry = {
      goalReward: result.params.goalReward,
      stepPenalty: result.params.stepPenalty,
      exploreRate: result.params.exploreRate,
      runs: (prev?.runs ?? 0) + 1,
      lastSummary: {
        steps: result.steps,
        reachedGoal: result.reachedGoal,
        totalReward: result.totalReward,
        successRate: result.successRate,
        strategyLabel: result.strategyLabel
      }
    }

    const nextData = cloneExperimentsData(state.data)
    setOwn(nextData.byObject, objectId, { ...entry, lastSummary: { ...entry.lastSummary } })

    const storage = resolveStorage(getStorage)
    if (!storage) {
      return {
        ok: false,
        protected: false,
        result,
        entry: null,
        reason: 'storage-unavailable',
        message: EXPERIMENT_MESSAGES.writeFailed
      }
    }

    try {
      storage.setItem(OBJECT_EXPERIMENTS_KEY, JSON.stringify(nextData))
      return {
        ok: true,
        protected: false,
        result,
        entry: { ...entry, lastSummary: { ...entry.lastSummary } },
        reason: null,
        message: ''
      }
    } catch {
      return {
        ok: false,
        protected: false,
        result,
        entry: null,
        reason: 'write-failed',
        message: EXPERIMENT_MESSAGES.writeFailed
      }
    }
  }

  function reset(objectId) {
    if (isProtected) {
      return {
        ok: false,
        protected: true,
        reason: 'protected',
        message: EXPERIMENT_MESSAGES.protected
      }
    }

    const state = readState()
    if (state.protected) {
      return {
        ok: false,
        protected: true,
        reason: state.reason,
        message: state.message
      }
    }

    if (!isNonEmptyString(objectId)) {
      return {
        ok: false,
        protected: false,
        reason: 'invalid-input',
        message: EXPERIMENT_MESSAGES.invalidInput
      }
    }

    if (!Object.hasOwn(state.data.byObject, objectId)) {
      return {
        ok: true,
        protected: false,
        removed: false,
        reason: null,
        message: ''
      }
    }

    const nextData = cloneExperimentsData(state.data)
    delete nextData.byObject[objectId]

    const storage = resolveStorage(getStorage)
    if (!storage) {
      return {
        ok: false,
        protected: false,
        reason: 'storage-unavailable',
        message: EXPERIMENT_MESSAGES.writeFailed
      }
    }

    try {
      storage.setItem(OBJECT_EXPERIMENTS_KEY, JSON.stringify(nextData))
      return {
        ok: true,
        protected: false,
        removed: true,
        reason: null,
        message: ''
      }
    } catch {
      return {
        ok: false,
        protected: false,
        reason: 'write-failed',
        message: EXPERIMENT_MESSAGES.writeFailed
      }
    }
  }

  return { get, run, reset }
}
