import {
  CAPABILITY_CATALOG,
  EXTENDED_CAPABILITY_CATALOG,
  SEED_CAPABILITIES,
  parseTaskCapability
} from './capability-registry.js'
import { createSparkView, formatSparkSummary } from './spark-view.js'
import { createMemoryView, getActiveConflictCount } from './memory-view.js'

const DEFAULT_RUNTIME_API_PATH = '/api/runtime'
const DEFAULT_TASKS_API_PATH = '/api/tasks'
const DEFAULT_MEMORY_API_PATH = '/api/memory'
const DEFAULT_POLL_INTERVAL = 4000

const COLOR_RED = 0xc4442b
const COLOR_ORANGE = 0xf36324
const COLOR_AMBER = 0xd99a1e
const COLOR_GREEN = 0x32a87b
const COLOR_GRAY = 0x9a958d

const CATALOG_MAP = new Map(EXTENDED_CAPABILITY_CATALOG.map(item => [item.id, item]))

function el(doc, tag, className, text) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function isValidRuntimeSnapshot(data) {
  return Boolean(
    data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    Number.isSafeInteger(data.revision) && data.revision >= 0 &&
    typeof data.storageBlocked === 'boolean' &&
    Array.isArray(data.agents)
  )
}

function buildSeedAgents(index) {
  const result = []
  if (!index?.agents) return result
  for (const agent of index.agents.values()) {
    result.push({
      id: agent.id,
      name: agent.name,
      role: agent.role,
      desc: agent.desc,
      stationId: agent.stationId ?? '',
      origin: 'seed',
      parentAgentId: null,
      capabilities: [...(SEED_CAPABILITIES[agent.id] ?? [])],
      status: 'active'
    })
  }
  return result
}

function taskKey(agentId, executorId) {
  return `${agentId}:${executorId}`
}

export function createCapabilityHost({
  enabled = false,
  preset = 'classic',
  index = null,
  doc = typeof document !== 'undefined' ? document : null,
  labelsContainer = null,
  getStorage = () => (typeof window !== 'undefined' ? window.localStorage : null),
  onSelectAgent = () => {},
  onChange = () => {},
  onAgentsSync = null,
  universalHost = null,
  fetch: fetchImpl = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null,
  setTimeout: setTimeoutImpl = globalThis.setTimeout?.bind(globalThis),
  clearTimeout: clearTimeoutImpl = globalThis.clearTimeout?.bind(globalThis),
  runtimeApiPath = DEFAULT_RUNTIME_API_PATH,
  tasksApiPath = DEFAULT_TASKS_API_PATH,
  memoryApiPath = DEFAULT_MEMORY_API_PATH,
  pollInterval = DEFAULT_POLL_INTERVAL
} = {}) {
  let disposed = false
  let timer = null
  let requestSeq = 0
  let acceptedSeq = 0
  let minSeq = 0
  let online = true
  let storageBlocked = false
  let runtimeError = null
  let actionError = null
  let busyWriting = false
  let activeCatalog = CAPABILITY_CATALOG.map(item => ({ ...item }))

  const agentsById = new Map()
  const executorLabels = new Map(
    CAPABILITY_CATALOG
      .filter(c => c.kind === 'task.runner' && c.executorId)
      .map(c => [c.executorId, c.label])
  )
  const taskViews = new Map()
  let memoryView = null
  const badges = new Map()

  let inspectorContainer = null
  let inspectorAgentId = null
  let inspectorNodes = null

  function seedFromIndex() {
    for (const agent of buildSeedAgents(index)) {
      agentsById.set(agent.id, agent)
    }
  }

  function clearTimer() {
    if (timer !== null && clearTimeoutImpl) {
      clearTimeoutImpl(timer)
      timer = null
    }
  }

  function schedule() {
    clearTimer()
    if (disposed || !enabled || !setTimeoutImpl) return
    timer = setTimeoutImpl(() => {
      timer = null
      refreshRuntime()
    }, pollInterval)
  }

  async function readJsonSafe(res) {
    try {
      return await res.json()
    } catch {
      return null
    }
  }

  function getActiveAgent(agentId) {
    const rec = agentsById.get(agentId)
    if (!rec || rec.status === 'retired') return null
    return rec
  }

  function getAgentByStation(stationId) {
    if (!stationId) return null
    for (const rec of agentsById.values()) {
      if (rec.status !== 'retired' && rec.stationId === stationId) return rec
    }
    return null
  }

  function ensureTaskView(agentId, executorId) {
    const key = taskKey(agentId, executorId)
    let view = taskViews.get(key)
    if (view) return view
    view = createSparkView({
      enabled: true,
      agentId,
      executorId,
      executorLabel: executorLabels.get(executorId) || executorId,
      createBadge: false,
      doc,
      apiPath: tasksApiPath,
      fetch: fetchImpl,
      setTimeout: setTimeoutImpl,
      clearTimeout: clearTimeoutImpl,
      onChange: () => {
        if (disposed) return
        renderAllBadges()
        onChange()
      }
    })
    taskViews.set(key, view)
    view.start()
    return view
  }

  function disposeTaskView(key) {
    const view = taskViews.get(key)
    if (!view) return
    view.unmount()
    view.dispose()
    taskViews.delete(key)
  }

  function ensureMemoryView() {
    if (memoryView) return memoryView
    memoryView = createMemoryView({
      enabled: true,
      createBadges: false,
      doc,
      getStorage,
      apiPath: memoryApiPath,
      fetch: fetchImpl,
      setTimeout: setTimeoutImpl,
      clearTimeout: clearTimeoutImpl,
      onChange: () => {
        if (disposed) return
        renderAllBadges()
        onChange()
      }
    })
    memoryView.start()
    return memoryView
  }

  function disposeMemoryView() {
    if (!memoryView) return
    memoryView.unmount()
    memoryView.dispose()
    memoryView = null
  }

  function syncCapabilityViews() {
    if (!enabled) return
    const desiredTasks = new Set()
    let needsMemory = false

    for (const agent of agentsById.values()) {
      if (agent.status === 'retired') continue
      for (const cap of agent.capabilities) {
        if (cap === 'memory.intake' || cap === 'memory.curate') {
          needsMemory = true
          continue
        }
        const parsed = parseTaskCapability(cap)
        if (parsed) {
          const key = taskKey(agent.id, parsed.executorId)
          desiredTasks.add(key)
          ensureTaskView(agent.id, parsed.executorId)
        }
      }
    }

    for (const key of [...taskViews.keys()]) {
      if (!desiredTasks.has(key)) disposeTaskView(key)
    }

    if (needsMemory) ensureMemoryView()
    else disposeMemoryView()

    syncBadges()
  }

  function computeAgentVisual(agent) {
    if (!enabled || !agent || agent.status === 'retired' || !agent.capabilities.length) {
      return {
        active: false,
        color: COLOR_GRAY,
        pulse: false,
        tone: 'idle',
        label: ''
      }
    }

    const caps = agent.capabilities
    const taskCaps = []
    let hasIntake = false
    let hasCurate = false
    for (const cap of caps) {
      if (cap === 'memory.intake') hasIntake = true
      else if (cap === 'memory.curate') hasCurate = true
      else {
        const parsed = parseTaskCapability(cap)
        if (parsed) taskCaps.push(parsed.executorId)
      }
    }

    const memState = (hasIntake || hasCurate) && memoryView ? memoryView.getState() : null
    const memSnap = memState?.snapshot ?? null
    const eventCount = Number.isInteger(memSnap?.stats?.eventCount)
      ? memSnap.stats.eventCount
      : (memSnap?.events?.length ?? 0)
    const conflicts = hasCurate ? getActiveConflictCount(memSnap) : 0

    let hasError = !online || storageBlocked
    let hasOffline = !online
    let hasRunning = false
    let runningSummary = null
    let hasPaused = false
    let hasCompleted = false
    let hasCancelled = false

    if (memState && (!memState.online || memSnap?.storageBlocked)) {
      hasError = true
      if (!memState.online) hasOffline = true
    }

    for (const execId of taskCaps) {
      const view = taskViews.get(taskKey(agent.id, execId))
      const st = view?.getState()
      if (!st) continue
      const snap = st.snapshot
      if (!st.online || snap?.storageBlocked || snap?.status === 'failed') {
        hasError = true
        if (!st.online) hasOffline = true
      } else if (snap?.status === 'running') {
        hasRunning = true
        if (!runningSummary) runningSummary = formatSparkSummary(st)
      } else if (snap?.status === 'paused') {
        hasPaused = true
      } else if (snap?.status === 'completed') {
        hasCompleted = true
      } else if (snap?.status === 'cancelled') {
        hasCancelled = true
      }
    }

    if (hasError) {
      return {
        active: true,
        color: COLOR_RED,
        pulse: false,
        tone: hasOffline ? 'offline' : 'failed',
        label: hasOffline ? '离线' : '异常'
      }
    }
    if (hasRunning) {
      return {
        active: true,
        color: COLOR_ORANGE,
        pulse: true,
        tone: 'running',
        label: runningSummary?.badgeText || '实验运行中'
      }
    }
    if (conflicts > 0) {
      return {
        active: true,
        color: COLOR_AMBER,
        pulse: true,
        tone: 'conflict',
        label: `记忆 · ${conflicts}冲突`
      }
    }
    if (hasPaused) {
      return {
        active: true,
        color: COLOR_AMBER,
        pulse: false,
        tone: 'paused',
        label: '实验已暂停'
      }
    }
    if (hasCompleted) {
      return {
        active: true,
        color: COLOR_GREEN,
        pulse: false,
        tone: 'completed',
        label: '实验已完成'
      }
    }
    if ((hasIntake || hasCurate) && eventCount > 0) {
      const prefix = hasCurate ? '记忆' : '感知'
      return {
        active: true,
        color: COLOR_GREEN,
        pulse: false,
        tone: 'active',
        label: `${prefix} · ${eventCount}`
      }
    }
    if (hasCancelled) {
      return {
        active: true,
        color: COLOR_GRAY,
        pulse: false,
        tone: 'cancelled',
        label: '实验已取消'
      }
    }

    const firstMeta = CATALOG_MAP.get(caps[0])
    return {
      active: true,
      color: COLOR_GRAY,
      pulse: false,
      tone: 'idle',
      label: firstMeta ? `${firstMeta.shortLabel}待机` : '待机'
    }
  }

  function formatBadgeText(agent, visual, compact = false) {
    const caps = agent.capabilities
    const extra = caps.length > 1 ? ` +${caps.length - 1}` : ''
    if (compact) {
      if (visual.tone === 'offline') return '离线'
      if (visual.tone === 'failed') return '保护'
      if (visual.tone === 'running') {
        const firstTask = caps.map(parseTaskCapability).find(Boolean)
        const snap = firstTask ? taskViews.get(taskKey(agent.id, firstTask.executorId))?.getState()?.snapshot : null
        return snap ? `实验 ${snap.completed}/${snap.total}` : '运行中'
      }
      if (visual.tone === 'conflict') return '记忆!'
      const firstMeta = CATALOG_MAP.get(caps[0])
      return firstMeta ? firstMeta.shortLabel : '待机'
    }
    return visual.label + extra
  }

  function syncBadges() {
    if (!enabled || !doc || !labelsContainer) return
    const activeIds = new Set()
    for (const agent of agentsById.values()) {
      if (agent.status === 'retired' || !agent.capabilities.length) continue
      activeIds.add(agent.id)
      let badge = badges.get(agent.id)
      if (!badge) {
        badge = el(doc, 'button', 'badge capability-badge')
        badge.type = 'button'
        badge.dataset.capabilityBadge = agent.id
        badge.dataset.agentId = agent.id
        if (agent.stationId) badge.dataset.stationId = agent.stationId
        badge.hidden = true
        badge.addEventListener('click', () => onSelectAgent(agent.id))
        labelsContainer.append(badge)
        badges.set(agent.id, badge)
      } else if (agent.stationId) {
        badge.dataset.stationId = agent.stationId
      }
    }
    for (const [id, badge] of [...badges.entries()]) {
      if (!activeIds.has(id)) {
        badge.remove()
        badges.delete(id)
      }
    }
    renderAllBadges()
  }

  function renderAllBadges() {
    for (const [agentId, badge] of badges.entries()) {
      const agent = getActiveAgent(agentId)
      if (!agent || !agent.capabilities.length) {
        badge.hidden = true
        continue
      }
      const visual = computeAgentVisual(agent)
      const compact = badge.dataset.compact === 'true'
      const text = formatBadgeText(agent, visual, compact)
      badge.dataset.status = visual.tone
      badge.textContent = text
      badge.setAttribute('aria-label', `${agent.name} · ${text}`)
    }
  }

  function getBadgeEntries() {
    if (!enabled) return []
    const list = []
    for (const [agentId, element] of badges.entries()) {
      const agent = getActiveAgent(agentId)
      if (!agent || !agent.capabilities.length) continue
      list.push({ agentId, stationId: agent.stationId || '', element })
    }
    return list
  }

  function updateBadgePosition(agentId, { x, y, visible, compact = false }) {
    const badge = badges.get(agentId)
    if (!badge) return
    const agent = getActiveAgent(agentId)
    const nextCompact = compact ? 'true' : 'false'
    if (badge.dataset.compact !== nextCompact) {
      badge.dataset.compact = nextCompact
      if (agent && agent.capabilities.length) {
        const visual = computeAgentVisual(agent)
        const text = formatBadgeText(agent, visual, compact)
        badge.dataset.status = visual.tone
        badge.textContent = text
        badge.setAttribute('aria-label', `${agent.name} · ${text}`)
      }
    }
    badge.hidden = !visible
    if (visible) {
      badge.style.transform = `translate3d(${Math.round(x)}px,${Math.round(y)}px,0) translate(-50%,-100%)`
    }
  }

  function getStationVisual(stationId) {
    if (!enabled) return { active: false, color: COLOR_GRAY, pulse: false }
    const agent = getAgentByStation(stationId)
    if (!agent || !agent.capabilities.length) {
      return { active: false, color: COLOR_GRAY, pulse: false }
    }
    const visual = computeAgentVisual(agent)
    return { active: visual.active, color: visual.color, pulse: visual.pulse }
  }

  function isAgentWorking(agentId) {
    if (!enabled) return null
    const agent = getActiveAgent(agentId)
    if (!agent) return null
    const taskCaps = agent.capabilities.map(parseTaskCapability).filter(Boolean)
    if (!taskCaps.length) return null
    if (!online || storageBlocked) return false
    for (const { executorId } of taskCaps) {
      const st = taskViews.get(taskKey(agentId, executorId))?.getState()
      if (st?.online && !st?.snapshot?.storageBlocked && st?.snapshot?.status === 'running') {
        return true
      }
    }
    return false
  }

  function applyRuntimeSnapshot(data) {
    if (Array.isArray(data.capabilities) && data.capabilities.length > 0) {
      const nextIds = data.capabilities.map(c => c.id).join(',')
      const prevIds = activeCatalog.map(c => c.id).join(',')
      if (nextIds !== prevIds) {
        activeCatalog = data.capabilities.map(c => ({ ...c }))
        for (const c of activeCatalog) {
          if (c?.id) CATALOG_MAP.set(c.id, c)
        }
        clearAllSlots()
        universalHost?.unmountEmergenceControls?.()
        inspectorNodes = null
      }
    }
    if (Array.isArray(data.executors)) {
      for (const ex of data.executors) {
        if (ex?.id && ex?.label) executorLabels.set(ex.id, ex.label)
      }
    }
    storageBlocked = Boolean(data.storageBlocked)
    runtimeError = storageBlocked ? (data.error || '运行时存档校验失败，已进入保护态。') : null
    agentsById.clear()
    for (const raw of data.agents) {
      if (!raw?.id) continue
      const worldAgent = index?.agents?.get(raw.id)
      agentsById.set(raw.id, {
        ...raw,
        stationId: raw.stationId ?? worldAgent?.stationId ?? '',
        capabilities: Array.isArray(raw.capabilities) ? [...raw.capabilities] : []
      })
    }
    if (typeof onAgentsSync === 'function') {
      const activeEmergent = [...agentsById.values()].filter(
        a => a.origin === 'emergent' && a.status === 'active'
      )
      onAgentsSync(activeEmergent)
    }
    syncCapabilityViews()
    renderInspector()
    onChange()
  }

  async function refreshRuntime() {
    if (disposed || !enabled || !fetchImpl || busyWriting) return false
    clearTimer()
    const seq = ++requestSeq
    try {
      const res = await fetchImpl(runtimeApiPath, { cache: 'no-store' })
      if (disposed || seq < acceptedSeq || seq < minSeq) return false
      const data = await readJsonSafe(res)
      if (disposed || seq < acceptedSeq || seq < minSeq) return false
      if (res.ok && isValidRuntimeSnapshot(data)) {
        acceptedSeq = seq
        online = true
        applyRuntimeSnapshot(data)
        schedule()
        return true
      }
      online = false
      runtimeError = data?.error || `运行时状态读取失败（${res.status}），正在尝试重连…`
      renderAllBadges()
      renderInspector()
      onChange()
      schedule()
      return false
    } catch {
      if (disposed || seq < acceptedSeq || seq < minSeq) return false
      online = false
      runtimeError = '无法连接本地运行时服务，正在尝试重连…'
      renderAllBadges()
      renderInspector()
      onChange()
      schedule()
      return false
    }
  }

  async function setAgentCapabilities(agentId, nextCaps) {
    if (disposed || !enabled || !fetchImpl || busyWriting) return false
    if (!online || storageBlocked) return false
    const agent = getActiveAgent(agentId)
    if (!agent) return false

    clearTimer()
    const seq = ++requestSeq
    minSeq = seq
    busyWriting = true
    actionError = null
    renderInspector()

    let shouldRefresh = false
    try {
      const res = await fetchImpl(runtimeApiPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set_agent_capabilities',
          agentId,
          capabilities: nextCaps
        }),
        cache: 'no-store'
      })
      if (disposed) return false
      const data = await readJsonSafe(res)
      if (disposed) return false

      if (res.ok && isValidRuntimeSnapshot(data?.snapshot)) {
        acceptedSeq = seq
        online = true
        actionError = null
        applyRuntimeSnapshot(data.snapshot)
        return true
      }

      if (res.status === 500 && isValidRuntimeSnapshot(data?.snapshot)) {
        acceptedSeq = seq
        online = true
        actionError = data?.error || '运行时写入失败，已停止并保护原文件。'
        applyRuntimeSnapshot(data.snapshot)
        return false
      }

      if (res.status === 409) {
        acceptedSeq = seq
        online = true
        actionError = data?.error || '当前状态不允许修改能力绑定。'
        shouldRefresh = true
        return false
      }

      online = true
      actionError = data?.error || `能力更新失败（${res.status}）。`
      return false
    } catch {
      if (disposed) return false
      online = false
      runtimeError = '无法连接本地运行时服务，能力变更未确认。'
      return false
    } finally {
      busyWriting = false
      if (!disposed) {
        renderAllBadges()
        renderInspector()
        onChange()
        if (shouldRefresh) refreshRuntime()
        else schedule()
      }
    }
  }

  function ensureInspectorNodes() {
    if (inspectorNodes) return inspectorNodes
    const root = el(doc, 'div', 'capability-host')

    const bindingsBox = el(doc, 'section', 'capability-bindings')
    bindingsBox.dataset.capabilityBindings = 'true'
    const head = el(doc, 'div', 'capability-bindings-head')
    head.append(el(doc, 'strong', '', '能力绑定'))
    const statusPill = el(doc, 'span', 'capability-bindings-status', '')
    head.append(statusPill)

    const errorBox = el(doc, 'p', 'capability-error')
    errorBox.dataset.capabilityError = 'true'
    errorBox.setAttribute('role', 'alert')
    errorBox.hidden = true

    const list = el(doc, 'div', 'capability-toggle-list')
    const toggles = new Map()
    for (const cap of activeCatalog) {
      const label = el(doc, 'label', 'capability-toggle')
      const input = el(doc, 'input')
      input.type = 'checkbox'
      input.dataset.capToggle = cap.id
      input.addEventListener('change', async () => {
        const targetId = inspectorAgentId
        const agent = getActiveAgent(targetId)
        if (!agent) return
        const current = new Set(agent.capabilities)
        if (input.checked) current.add(cap.id)
        else current.delete(cap.id)
        const ordered = activeCatalog
          .map(item => item.id)
          .filter(id => current.has(id))
        const ok = await setAgentCapabilities(targetId, ordered)
        if (!ok) {
          const latest = getActiveAgent(targetId)
          input.checked = Boolean(latest?.capabilities.includes(cap.id))
        }
      })
      const meta = el(doc, 'span', 'capability-toggle-meta')
      meta.append(
        el(doc, 'strong', '', cap.label),
        el(doc, 'small', '', cap.description)
      )
      label.append(input, meta)
      list.append(label)
      toggles.set(cap.id, input)
    }

    bindingsBox.append(head, errorBox, list)

    const slotsWrap = el(doc, 'div', 'capability-slots')
    slotsWrap.dataset.capabilitySlots = 'true'

    const emergenceWrap = el(doc, 'div', 'capability-emergence')
    emergenceWrap.dataset.capabilityEmergence = 'true'

    root.append(bindingsBox, slotsWrap, emergenceWrap)
    inspectorNodes = {
      root,
      bindingsBox,
      statusPill,
      errorBox,
      toggles,
      slotsWrap,
      emergenceWrap,
      slotMap: new Map()
    }
    return inspectorNodes
  }

  function unmountSlot(capId) {
    if (capId === 'memory.intake') memoryView?.unmountMode('intake')
    else if (capId === 'memory.curate') memoryView?.unmountMode('curate')
    else if (capId.startsWith('skill.') && universalHost) {
      universalHost.unmountSkillSlot?.(inspectorAgentId, capId)
    } else {
      const parsed = parseTaskCapability(capId)
      if (parsed && inspectorAgentId) {
        taskViews.get(taskKey(inspectorAgentId, parsed.executorId))?.unmount()
      }
    }
  }

  function clearAllSlots() {
    if (!inspectorNodes) return
    for (const [capId, entry] of [...inspectorNodes.slotMap.entries()]) {
      unmountSlot(capId)
      entry.slot.remove()
      inspectorNodes.slotMap.delete(capId)
    }
  }

  function renderInspector() {
    if (!enabled || !inspectorContainer || !inspectorAgentId) return
    const nodes = ensureInspectorNodes()
    const agent = getActiveAgent(inspectorAgentId)
    if (!agent) {
      clearAllSlots()
      return
    }

    if (!inspectorContainer.contains(nodes.root)) {
      inspectorContainer.replaceChildren(nodes.root)
    }

    const canToggle = online && !storageBlocked && !busyWriting && agent.status === 'active'
    const caps = agent.capabilities
    nodes.statusPill.textContent = !online
      ? '离线'
      : storageBlocked
        ? '存储保护'
        : `已挂载 ${caps.length} 项`

    const errText = actionError || runtimeError || ''
    nodes.errorBox.hidden = !errText
    nodes.errorBox.textContent = errText

    for (const [capId, input] of nodes.toggles.entries()) {
      input.checked = caps.includes(capId)
      input.disabled = !canToggle
    }

    const liveCaps = new Set(caps)
    for (const [capId, entry] of [...nodes.slotMap.entries()]) {
      if (!liveCaps.has(capId)) {
        unmountSlot(capId)
        entry.slot.remove()
        nodes.slotMap.delete(capId)
      }
    }

    for (const capId of caps) {
      let entry = nodes.slotMap.get(capId)
      if (!entry || entry.agentId !== inspectorAgentId) {
        if (entry) {
          unmountSlot(capId)
          entry.slot.remove()
        }
        const slot = el(doc, 'div', 'capability-slot')
        slot.dataset.capability = capId
        slot.dataset.agentId = inspectorAgentId
        nodes.slotsWrap.append(slot)
        entry = { slot, agentId: inspectorAgentId }
        nodes.slotMap.set(capId, entry)
      }
      if (capId === 'memory.intake') {
        ensureMemoryView().mountMode(entry.slot, 'intake')
      } else if (capId === 'memory.curate') {
        ensureMemoryView().mountMode(entry.slot, 'curate')
      } else if (capId.startsWith('skill.') && universalHost) {
        universalHost.mountSkillSlot?.(entry.slot, inspectorAgentId, capId)
      } else {
        const parsed = parseTaskCapability(capId)
        if (parsed) {
          ensureTaskView(inspectorAgentId, parsed.executorId).mount(entry.slot)
        }
      }
    }
    if (universalHost && nodes.emergenceWrap) {
      universalHost.mountEmergenceControls?.(nodes.emergenceWrap, agent)
    }
  }

  function mountInspector(container, agentId) {
    if (!enabled || !doc || !container || !agentId) return
    const switchingAgent = inspectorAgentId !== agentId
    if (switchingAgent) {
      clearAllSlots()
      actionError = null
    }
    inspectorContainer = container
    inspectorAgentId = agentId
    renderInspector()
  }

  function unmountInspector() {
    clearAllSlots()
    universalHost?.unmountEmergenceControls?.()
    inspectorContainer = null
    inspectorAgentId = null
  }

  function start() {
    if (disposed || !enabled) return
    seedFromIndex()
    syncCapabilityViews()
    refreshRuntime()
  }

  function dispose() {
    disposed = true
    clearTimer()
    unmountInspector()
    for (const key of [...taskViews.keys()]) disposeTaskView(key)
    disposeMemoryView()
    for (const badge of badges.values()) badge.remove()
    badges.clear()
    inspectorNodes = null
  }

  return {
    enabled: Boolean(enabled),
    preset,
    start,
    refreshRuntime,
    setAgentCapabilities,
    getMemoryView: () => (enabled ? ensureMemoryView() : null),
    getBadgeEntries,
    updateBadgePosition,
    getStationVisual,
    isAgentWorking,
    mountInspector,
    unmountInspector,
    dispose
  }
}
