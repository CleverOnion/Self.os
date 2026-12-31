# E1.1 · 可热插拔 OpenAI 兼容多模型池与微内核预算账本设计规格

> 对应 [进化宪章 VISION.md](../../VISION.md)（D12）与 [12 步开发路线 ROADMAP.md](../../ROADMAP.md)（D13）。本规格定义 **E1.1** 的完整前后端契约、安全红线、向下兼容策略与验收标准。

## 1. 目标与边界

将 U0 单配置 `src/engine-provider.js` 升级为**以 OpenAI 兼容 API Key 热插拔配置为一等公民的多模型池与微内核双层预算账本**，为后续 E1.2（自然对话与 Tool Calling）、E1.3（微观/宏观分层双频脉动）与 E3.1（多心智绑定独立模型）提供统一、热生效、防泄漏、防透支的大脑底座。

### 明确包含
1. **热插拔多模型槽位（Model Pool）**：在运行中随时增删改、启停、连通性测试多个模型槽位（默认 OpenAI 兼容协议，保留白名单 `local-cli` 与测试专用 `mock` 兼容）。
2. **OpenAI 兼容端点智能规范化与严格 SSRF 防护**：支持用户输入基础路径（如 `https://api.openai.com/v1`、`https://api.deepseek.com`、`http://127.0.0.1:11434/v1`）或完整路径（`.../chat/completions`），自动规范化并严防非 HTTPS 外网、内嵌凭据、302 重定向与内网元数据 SSRF。
3. **微内核双层预算账本与并发原子预占**：全局每日预算（`globalDailyLimit`）+ 单槽位每日预算（`slot.dailyLimit`）双闸门，在任何异步网络调用前同步原子预占，按本机自然日归零。
4. **分层热路由（Routing）**：支持 `defaultSlotId`、`microSlotId`（微观高频轻量）、`macroSlotId`（宏观深度造物）以及 `agentSlotMap`（按单个心智绑定模型槽位），无需重启热切换。
5. **E1.2 就绪的多轮/工具调用接口**：新增 `chatCompletion({ agentId, skillId, messages, tools, toolChoice, temperature, maxTokens, tier, slotId })`，原生支持 OpenAI `messages[]`、`tools[]`、`tool_calls` 与 `usage` 统计。
6. **统一「中枢 → 授权与模型池」UI**：升级中枢引擎面板，把热插拔多模型池、分层路由与一键连通性测试置于主视野，同时以折叠兼容区保留 U0 既有选择器与测试 100% 零回归。

### 明确不包含（留待 E1.2 / E1.3）
- 不在本步实现 3D 画布自然对话气泡或 Tool-Use 执行循环（属于 E1.2）。
- 不在本步实现后台定时心跳或微观自动反思（属于 E1.3）。
- 不引入第三方 npm 依赖或原生 Anthropic/Gemini 协议（D13 锁定 E1.1 首发 OpenAI 兼容协议，保留 `protocol` 扩展位）。

---

## 2. 后端数据模型与持久化协议（`src/engine-provider.js`）

### 2.1 持久化版本与 v1 平滑迁移
- 新写入文件为 `version: 2`，携带顶层 `digest = sha256(JSON.stringify(state))`，采用 `.tmp` + `flush: true` + `renameSync` 原子写盘。
- **向下兼容读取 v1**：若磁盘中存在有效校验和的 `version: 1` 文件，内存中无缝迁移为 v2 结构（若原 `provider !== 'none'`，派生 1 个槽位 `id: 'slot-legacy'` 并设 `routes.defaultSlotId = 'slot-legacy'`，保留 `apiKey`、`endpoint`、`model`、`cliCommand`、`dailyLimit`、`usedToday`、`timeoutMs`、`audit`）；**不立即修改旧文件**，直到下一次显式写入操作才落盘 v2。
- **损坏保护**：JSON 解析失败、版本未知、字段非法或校验和不匹配时，进入 `storageBlocked: true`、默认关闭、保护原文件绝不覆盖，且错误文案绝不泄露磁盘路径。

### 2.2 槽位对象（`slots[]`，上限 20 个）

| 字段 | 规则 | 快照暴露 |
|---|---|---|
| `id` | `^[a-z0-9][a-z0-9-]{0,31}$`（新建留空则生成 `slot-<8hex>`） | 暴露 |
| `name` | 非空文本，1~40 字符 | 暴露 |
| `protocol` | `'openai-compatible'` \| `'local-cli'` \| `'mock'`（`mock` 仅 `allowMock === true` 允许） | 暴露 |
| `baseUrl` | 用户输入的原始地址（`openai-compatible` 适用，<= 512 字符） | 暴露 |
| `endpoint` | 规范化后的最终请求地址（`openai-compatible` 适用） | 暴露 |
| `model` | 模型标识（0~120 字符；`openai-compatible` 启用或测试时必填） | 暴露 |
| `cliCommand` | 白名单 `codex` \| `claude` \| `gemini` \| `ollama`（仅 `local-cli` 适用） | 暴露 |
| `apiKey` | 原始密钥（<= 512 字符，支持环境变量回退） | **绝不暴露** |
| `hasApiKey` | `Boolean(slot.apiKey)`（派生字段） | 暴露 |
| `keyFingerprint` | 长度 >= 8 返回 `...` + 后 4 位；1~7 返回 `***`；空返回 `''`（派生字段） | 暴露 |
| `enabled` | 布尔值 | 暴露 |
| `dailyLimit` | 整数 `1 ~ 500`（默认 `20`） | 暴露 |
| `usedToday` | 整数 `>= 0`，跨本机自然日归零 | 暴露 |
| `timeoutMs` | 整数 `1000 ~ 120000`（默认 `30000`） | 暴露 |
| `lastTest` | `null` 或 `{ at, ok, status, latencyMs, message }`（`message` 严格脱敏） | 暴露 |
| `createdAt` / `updatedAt` | ISO 时间戳 | 暴露 |

### 2.3 OpenAI 端点校验与规范化（`normalizeOpenAiEndpoint`）
1. **SSRF 与格式硬校验**：
   - 仅允许 `https://` 或本机环回主机（`127.0.0.1`、`localhost`、`::1`、`[::1]`）的 `http://`；
   - 禁止 `url.username` 或 `url.password`；禁止控制字符；长度 `<= 512`；
   - 网络请求强制 `redirect: 'error'`（阻断 302 跳转至内网或云元数据地址 `169.254.169.254`）。
2. **规范化规则**：解析 `URL` 后，去除 `pathname` 尾随斜杠：
   - 若已以 `/chat/completions` 结尾 → 保持原样；
   - 若为空或 `/` → 设为 `/v1/chat/completions`；
   - 若以 `/v1` 结尾 → 拼接 `/chat/completions`；
   - 若已包含 `/chat/` 或以 `/completions` 结尾 → 保持原样；
   - 其他路径（如 `/openai/v2`）→ 拼接 `/chat/completions`；保留原 `search` 参数。

### 2.4 分层路由（`routes`）与解析优先级
- 结构：`{ defaultSlotId: string | null, microSlotId: string | null, macroSlotId: string | null, agentSlotMap: Record<string, string> }`（`agentSlotMap` 最多 64 条）。
- 删除槽位时，微内核自动清理 `defaultSlotId`、`microSlotId`、`macroSlotId` 与 `agentSlotMap` 中指向该槽位的引用，防止悬空引用。
- 路由解析顺序 `resolveSlot({ slotId, agentId, tier = 'macro' })`：
  1. 若调用方显式指定 `slotId`：必须存在（否则 `404`）且 `enabled === true`（否则 `403`），**绝不静默回退**到其他模型；
  2. 若 `agentId` 命中 `routes.agentSlotMap[agentId]` 且目标槽位已启用 → 选中；
  3. 若 `tier === 'micro'` 且 `routes.microSlotId` 已启用 → 选中；若 `tier === 'macro'` 且 `routes.macroSlotId` 已启用 → 选中；
  4. 若 `routes.defaultSlotId` 已启用 → 选中；
  5. 若池中仍有其他已启用槽位 → 选中首个已启用槽位；
  6. 否则返回 `403`（无可用已启用模型槽位）。

### 2.5 双层预算账本与向下兼容快照
- **双层预算预占**：每次 `execute`、`chatCompletion` 或 `testSlot` 在任何异步调用前同步执行 `syncUsageDate()` 并检查：
  - `globalUsedToday < globalDailyLimit`（否则 `429`，提示全局预算已满）；
  - `slot.usedToday < slot.dailyLimit`（否则 `429`，提示该模型槽位预算已满）；
  - 两者同步递增并原子 `commit()` 后才发起网络/CLI 调用。
- **向下兼容字段（保证 U0 全部既有测试 100% 绿）**：
  - `snapshot()` 同时输出旧顶层字段：`version`（保留 `2`，检查旧测试未锁定 `engine.version === 1`）、`revision`、`storageBlocked`、`error`、`enabled`、`provider`、`model`、`endpoint`、`cliCommand`、`hasApiKey`、`dailyLimit`（等于 `globalDailyLimit`）、`usedToday`（等于 `globalUsedToday`）、`usageDate`、`timezone: 'local'`、`timeoutMs`、`audit`；
  - 新增一等字段：`slots`、`routes`、`ledger: { usageDate, timezone: 'local', globalDailyLimit, globalUsedToday, slotCount, enabledSlotCount }`；
  - 旧无 `action` 的 `configure(input)` 继续完全兼容：同步维护 `slot-legacy`（或首个默认槽位）及全局 `enabled`/`globalDailyLimit`（若调用方传入 `dailyLimit`，同时更新兼容槽位与 `globalDailyLimit`；若清除密钥则清除兼容槽位密钥）。

### 2.6 `chatCompletion` 与 `testSlot`
- `chatCompletion({ agentId, skillId = 'chat', messages, tools, toolChoice, temperature, maxTokens, tier = 'macro', slotId })`：
  - 校验总开关 `enabled === true`（否则 `403`）、`messages` 为非空合法数组；
  - 通过路由选中槽位并原子预占双层预算；
  - 对 `openai-compatible` 发送标准 OpenAI Chat Completions JSON，解析 `choices[0].message`（兼容 `content` 与 `tool_calls`）及可选 `usage`；`content` 超过 `64 KiB` 自动截断；
  - 错误消息经过 `sanitizeText(msg, secrets)` 清除**所有槽位密钥与环境变量密钥**及本机绝对路径，写入 `audit`（含 `slotId`、`slotName`、`tier`、`action: 'chat'`）。
- `testSlot({ slotId })`：
  - 校验 `slotId` 存在（否则 `404`）、非 `storageBlocked`（否则 `409`）；
  - 对 `openai-compatible` 要求已有合法 `endpoint` 与非空 `model`（否则 `400`）；对 `local-cli` 要求白名单命令；对 `mock` 要求 `allowMock === true`；
  - **受双层预算原子预占管控**（超限返回 `429`）；即使全局或该槽位暂未开启，也允许主人主动测试连通性以先验后开；
  - 发送极简探活请求（`max_tokens: 16`，`messages: [{ role: 'user', content: 'Reply with OK.' }]`），记录 `lastTest = { at, ok, status, latencyMs, message }` 与 `audit`（`action: 'test'`），返回 `{ ok: true, status: 200, test: lastTest, snapshot }`。

---

## 3. HTTP API 契约（`src/studio-server.js`）

复用现有 `/api/engine`（严格保留同源 `Origin`、精确 `Host`、`application/json`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、`ENGINE_MAX_BYTES = 8192`）：

- `GET /api/engine`：返回 `engineProvider.snapshot()`（含 `slots`、`routes`、`ledger` 及全部旧兼容字段）。
- `POST /api/engine`：
  - 无 `action` 字段 → 走旧 `engineProvider.configure(body)` 兼容路径；
  - 有 `action` 字段 → 严格白名单分发：
    - `upsert_slot`：`{ action: 'upsert_slot', id?, name, protocol?, baseUrl?, endpoint?, model?, cliCommand?, apiKey?, clearApiKey?, enabled?, dailyLimit?, timeoutMs? }`
    - `delete_slot`：`{ action: 'delete_slot', slotId }`
    - `toggle_slot`：`{ action: 'toggle_slot', slotId, enabled }`
    - `set_routes`：`{ action: 'set_routes', defaultSlotId?, microSlotId?, macroSlotId?, agentSlotMap? }`
    - `set_global_budget`：`{ action: 'set_global_budget', enabled?, globalDailyLimit? }`
    - `test_slot`：`{ action: 'test_slot', slotId }`（异步返回 `{ test, snapshot }`）
  - 成功操作均追加脱敏 `worldFeed` 动态（绝不记录密钥或 URL 凭据）。

---

## 4. 前端中枢「授权与模型池」UI 契约（`src/universal-host.js` & `src/main.css`）

保持 `?preview=1` 与静态版（`enabled: false`）严格零请求。在「中枢」原 `[data-hub-tab="engine"]` 页签下渲染：

1. **全局总控与预算账本区**：
   - 保留文案 `今日已用 X / Y（按本机自然日重置）` 及密钥徽标（`已配置密钥` / `未配置密钥`）与 `[data-hub-goto-memory]` 引导按钮；
   - 提供全局启用开关（`[data-pool-global-enabled]`）与全局每日总上限输入 + 保存按钮（`[data-pool-global-form]`）。
2. **分层路由热切换区（`[data-model-routes]`）**：
   - 三个即时下拉选择器：`[data-route-select="default"]`（默认模型）、`[data-route-select="micro"]`（微观高频轻量）、`[data-route-select="macro"]`（宏观深度造物）；切换即发 `set_routes` 热生效。
3. **热插拔模型槽位列表（`[data-model-pool]`）**：
   - 卡片展示：槽位名、Model ID、协议与端点域名摘要、启用状态切换按钮（`[data-slot-toggle]`）、密钥指纹（`已存 (...xxxx)` / `未配置`）、槽位今日用量 `used / limit`、最近连通测试状态与耗时（`lastTest`）；
   - 操作按钮：`[data-slot-test]`（测试连通）、`[data-slot-edit]`（加载到上方/下方槽位编辑器热更新）、`[data-slot-delete]`（删除槽位）。
4. **添加 / 编辑模型槽位表单（`[data-model-slot-form]`）**：
   - 字段：名称（`name`）、Base URL（`baseUrl`，提示支持 `https://api.openai.com/v1` 等兼容接口）、Model ID（`model`）、API Key（`type="password"`，编辑时留空保留已存密钥，提供「清除该槽位密钥」复选框）、槽位日上限（`dailyLimit`）、超时（`timeoutMs`）、默认启用（`enabled`）；
   - 提交后自动清空密码框，仅在用户主动输入时发送 `apiKey`。
5. **折叠兼容区（`<details data-legacy-engine-details>`）**：
   - 默认折叠，内部保留 U0 既有 `[data-engine-form]`、`[data-engine-field="..."]` 与 `[data-engine-clear-key]`，兼容本机白名单 CLI 与全部既有单元测试。
6. **脱敏审计日志**：展示每条记录的 `slotName`、`tier`、`skillId`、`model`、耗时与状态。
7. **响应式与昼夜视觉**：桌面与 `390×844` 窄屏下按钮与长 URL 自动换行/截断不溢出，白昼与夜晚主题对比度清晰，全量文本走 `textContent` 防 XSS。

---

## 5. 验收门禁

1. **后端 TDD 专项测试（`tests/model-pool.test.js` + `tests/studio-server.test.js`）**：
   - v1 旧档平滑迁移、损坏档 `storageBlocked` 隔离；
   - OpenAI 端点各种格式规范化 + SSRF 全拦截（外网 HTTP、内嵌凭据、元数据地址、302 跳转）；
   - 多槽位 CRUD、密钥指纹脱敏与全量泄漏扫描（snapshot / error / audit / feed 均零明文）；
   - 并发预占防 TOCTOU（全局上限与单槽位上限双闸门 `429`）；
   - 分层路由优先级（显式 `slotId` 禁回退、`agentSlotMap` > `micro`/`macro` > `default` > 首启用槽位）与删除槽位自动清悬空路由；
   - 本地 Mock OpenAI HTTP 服务器真实端到端测试：`testSlot` 成功与 `401` 失败脱敏、`chatCompletion` 标准文本与 `tool_calls` 解析、`execute` 经由槽位路由执行。
2. **前端测试（`tests/universal-host.test.js` + 新增模型池用例）**：
   - 模型池增删改、热切路由、一键连通性测试展示耗时、留空保密钥、清除密钥、防 XSS、preview 零请求，以及全部 214 项原有测试零回归。
3. **独立代码复审 + 真实进程重启 + 隔离浏览器端到端验收**：
   - 真实启动本地 Mock OpenAI 桩服务 + `studio-server`，在浏览器「中枢 → 授权与模型池」亲手添加两个模型槽位（微观快模型 + 宏观强模型）、点击「测试连通」看到实测延迟、热切微观/宏观路由、执行 `skill.engine-prompt` 命中宏观槽位、刷新及重启服务后密钥指纹与路由完整恢复且零明文泄露；验证 `390×844` 夜间无溢出与 `?preview=1` 零请求。
