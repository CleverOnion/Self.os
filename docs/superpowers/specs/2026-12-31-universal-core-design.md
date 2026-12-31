# U0 · 通用底座一步到位收敛（Universal Core）设计规格

日期：2026-12-31  
分支：`arch/universal-core`  
决策依据：[D11 · 一步到位通用化底座与单核心涌现世界](../../DECISIONS.md)

## 设计目标

把 Self.os 已有的世界引擎、后台运行时、记忆系统与 3D 前端彻底通用化，同时为 Phase 4~7 奠定零返工的通用底座：

1. **单核心极简默认世界 + 真实 3D 涌现**：默认启动只有中央广场（`room-meeting`）+ 核心中枢（`room-core`）+ 1 个核心内核（`agent-core` / 「核心 · 调度内核」）；保留经典 6 人 4 房为 `?preset=classic` 可选预设与旧测试兼容；涌现成员真正出现在 3D 空间中并可自动分配或无碰撞新建工坊与连桥，3D 外观全数据驱动。
2. **通用 Skill & Run 协议**：所有能力以自描述 Skill 清单声明（含 `inputSchema` 与 `outputKind`）；「迷宫批量实验」降级为普通可替换示例 Skill，新增参数化「记忆检索摘要」与受预算管控的「本地引擎推理」Skill，验证声明式表单与通用结果渲染。
3. **世界级共享记忆与统一授权/引擎中心**：记忆库与授权从角色抽屉升格为工作室共享基础设施（顶部「记忆」「授权与引擎」「动态」入口），任意获授权成员也可通过统一协议访问；接入默认关闭、硬预算、白名单防注入、密钥脱敏的本机 `EngineProvider`。
4. **声明式 5 原语前端宿主**：统一实体检视器、Schema 表单与运行控制、通用结果渲染器、统一授权与引擎中心、世界动态时间线；纯静态版（`5173`）与 `?preview=1` 继续严格零 `/api/*` 请求。

---

## 一、通用数据驱动世界模型（UC-01）

### 1. `src/world.js`：单核心极简世界 + 经典预设兼容
- 新增 `createMinimalWorld()`（返回 `version: 1, preset: 'minimal'`）：
  - `rooms`：`room-meeting`（中央广场，圆心 `(0,0)`）+ `room-core`（核心中枢，theme `'core'`，位于 `(0, -4.6)`，尺寸 `4.6 × 3.4`）
  - `stations`：`station-core-main`（位于 `room-core`）
  - `objects`：`desk-core-main`（`kind: 'desk'`, `stationId: 'station-core-main'`, `width: 2.6`, `screen: 4`, `accent: 0x339b76`）+ `board-meeting`
  - `agents`：`agent-core`（name `'核心'`, role `'调度内核'`, `origin: 'core'`, `avatar: { accessory: 'halo' }`, `color: 0x339b76`, `stationId: 'station-core-main'`, `seat: -Math.PI / 2`, `delay: 0`, `task: '监听工作室动态与记忆线索'`, `desc: '统筹感知、记忆与任务调度，按需催生专业成员与工坊。'`）
  - `bridges`：`bridge-core`（连接 `room-core` -> `room-meeting`）
- 保留 `createWorld()` 返回原 4 房 6 人经典世界（零改动，确保所有 Phase 1 测试与 `tests/world.test.js` 100% 绿灯）。
- `indexWorld(world)` 增强：
  - 支持 `room.theme` 新增 `'core'`，支持可选 `agent.avatar: { accessory: 'halo' | 'antenna' | 'ears' | 'none' }` 与 `agent.origin: 'core' | 'seed' | 'emergent'`；
  - 当 `world.preset === 'minimal'` 时，要求存在 `room-meeting` 与 `room-core`（不再强制要求旧 4 房间）；当 `world.preset` 省略或为 `'classic'` 时，维持原有 `legacyIds` 校验不变。
  - `applyLayout` / `legacyLayout`：在 `minimal` 预设下按 `room-core` 默认坐标工作，绝不因缺少旧 4 房而抛错。

### 2. `src/world-builder.js`：涌现 Agent 与工坊空间生长原语
- 新增纯/会话操作 `addEmergentAgent(params)` 与 `removeEmergentAgent(agentId)`：
  - `addEmergentAgent({ id, name, role, desc, color, accessory, roomId, createWorkshop = true, workshopName })`：
    - 校验 `id` 格式与全局唯一性；
    - 若未指定可用空工位且 `createWorkshop !== false`，自动调用 `findOpenRoomSlot` 在无碰撞空位创建专属工坊（`room-ws-*`）+ 连桥 + 独立工位（`station-<id>`）+ 书桌（`desk-<id>`）；若指定了已有非会议房间且该房间内有可放工位空间，也可直接入驻；
    - 自动为所有活跃成员重新均匀分布圆桌 `seat` 角度，确保任意数量（1~12 位）成员开会时均沿圆桌外圈就座不重叠；
    - 完整纳入 `undo` / `redo` 历史栈！
  - `removeEmergentAgent(agentId)`：
    - 保护内置核心/种子成员（`agent-core` 与 `classic` 6 位种子不可移除）；
    - 移除该成员、其专属工位与书桌；若其所在自定义工坊已无其他成员和自定义物件，则连同该空工坊与连桥一并干净回收（保留撤销能力）。

### 3. `src/agent-navigation.js`：动态成员集合支持
- `createAgentDirector(world)` 的 `syncWorld(nextWorld)` 升级为支持成员动态增删：
  - 新增成员自动初始化在其归属工位（`WORKING` / `settled`），立即支持跨桥寻路、派遣、召回与圆桌开会；
  - 被移除成员从导航状态表清理，不残留幽灵代理；
  - 开会圆桌座位按最新 `world.agents` 动态计算，支持 1 位到 12 位成员平滑集合与返回。

---

## 二、通用后端协议与受控本机引擎（UC-02）

### 1. `src/skill-registry.js`（自描述技能清单）
定义冻结的通用 Skill 结构：`{ id, name, description, category, capabilityId, inputSchema, outputKind, requiresEngine, resumable, executorId? }`：
- **`skill.maze-batch`**：`category: 'run'`, `capabilityId: 'skill.maze-batch'`, `resumable: true`, `executorId: 'maze-batch'`, `inputSchema: []`, `outputKind: 'metrics'`（将原迷宫批量实验收编为普通可插拔 Skill 插件，同时映射到兼容能力 `task.runner:maze-batch`）。
- **`skill.memory-query`**：`category: 'memory'`, `capabilityId: 'skill.memory-query'`, `resumable: false`, `inputSchema: [{ key: 'query', label: '检索关键词', type: 'text', required: true, maxLength: 120, placeholder: '例如：迷宫、奖励、探索率' }, { key: 'includeStale', label: '包含已过期条目', type: 'select', options: [{ value: 'no', label: '仅活跃条目' }, { value: 'yes', label: '包含已过期' }], defaultValue: 'no' }]`, `outputKind: 'markdown'`（纯本地确定性检索记忆库并生成带出处的结构化 Markdown 摘要，100% 离线可复现！）。
- **`skill.engine-prompt`**：`category: 'engine'`, `capabilityId: 'skill.engine-prompt'`, `resumable: false`, `requiresEngine: true`, `inputSchema: [{ key: 'prompt', label: '任务说明', type: 'textarea', required: true, maxLength: 4000, placeholder: '描述想让本机推理引擎分析或起草的问题…' }, { key: 'contextMode', label: '附加本地记忆事实', type: 'select', options: [{ value: 'none', label: '不附加记忆' }, { value: 'facts_only', label: '仅附加活跃事实标题（最多 5 条）' }], defaultValue: 'none' }]`, `outputKind: 'markdown'`（调用受控 `EngineProvider`，严格受启用开关与日限额约束）。

同时在 `src/capability-registry.js` 中将上述 Skill ID 与记忆总线能力（`memory.intake`、`memory.curate`）纳入统一目录，并支持 `agent-core` 作为默认核心内核持有全部基础能力，使其可按需派生任意合法子集的涌现 Agent！

### 2. `src/engine-provider.js`（受控本机智能引擎适配器）
- 持久化至 `.local/engine-<port>.json`（`.tmp` 刷盘 + `renameSync` + `sha256` + 独立 `storageBlocked`）。
- **默认完全关闭**：`{ enabled: false, provider: 'none', model: '', endpoint: '', cliCommand: '', dailyLimit: 20, usedToday: 0, usageDate: 'YYYY-MM-DD', timeoutMs: 30000, audit: [] }`。
- **支持 4 种模式**：
  - `none`：未启用，调用时返 `403`（`尚未启用本机推理引擎，请在「授权与引擎」中配置并启用。`）。
  - `local-cli`：严格白名单可执行命令（仅允许 `codex` / `claude` / `gemini` / `ollama`，参数通过数组传入 `spawn(..., { shell: false })`，禁止任何 shell 拼接注入，强制超时与输出上限 64 KiB）。
  - `openai-compatible`：用户显式配置的本机网关（如 `http://127.0.0.1:11434/v1/chat/completions`）或 HTTPS 端点 + API Key（支持通过环境变量 `SELF_OS_ENGINE_API_KEY` 或本地受保护配置写入；**GET 接口与审计日志永远不回传明文 `apiKey`，仅返回 `hasApiKey: boolean`**！）。
  - `mock`：仅供测试注入的确定性本地适配器（生产 HTTP 配置默认拒绝 `mock`，除非测试显式传入 `allowMock: true`）。
- **硬预算与跨日重置**：按 UTC/本地自然日自动清零 `usedToday`；每次调用前检查 `enabled === true` 且 `usedToday < dailyLimit`（超限返 `429` `已达到今日推理调用上限，可调整预算或明日再试。`）；记录结构化审计条目（最多保留最近 100 条），不含密钥与本机路径。

### 3. `src/run-engine.js` & `src/world-feed.js` & `src/studio-server.js`
- **`src/run-engine.js`**：
  - 统一管理所有 Skill 的运行记录（`.local/runs-<port>.json`，独立 `storageBlocked`）：
    - 对 `resumable: true` 的 Skill（如 `skill.maze-batch`）桥接至 `taskEngine`，暴露统一的 `GET/POST /api/runs` 视图与控制（`start`/`pause`/`resume`/`cancel`）；
    - 对单次参数化 Skill（如 `skill.memory-query`、`skill.engine-prompt`）先校验 Agent 权限（无权限 `403`）、按 `inputSchema` 严格校验输入（非法 `400`）、校验引擎预算（超限 `429` / 未启 `403`），执行后落盘带 `outputKind` 与 `output` 的运行结果（最多保留最近 50 条单次运行记录）。
- **`src/world-feed.js`**：
  - 持久化轻量世界动态时间线（`.local/feed-<port>.json`，最多保留最近 100 条事件）：记录涌现成员诞生/退休、能力变更、Skill 运行完成/失败、记忆冲突/撤权、引擎授权/限额变更。
- **扩展 `src/studio-server.js`**（完全保留 `/api/spark`、`/api/memory`、`/api/runtime`、`/api/tasks` 向后兼容，所有 189 项既有测试零回归）：
  - `GET /api/skills` -> 完整自描述 Skill 清单
  - `GET /api/runs` / `POST /api/runs`（16 KiB 上限）-> 统一运行提交、控制与历史查询
  - `GET /api/engine` / `POST /api/engine`（8 KiB 上限）-> 查询脱敏配置/审计日志、配置并启停引擎、调整日预算
  - `GET /api/feed` -> 返回最新世界动态时间线
  - `POST /api/runtime` 扩展支持 `preset` 感知（初始化时可包含 `agent-core` 并支持涌现成员带上 `avatar` 与 `workshop` 元信息持久化，以便刷新页面后 3D 世界完整还原所有涌现成员与工坊！）。

---

## 三、声明式 5 原语前端宿主与实时 3D 涌现（UC-03）

### 1. 默认单核心画布与经典预设切换
- `src/entry.js` 启动时检查 URL 参数 `preset`：
  - 默认（无参数或 `?preset=minimal`）加载 `createMinimalWorld()`（1 个核心内核 `核心` + 核心中枢 + 中央广场）；
  - `?preset=classic` 加载 `createWorld()`（经典 4 房 6 人样板）；
  - 顶部或操作指南提供清晰切换提示；
  - 3D 机器人建模彻底移除 `if (id === 'agent-yaya')` / `if (id === 'agent-spark')` 硬编码，统一按 `agent.avatar?.accessory`（`halo` / `antenna` / `ears` / `none`）渲染！
- **实时 3D 涌现与退休渲染**：
  - 当运行时注册表出现新的活跃 `emergent` Agent（尚未在 3D 场景中）时，`entry.js` 自动通过 `world-builder` 的 `addEmergentAgent` 为其分配/新建工坊、连桥、书桌并动态挂载 3D 机器人模型，同步 `agentDirector.syncWorld(studio)`，新成员立刻可点击、派遣、开会与执行 Skill！
  - 当 `emergent` Agent 退休时，3D 场景自动卸载其模型与空工坊并同步导航。

### 2. 5 个通用 UI 原语（`src/universal-host.js`）
1. **顶部世界级入口**（仅运行时启用，`?preview=1` 与静态 `5173` 零显示零请求）：
   - `记忆` 按钮 -> 打开世界级共享记忆抽屉（复用 `memory-view` 的 `intake` + `curate` 双槽位，不再被关在某角色详情里！）
   - `授权与引擎` 按钮 -> 打开统一授权与引擎预算中心（集中管理 3 个记忆来源授权、配置本机 `EngineProvider` 与日预算、查看调用审计）
   - `动态` 按钮 -> 打开世界动态时间线（`/api/feed`）
2. **通用实体检视器（任意成员：核心或涌现成员）**：
   - 展示身份、来源（`核心内核` / `种子成员` / `涌现成员`）、父级与权限边界、位置状态；
   - **「能力与技能」绑定区**：动态勾选/取消该成员允许使用的能力与 Skill；
   - **「涌现新成员」轻量表单**（在核心或有子集能力的成员面板内）：输入名字、职责、选外观与能力子集，一键派生真正出现在 3D 画布的新 Agent + 专属工坊（涌现成员自身提供「退休成员」按钮）。
3. **Schema 驱动表单与通用运行控制（`renderSchemaForm`）**：
   - 读取 `/api/skills` 中成员已获授权的 Skill，按 `inputSchema` 动态渲染输入框/文本域/下拉框与运行/暂停/继续/取消按钮，无需为每个新 Skill 手写独立前端模块！
4. **通用结果渲染器（`renderRunResult`）**：
   - 按 `outputKind` 统一安全渲染：`metrics`（指标卡 + 柱状分布 + 复现示例）、`markdown`（安全纯文本分段/标题/出处列表）、`json`、`log`（并预留 Phase 4 `sandbox-app` 沙箱视口槽位）。
5. **纯静态与 `?preview=1` 零请求隔离**、键盘可达性、昼夜模式对比度与 `390×844` 移动端全适配。
