const RUNTIME_META_SELECTOR = 'meta[name="self-os-runtime"][content="spark-v1"]'
const DEFAULT_API_PATH = '/api/spark'
const DEFAULT_TASKS_API_PATH = '/api/tasks'
const DEFAULT_AGENT_ID = 'agent-spark'
const DEFAULT_EXECUTOR_LABEL = '迷宫批量实验'
const DEFAULT_RUNNING_INTERVAL = 1000
const DEFAULT_IDLE_INTERVAL = 2500

const VALID_STATUSES = new Set([
  'idle',
  'running',
  'paused',
  'completed',
  'cancelled',
  'failed'
])

const TRANSITION_ACTIONS = {
  idle: ['start'],
  running: ['pause', 'cancel'],
  paused: ['resume', 'cancel'],
  completed: ['start'],
  cancelled: ['start'],
  failed: ['start']
}

const ACTION_LABELS = {
  start: '开始实验',
  pause: '暂停',
  resume: '继续',
  cancel: '取消'
}

const STATUS_LABELS = {
  idle: '待机',
  running: '运行中',
  paused: '已暂停',
  completed: '已完成',
  cancelled: '已取消',
  failed: '失败'
}

const STRATEGY_ORDER = ['稳健绕行', '激进捷径', '未抵达终点']

export function isRuntimeEnabled({
  doc = typeof document !== 'undefined' ? document : null,
  preview = false,
  search = doc?.defaultView?.location?.search ?? (typeof location !== 'undefined' ? location.search : '')
} = {}) {
  if (preview || !doc || typeof doc.querySelector !== 'function') return false
  if (typeof search === 'string' && new URLSearchParams(search).get('preview') === '1') return false
  return Boolean(doc.querySelector(RUNTIME_META_SELECTOR))
}

function isValidSnapshot(data, expectedAgentId = DEFAULT_AGENT_ID) {
  return Boolean(
    data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    data.agentId === expectedAgentId &&
    (data.runId === null || typeof data.runId === 'string') &&
    Number.isSafeInteger(data.revision) && data.revision >= 0 &&
    Number.isSafeInteger(data.controlVersion) && data.controlVersion >= 0 &&
    VALID_STATUSES.has(data.status) &&
    Number.isInteger(data.completed) && data.completed >= 0 &&
    Number.isInteger(data.total) && data.total > 0 &&
    data.completed <= data.total &&
    typeof data.storageBlocked === 'boolean'
  )
}

export function getAvailableActions(snapshot, online) {
  if (!online || !snapshot || snapshot.storageBlocked) return []
  return [...(TRANSITION_ACTIONS[snapshot.status] ?? [])]
}

export function formatExploreRate(rate) {
  if (!Number.isFinite(rate)) return '-'
  return Math.round(rate * 100) + '%'
}

export function formatPercent(rate) {
  if (!Number.isFinite(rate)) return '-'
  return (rate * 100).toFixed(1) + '%'
}

function formatCount(n) {
  if (!Number.isFinite(n)) return '-'
  return Number(n).toLocaleString('en-US')
}

export function buildResultViewModel(result, total = 1050) {
  if (!result || typeof result !== 'object') return null
  const denom = Number.isFinite(total) && total > 0 ? total : 1050
  const rawStrategies = result.strategies ?? {}
  const strategies = STRATEGY_ORDER.map(label => {
    const count = Number.isFinite(rawStrategies[label]) ? rawStrategies[label] : 0
    return {
      label,
      count,
      percentText: formatPercent(count / denom)
    }
  })

  const rawRates = Array.isArray(result.byExploreRate) ? result.byExploreRate : []
  const rates = rawRates.map(item => {
    const exploreRate = Number(item?.exploreRate)
    const successRate = Number(item?.successRate)
    const pct = Number.isFinite(successRate) ? Math.max(0, Math.min(100, successRate * 100)) : 0
    return {
      exploreRate,
      exploreText: formatExploreRate(exploreRate),
      successRate,
      successText: formatPercent(successRate),
      barWidth: (Number.isInteger(pct) ? String(pct) : pct.toFixed(1)) + '%'
    }
  })

  const ex = result.example
  const example = ex && ex.params ? {
    goalReward: ex.params.goalReward,
    stepPenalty: ex.params.stepPenalty,
    exploreRate: ex.params.exploreRate,
    exploreText: formatExploreRate(ex.params.exploreRate),
    strategyLabel: String(ex.strategyLabel ?? '-'),
    reachedGoal: Boolean(ex.reachedGoal),
    reachedText: ex.reachedGoal ? '是' : '否',
    successRate: Number(ex.successRate),
    successText: formatPercent(Number(ex.successRate))
  } : null

  return { strategies, rates, example }
}

export function formatSparkSummary(state) {
  if (!state?.enabled) {
    return {
      statusLabel: '未启用',
      progressText: '',
      progressPct: 0,
      badgeText: '',
      badgeTone: 'idle',
      noteText: ''
    }
  }
  const snap = state.snapshot
  if (!state.online) {
    return {
      statusLabel: '服务离线',
      progressText: snap ? `${formatCount(snap.completed)} / ${formatCount(snap.total)}` : '等待连接',
      progressPct: snap ? Math.round((snap.completed / snap.total) * 100) : 0,
      badgeText: '服务离线',
      badgeTone: 'offline',
      noteText: state.error || '无法连接本地任务服务，正在尝试重连…'
    }
  }
  if (!snap) {
    return {
      statusLabel: state.loading ? '连接中…' : '等待状态',
      progressText: '- / 1,050',
      progressPct: 0,
      badgeText: '连接中',
      badgeTone: 'idle',
      noteText: state.error || ''
    }
  }
  const progressText = `${formatCount(snap.completed)} / ${formatCount(snap.total)}`
  const progressPct = Math.round((snap.completed / snap.total) * 100)
  if (snap.storageBlocked) {
    return {
      statusLabel: '存储保护',
      progressText,
      progressPct,
      badgeText: '存储保护',
      badgeTone: 'failed',
      noteText: snap.error || '检查点读写保护，已禁止重试，请检查后重启服务。'
    }
  }
  const statusLabel = STATUS_LABELS[snap.status] ?? snap.status
  let badgeText = `实验${statusLabel}`
  if (snap.status === 'running') badgeText = `实验 ${formatCount(snap.completed)}/${formatCount(snap.total)}`
  else if (snap.status === 'idle') badgeText = '实验待机'
  let noteText = ''
  if (snap.status === 'cancelled') noteText = '已取消，未交付部分结果。'
  else if (snap.status === 'completed') noteText = '已完成一轮对比，可重新开始以替换上轮结果。'
  else if (snap.status === 'failed' && snap.error) noteText = snap.error
  return {
    statusLabel,
    progressText,
    progressPct,
    badgeText,
    badgeTone: snap.status,
    noteText
  }
}

export function createSparkController({
  enabled = false,
  agentId = DEFAULT_AGENT_ID,
  executorId = null,
  fetch: fetchImpl = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null,
  setTimeout: setTimeoutImpl = globalThis.setTimeout?.bind(globalThis),
  clearTimeout: clearTimeoutImpl = globalThis.clearTimeout?.bind(globalThis),
  onChange = () => {},
  apiPath = executorId ? DEFAULT_TASKS_API_PATH : DEFAULT_API_PATH,
  runningInterval = DEFAULT_RUNNING_INTERVAL,
  idleInterval = DEFAULT_IDLE_INTERVAL
} = {}) {
  const getUrl = executorId
    ? `${apiPath}?agentId=${encodeURIComponent(agentId)}&executorId=${encodeURIComponent(executorId)}`
    : apiPath
  let disposed = false
  let timer = null
  let requestSeq = 0
  let acceptedSeq = 0
  let minSeq = 0
  let inFlightControl = false
  let loading = false
  let online = true
  let forbidden = false
  let pendingAction = null
  let snapshot = null
  let error = null
  let notice = null

  function getState() {
    const actions = (!enabled || inFlightControl || forbidden) ? [] : getAvailableActions(snapshot, online)
    return {
      enabled: Boolean(enabled),
      agentId,
      executorId,
      online,
      forbidden,
      loading,
      busy: inFlightControl,
      pendingAction,
      snapshot,
      error,
      notice,
      actions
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
    if (disposed || !enabled || forbidden || !setTimeoutImpl) return
    const delay = (online && snapshot?.status === 'running') ? runningInterval : idleInterval
    timer = setTimeoutImpl(() => {
      timer = null
      refresh()
    }, delay)
  }

  async function readJsonSafe(res) {
    try {
      return await res.json()
    } catch {
      return null
    }
  }

  async function refresh({ keepNotice = false } = {}) {
    if (disposed || !enabled || !fetchImpl || inFlightControl || forbidden) return false
    clearTimer()
    const seq = ++requestSeq
    if (!snapshot) loading = true
    try {
      const res = await fetchImpl(getUrl, { cache: 'no-store' })
      if (disposed) return false
      if (seq < acceptedSeq || seq < minSeq) return false
      const data = await readJsonSafe(res)
      if (disposed) return false
      if (seq < acceptedSeq || seq < minSeq) return false
      if (res.ok && isValidSnapshot(data, agentId)) {
        acceptedSeq = seq
        online = true
        forbidden = false
        loading = false
        snapshot = data
        if (data.storageBlocked) {
          error = data.error || '检查点读写失败，已停止并保护原文件。'
          notice = '已禁止自动或手动重试，请检查存储或损坏检查点后重启服务。'
        } else {
          error = null
          if (!keepNotice) notice = null
        }
        emit()
        schedule()
        return true
      }
      if (res.status === 403) {
        acceptedSeq = seq
        loading = false
        online = true
        forbidden = true
        error = data?.error || '该成员尚未获得此任务执行能力。'
        notice = error
        clearTimer()
        emit()
        return false
      }
      if (res.status === 500 && isValidSnapshot(data, agentId)) {
        acceptedSeq = seq
        online = true
        loading = false
        snapshot = data
        error = data.error || '本地服务错误。'
        notice = data.storageBlocked ? '已禁止自动或手动重试，请检查存储或损坏检查点后重启服务。' : null
        emit()
        schedule()
        return false
      }
      loading = false
      online = false
      error = data?.error || `任务状态读取失败（${res.status}），正在尝试重连…`
      emit()
      schedule()
      return false
    } catch {
      if (disposed) return false
      if (seq < acceptedSeq || seq < minSeq) return false
      loading = false
      online = false
      error = '无法连接本地任务服务，正在尝试重连…'
      emit()
      schedule()
      return false
    } finally {
    }
  }

  async function send(action) {
    if (disposed || !enabled || !fetchImpl || inFlightControl || forbidden) return false
    const allowed = getAvailableActions(snapshot, online)
    if (!allowed.includes(action)) return false

    clearTimer()
    const seq = ++requestSeq
    minSeq = seq
    inFlightControl = true
    pendingAction = action
    notice = null
    error = null
    emit()

    const payload = executorId
      ? {
        action,
        agentId,
        executorId,
        runId: snapshot.runId,
        controlVersion: snapshot.controlVersion
      }
      : {
        action,
        runId: snapshot.runId,
        controlVersion: snapshot.controlVersion
      }

    let shouldRefreshAfterConflict = false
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

      if (res.ok && isValidSnapshot(data, agentId)) {
        acceptedSeq = seq
        online = true
        forbidden = false
        snapshot = data
        if (data.storageBlocked) {
          error = data.error || '检查点读写失败，已停止并保护原文件。'
          notice = '已禁止自动或手动重试，请检查存储或损坏检查点后重启服务。'
        } else {
          error = null
          notice = null
        }
        return true
      }

      if (res.status === 403) {
        acceptedSeq = seq
        online = true
        forbidden = true
        error = data?.error || '该成员尚未获得此任务执行能力。'
        notice = error
        clearTimer()
        return false
      }

      if (res.status === 409) {
        acceptedSeq = seq
        online = true
        notice = data?.error || '当前状态不允许此操作，请刷新任务状态。'
        shouldRefreshAfterConflict = true
        return false
      }

      if (res.status === 500 && isValidSnapshot(data, agentId)) {
        acceptedSeq = seq
        online = true
        snapshot = data
        error = data.error || '本地服务错误。'
        notice = data.storageBlocked ? '已禁止自动或手动重试，请检查存储或损坏检查点后重启服务。' : null
        return false
      }

      if (res.status >= 500) {
        online = true
        error = data?.error || '本地服务错误。'
        return false
      }

      error = data?.error || `操作失败（${res.status}）。`
      return false
    } catch {
      if (disposed) return false
      online = false
      error = '无法连接本地任务服务，操作未确认；正在尝试重连…'
      return false
    } finally {
      inFlightControl = false
      pendingAction = null
      if (!disposed) {
        emit()
        if (shouldRefreshAfterConflict) {
          refresh({ keepNotice: true })
        } else {
          schedule()
        }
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
    inFlightControl = false
  }

  return { start, refresh, send, getState, dispose }
}

function el(doc, tag, className, text) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function createPanelNodes(doc, onAction, executorLabel = DEFAULT_EXECUTOR_LABEL) {
  const root = el(doc, 'section', 'spark-panel')
  root.setAttribute('aria-label', executorLabel)

  const head = el(doc, 'div', 'spark-head')
  const title = el(doc, 'strong', 'spark-title', executorLabel)
  const pill = el(doc, 'span', 'spark-pill', '连接中…')
  pill.setAttribute('role', 'status')
  head.append(title, pill)

  const progressRow = el(doc, 'div', 'spark-progress-row')
  const progressText = el(doc, 'span', 'spark-progress-text', '- / 1,050')
  const progressPct = el(doc, 'span', 'spark-progress-pct', '0%')
  progressRow.append(progressText, progressPct)

  const track = el(doc, 'div', 'spark-bar-track')
  track.setAttribute('role', 'progressbar')
  track.setAttribute('aria-valuemin', '0')
  track.setAttribute('aria-valuemax', '1050')
  track.setAttribute('aria-valuenow', '0')
  const fill = el(doc, 'div', 'spark-bar-fill')
  track.append(fill)

  const note = el(doc, 'p', 'spark-note')
  note.hidden = true

  const noticeBox = el(doc, 'p', 'spark-notice')
  noticeBox.setAttribute('role', 'alert')
  noticeBox.hidden = true

  const actionsWrap = el(doc, 'div', 'spark-actions')
  const buttons = {}
  for (const action of ['start', 'pause', 'resume', 'cancel']) {
    const btn = el(doc, 'button', action === 'cancel' ? 'cta ghost' : 'cta', ACTION_LABELS[action])
    btn.type = 'button'
    btn.dataset.sparkAction = action
    btn.addEventListener('click', () => onAction(action))
    buttons[action] = btn
    actionsWrap.append(btn)
  }

  const resultBox = el(doc, 'div', 'spark-result')
  resultBox.hidden = true

  root.append(head, progressRow, track, note, noticeBox, actionsWrap, resultBox)
  return { root, pill, progressText, progressPct, track, fill, note, noticeBox, buttons, resultBox }
}

function renderResultBox(doc, container, result, total) {
  const vm = buildResultViewModel(result, total)
  container.replaceChildren()
  if (!vm) {
    container.hidden = true
    return
  }
  container.hidden = false

  const stratHeading = el(doc, 'small', 'spark-subhead', `策略分布（${formatCount(total)} 组）`)
  const stratGrid = el(doc, 'div', 'spark-strategies')
  for (const s of vm.strategies) {
    const card = el(doc, 'div', 'spark-stat-card')
    card.append(
      el(doc, 'small', '', s.label),
      el(doc, 'strong', '', String(s.count)),
      el(doc, 'span', 'spark-stat-pct', s.percentText)
    )
    stratGrid.append(card)
  }
  container.append(stratHeading, stratGrid)

  if (vm.example) {
    const exBox = el(doc, 'div', 'spark-example')
    exBox.append(el(doc, 'small', 'spark-subhead', '可复现参数示例'))
    const line1 = el(doc, 'div', 'spark-ex-row',
      `终点奖励 ${vm.example.goalReward} · 步长惩罚 ${vm.example.stepPenalty} · 探索率 ${vm.example.exploreText}`)
    const line2 = el(doc, 'div', 'spark-ex-row',
      `策略：${vm.example.strategyLabel} · 成功率：${vm.example.successText} · 路径抵达：${vm.example.reachedText}`)
    exBox.append(line1, line2)
    container.append(exBox)
  }

  const rateHeading = el(doc, 'small', 'spark-subhead', '探索率与平均成功率（21 档）')
  const rateList = el(doc, 'div', 'spark-rates')
  rateList.setAttribute('role', 'list')
  for (const r of vm.rates) {
    const row = el(doc, 'div', 'spark-rate-row')
    row.setAttribute('role', 'listitem')
    const label = el(doc, 'span', 'spark-rate-label', r.exploreText)
    const barTrack = el(doc, 'span', 'spark-rate-track')
    const barFill = el(doc, 'span', 'spark-rate-fill')
    barFill.style.width = r.barWidth
    barTrack.append(barFill)
    const val = el(doc, 'span', 'spark-rate-val', r.successText)
    row.append(label, barTrack, val)
    rateList.append(row)
  }
  container.append(rateHeading, rateList)
}

export function createSparkView({
  enabled = false,
  agentId = DEFAULT_AGENT_ID,
  executorId = null,
  executorLabel = DEFAULT_EXECUTOR_LABEL,
  createBadge = true,
  stationId = '',
  doc = typeof document !== 'undefined' ? document : null,
  labelsContainer = null,
  onSelectSpark = () => {},
  onChange = () => {},
  fetch: fetchImpl,
  setTimeout: setTimeoutImpl,
  clearTimeout: clearTimeoutImpl,
  apiPath = executorId ? DEFAULT_TASKS_API_PATH : DEFAULT_API_PATH
} = {}) {
  let mountContainer = null
  let panelNodes = null
  let lastResultKey = null
  let badge = null

  const controller = createSparkController({
    enabled,
    agentId,
    executorId,
    fetch: fetchImpl,
    setTimeout: setTimeoutImpl,
    clearTimeout: clearTimeoutImpl,
    apiPath,
    onChange: state => {
      render()
      onChange(state)
    }
  })

  if (enabled && createBadge && doc && labelsContainer) {
    badge = doc.createElement('button')
    badge.type = 'button'
    badge.className = 'badge spark-badge'
    badge.dataset.agentId = agentId
    if (stationId) badge.dataset.stationId = stationId
    badge.dataset.sparkBadge = 'true'
    badge.hidden = true
    badge.addEventListener('click', () => onSelectSpark())
    labelsContainer.append(badge)
  }

  function render() {
    if (!enabled) return
    const state = controller.getState()
    const summary = formatSparkSummary(state)

    if (badge) {
      badge.dataset.status = summary.badgeTone
      badge.textContent = summary.badgeText
      badge.setAttribute('aria-label', `${executorLabel}：${summary.badgeText}`)
    }

    if (!mountContainer || !panelNodes) return
    const snap = state.snapshot
    panelNodes.pill.textContent = summary.statusLabel
    panelNodes.pill.dataset.status = summary.badgeTone
    panelNodes.progressText.textContent = summary.progressText
    panelNodes.progressPct.textContent = `${summary.progressPct}%`
    panelNodes.track.setAttribute('aria-valuenow', String(snap?.completed ?? 0))
    panelNodes.track.setAttribute('aria-valuemax', String(snap?.total ?? 1050))
    panelNodes.fill.style.width = `${summary.progressPct}%`
    panelNodes.fill.dataset.status = summary.badgeTone

    const noteText = summary.noteText
    panelNodes.note.hidden = !noteText
    panelNodes.note.textContent = noteText
    panelNodes.note.dataset.blocked = snap?.storageBlocked ? 'true' : 'false'

    const noticeText = state.notice || (!snap?.storageBlocked && state.online ? state.error : '') || ''
    panelNodes.noticeBox.hidden = !noticeText
    panelNodes.noticeBox.textContent = noticeText

    const showSet = new Set(getAvailableActions(snap, true))
    const enabledSet = new Set(state.actions)
    for (const [action, btn] of Object.entries(panelNodes.buttons)) {
      const label = action === 'start' && snap && snap.status !== 'idle' ? '重新开始' : ACTION_LABELS[action]
      if (btn.textContent !== label) btn.textContent = label
      const shouldShow = showSet.has(action)
      btn.hidden = !shouldShow
      btn.disabled = !shouldShow || !enabledSet.has(action) || state.busy
      btn.setAttribute('aria-busy', state.pendingAction === action ? 'true' : 'false')
    }

    const resultKey = snap?.status === 'completed' && snap?.result
      ? `${snap.runId}:${snap.revision}`
      : null
    if (resultKey !== lastResultKey) {
      lastResultKey = resultKey
      if (resultKey) {
        renderResultBox(doc, panelNodes.resultBox, snap.result, snap.total)
      } else {
        panelNodes.resultBox.hidden = true
        panelNodes.resultBox.replaceChildren()
      }
    }
  }

  function mount(container) {
    if (!enabled || !doc || !container) return
    if (mountContainer === container && panelNodes && container.contains(panelNodes.root)) {
      render()
      return
    }
    mountContainer = container
    if (!panelNodes) {
      panelNodes = createPanelNodes(doc, action => controller.send(action), executorLabel)
    }
    container.replaceChildren(panelNodes.root)
    render()
  }

  function unmount() {
    mountContainer = null
  }

  function getBadge() {
    return badge
  }

  function updateBadgePosition({ x, y, visible }) {
    if (!badge) return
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
    badge?.remove()
    badge = null
    mountContainer = null
    panelNodes = null
  }

  return {
    enabled: Boolean(enabled),
    start,
    refresh: () => controller.refresh(),
    send: action => controller.send(action),
    getState: () => controller.getState(),
    mount,
    unmount,
    getBadge,
    updateBadgePosition,
    dispose
  }
}
