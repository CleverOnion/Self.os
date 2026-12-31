import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { getSkill, validateSkillInputs } from './skill-registry.js'

const VERSION = 1
const MAX_FACT_TITLES = 5
const MAX_FACT_TITLE_CHARS = 80
const VALID_TASK_ACTIONS = new Set(['start', 'pause', 'resume', 'cancel'])

function checksum(state) {
  return createHash('sha256').update(JSON.stringify(state)).digest('hex')
}

function createInitialState() {
  return {
    version: VERSION,
    revision: 0,
    history: []
  }
}

function restore(file) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return createInitialState()
    throw error
  }
  const parsed = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Error('Invalid runs store')
  }
  const { digest, ...state } = parsed
  if (
    state.version !== VERSION ||
    digest !== checksum(state) ||
    !Number.isSafeInteger(state.revision) || state.revision < 0 ||
    !Array.isArray(state.history)
  ) {
    throw Error('Invalid runs store')
  }
  return state
}

function buildMemoryQueryMarkdown(query, includeStale, memSnap) {
  const needle = query.toLowerCase()
  const sourceMap = new Map(memSnap.sources.map(s => [s.sourceId, s]))
  const matches = []

  for (const ev of memSnap.events) {
    const src = sourceMap.get(ev.sourceId)
    if (src && src.status === 'revoked' && src.policy === 'delete_all') continue
    if (ev.factStatus === 'stale' && includeStale !== 'yes') continue
    const hay = `${ev.title}\n${ev.factText}`.toLowerCase()
    if (!hay.includes(needle)) continue
    matches.push({
      title: ev.title,
      factText: ev.factText,
      factStatus: ev.factStatus,
      sourceName: src?.name ?? ev.sourceId,
      revoked: src?.status === 'revoked'
    })
  }

  const lines = [
    `## 记忆检索：${query}`,
    '',
    `- 命中条目：**${matches.length}** 条（${includeStale === 'yes' ? '含已过期' : '仅活跃条目'}）`,
    `- 记忆库当前活跃事件：${memSnap.stats?.activeEventCount ?? memSnap.events.length} 条，推断：${memSnap.stats?.inferenceCount ?? 0} 条`,
    ''
  ]
  if (matches.length === 0) {
    lines.push('未找到匹配的记忆条目。')
  } else {
    for (const item of matches.slice(0, 20)) {
      const statusTag = item.factStatus === 'stale' ? ' [已过期]' : item.factStatus === 'corrected' ? ' [已更正]' : ''
      const revokedTag = item.revoked ? ' [来源已撤权]' : ''
      const excerpt = item.factText.replace(/\s+/g, ' ').slice(0, 140)
      lines.push(`- **${item.title}**${statusTag}${revokedTag}（来源：${item.sourceName}）— ${excerpt}`)
    }
    if (matches.length > 20) {
      lines.push('', `其余 ${matches.length - 20} 条已省略。`)
    }
  }
  return { markdown: lines.join('\n'), matchCount: matches.length }
}

function buildFactsOnlySystemPrompt(memSnap) {
  const activeSources = new Set(
    memSnap.sources
      .filter(s => s.status !== 'revoked')
      .map(s => s.sourceId)
  )
  const titles = memSnap.events
    .filter(ev => ev.factStatus !== 'stale' && activeSources.has(ev.sourceId))
    .slice(0, MAX_FACT_TITLES)
    .map(ev => `- ${String(ev.title ?? '').trim().slice(0, MAX_FACT_TITLE_CHARS)}`)
  if (titles.length === 0) return ''
  return ['以下是当前活跃的本地记忆事实标题（仅供参考）：', ...titles].join('\n')
}

export function createRunEngine({
  file,
  registry,
  taskEngine,
  memoryStore,
  engineProvider,
  feed,
  now = () => new Date().toISOString(),
  maxHistory = 50
}) {
  let state
  let storageError = null

  try {
    state = restore(file)
  } catch {
    state = createInitialState()
    storageError = '运行历史读取或校验失败，已停止写入并保护原文件。'
  }

  function commit(next) {
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file + '.tmp', JSON.stringify({ ...next, digest: checksum(next) }), { flush: true })
      renameSync(file + '.tmp', file)
      state = next
      return { ok: true }
    } catch {
      storageError = '运行历史写入失败，已停止写入。请检查存储后重启服务。'
      return { ok: false, status: 500, error: storageError }
    }
  }

  function recordRun(run) {
    if (storageError) return { ok: false, status: 409, error: storageError }
    const history = [run, ...state.history].slice(0, maxHistory)
    return commit({ ...state, revision: state.revision + 1, history })
  }

  function emitFeed(entry) {
    try { feed?.append(entry) } catch {}
  }

  function listRuns({ agentId, skillId } = {}) {
    const activeTasks = taskEngine.listSnapshots().filter(task => {
      if (agentId && task.agentId !== agentId) return false
      if (skillId && skillId !== 'skill.maze-batch') return false
      return true
    })
    const history = state.history.filter(run => {
      if (agentId && run.agentId !== agentId) return false
      if (skillId && run.skillId !== skillId) return false
      return true
    })
    return {
      version: VERSION,
      revision: state.revision,
      storageBlocked: storageError !== null,
      error: storageError,
      activeTasks,
      history: structuredClone(history)
    }
  }

  async function submitRun({ agentId, skillId, inputs, action, runId = null, controlVersion = 0 } = {}) {
    const skill = getSkill(skillId)
    if (!skill) {
      return { ok: false, status: 404, error: '未找到指定的技能。' }
    }
    if (typeof agentId !== 'string' || !agentId) {
      return { ok: false, status: 400, error: '缺少有效的成员 ID。' }
    }
    if (!registry.hasCapability(agentId, skill.capabilityId)) {
      return { ok: false, status: 403, error: '该成员尚未获得此技能授权或已退休。' }
    }

    if (skill.resumable) {
      if (!VALID_TASK_ACTIONS.has(action)) {
        return { ok: false, status: 400, error: '可恢复技能需要提供合法 action（start/pause/resume/cancel）。' }
      }
      const task = taskEngine.control({
        action,
        agentId,
        executorId: skill.executorId,
        runId,
        controlVersion
      })
      if (!task) {
        return { ok: false, status: 409, error: '当前任务状态不允许此操作，请刷新后重试。' }
      }
      emitFeed({
        type: 'run',
        agentId,
        title: `${skill.name}：${action}`,
        detail: `进度 ${task.completed}/${task.total}`,
        tone: task.status === 'failed' ? 'error' : 'info'
      })
      return { ok: true, status: task.status === 'failed' ? 500 : 200, task }
    }

    if (storageError) {
      return { ok: false, status: 409, error: storageError }
    }

    const checked = validateSkillInputs(skill, inputs)
    if (!checked.ok) {
      return { ok: false, status: 400, error: checked.error }
    }

    if (skill.id === 'skill.memory-query') {
      const memSnap = memoryStore.snapshot()
      const { markdown, matchCount } = buildMemoryQueryMarkdown(
        checked.values.query,
        checked.values.includeStale,
        memSnap
      )
      const ts = now()
      const run = {
        id: randomUUID(),
        agentId,
        skillId: skill.id,
        status: 'completed',
        outputKind: skill.outputKind,
        inputs: checked.values,
        output: markdown,
        meta: { matchCount },
        error: null,
        createdAt: ts,
        finishedAt: ts
      }
      const saved = recordRun(run)
      if (!saved.ok) return saved
      emitFeed({
        type: 'run',
        agentId,
        title: `执行记忆检索：${checked.values.query}`,
        detail: `命中 ${matchCount} 条记忆`,
        tone: 'success'
      })
      return { ok: true, status: 200, run: structuredClone(run) }
    }

    if (skill.id === 'skill.engine-prompt') {
      const systemPrompt = checked.values.contextMode === 'facts_only'
        ? buildFactsOnlySystemPrompt(memoryStore.snapshot())
        : ''
      const createdAt = now()
      const sanitize = engineProvider.sanitizeText
      const safePrompt = sanitize(checked.values.prompt)
      const exec = await engineProvider.execute({
        agentId,
        tier: 'macro',
        skillId: skill.id,
        prompt: checked.values.prompt,
        systemPrompt
      })
      const finishedAt = now()
      const run = {
        id: randomUUID(),
        agentId,
        skillId: skill.id,
        status: exec.ok ? 'completed' : 'failed',
        outputKind: skill.outputKind,
        inputs: { ...checked.values, prompt: sanitize(safePrompt) },
        output: exec.ok ? sanitize(exec.output) : '',
        meta: {
          provider: exec.provider ?? engineProvider.snapshot().provider,
          slotId: exec.slotId ?? '',
          model: exec.model ?? '',
          durationMs: exec.durationMs ?? 0,
          contextMode: checked.values.contextMode
        },
        error: exec.ok ? null : sanitize(exec.error ?? '引擎执行失败。'),
        createdAt,
        finishedAt
      }
      const saved = recordRun(run)
      if (!saved.ok) return saved
      emitFeed({
        type: 'run',
        agentId,
        title: exec.ok ? '本机引擎推理完成' : '本机引擎推理未执行',
        detail: sanitize([skill.name, exec.slotName, exec.model, run.meta.durationMs + ' ms', run.status].filter(Boolean).join(' · ')),
        tone: exec.ok ? 'success' : 'warn'
      })
      if (!exec.ok) {
        return {
          ok: false, status: exec.status ?? 502, error: run.error, run: structuredClone(run),
          ...(exec.status === 500 && exec.snapshot && { engineSnapshot: exec.snapshot })
        }
      }
      return { ok: true, status: 200, run: structuredClone(run) }
    }

    return { ok: false, status: 400, error: '未实现的技能处理器。' }
  }

  return {
    listRuns,
    submitRun
  }
}
