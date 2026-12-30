// DOM controllers and 2D maze canvas renderer for object-bound apps.
// Pure DOM-injectable module with strict textContent rendering (no innerHTML).

import { simulateMazeExperiment } from './object-bindings.js'

const DEFAULT_EXPERIMENT_PARAMS = Object.freeze({
  goalReward: 10,
  stepPenalty: 1,
  exploreRate: 0.15
})

function formatPercent(rate) {
  return (Math.round(rate * 1000) / 10) + '%'
}

function formatNumber(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return String(value ?? '')
  return Number.isInteger(num) ? String(num) : String(Math.round(num * 100) / 100)
}

function formatTimestamp(iso) {
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return ''
  return new Date(time).toLocaleString('zh-CN')
}

export function drawMazeCanvas(canvas, result, night = false) {
  if (!canvas || typeof canvas.getContext !== 'function' || !result) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const width = Number(canvas.width) || 240
  const height = Number(canvas.height) || 240
  const gridSize = Number(result.gridSize) || 6
  const pad = 12
  const boardSize = Math.min(width, height) - pad * 2
  const cell = boardSize / gridSize
  const originX = (width - boardSize) / 2
  const originY = (height - boardSize) / 2

  const palette = night
    ? {
        bg: '#1b2336',
        cell: '#25304a',
        grid: '#3b4964',
        wall: '#101522',
        hazard: '#b84231',
        hazardMark: '#ffbeae',
        start: '#4e8df5',
        goal: '#43b98e',
        path: '#ffb84d',
        node: '#ffe29c',
        text: '#ffffff'
      }
    : {
        bg: '#f7f3ea',
        cell: '#fffdf8',
        grid: '#dfd8ca',
        wall: '#524943',
        hazard: '#f5cdc4',
        hazardMark: '#c4442b',
        start: '#3d7ee8',
        goal: '#32a87b',
        path: '#e86826',
        node: '#ff9d52',
        text: '#ffffff'
      }

  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = palette.bg
  ctx.fillRect(0, 0, width, height)

  for (let y = 0; y < gridSize; y++) {
    for (let x = 0; x < gridSize; x++) {
      const px = originX + x * cell
      const py = originY + y * cell
      ctx.fillStyle = palette.cell
      ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2)
      ctx.strokeStyle = palette.grid
      ctx.lineWidth = 1
      ctx.strokeRect(px, py, cell, cell)
    }
  }

  for (const wall of result.walls ?? []) {
    const px = originX + wall.x * cell
    const py = originY + wall.y * cell
    ctx.fillStyle = palette.wall
    ctx.fillRect(px + 2, py + 2, cell - 4, cell - 4)
  }

  for (const hazard of result.hazards ?? []) {
    const px = originX + hazard.x * cell
    const py = originY + hazard.y * cell
    ctx.fillStyle = palette.hazard
    ctx.fillRect(px + 2, py + 2, cell - 4, cell - 4)
    ctx.strokeStyle = palette.hazardMark
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(px + 8, py + 8)
    ctx.lineTo(px + cell - 8, py + cell - 8)
    ctx.moveTo(px + cell - 8, py + 8)
    ctx.lineTo(px + 8, py + cell - 8)
    ctx.stroke()
  }

  const center = pt => ({
    x: originX + (pt.x + 0.5) * cell,
    y: originY + (pt.y + 0.5) * cell
  })

  if (Array.isArray(result.path) && result.path.length > 0) {
    ctx.strokeStyle = palette.path
    ctx.lineWidth = 4
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    const first = center(result.path[0])
    ctx.moveTo(first.x, first.y)
    for (let i = 1; i < result.path.length; i++) {
      const next = center(result.path[i])
      ctx.lineTo(next.x, next.y)
    }
    ctx.stroke()

    for (let i = 1; i < result.path.length - 1; i++) {
      const mid = center(result.path[i])
      ctx.fillStyle = palette.node
      ctx.beginPath()
      ctx.arc(mid.x, mid.y, 3, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  const drawMarker = (pt, color, label) => {
    if (!pt) return
    const c = center(pt)
    const radius = Math.max(10, cell * 0.36)
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(c.x, c.y, radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = palette.text
    ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, c.x, c.y + 0.5)
  }

  drawMarker(result.start, palette.start, '起')
  drawMarker(result.goal, palette.goal, '终')
}

export function bindObjectNotesView(els, store) {
  const { title, form, input, submit, message, list } = els
  const doc = list.ownerDocument
  let currentObjectId = ''
  let isProtected = false

  function setProtected(flag, notice = '') {
    isProtected = flag
    if (submit) submit.disabled = flag
    if (flag) {
      list.replaceChildren()
      message.textContent = notice || '物件便签处于保护状态，本次无法写入。'
    }
  }

  function render() {
    if (!currentObjectId) {
      list.replaceChildren()
      return []
    }
    const state = store.load()
    if (state.protected) {
      setProtected(true, state.message)
      return []
    }
    setProtected(false)
    const notes = store.list(currentObjectId)
    message.textContent = notes.length ? '' : '暂无便签，写下第一条线索吧。'
    const buttons = []
    list.replaceChildren(...notes.map((note, index) => {
      const row = doc.createElement('li')
      const body = doc.createElement('span')
      body.textContent = note.text
      const meta = doc.createElement('small')
      const time = doc.createElement('span')
      time.textContent = formatTimestamp(note.createdAt)
      const removeBtn = doc.createElement('button')
      removeBtn.type = 'button'
      removeBtn.textContent = '删除'
      removeBtn.addEventListener('click', () => {
        const res = store.remove(currentObjectId, note.id)
        if (!res.ok) {
          if (res.protected) setProtected(true, res.message)
          else message.textContent = res.message || '删除失败，请稍后重试。'
          return
        }
        const remaining = render()
        const nextFocus = remaining[index] ?? remaining[index - 1] ?? input
        nextFocus?.focus?.()
      })
      buttons.push(removeBtn)
      meta.append(time, removeBtn)
      row.append(body, meta)
      return row
    }))
    return buttons
  }

  form.addEventListener('submit', event => {
    event.preventDefault()
    if (isProtected) {
      message.textContent = message.textContent || '物件便签处于保护状态，本次无法写入。'
      return
    }
    const raw = input.value ?? ''
    if (!raw.trim()) {
      message.textContent = '请先输入便签内容。'
      return
    }
    const res = store.add(currentObjectId, raw)
    if (!res.ok) {
      if (res.protected) setProtected(true, res.message)
      else message.textContent = res.message || '保存失败，请稍后重试。'
      return
    }
    input.value = ''
    render()
  })

  return {
    open(objectId, label) {
      currentObjectId = objectId
      if (title) title.textContent = label || '研究便签'
      render()
      if (!isProtected) input?.focus?.()
    }
  }
}

export function bindExperimentView(els, store) {
  const {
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
  } = els

  let currentObjectId = ''
  let currentNight = false
  let currentRuns = 0
  let lastResult = null

  function updateReadouts() {
    if (goalRewardValue) goalRewardValue.textContent = formatNumber(goalReward.value)
    if (stepPenaltyValue) stepPenaltyValue.textContent = formatNumber(stepPenalty.value)
    if (exploreRateValue) exploreRateValue.textContent = formatNumber(exploreRate.value)
  }

  function syncInputs(params) {
    goalReward.value = String(params.goalReward)
    stepPenalty.value = String(params.stepPenalty)
    exploreRate.value = String(params.exploreRate)
    updateReadouts()
  }

  function readParams() {
    return {
      goalReward: Number(goalReward.value),
      stepPenalty: Number(stepPenalty.value),
      exploreRate: Number(exploreRate.value)
    }
  }

  function renderResult(result, runsCount) {
    lastResult = result
    drawMazeCanvas(canvas, result, currentNight)
    if (strategy) strategy.textContent = result.strategyLabel
    if (steps) steps.textContent = result.steps + ' 步'
    if (successRate) successRate.textContent = formatPercent(result.successRate)
    if (totalReward) totalReward.textContent = formatNumber(result.totalReward)
    if (runs) runs.textContent = runsCount + ' 次'
  }

  for (const control of [goalReward, stepPenalty, exploreRate]) {
    control.addEventListener('input', updateReadouts)
  }

  form.addEventListener('submit', event => {
    event.preventDefault()
    const params = readParams()
    let res
    try {
      res = store.run(currentObjectId, params)
    } catch {
      if (message) message.textContent = '参数超出有效范围，请调整后重试。'
      return
    }
    if (res.ok) {
      currentRuns = res.entry?.runs ?? currentRuns + 1
      renderResult(res.result, currentRuns)
      if (message) {
        message.textContent = '已运行并保存实验记录（' + res.result.strategyLabel + '）。'
      }
    } else {
      renderResult(res.result, currentRuns)
      if (message) {
        message.textContent = res.message || '实验结果未保存，当前仅展示本次模拟。'
      }
    }
  })

  reset.addEventListener('click', () => {
    const res = store.reset(currentObjectId)
    syncInputs(DEFAULT_EXPERIMENT_PARAMS)
    const result = simulateMazeExperiment(DEFAULT_EXPERIMENT_PARAMS)
    if (res.ok) {
      currentRuns = 0
      renderResult(result, 0)
      if (message) message.textContent = '已恢复默认参数并清除该物件的实验记录。'
    } else {
      renderResult(result, currentRuns)
      if (message) message.textContent = res.message || '未能清除已保存记录，当前已预览默认参数。'
    }
  })

  return {
    open(objectId, label, night = false) {
      currentObjectId = objectId
      currentNight = !!night
      if (title) title.textContent = label || '迷宫策略实验台'
      const loaded = store.get(objectId)
      const params = loaded.entry
        ? {
            goalReward: loaded.entry.goalReward,
            stepPenalty: loaded.entry.stepPenalty,
            exploreRate: loaded.entry.exploreRate
          }
        : { ...DEFAULT_EXPERIMENT_PARAMS }
      currentRuns = loaded.entry?.runs ?? 0
      syncInputs(params)
      const result = simulateMazeExperiment(params)
      renderResult(result, currentRuns)
      if (message) {
        if (loaded.protected) {
          message.textContent = loaded.message
        } else {
          message.textContent = loaded.entry
            ? '已加载最近保存的实验参数。'
            : '调节参数后点击「运行实验」，观察策略与轨迹变化。'
        }
      }
    },
    redraw(night) {
      currentNight = !!night
      if (lastResult) drawMazeCanvas(canvas, lastResult, currentNight)
    }
  }
}
