import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deriveInferences, extractTopics } from '../src/memory-inference.js'
import { createMemoryStore } from '../src/memory-store.js'

function createTempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'memory-store-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function makeClock(start = '2026-12-30T10:00:00.000Z') {
  let ms = Date.parse(start)
  return () => {
    const iso = new Date(ms).toISOString()
    ms += 1000
    return iso
  }
}

test('extractTopics filters markdown, URLs, and stopwords deterministically with max 5 topics', () => {
  const topics = extractTopics(
    '# 本地记忆库\n请查看 https://example.com/path/to/page 里的 `studio-server` 和 **local memory** 方案，本地记忆库需要稳定缓存。'
  )
  assert.ok(Array.isArray(topics))
  assert.ok(topics.length >= 1 && topics.length <= 5)
  assert.ok(!topics.some(t => t.includes('http') || t.includes('example') || t.includes('#')))
  const again = extractTopics(
    '# 本地记忆库\n请查看 https://example.com/path/to/page 里的 `studio-server` 和 **local memory** 方案，本地记忆库需要稳定缓存。'
  )
  assert.deepEqual(topics, again)
})

test('deriveInferences computes topics, host/topic relations, conflicts, and respects signature-matched reviews', () => {
  const sources = [
    { sourceId: 'source-share', status: 'authorized', policy: null },
    { sourceId: 'source-file', status: 'authorized', policy: null },
    { sourceId: 'source-inbox', status: 'authorized', policy: null }
  ]
  const events = [
    {
      id: 'ev-1',
      sourceId: 'source-share',
      title: '本地缓存策略',
      factText: '推荐采用本地缓存加速离线查询。',
      url: 'https://docs.example.com/a',
      factStatus: 'active',
      updatedAt: '2026-12-30T10:00:00.000Z'
    },
    {
      id: 'ev-2',
      sourceId: 'source-file',
      title: '缓存风险说明',
      factText: '建议避免使用本地缓存以免出现脏读。',
      url: 'https://docs.example.com/b',
      factStatus: 'active',
      updatedAt: '2026-12-30T10:01:00.000Z'
    },
    {
      id: 'ev-stale',
      sourceId: 'source-share',
      title: '过期条目',
      factText: '旧版接口弃用说明。',
      url: '',
      factStatus: 'stale',
      updatedAt: '2026-12-30T10:02:00.000Z'
    }
  ]

  const base = deriveInferences(events, sources, [])
  const relation = base.find(i => i.kind === 'relation' && i.key === 'relation:ev-1:ev-2')
  const conflict = base.find(i => i.kind === 'conflict' && i.key === 'conflict:ev-1:ev-2')
  assert.ok(relation, 'expected relation between ev-1 and ev-2')
  assert.ok(relation.sharedHost === 'docs.example.com')
  assert.ok(relation.confidence >= 0.45 && relation.confidence <= 0.95)
  assert.ok(conflict, 'expected conflict between ev-1 and ev-2')
  assert.ok(!base.some(i => i.evidenceEventIds.includes('ev-stale')))

  const matchingReview = {
    key: conflict.key,
    signature: conflict.signature,
    evidenceEventIds: conflict.evidenceEventIds,
    decision: 'reject',
    overrideText: null,
    updatedAt: '2026-12-30T10:05:00.000Z'
  }
  const staleReview = {
    key: relation.key,
    signature: 'mismatched-signature',
    evidenceEventIds: relation.evidenceEventIds,
    decision: 'confirm',
    overrideText: null,
    updatedAt: '2026-12-30T10:05:00.000Z'
  }

  const withReviews = deriveInferences(events, sources, [matchingReview, staleReview])
  assert.equal(withReviews.find(i => i.key === conflict.key).status, 'rejected')
  assert.equal(withReviews.find(i => i.key === relation.key).status, 'inferred')

  const editReview = {
    key: relation.key,
    signature: relation.signature,
    evidenceEventIds: relation.evidenceEventIds,
    decision: 'edit',
    overrideText: '同一文档站点下的缓存讨论',
    updatedAt: '2026-12-30T10:06:00.000Z'
  }
  const edited = deriveInferences(events, sources, [editReview]).find(i => i.key === relation.key)
  assert.equal(edited.status, 'confirmed')
  assert.equal(edited.overrideText, '同一文档站点下的缓存讨论')

  // purge_derived excludes events from that source
  const purgedSources = sources.map(s =>
    s.sourceId === 'source-file' ? { ...s, status: 'revoked', policy: 'purge_derived' } : s
  )
  const afterPurge = deriveInferences(events, purgedSources, [matchingReview])
  assert.ok(!afterPurge.some(i => i.evidenceEventIds.includes('ev-2')))
})

test('source/kind pairing, URL allowlist, length bounds, and idempotent deduplication', t => {
  const dir = createTempDir(t)
  const store = createMemoryStore({ file: join(dir, 'memory.json'), now: makeClock() })

  // Invalid pairings
  assert.equal(store.ingest({ sourceId: 'source-share', kind: 'file', content: 'abc' }).status, 400)
  assert.equal(store.ingest({ sourceId: 'source-file', kind: 'text', content: 'abc' }).status, 400)
  assert.equal(store.ingest({ sourceId: 'source-inbox', kind: 'text', content: 'abc' }).status, 400)
  assert.equal(store.ingest({ sourceId: 'source-inbox', kind: 'inbox', content: 'abc' }).status, 400)
  assert.equal(store.ingest({ sourceId: 'source-share', kind: 'link', content: 'abc' }).status, 400)

  // Dangerous URLs rejected
  for (const badUrl of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'ftp://example.com']) {
    const res = store.ingest({ sourceId: 'source-share', kind: 'link', content: 'bad', url: badUrl })
    assert.equal(res.status, 400)
  }

  // Over-length rejected
  assert.equal(store.ingest({ sourceId: 'source-share', kind: 'text', content: 'a'.repeat(32769) }).status, 400)
  assert.equal(store.ingest({ sourceId: 'source-share', kind: 'text', title: 't'.repeat(121), content: 'ok' }).status, 400)
  assert.equal(store.ingest({
    sourceId: 'source-share', kind: 'link', content: 'ok', url: 'https://example.com/' + 'a'.repeat(2040)
  }).status, 400)

  // First ingest normalizes CRLF, trims, and derives title from first line
  const first = store.ingest({
    sourceId: 'source-share',
    kind: 'link',
    content: '  第一行标题内容\r\n第二行补充说明  ',
    url: 'https://EXAMPLE.com/docs'
  })
  assert.equal(first.ok, true)
  assert.equal(first.deduplicated, false)
  assert.equal(first.event.title, '第一行标题内容')
  assert.equal(first.event.rawContent, '第一行标题内容\n第二行补充说明')
  assert.equal(first.event.url, 'https://example.com/docs')
  const revAfterFirst = first.snapshot.revision
  assert.equal(revAfterFirst, 1)

  // Replay identical normalized content -> deduplicated, revision unchanged
  const dup = store.ingest({
    sourceId: 'source-share',
    kind: 'link',
    title: '第一行标题内容',
    content: '第一行标题内容\n第二行补充说明',
    url: 'https://example.com/docs'
  })
  assert.equal(dup.ok, true)
  assert.equal(dup.deduplicated, true)
  assert.equal(dup.event.id, first.event.id)
  assert.equal(dup.snapshot.revision, revAfterFirst)
  assert.equal(dup.snapshot.events.length, 1)

  // Inbox deduplicates by externalId even if content differs
  const inbox1 = store.ingest({ sourceId: 'source-inbox', kind: 'inbox', externalId: 'in-1', content: '想法一' })
  const inbox2 = store.ingest({ sourceId: 'source-inbox', kind: 'inbox', externalId: 'in-1', content: '想法一改写' })
  assert.equal(inbox1.ok, true)
  assert.equal(inbox2.deduplicated, true)
  assert.equal(inbox2.event.id, inbox1.event.id)
})

test('ingestBatch validates all items atomically, deduplicates in-batch, and writes once', t => {
  const dir = createTempDir(t)
  const file = join(dir, 'memory.json')
  const store = createMemoryStore({ file, now: makeClock() })

  // One invalid item -> entire batch rejected, zero writes
  const bad = store.ingestBatch({
    sourceId: 'source-inbox',
    items: [
      { externalId: 'b-1', content: '有效条目' },
      { externalId: '', content: '缺少externalId' }
    ]
  })
  assert.equal(bad.ok, false)
  assert.equal(bad.status, 400)
  assert.equal(store.snapshot().revision, 0)
  assert.equal(store.snapshot().events.length, 0)

  // Valid batch with in-batch duplicate -> single revision bump
  const good = store.ingestBatch({
    sourceId: 'source-inbox',
    items: [
      { externalId: 'b-1', title: '主题A', content: '第一条有效收件箱想法' },
      { externalId: 'b-1', title: '重复', content: '批内重复项' },
      { externalId: 'b-2', content: '第二条有效收件箱想法' }
    ]
  })
  assert.equal(good.ok, true)
  assert.equal(good.addedCount, 2)
  assert.equal(good.deduplicatedCount, 1)
  assert.equal(good.snapshot.revision, 1)
  assert.equal(good.snapshot.events.length, 2)

  // Replaying same batch -> 0 added, revision stays 1
  const replay = store.ingestBatch({
    sourceId: 'source-inbox',
    items: [
      { externalId: 'b-1', content: '已存在' },
      { externalId: 'b-2', content: '已存在' }
    ]
  })
  assert.equal(replay.ok, true)
  assert.equal(replay.addedCount, 0)
  assert.equal(replay.deduplicatedCount, 2)
  assert.equal(replay.snapshot.revision, 1)
})

test('fact correction, stale/restore semantics, review validation, and signature cleanup', t => {
  const dir = createTempDir(t)
  const file = join(dir, 'memory.json')
  const store = createMemoryStore({ file, now: makeClock() })

  const e1 = store.ingest({
    sourceId: 'source-share', kind: 'text', title: '本地缓存', content: '推荐采用本地缓存提升速度'
  }).event
  const e2 = store.ingest({
    sourceId: 'source-file', kind: 'file', title: '本地缓存风险', content: '避免使用本地缓存导致数据不一致'
  }).event

  const conflict = store.snapshot().inferences.find(i => i.kind === 'conflict')
  assert.ok(conflict)

  // Review validation errors
  assert.equal(store.reviewInference({ inferenceKey: 'missing:key', decision: 'confirm' }).status, 404)
  assert.equal(store.reviewInference({ inferenceKey: conflict.key, decision: 'edit', text: '   ' }).status, 400)
  assert.equal(store.reviewInference({ inferenceKey: conflict.key, decision: 'confirm', text: '不应该有文本' }).status, 400)
  assert.equal(store.reviewInference({ inferenceKey: conflict.key, decision: 'reject', text: '也不应该有' }).status, 400)

  // Confirm conflict
  const reviewed = store.reviewInference({ inferenceKey: conflict.key, decision: 'reject' })
  assert.equal(reviewed.ok, true)
  assert.equal(reviewed.snapshot.inferences.find(i => i.key === conflict.key).status, 'rejected')

  // Correct e2 so conflict disappears -> old review cleaned up
  const corrected = store.correctEvent({
    eventId: e2.id,
    factText: '支持保留本地缓存并增加失效时间',
    note: '对齐新方案'
  })
  assert.equal(corrected.ok, true)
  assert.equal(corrected.event.factStatus, 'corrected')
  assert.equal(corrected.event.correctionNote, '对齐新方案')
  assert.equal(corrected.event.rawContent, e2.rawContent)
  assert.ok(!corrected.snapshot.inferences.some(i => i.key === conflict.key))

  // Stale blocks correction with 409; restore preserves corrected status
  const stale = store.setEventStatus({ eventId: e2.id, status: 'stale' })
  assert.equal(stale.ok, true)
  assert.equal(stale.event.factStatus, 'stale')
  assert.equal(store.correctEvent({ eventId: e2.id, factText: '尝试修改过期条目' }).status, 409)

  const restored = store.setEventStatus({ eventId: e2.id, status: 'active' })
  assert.equal(restored.ok, true)
  assert.equal(restored.event.factStatus, 'corrected')

  // Uncorrected event restores to active
  store.setEventStatus({ eventId: e1.id, status: 'stale' })
  assert.equal(store.setEventStatus({ eventId: e1.id, status: 'active' }).event.factStatus, 'active')

  // Persisted reviews have no stale orphan for deleted conflict
  const persisted = JSON.parse(readFileSync(file, 'utf8'))
  assert.ok(!persisted.reviews.some(r => r.key === conflict.key))
})

test('source revocation policies: 403 block, upgrade policy, purge_derived restore, delete_all cascade', t => {
  const dir = createTempDir(t)
  const file = join(dir, 'memory.json')
  const store = createMemoryStore({ file, now: makeClock() })

  const eShare = store.ingest({
    sourceId: 'source-share', kind: 'text', title: '知识库', content: '推荐采用知识库索引'
  }).event
  const eInbox = store.ingest({
    sourceId: 'source-inbox', kind: 'inbox', externalId: 'ix-1', title: '知识库', content: '避免重复构建知识库索引'
  }).event

  const conflict = store.snapshot().inferences.find(i => i.kind === 'conflict')
  assert.ok(conflict)
  store.reviewInference({ inferenceKey: conflict.key, decision: 'edit', text: '私密冲突审阅意见' })

  // Revoking without policy -> 400
  assert.equal(store.setSourceAuth({ sourceId: 'source-inbox', authorized: false }).status, 400)

  // keep_history blocks new writes (403) while keeping existing records editable
  const keep = store.setSourceAuth({ sourceId: 'source-inbox', authorized: false, policy: 'keep_history' })
  assert.equal(keep.ok, true)
  assert.equal(store.ingest({ sourceId: 'source-inbox', kind: 'inbox', externalId: 'ix-2', content: '禁止写入' }).status, 403)
  assert.equal(store.ingestBatch({ sourceId: 'source-inbox', items: [{ externalId: 'ix-2', content: '禁止批量' }] }).status, 403)
  assert.equal(store.correctEvent({ eventId: eInbox.id, factText: '避免重复构建知识库索引，保留手动维护' }).ok, true)

  // Upgrade revoked source to purge_derived hides derived inferences while retaining raw event & reviews
  const purge = store.setSourceAuth({ sourceId: 'source-inbox', authorized: false, policy: 'purge_derived' })
  assert.equal(purge.ok, true)
  assert.ok(!purge.snapshot.inferences.some(i => i.evidenceEventIds.includes(eInbox.id)))
  assert.ok(purge.snapshot.events.some(e => e.id === eInbox.id))

  // Re-authorizing brings purge_derived events back into inference
  const reauth = store.setSourceAuth({ sourceId: 'source-inbox', authorized: true })
  assert.equal(reauth.ok, true)
  assert.ok(reauth.snapshot.inferences.some(i => i.evidenceEventIds.includes(eInbox.id)))

  // delete_all removes events AND cascades reviews referencing deleted events
  const del = store.setSourceAuth({ sourceId: 'source-inbox', authorized: false, policy: 'delete_all' })
  assert.equal(del.ok, true)
  assert.ok(!del.snapshot.events.some(e => e.id === eInbox.id))
  assert.ok(del.snapshot.events.some(e => e.id === eShare.id))
  const persisted = JSON.parse(readFileSync(file, 'utf8'))
  assert.ok(!persisted.reviews.some(r => r.evidenceEventIds.includes(eInbox.id)))
  assert.ok(!persisted.reviews.some(r => r.overrideText === '私密冲突审阅意见'))
})

test('corrupted file enters isolated storageBlocked without throwing or overwriting; write error returns 500 then 409', t => {
  const dir = createTempDir(t)
  const badFile = join(dir, 'bad-memory.json')
  writeFileSync(badFile, '{corrupted')

  // Must not throw
  const badStore = createMemoryStore({ file: badFile, now: makeClock() })
  const badSnap = badStore.snapshot()
  assert.equal(badSnap.storageBlocked, true)
  assert.ok(!badSnap.error.includes(dir))
  assert.equal(readFileSync(badFile, 'utf8'), '{corrupted')
  assert.equal(badStore.ingest({ sourceId: 'source-share', kind: 'text', content: 'blocked' }).status, 409)

  // Write failure (directory created after startup) -> 500 first with snapshot, then 409
  const writeFailFile = join(dir, 'dir-as-file.json')
  const failStore = createMemoryStore({ file: writeFailFile, now: makeClock() })
  mkdirSync(writeFailFile)
  const firstFail = failStore.ingest({ sourceId: 'source-share', kind: 'text', content: 'trigger fail' })
  assert.equal(firstFail.ok, false)
  assert.equal(firstFail.status, 500)
  assert.equal(firstFail.snapshot.storageBlocked, true)
  assert.equal(firstFail.snapshot.revision, 0)
  assert.ok(!firstFail.error.includes(dir))

  const nextFail = failStore.ingest({ sourceId: 'source-share', kind: 'text', content: 'second try' })
  assert.equal(nextFail.ok, false)
  assert.equal(nextFail.status, 409)
  assert.ok(!nextFail.error.includes(dir))
})
