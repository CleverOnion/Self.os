import { createHash } from 'node:crypto'

export const POSITIVE_WORDS = Object.freeze([
  '采用', '优先', '推荐', '保留', '有效', '适合', '开启', '支持'
])

export const NEGATIVE_WORDS = Object.freeze([
  '不推荐', '避免', '弃用', '不要', '失效', '取消', '禁用', '反对'
])

const EN_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'but', 'by',
  'can', 'com', 'do', 'does', 'for', 'from', 'get', 'got', 'had',
  'has', 'have', 'here', 'how', 'html', 'http', 'https', 'in', 'into',
  'is', 'it', 'its', 'json', 'just', 'less', 'like', 'md', 'more',
  'net', 'new', 'no', 'not', 'of', 'on', 'only', 'or', 'org', 'our',
  'out', 'over', 'set', 'should', 'so', 'some', 'such', 'than', 'that',
  'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this',
  'to', 'too', 'txt', 'up', 'use', 'used', 'using', 'very', 'was',
  'we', 'were', 'what', 'when', 'where', 'which', 'who', 'will',
  'with', 'would', 'www', 'you', 'your'
])

const ZH_STOPWORDS = new Set([
  '我们', '你们', '他们', '可以', '应该', '需要', '进行', '通过', '使用',
  '因为', '所以', '但是', '如果', '然后', '这个', '那个', '一个', '没有',
  '已经', '还是', '或者', '以及', '关于', '对于', '根据', '作为', '保持',
  '开始', '结束', '包括', '相关', '主要', '问题', '方式', '内容', '信息',
  '建议', '查看', '说明', '讨论', '补充', '导致', '出现', '以免', '提升',
  '风险', '策略', '方案', '第一', '第二', '第三', '重复', '构建',
  ...POSITIVE_WORDS,
  ...NEGATIVE_WORDS
])

const ZH_SPLIT_RE = /[的了是在和与及或对把被将向从到为以之而且就都也还很更最不没有要会能可应请让给由按等着过这那各每某些其此该]+/g
const KIND_ORDER = { conflict: 0, relation: 1, topic: 2 }

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function stripNoise(text) {
  if (typeof text !== 'string') return ''
  return text
    // Replace markdown links [label](url) with just label
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|www\.)[^)]+\)/gi, '$1')
    // Remove code fences markers
    .replace(/```[a-zA-Z0-9_-]*/g, ' ')
    // Remove bare URLs
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/www\.\S+/gi, ' ')
    // Remove markdown and punctuation symbols
    .replace(/[`*_~#>|(){}[\]"'“”‘’.,;:!?，。；：！？、/\\+=<>-]+/g, ' ')
}

function addCandidate(counts, word, weight = 1) {
  if (!word) return
  const prev = counts.get(word) || { count: 0, weight: 0 }
  counts.set(word, { count: prev.count + 1, weight: Math.max(prev.weight, weight) })
}

export function extractTopics(text, maxTopics = 5) {
  const cleaned = stripNoise(text)
  if (!cleaned.trim()) return []

  const counts = new Map()

  // Extract English tokens (length >= 2)
  const enMatches = cleaned.toLowerCase().match(/[a-z][a-z0-9_-]{1,31}/g) || []
  for (const raw of enMatches) {
    const token = raw.replace(/^[_-]+|[_-]+$/g, '')
    if (token.length < 2 || EN_STOPWORDS.has(token) || /^\d+$/.test(token)) continue
    addCandidate(counts, token, 2)
  }

  // Strip polarity words before Chinese segmentation so polarity phrases don't pollute topics
  let zhText = cleaned
  for (const word of NEGATIVE_WORDS) zhText = zhText.replaceAll(word, ' ')
  for (const word of POSITIVE_WORDS) zhText = zhText.replaceAll(word, ' ')

  const zhRuns = zhText.match(/[\u4e00-\u9fff]+/g) || []
  for (const run of zhRuns) {
    const segments = run.split(ZH_SPLIT_RE).filter(Boolean)
    for (const seg of segments) {
      if (seg.length < 2) continue
      if (seg.length <= 4) {
        if (!ZH_STOPWORDS.has(seg)) addCandidate(counts, seg, 3)
        continue
      }
      // Longer Chinese phrases: deterministic 2-4 char windows
      const limit = Math.min(seg.length, 32)
      let added = false
      for (let len = 3; len >= 2; len--) {
        for (let i = 0; i <= limit - len; i++) {
          const gram = seg.slice(i, i + len)
          if (ZH_STOPWORDS.has(gram)) continue
          addCandidate(counts, gram, len === 3 ? 2 : 1)
          added = true
        }
      }
      if (!added) {
        const head = seg.slice(0, 4)
        if (!ZH_STOPWORDS.has(head)) addCandidate(counts, head, 1)
      }
    }
  }

  return Array.from(counts.entries())
    .sort((a, b) => {
      if (b[1].count !== a[1].count) return b[1].count - a[1].count
      if (b[1].weight !== a[1].weight) return b[1].weight - a[1].weight
      if (b[0].length !== a[0].length) return b[0].length - a[1].length
      return a[0].localeCompare(b[0])
    })
    .slice(0, maxTopics)
    .map(([word]) => word)
}

export function extractHost(url) {
  if (typeof url !== 'string' || !url) return null
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.hostname.toLowerCase() || null
  } catch {
    return null
  }
}

export function detectPolarity(text) {
  if (typeof text !== 'string' || !text) return { positive: [], negative: [] }
  let remaining = text
  const negative = []
  for (const word of NEGATIVE_WORDS) {
    if (remaining.includes(word)) {
      negative.push(word)
      remaining = remaining.replaceAll(word, ' ')
    }
  }
  const positive = []
  for (const word of POSITIVE_WORDS) {
    if (remaining.includes(word)) positive.push(word)
  }
  return {
    positive: positive.sort(),
    negative: negative.sort()
  }
}

function isSourcePurged(source) {
  if (!source) return false
  const policy = source.policy ?? source.revocationPolicy ?? null
  return source.status === 'revoked' && policy === 'purge_derived'
}

function applyReview(inference, reviewMap) {
  const review = reviewMap.get(inference.key)
  if (!review || review.signature !== inference.signature) {
    return {
      ...inference,
      status: 'inferred',
      overrideText: null,
      reviewDecision: null
    }
  }
  if (review.decision === 'confirm') {
    return {
      ...inference,
      status: 'confirmed',
      overrideText: null,
      reviewDecision: 'confirm',
      updatedAt: review.updatedAt || inference.updatedAt
    }
  }
  if (review.decision === 'reject') {
    return {
      ...inference,
      status: 'rejected',
      overrideText: null,
      reviewDecision: 'reject',
      updatedAt: review.updatedAt || inference.updatedAt
    }
  }
  if (review.decision === 'edit') {
    return {
      ...inference,
      status: 'confirmed',
      overrideText: review.overrideText || null,
      reviewDecision: 'edit',
      updatedAt: review.updatedAt || inference.updatedAt
    }
  }
  return {
    ...inference,
    status: 'inferred',
    overrideText: null,
    reviewDecision: null
  }
}

function latestTimestamp(timestamps) {
  return timestamps.filter(Boolean).sort().at(-1) || ''
}

export function deriveInferences(events = [], sources = [], reviews = []) {
  const sourceMap = new Map()
  for (const source of Array.isArray(sources) ? sources : []) {
    if (source && typeof source.sourceId === 'string') sourceMap.set(source.sourceId, source)
  }

  const reviewMap = new Map()
  for (const review of Array.isArray(reviews) ? reviews : []) {
    if (review && typeof review.key === 'string') reviewMap.set(review.key, review)
  }

  const active = (Array.isArray(events) ? events : [])
    .filter(ev => ev && ev.factStatus !== 'stale' && !isSourcePurged(sourceMap.get(ev.sourceId)))
    .map(ev => {
      const text = `${ev.title || ''}\n${ev.factText || ''}`
      return {
        event: ev,
        topics: extractTopics(text, 5),
        topicSet: null,
        host: extractHost(ev.url),
        polarity: detectPolarity(text)
      }
    })
  for (const entry of active) entry.topicSet = new Set(entry.topics)

  const topicBuckets = new Map()
  for (const entry of active) {
    for (const topic of entry.topics) {
      let bucket = topicBuckets.get(topic)
      if (!bucket) {
        bucket = []
        topicBuckets.set(topic, bucket)
      }
      bucket.push(entry.event)
    }
  }

  const inferences = []

  // 1. Topic inferences
  for (const [topic, evs] of topicBuckets.entries()) {
    const evidenceEventIds = evs.map(e => e.id).sort()
    inferences.push(applyReview({
      key: 'topic:' + topic,
      kind: 'topic',
      label: topic,
      signature: topic,
      evidenceEventIds,
      confidence: Math.min(0.95, Number((0.5 + 0.1 * evidenceEventIds.length).toFixed(2))),
      updatedAt: latestTimestamp(evs.map(e => e.updatedAt || e.createdAt))
    }, reviewMap))
  }

  // 2. Pairwise relation & conflict inferences
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i]
      const b = active[j]
      const sortedIds = [a.event.id, b.event.id].sort()
      const sharedTopics = a.topics.filter(t => b.topicSet.has(t)).sort()
      const sharedHost = a.host && b.host && a.host === b.host ? a.host : null
      const updatedAt = latestTimestamp([
        a.event.updatedAt || a.event.createdAt,
        b.event.updatedAt || b.event.createdAt
      ])

      if (sharedTopics.length >= 1 || sharedHost) {
        const signals = [...sharedTopics, ...(sharedHost ? ['host:' + sharedHost] : [])].sort()
        const parts = []
        if (sharedTopics.length) parts.push(`主题「${sharedTopics.slice(0, 2).join('、')}」`)
        if (sharedHost) parts.push(`域名 ${sharedHost}`)
        const confidence = Math.max(0.45, Math.min(
          0.95,
          Number((0.45 + Math.max(0, sharedTopics.length - 1) * 0.12 + (sharedHost ? 0.25 : 0)).toFixed(2))
        ))
        inferences.push(applyReview({
          key: 'relation:' + sortedIds.join(':'),
          kind: 'relation',
          label: `关联：共享${parts.join('与')}`,
          signature: sha256(signals.join('|')),
          sharedTopics,
          sharedHost,
          evidenceEventIds: sortedIds,
          confidence,
          updatedAt
        }, reviewMap))
      }

      if (sharedTopics.length >= 1) {
        const aPosOnly = a.polarity.positive.length > 0 && a.polarity.negative.length === 0
        const aNegOnly = a.polarity.negative.length > 0 && a.polarity.positive.length === 0
        const bPosOnly = b.polarity.positive.length > 0 && b.polarity.negative.length === 0
        const bNegOnly = b.polarity.negative.length > 0 && b.polarity.positive.length === 0
        let posWords = null
        let negWords = null
        if (aPosOnly && bNegOnly) {
          posWords = a.polarity.positive
          negWords = b.polarity.negative
        } else if (aNegOnly && bPosOnly) {
          posWords = b.polarity.positive
          negWords = a.polarity.negative
        }
        if (posWords && negWords) {
          const polarityPair = `${posWords.join(',')}/${negWords.join(',')}`
          inferences.push(applyReview({
            key: 'conflict:' + sortedIds.join(':'),
            kind: 'conflict',
            label: `潜在冲突：围绕「${sharedTopics.slice(0, 2).join('、')}」存在「${posWords[0]}」与「${negWords[0]}」的对立表述`,
            signature: sha256(sharedTopics.join('|') + '#' + polarityPair),
            sharedTopics,
            evidenceEventIds: sortedIds,
            confidence: Math.min(0.95, Number((0.6 + Math.max(0, sharedTopics.length - 1) * 0.1).toFixed(2))),
            updatedAt
          }, reviewMap))
        }
      }
    }
  }

  return inferences.sort((a, b) => {
    const ka = KIND_ORDER[a.kind] ?? 9
    const kb = KIND_ORDER[b.kind] ?? 9
    if (ka !== kb) return ka - kb
    return a.key.localeCompare(b.key)
  })
}
