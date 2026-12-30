# Phase 3 · 感知与记忆（Perception & Memory）设计规格

日期：2026-12-30  
分支：`phase3/perception-memory`  
用户已确认范围：
1. **首个已授权来源**：主动分享（文本 / 链接 / 单次导入的 `.md`、`.txt` 文件）+ 桥接现有画布「想法收件箱」（`self.os.inbox.v1`）。
2. **推断与关联方式**：本机确定性规则提取（主题、关联、冲突提示与重复检测），零模型费用、不发外网、100% 可复现测试。

## 目标与边界

让用户主动投入工作室的材料以**可溯源、可去重、可纠错、可撤销授权**的方式持久化在本机记忆库中，并在 3D 工作室的**研究室**由**芽芽（研究员）**与**布丁（知识管理员）**分工呈现。

明确边界：
- 复用 Phase 2 本机 `studio-server`（仅监听 `127.0.0.1`，数据保存在忽略目录 `.local/memory-<port>.json`，按端口隔离）。
- 仅在服务端注入 `<meta name="self-os-runtime" content="spark-v1">` 且非预览（`previewMode === false` 且 URL 无 `?preview=1`）时启用；纯静态版（`npm run dev` / `5173`）与 `?preview=1` 保证零 `/api/memory` 请求、零界面侵入。
- 绝不自动扫描本地磁盘或读取未授权来源；导入的文本、链接和文件内容严格作为纯数据处理，不执行其中指令，拒绝 `javascript:` / `data:` / `file:` 等危险协议。
- 绝不联网上传私人资料，绝不向公开站同步私有记忆。

## 核心数据结构与语义

### 1. 来源与授权（`sources`）

固定三个受管本机来源，每个来源单独声明可读范围、用途与授权状态：

| `sourceId` | 名称 | 可读范围与用途 | 初始状态 |
|---|---|---|---|
| `source-share` | 主动分享 | 仅处理你手动提交的文本与 `http(s)` 链接元信息，用于记录灵感与研究线索 | `authorized` |
| `source-file` | 本地文件导入 | 仅读取你单次手动选择的 `.md` / `.txt` 纯文本文件内容，不扫描目录 | `authorized` |
| `source-inbox` | 想法收件箱桥接 | 仅在你点击同步时读取当前浏览器 `self.os.inbox.v1` 待处理条目，不改写原收件箱 | `authorized` |

撤销授权（`set_source_auth`，`authorized: false`）时 `policy` 必填（缺失返回 `400`），且允许对已处于 `revoked` 状态的来源再次调用以切换/升级保留策略（如 `keep_history` -> `purge_derived` 或 `delete_all`）。执行后立即将来源置为 `revoked`，此后任何针对该来源的新增写入或重放都返回 `403`：
- `keep_history`：停止新增读取，保留既有原始记录与推断；这些既有本地记录仍允许用户手动更正或标记过期。
- `purge_derived`：停止新增读取，保留既有原始记录与既有审阅记录（供重新授权后恢复），但不再为其生成或保留任何活跃系统推断（并重算跨来源关联）。
- `delete_all`：停止新增读取，彻底删除该来源的全部原始记录，并**级联清理**所有引用被删事件（或因此失去全部证据的主题）的 `reviews` 记录（避免孤儿键与 `overrideText` 残留私人文本），随后重算剩余关联。

重新授权（`authorized: true`）仅恢复后续新增读取，不会找回已按 `delete_all` 删除的数据；对于此前 `purge_derived` 保留下来的原始记录，重新授权后重新纳入推断计算。

### 2. 原文事实层（`events`）

每条成功入库的材料生成唯一来源事件，严格保留原文并与当前确认事实分开：
- **来源与类型强制配对**：`source-share` 仅允许 `text` | `link`（`kind === 'link'` 时必填合法 `http:`/`https:` `url`）；`source-file` 仅允许 `file`；`source-inbox` 仅允许 `inbox`（必填非空 `externalId`）。非法配对或多余字段返回 `400`。
- `id`：UUID
- `sourceId`：`source-share` | `source-file` | `source-inbox`
- `kind`：`text` | `link` | `file` | `inbox`
- `externalId`：可选外部标识（`source-inbox` 必填原收件箱条目 `id`；`source-file` 可记录文件名）
- `dedupeKey`：确定性去重键。归一化规则：将 `\r\n` / `\r` 统一为 `\n` 后 `trim()`；省略 `title` 时先按正文首行截断补全再参与归一化；`url` 经 `new URL()` 归一化为 `.href`（无则为 `''`）。`source-inbox` 使用 `source-inbox:<externalId>`；其余来源使用 `sourceId + ':' + sha256(normalizedTitle + '\n' + normalizedRawContent + '\n' + normalizedUrl)`。重复提交相同材料返回 `200` 及 `{ deduplicated: true, event, snapshot }`，不产生重复条目。
- `title`：纯文本标题（1 ~ 120 字符；省略时取归一化正文首行截断至 120 字）
- `rawContent`：原始不可变文本（1 ~ 32,768 字符），始终保留用于溯源对照
- `url`：可选，仅允许 `http:` 或 `https:` 合法 URL，长度上限 2,048 字符
- `factText`：当前生效的事实文本（1 ~ 32,768 字符，初始等于 `rawContent`，可被更正）
- `factStatus`：`active` | `corrected` | `stale`；对 `stale` 事件调用 `correct_event` 返回 `409`（需先恢复再更正）；从 `stale` 恢复为活跃状态（`set_event_status(..., 'active')`）时按 `factText !== rawContent ? 'corrected' : 'active'` 还原，不丢失「已更正」标识。
- `correctionNote`：最近一次更正说明（可选，0 ~ 500 字符）
- `createdAt` / `capturedAt` / `updatedAt`：ISO 时间戳

### 3. 确定性推断层（`inferences`，严格与事实层分离）

由纯函数 `deriveInferences(events, sources, reviews)` 每次在状态变更后确定性重算：
- 仅纳入满足 `factStatus !== 'stale'` 且所属来源未处于 `revoked + purge_derived` 状态的事件。
- 每条推断同时具备稳定 `key` 与语义指纹 `signature`：
  1. **主题推断（`kind: 'topic'`）**：对中英文混合正文与标题做确定性分词与停用词过滤，提取关键主题词（中文 2-4 字词组 / 领域词 + 英文 2+ 字符词元），每个活跃事件最多 5 个主题，汇总为带出处 `evidenceEventIds` 的主题记录；`key = 'topic:' + normalizedTopic`，`signature = normalizedTopic`。
  2. **跨条目关联（`kind: 'relation'`）**：两条活跃事件共享 ≥ 1 个有效主题词或同一 URL 主机名时，生成无向去重关联，记录共享标签、来源事件 `evidenceEventIds: [a, b]` 与确定性置信度（`0.45 ~ 0.95`）；`key = 'relation:' + sortedIds.join(':')`，`signature = sha256(sortedSharedSignals.join('|'))`。
  3. **潜在冲突提示（`kind: 'conflict'`）**：两条活跃事件共享至少 1 个有效主题词，且在肯定/否定取向词表上存在明显对立（例如一方含「采用 / 优先 / 推荐 / 保留 / 有效」，另一方含「避免 / 弃用 / 不要 / 不推荐 / 失效 / 取消」）时，生成冲突提示并指向双方 `evidenceEventIds`；`key = 'conflict:' + sortedIds.join(':')`，`signature = sha256(sortedSharedTopics.join('|') + '#' + polarityPair)`。
- **用户审阅（`reviews`）**：按 `{ key, signature, evidenceEventIds, decision, overrideText, updatedAt }` 持久化保存：
  - `review_inference` 必须校验 `inferenceKey` 命中当前活跃/可见推断（未命中返回 `404`）；`decision === 'edit'` 必填非空 `text`（1 ~ 500 字符）；`confirm` / `reject` 禁止附带非空 `text`（否则返回 `400`）。
  - `confirm`：标记为「本人已确认」（`status: 'confirmed'`），与未确认的「系统推断」视觉明确区分。
  - `reject`：标记为「已否决」（`status: 'rejected'`），后续重算或重启只要 `signature` 未变都不会复活该推断。
  - `edit`：修改推断显示文案（`overrideText`），同时标记为已确认。
- **更正传播与指纹校验**：
  - 审阅仅在 `review.key === inf.key && review.signature === inf.signature` 同时满足时生效。当用户调用 `correct_event` 修改某条事件的 `factText` 或调用 `set_event_status(..., 'stale')` 标为过期后，引擎立即重算全部推断：不再成立的旧推断自动消失，支撑语义已改变的关联/冲突生成新 `signature` 从而不再误套用旧审阅，且失配旧审阅随本次落盘清理。

### 4. 持久化、坏档隔离与并发

- 文件路径：`.local/memory-<port>.json`，格式含 `version: 1`、`revision`（单调非负整数，仅随成功原子落盘递增）、`sources`、`events`、`reviews`、`digest`（`sha256`）。
- 写入使用同目录 `.tmp` 文件 `flush: true` 后 `renameSync` 原子替换。
- **独立故障隔离**：`createMemoryStore` 启动读档或校验失败时必须在内部捕获并进入自身的 `storageBlocked: true` 保护态，**绝不向外抛错，绝不阻断 `startStudio`、静态资源或 `/api/spark`**；火花运行时与记忆库各自独立维护 `storageBlocked`。
- **保护态与写失败 HTTP 口径**（对齐 Phase 2 契约）：写盘失败**当次**请求返回 `500` 及 `{ error, snapshot }`（`snapshot.storageBlocked: true`）；此后已处于 `storageBlocked: true` 时的所有写请求统一返回 `409` 及 `{ error }`；错误文案均不含本机文件路径。

## 同源 HTTP 接口契约

在 `src/studio-server.js` 扩展 `/api/memory`（复用现有 `Host`、`Origin`、`Content-Type: application/json`、`no-store`、`nosniff` 校验；`/api/memory` 写请求上限放宽至 `131072` 字节以容纳单次导入的 `.md`/`.txt` 文件，`/api/spark` 保持 `1024` 字节上限及既有所有行为不变）：

- `GET /api/memory`：返回完整记忆快照 `{ version, revision, storageBlocked, error, sources, events, inferences, stats }`。
- `POST /api/memory`：统一动作白名单 `{ action, ... }`（严格校验字段，未知字段返回 `400`）：
  - `ingest`：`{ action: 'ingest', sourceId, kind, title?, content, url?, externalId? }` -> `200` 返回 `{ deduplicated, event, snapshot }`；来源已撤销返回 `403`。
  - `ingest_batch`：`{ action: 'ingest_batch', sourceId: 'source-inbox', items: [{ externalId, title?, content, createdAt? }] }`（1 ~ 50 条，全量先校验白名单，任一条非法整批 `400`；批内 `externalId` 去重，单次原子落盘）-> 返回 `{ addedCount, deduplicatedCount, snapshot }`；来源已撤销返回 `403`。
  - `correct_event`：`{ action: 'correct_event', eventId, factText, note? }` -> 更新事实并重算下游推断，返回 `{ event, snapshot }`（不存在返回 `404`，`stale` 返回 `409`）。
  - `set_event_status`：`{ action: 'set_event_status', eventId, status: 'stale' | 'active' }` -> 标记过期或恢复（按是否更正还原 `corrected`/`active`）并重算推断，返回 `{ event, snapshot }`。
  - `review_inference`：`{ action: 'review_inference', inferenceKey, decision: 'confirm' | 'reject' | 'edit', text? }` -> 校验存在性与参数后持久化审阅结果，返回 `{ snapshot }`。
  - `set_source_auth`：`{ action: 'set_source_auth', sourceId, authorized: boolean, policy?: 'keep_history' | 'purge_derived' | 'delete_all' }` -> 撤销（必填 `policy`）或恢复授权，返回 `{ snapshot }`。

## 工作室 UI 体验（研究室：芽芽 & 布丁）

- 严格按世界模型 `agent-yaya` -> `station` (`stationId`, `roomId`) 与 `agent-pudding` -> `station` (`stationId`, `roomId`) 解析 3D 工位坐标与身份属性，零硬编码。
- **研究室双 2D 标签防遮挡**：研究室两工位水平距离较近，芽芽与布丁的 2D 状态标签使用极简文案（如桌面「感知 · N」/「记忆 · N」，窄屏进一步精简），并在 `placeTags()` 中与房间标签「研究室」及彼此共享碰撞矩形数组（`used`）做确定性错层偏移，确保桌面与 `390×844` 窄屏均零重叠。
- **研究室独立 3D 状态条**：两张书桌（`width: 2`）右侧已摆咖啡杯，芽芽与布丁各自的轻量 3D 状态条置于书桌左前角避开咖啡杯，使用独立 `MeshBasicMaterial`（不被 `batch(g)` 合并）并在 `unmountRoom` 中对称清理，绝不串位、不影响火花或会议/寻路。
- **面板互斥与焦点保护**：`renderBotInspector`、`closePanel`、`renderRoomInspector`、`renderObjectInspector` 统一互斥卸载 `sparkView` 与 `memoryView` 并清理各自 class；局部就地更新校验 `existingPanel.dataset.agentId === id` 并把表单草稿区与只读快照区解耦，确保轮询刷新不丢焦点和滚动位置；输入区与记忆正文显式启用 `user-select: text`。
- **芽芽详情面板（感知与来源授权）**：
  - 主动分享表单（标题、正文、可选链接）
  - 本地 `.md` / `.txt` 文件选择导入按钮
  - 「同步收件箱待处理想法」一键桥接按钮（读取 `self.os.inbox.v1` 待处理条目调用 `ingest_batch`）
  - 来源授权卡片列表：显示每个来源的范围与状态，支持撤销授权（显式选择 `保留历史` / `清除衍生推断` / `彻底删除`）与重新授权。
- **布丁详情面板（记忆库与纠错传播）**：
  - 顶部分区切换：`原文事实` / `系统推断`（含清晰徽标区分「本人原文」「已更正」「已过期」「系统推断」「本人确认」「冲突提示」）。
  - 在「系统推断」中点击任意出处徽标，自动切回并高亮对应原始事实卡片。
  - 每条事实支持内联「更正事实」与「标记过期 / 恢复」；每条推断支持「确认」「修正」「否决」。
  - 局部就地更新 DOM，不丢失输入框焦点与滚动条位置；全部使用 `createElement` + `textContent` 安全渲染（URL 仅在校验为 `http:`/`https:` 后作为外链显示，带 `rel="noopener noreferrer"`）。
- 断线显示离线提示并禁用写操作，重连后自动恢复最新快照；操作指南同步补充本机记忆库与授权边界说明。
