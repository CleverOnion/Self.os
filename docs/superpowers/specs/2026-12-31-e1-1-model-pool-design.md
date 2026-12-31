# E1.1 · 可热插拔 OpenAI 兼容多模型池与微内核预算账本设计规格（R1 定稿）

> 对应 [进化宪章 VISION.md](../../VISION.md)（D12）与 [12 步开发路线 ROADMAP.md](../../ROADMAP.md)（D13）。本版已完整吸收 `E1.1-00` 独立只读设计审查提出的全部 4 项 P0、7 项 P1 与 4 项 P2 修订。

## 1. 目标与边界

将 U0 单配置 `src/engine-provider.js` 升级为**以 OpenAI 兼容 API Key 热插拔配置为一等公民的多模型池与微内核双层预算账本**，为后续 E1.2（自然对话与 Tool Calling）、E1.3（微观/宏观分层双频脉动）与 E3.1（多心智绑定独立模型）提供统一、热生效、防 SSRF、防泄密、防并发透支的大脑底座。

### 明确包含
1. **安全传输边界（`src/safe-http.js`）**：零第三方依赖，基于 Node 内建 `http`/`https` 实现 URL 预检、精确环回例外（含禁止回指工作室自身端口）、全量 A/AAAA DNS 解析私网拦截、DNS-Pinning 绑定连接（保留原 `Host` 与 TLS SNI，防 DNS 重绑定与隐式代理）、禁止所有 3xx 重定向、响应体流式硬字节上限（256 KiB）。
2. **热插拔多模型槽位（Model Pool）**：运行中随时增删改、启停、连通测试多个模型槽位（默认 OpenAI 兼容协议，保留白名单 `local-cli` 与测试专用 `mock` 兼容），严格绑定密钥目的地防跨目标转发。
3. **微内核双层预算账本与单写者原子预占**：全局每日预算（`globalDailyLimit`）+ 单槽位每日预算（`slot.dailyLimit`）双闸门，三入口统一一次同步原子预占，完成仅在最新状态上合并审计与测试结果，绝不回写旧状态冲账。
4. **分层热路由（Routing）**：支持 `defaultSlotId`、`microSlotId`、`macroSlotId` 与 `agentSlotMap`（防原型污染、无悬空引用），无需重启热切换。
5. **E1.2 就绪的 `chatCompletion` 接口**：原生支持 OpenAI `messages[]`、`tools[]`、`tool_calls` 与 `usage` 统计，全路径响应/工具参数/日志脱敏防泄密。
6. **统一「中枢 → 授权与模型池」UI**：主视野提供 OpenAI 兼容热插拔模型池、分层路由热切换与一键连通测试，请求乱序保护与草稿保留；折叠兼容区保留 U0 既有选择器，保障 214 项既有测试 100% 零回归。

### 明确不包含（留待 E1.2 / E1.3）
- 不在本步实现 3D 画布自然对话界面或 Tool-Use 执行循环（属于 E1.2）。
- 不在本步实现后台定时心跳或微观自动反思（属于 E1.3）。
- 不引入第三方 npm 依赖或原生 Anthropic/Gemini 协议（预留 `protocol` 扩展位）。

---

## 2. 安全传输边界与端点规范化（`src/safe-http.js`）

### 2.1 URL 硬预检与端点规范化（`normalizeOpenAiEndpoint(raw, { blockedLoopbackPort })`）
1. **原始文本预检**（早于 `new URL`）：
   - 必须是文本，裁剪后长度 `<= 512`；空串仅在禁用态允许；
   - 拒绝任意控制字符（`[\x00-\x1F\x7F]`）、反斜线 `\`、歧义 `@` 凭据区、`?`（query）与 `#`（fragment，最小安全方案彻底禁止 query/fragment 携密）；
   - 拒绝路径穿越片段（`..`、`.` 单独段）、重复斜杠 `//`、歧义百分号编码（`%2f`、`%5c`、`%00`、`%2e`，大小写不敏感）。
2. **协议、主机与环回端口校验**：
   - 解析 `new URL(trimmed)` 后，再次断言 `!url.username && !url.password && !url.search && !url.hash`；
   - `hostname` 标准化为小写：
     - **精确环回例外**：仅 `127.0.0.1`、`localhost`、`[::1]`（Node `URL.hostname` 对 IPv6 带方括号，校验合法 IPv6 语法）允许 `http:` 或 `https:`；若目标端口（默认 80/443）等于 `blockedLoopbackPort`（工作室自身端口），**硬拒绝 `400`**，防止回指工作室自身；
     - **其余目标**：仅允许 `https:`；若主机是 IP 字面量（IPv4/IPv6），立即经 `isPublicIp(ip)` 校验，非公网一律 `400` 拒绝。
3. **OpenAI 路径规范化（仅修改 `url.pathname`，核验最终 `origin` 不变且最终 URL 长度 `<= 512`）**：
   - 去除 `pathname` 尾随单个 `/`；
   - 若精确以 `/chat/completions` 或 `/completions` 结尾 → 原样保留；
   - 若为空或 `/` → 设为 `/v1/chat/completions`；
   - 若精确以 `/v1` 结尾 → 设为 `/v1/chat/completions`；
   - 其他合法自定义前缀（如 `/openai/v2`）→ 追加 `/chat/completions`；重复保存幂等；
   - v1 迁移的完整既有 `endpoint`（如自定义路径）先过安全预检，不静默篡改既有合法完整路径；若不满足安全规则则拒绝执行并提示重新配置。

### 2.2 DNS Pinning、零重定向与响应体流式上限（`safePostJson`）
1. **DNS 全记录校验**：
   - 对环回主机 `localhost` 固定解析至 `127.0.0.1`（避免系统 hosts 劫持到非环回地址）；对 `127.0.0.1` / `::1` 直接直连对应环回 IP；
   - 对所有非环回 `https:` 域名，通过可注入的 `lookupImpl`（默认 `dns.promises.lookup(host, { all: true, verbatim: true })`）查询**全部 A / AAAA 记录**；若无记录或**任意一条**属于非公网范围（`0.0.0.0/8`、`10.0.0.0/8`、`100.64.0.0/10`、`127.0.0.0/8`、`169.254.0.0/16`、`172.16.0.0/12`、`192.0.0.0/24`、`192.168.0.0/16`、`198.18.0.0/15`、`224.0.0.0/4`、`240.0.0.0/4`、`::`、`::1`、`fc00::/7`、`fe80::/10`、`ff00::/8`、IPv4-mapped `::ffff:*` 或兼容 IPv4 地址），**整次拒绝**（混合答案同样拒绝）。
2. **连接绑定与零跳转**：
   - 默认传输使用 Node 内建 `http.request` / `https.request`（不读取隐式系统代理环境变量）：传入自定义 `lookup` 回调将连接**严格钉死在刚校验过的单一 IP 与 family**，同时保留原始 `Host` 头与 `servername: hostname`（用于 TLS 证书校验与 SNI）；
   - 若收到任何 `300..399` 状态码，立即销毁响应流并返回错误（**零跳转、零第二跳连接**）；
   - 若测试显式注入自定义 `fetchImpl`（保留兼容性），仍须先走 URL 预检 + DNS 校验（如提供 `lookupImpl`），并以 `redirect: 'error'` 调用，同时按流式上限读取响应体。
3. **响应体硬字节上限（256 KiB）**：
   - 无论 `Content-Length` 是否存在，按流式 chunk 累计已读字节；超过 `262144` 字节立即中止连接并返回“响应体过大”错误，绝不把无界响应读入内存再截断。

---

## 3. 多模型池、密钥绑定与防泄密架构（`src/engine-provider.js`）

### 3.1 持久化版本（v2）与 v1 平滑迁移不变量
- 持久化文件按端口隔离（`.local/engine-<port>.json`），单写者作用域即该文件；全局预算作用于本端口持久化档。
- 新落盘格式 `version: 2`，携带 `digest = sha256(JSON.stringify(state))`，采用 `.tmp` + `flush: true` + `renameSync` 原子写盘。
- **v1 平滑迁移**：
  - `restore()` 先按原始去 `digest` 对象严格校验 v1 完整字段与 `digest`；
  - 验证通过后在内存中无损转换为 v2 结构：保留原 `revision`、`usageDate`、`audit`、`globalDailyLimit = v1.dailyLimit`、`globalUsedToday = v1.usedToday`；
  - 唯一兼容目标固定为 `slot-legacy`（或独立 `legacyDraft`）：即使 `v1.provider === 'none'`，也保留其已存 `apiKey`/`model`/`endpoint`/`cliCommand`/`usedToday` 以便继续兼容编辑与清除；若 `v1.provider !== 'none'`，创建 `slot-legacy` 并设 `routes.defaultSlotId = 'slot-legacy'`；
  - **只读 `GET` 绝不修改磁盘文件**（旧文件字节保持不变，直到下一次显式写操作才原子落盘 v2）。
- **v2 启动校验不变量**：
  - 校验唯一 `slot.id`、合法字段类型与长度、`protocol` / `cliCommand` / `allowMock` 门禁、合法 `routes` 引用、合法日期与非负整数（**允许降额后 `usedToday > dailyLimit`**）、`lastTest` 与 `audit` 结构、以及启动时对所有 `openai-compatible` 槽位重验端点安全性；
  - 任意校验失败或未知版本进入 `storageBlocked: true`、默认关闭、绝不覆盖原文件；所有写与执行返回 `409`；运行中首次写盘失败返回 `500`（带最新 `storageBlocked` 快照），后续写/执行返回 `409`。

### 3.2 槽位对象（`slots[]`，上限 20）与密钥目的地绑定
每个槽位持久化字段：
- `id`（`^[a-z0-9][a-z0-9-]{0,31}$`，新建省略时自动生成 `slot-<8hex>`）
- `instanceId`（内部 UUID，新建时生成，用于防止已删槽位复活或同 ID 新建沾染旧测试结果）
- `configGen`（整数，每修改该槽位配置自增 1，用于作废旧在途测试）
- `name`（1~40 字符，纯文本）
- `protocol`（`'openai-compatible'` \| `'local-cli'` \| `'mock'`；编辑已有槽位**禁止跨协议切换**）
- `baseUrl`、`endpoint`（不可同时传规范化后冲突的 `baseUrl` 与 `endpoint`，否则 `400`）
- `model`（0~120 字符；**`upsert_slot` 新增/启用 `openai-compatible` 槽位时必填**；旧无 `action` 的 `configure()` 与 v1 迁移保留 `'default'` 等效回退，确保 `tests/universal-backend.test.js:210-222` 100% 绿）
- `cliCommand`（仅 `local-cli` 白名单 `codex|claude|gemini|ollama`）
- `apiKey`（<= 512 字符，仅持久化于本机文件，**绝不对外投影**）
- `enabled`（boolean）、`dailyLimit`（`1~500`，默认 `20`）、`usedToday`（`>= 0`）、`timeoutMs`（`1000~120000`，默认 `30000`）
- `lastTest`（`null | { seq, at, ok, status, latencyMs, message }`）
- `createdAt` / `updatedAt`

**密钥目的地绑定与环境变量隔离（P0-2 硬规则）**：
1. 任何槽位（含兼容目标）若已有本地存储 `apiKey`，一旦本次更新改变了 `protocol`、规范 `origin` 或规范 `endpoint` 路径，且请求**既未传新 `apiKey` 又未传 `clearApiKey: true`** → **硬拒绝 `400`**，防止旧密钥被静默转发到新目标地址！
2. 环境变量 `SELF_OS_ENGINE_API_KEY` **绝不被普通命名槽位静默继承**：
   - 新建/编辑的普通槽位仅使用自身存储的 `apiKey`，无密钥时不发送 `Authorization` 头；
   - `SELF_OS_ENGINE_API_KEY` 仅作为旧兼容目标 `slot-legacy`（当 `slot-legacy.apiKey === ''`）的受限回退；
   - 快照中每个槽位的 `hasApiKey` 严格反映该槽位本地是否存有密钥（绝不混入环境变量），仅顶层兼容字段 `hasApiKey` 与 `envApiKeyPresent` 清晰标明兼容回退状态；`keyFingerprint` 仅对槽位本地已存密钥生成（长度 >= 8 返回 `...` + 后 4 位；1~7 返回 `***`；空返回 `''`），绝不回传环境密钥或其指纹。

### 3.3 全路径防泄密（P0-3 硬规则）
- **密钥集合**：每次调用收集 **开始时与完成时** 全池所有槽位本地 `apiKey`（含本次期间被删除或轮换的旧 key）与 `process.env.SELF_OS_ENGINE_API_KEY` 的并集，去空、去重、**按长度降序排序**。
- **在截断与落盘之前清洗**：所有错误消息、上游 `content` 回显、CLI 输出、本地路径均先经 `scrubSecrets(text, secrets)` 替换敏感串与路径，再做 UTF-8 安全字节截断。
- **公开字段拦截**：拒绝 `name` / `model` / `baseUrl` 中包含任意已存长密钥（长度 >= 6）的配置保存请求（`400`）。
- **工具参数校验**：若上游返回 `tool_calls` 的 `function.arguments` 包含任意已知密钥，直接拒绝本次响应并返回脱敏错误。
- **`testSlot` 零原文透传**：只返回固定中文枚举文案（如“连通成功”、“鉴权失败（401）”、“接口不存在（404）”、“超时”、“连接被安全策略拒绝”、“上游返回异常”），绝不透传上游响应正文、异常栈或路径。
- **跨模块脱敏**：导出 `engineProvider.sanitizeText(text)` 供 `src/run-engine.js` 对 `run.output`/`run.error` 清洗；`worldFeed` 记录运行动态时**仅记录技能名、命中的槽位/模型与耗时/状态，绝不写入 prompt 原文片段**。

### 3.4 唯一兼容写目标与分层路由（`routes`）
- **唯一兼容目标**：旧无 `action` 的 `configure(input)` 始终唯一读写 `slot-legacy`（及兼容草稿），绝不覆盖或清除用户后来新增的其他命名槽位！
  - 当旧调用传 `provider: 'none'` 时，将兼容槽位停用且将总开关 `enabled` 置为 `false`（除非显式只改其他字段），禁止意外回退到池中其他槽位；
  - 仅在 `slots` 中除 `slot-legacy` 外无其他自定义槽位、且旧调用传 `dailyLimit` 时，才同步 `globalDailyLimit = dailyLimit`，确保旧三并发测试与 U0 单引擎行为 100% 一致；多槽位存在时，旧兼容修改绝不篡改其他槽位和全局预算。
- **路由表 `routes`**：
  - `{ defaultSlotId: string | null, microSlotId: string | null, macroSlotId: string | null, agentSlotMap: Object.create(null) }`；
  - `agentSlotMap` 校验：必须为普通 JSON 对象（非数组、非 null），最多 64 项，拒绝 `__proto__` / `constructor` / `prototype`，键须匹配 `^[a-z0-9][a-z0-9_-]{0,47}$`，值须为当前已存在 `slotId`；`set_routes` 缺省字段保留原值、`null`/空串清除、`agentSlotMap` 若传入则整体替换；
  - 删除槽位时原子清除所有指向该 `slotId` 的路由引用；
  - **路由解析优先级**：显式 `slotId`（必须存在且启用，不回退） → `agentSlotMap[agentId]`（已启用） → `microSlotId`/`macroSlotId`（按 `tier` 且已启用） → `defaultSlotId`（已启用） → 首个已启用槽位 → `403`。预算耗尽（`429`）直接返回 `429`，绝不偷偷切换去烧其他槽位预算！

### 3.5 并发安全、单次原子预占与防重刷（P0-4 & P1-4 硬规则）
- **单入口同步预占**：`execute`、`chatCompletion`、`testSlot` 统一走唯一同步函数 `reserveCall(...)`，绝不嵌套二次预占：
  1. 无 `await` 地检查 `storageError`（`409`）→ `syncUsageDate()`（跨自然日同步归零 `globalUsedToday`、全槽位 `usedToday` 与 `deletedSlotUsageByDate`）；
  2. 检查总开关/路由/在途互斥与冷却（仅对 `testSlot`：单槽在途互斥拒 `409`、全局测试并发上限 2 拒 `429`、单槽冷却默认 3000ms 可测试注入拒 `429`；被拒均零扣费）；
  3. 同步检查 `globalUsedToday < globalDailyLimit` 与 `slot.usedToday < slot.dailyLimit`（超限返回 `429`）；
  4. 同步递增 `globalUsedToday`、`slot.usedToday`、`revision` 并原子 `commit()`；写盘失败返回 `500` 且零出站；
  5. 冻结不可变执行上下文 `{ slotSnapshot, instanceId, configGen, testSeq, startSecrets, usageDateAtStart }` 供异步传输使用。
- **防删建刷预算**：删除槽位时将其当日 `usedToday` 记入 `deletedSlotUsageByDate[slotId]`（跨自然日自动清空）；同日以相同 ID 重建槽位时继承该当日已用次数，且客户端永不可直接写入计数。
- **完成合并回写**：异步传输结束后，**在最新 `state` 上**（绝不覆写旧 `slots`/`routes`/计数）：
  - 若期间跨过午夜，不回退新一日的计数，仅追加 `audit`（上限 100 条）；
  - 对 `testSlot`，仅当最新 `state.slots` 仍含同 `id` 且 `instanceId` 与 `configGen` 一致且 `testSeq > (slot.lastTest?.seq ?? 0)` 时才更新 `lastTest`；否则仅追记 `audit`，绝不复活已删槽位或用旧测试覆盖新结果；
  - 执行一次原子 `commit()`（`revision + 1`）；若此次落盘失败，向上返回 `500` 与最新 `storageBlocked` 快照，绝不谎报成功。
- **`testSlot` 范围限制**：仅支持 `openai-compatible` 与测试态 `mock`（`local-cli` 返回 `400` 明确不支持自动探活，避免副作用）；仅收 `{ action: 'test_slot', slotId }`，固定短探针 `max_tokens: 16`。

### 3.6 `chatCompletion` 契约与结构边界（P1-7）
- 入参：`{ agentId = '', skillId = 'chat', messages, tools, toolChoice, temperature, maxTokens, tier = 'macro', slotId }`；
- 校验 `messages` 非空（1~64 条），每条含合法 `role`（`system|user|assistant|tool`）；
- 上游响应经流式 `256 KiB` 硬限读取后解析 `choices[0].message`：
  - `content` 允许为 `string | null`（当存在有效 `tool_calls` 时可为 `null`），先全集脱敏再按 UTF-8 字符边界安全截断至 `64 KiB`；
  - `tool_calls` 若存在，限制 `<= 16` 条、每条必须有非空 `id` / `function.name` / 合法 JSON 字符串 `function.arguments`（单条 `<= 16 KiB`、**绝不截断**以免半截 JSON 执行，超限直接拒错 `502`）；
  - `usage` 仅提取非负有限整数 `{ promptTokens, completionTokens, totalTokens }`。

---

## 4. HTTP API 契约（`src/studio-server.js`）

保持 `ENGINE_MAX_BYTES = 8192`、同源 `Origin`、精确 `Host`、`application/json`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff` 不变：
- `GET /api/engine`：返回 `engineProvider.snapshot()`（含 `slots`、`routes`、`ledger` 及全部旧兼容字段）。
- `POST /api/engine`：
  - **仅当请求体不含自有属性 `action` 时**：走旧 `engineProvider.configure(body)` 兼容路径，成功直接返回裸 `snapshot`（与 U0 完全一致）；
  - **含自有属性 `action` 时**：严格白名单分发（`upsert_slot`、`delete_slot`、`toggle_slot`、`set_routes`、`set_global_budget`、`test_slot`），未知/空/非法多余字段一律 `400`：
    - 普通 action 成功返回 `200` `{ ok: true, slot?, snapshot }`；
    - `test_slot` 无论上游探测成功或失败（如 `401`/`404`/超时），只要完成探针并记录了 `lastTest` 与预算，均返回 HTTP `200` `{ ok: true, test, snapshot }`（让前端立即刷新账本与失败状态）；仅参数错误 `400`、不存在 `404`、互斥 `409`、限流/预算满 `429` 或存储落盘失败 `500` 返回对应错误码（`500` 附最新 `snapshot`）。
  - 写入 `worldFeed` 的动态均只记录脱敏摘要（槽位名/操作类型/状态），绝不包含密钥或 prompt 原文。

---

## 5. 前端「中枢 → 授权与模型池」UI 契约（`src/universal-host.js` & `src/main.css`）

保持 `?preview=1` 与静态版（`enabled: false`）严格零请求。支持向下兼容接收不含 `slots`/`routes`/`ledger` 的旧版 Mock 快照（降级展示兼容区）。

1. **乱序保护与草稿隔离（P1-6）**：
   - 单调递增 `engineReqSeq` + `snapshot.revision` 防慢 GET 覆盖新 POST；
   - 写操作串行队列 + 局部按钮禁用（不破坏整个面板 DOM）；
   - 维护独立非密表单草稿对象（名称/Base URL/Model/预算/超时/编辑中 `slotId`/折叠态 `legacyOpen`）；**API Key 绝不存入 JS 草稿缓存**，仅存在当前 `<input type="password">` 节点，提交成功或切换编辑槽位时清空；
   - 处于 `storageBlocked: true` 时禁用所有写操作并醒目提示错误。
2. **主视图布局（在 `[data-hub-tab="engine"]` 内）**：
   - **全局账本与总控卡**：保留 `今日已用 X / Y（按本机自然日重置）`、`已配置密钥`/`未配置密钥` 徽标与 `[data-hub-goto-memory]` 引导按钮；新增全局开关 `[data-pool-global-enabled]` 与全局日预算表单 `[data-pool-global-form]`；
   - **分层路由热切换区 `[data-model-routes]`**：`default` / `micro` / `macro` 三个 `<select data-route-select="default|micro|macro">`，即时 `set_routes` 热生效；
   - **模型槽位列表 `[data-model-pool]`**：每卡显示名称、Model ID、协议与端点域名摘要、启停按钮 `[data-slot-toggle]`、密钥指纹（`已存 (...xxxx)` / `未配置`）、槽位日预算 `used / limit`、上次连通测试徽标与延迟 ms、「测试连通」`[data-slot-test]`、「编辑」`[data-slot-edit]`、「删除」`[data-slot-delete]`；
   - **新增/编辑 OpenAI 兼容模型表单 `[data-model-slot-form]`**：名称、Base URL、Model ID、API Key（`type="password"`，编辑时留空保留原密钥，变更地址需重填或勾选清除）、槽位日上限、超时、启用；CLI 仅在兼容区管理，编辑时不可跨协议改写；
   - **折叠兼容区 `<details data-legacy-engine-details>`**：默认折叠（状态跨刷新保留），内部完整保留 `[data-engine-form]`、`[data-engine-field="..."]`、`[data-engine-clear-key]`（旧表单提交只发送变更字段，保留 `apiKey` 空值省略规则），确保 100% 既有测试零破坏；
   - **脱敏审计日志**：展示每条记录的 `slotName`、`tier`、`skillId`、`model`、耗时与状态。
3. **窄屏与美学约束**：卡片、输入框与选择器设置 `min-width: 0`，长 URL/模型名设置 `overflow-wrap: anywhere`，操作按钮支持换行，`390×844` 昼夜模式下无横向溢出、末尾按钮可达、全量纯文本防 XSS。

---

## 6. 验收门禁

1. **回归门禁**：`tests/universal-backend.test.js` 保持零改动且全绿；原 214 项测试零回归。
2. **新增后端测试（`tests/model-pool.test.js` + `tests/studio-server.test.js`）**：
   - `safe-http.js`：假 DNS 解析器与连接桩测试混合公私网、DNS 重绑定第二跳零连接、IPv6/大小写/别名/环回回指自身、真实环回桩 302/307 零跳转、256 KiB 超大响应流中止；
   - 密钥目的地绑定（两个本地桩验证换址拒 `400`、清除、无 key、环境密钥不泄漏到新槽）、全路径泄密扫描（A/B/环境/重叠/短密钥在 200/401/工具参数/run/feed/审计全零明文）；
   - 并发交错（可控 Promise 交错测试/改配置/删建同 ID/跨午夜/逆序完成验证不冲账、不复活、防重刷、`storageBlocked` 500/409）；
   - v1 只读不改字节迁移 + 坏档保护；`agentSlotMap` 原型污染与 65 项拒绝；本地 Mock OpenAI HTTP 服务器实测 `testSlot` 与 `chatCompletion`（含纯 `tool_calls` 与 `usage`）。
3. **新增前端测试（`tests/universal-host.test.js`）**：模型池 CRUD、热切路由、测试连通失败更新账本、慢 GET 晚于 POST 不回退、编辑中切路由保草稿、`storageBlocked` 禁写、旧无 `slots` 快照兼容、XSS 防护。
4. **独立复审 + 真实进程与隔离浏览器综合验收（E1.1-03）**：隔离目录与固定重启端口实测，验证桌面、20 槽/长文本 `390×844` 昼夜无溢出、`?preview=1` 零请求与 `?preset=classic` 兼容。
