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

### 1. `src/world.js`：单核心极简世界 + 预设统一保护 + 经典兼容
- 新增 `createMinimalWorld()`（返回 `version: 1, preset: 'minimal'`）：
  - `rooms`：`room-meeting`（中央广场，圆心 `(0,0)`）+ `room-core`（核心中枢，theme `'core'`，位于 `(0, -4.6)`，尺寸 `4.6 × 3.4`）
  - `stations`：`station-core-main`（位于 `room-core`）
  - `objects`：`desk-core-main`（`kind: 'desk'`, `stationId: 'station-core-main'`, `width: 2.6`, `screen: 4`, `accent: 0x339b76`）+ `board-meeting`
  - `agents`：`agent-core`（name `'核心'`, role `'调度内核'`, `origin: 'core'`, `avatar: { accessory: 'halo' }`, `color: 0x339b76`, `stationId: 'station-core-main'`, `seat: -Math.PI / 2`, `delay: 0`, `task: '监听工作室动态与记忆线索'`, `desc: '统筹感知、记忆与任务调度，按需催生专业成员与工坊。'`）
  - `bridges`：`bridge-core`（连接 `room-core` -> `room-meeting`）
- 导出 `getBuiltInRoomIds(world)` 与 `isProtectedRoomId(roomId, world)`（包含 `hub.id`、当前预设内置房及 `room-core`），供 `layout-store.js`、`custom-world-store.js`、`world-builder.js` 与 `entry.js` 统一复用，彻底消除 4 处硬编码 4 房间数组。
- 保留 `createWorld()` 返回原 4 房 6 人经典世界（零改动，确保所有 Phase 1 测试与 `tests/world.test.js` 100% 绿灯）。
- `indexWorld(world)` 增强：
  - 支持 `room.theme` 新增 `'core'`，支持可选 `agent.avatar: { accessory: 'halo' | 'antenna' | 'ears' | 'none' }`、`agent.origin: 'core' | 'seed' | 'emergent'` 及 `room.emergent` / `room.ownerAgentId`；
  - 当 `world.preset === 'minimal'` 时，要求存在 `room-meeting` 与 `room-core`（不再强制要求旧 4 房间）；当 `world.preset` 省略或为 `'classic'` 时，维持原有 `legacyIds` 校验不变。
  - `applyLayout(index, portrait)`：在 `minimal` 预设下为 `room-core` 提供明确桌面 `(0, -4.6)` 与竖屏 `(0, -5.6)` 默认坐标，避免 `Math.sign(0)` 失真且不因缺少旧 4 房抛错；在 `src/studio-finish.js` 为 `theme: 'core'` 增加独立织物映射。

### 2. `src/layout-store.js` & `src/custom-world-store.js`：预设存档隔离与涌现工坊防双存
- `createLayoutStore` 与 `createCustomWorldStore` 接受可选 `preset = 'classic'` 参数（默认 `'classic'` 保持旧键与全部旧测试 100% 兼容）：
  - `classic`：沿用 `self.os.layout.v1.desktop/portrait`（含旧键迁移）与 `self.os.world.custom.v1`；
  - `minimal`：使用独立键 `self.os.layout.minimal.v1.desktop/portrait`（不做旧 4 房迁移）与 `self.os.world.custom.minimal.v1`，彻底避免新旧预设互相误触损坏保护态。
- `layout-store.js` 改为动态读取当前世界的 `getBuiltInRoomIds(world)`（不再硬要求 4 房）；`custom-world-store.js` 保护 `isProtectedRoomId` 并在 `extractCustomWorld` 中**跳过涌现归属工坊**（`room.emergent === true` 或 `room.ownerAgentId` 非空），确立 `runtimeRegistry` 为涌现成员及其专属工坊的单一事实来源（SSOT），杜绝刷新重复建房或 `duplicate id`。

### 3. `src/world-builder.js`：涌现 Agent 与工坊空间生长原语
- 使用 `isProtectedRoomId(id, world)` 保护内置房（含 `room-core`），不再将其计入 `customRoomCount`。
- 新增纯/会话操作 `addEmergentAgent(params)` 与 `removeEmergentAgent(agentId)`：
  - `addEmergentAgent({ id, name, role, desc, color, accessory, roomId, workshop, createWorkshop = true, workshopName })`：
    - 校验 `id` 格式与全局唯一性；
    - 若传入已持久化的精确 `workshop` 坐标则优先按原坐标无碰撞挂载（发生碰撞时安全回退 `findOpenRoomSlot`），否则自动寻找空位创建专属涌现工坊（标记 `emergent: true, ownerAgentId: id`）+ 连桥 + 工位（`station-<id>`）+ 书桌（`desk-<id>`）；
    - 自动为所有活跃成员重新均匀分布圆桌 `seat` 角度，确保任意数量（1~12 位）成员开会均沿圆桌外圈就座不重叠；
    - 完整纳入 `undo` / `redo` 历史栈！
  - `removeEmergentAgent(agentId)`：
    - 保护内置核心/种子成员（`agent-core` 与 `classic` 6 位种子不可移除）；
    - 移除该成员、其专属工位与书桌；若其所在涌现工坊已无其他成员和自定义物件，则连同该空工坊与连桥一并干净回收。

### 4. `src/agent-navigation.js`：动态成员集合支持
- `createAgentDirector(world)` 的 `syncWorld(nextWorld)` 升级为支持成员动态增删：
  - 新增成员自动初始化在其归属工位（`WORKING` / `settled`），立即支持跨桥寻路、派遣、召回与圆桌开会；
  - 被移除成员从导航状态表清理，不残留幽灵代理；
  - 开会圆桌座位按最新 `world.agents` 动态计算，支持 1 位到 12 位成员平滑集合与返回。

---

## 二、通用后端协议与受控本机引擎（UC-02）

### 1. `src/skill-registry.js` & `src/runtime-registry.js`（自描述技能与跨预设 SSOT 注册表）
- 定义冻结的通用 Skill 结构：`{ id, name, description, category, capabilityId, inputSchema, outputKind, requiresEngine, resumable, executorId? }`：
  - **`skill.maze-batch`**：`category: 'run'`, `capabilityId: 'skill.maze-batch'`, `resumable: true`, `executorId: 'maze-batch'`, `inputSchema: []`, `outputKind: 'metrics'`（将原迷宫批量实验收编为普通可插拔 Skill 插件，与兼容能力 `task.runner:maze-batch` 互通）。
  - **`skill.memory-query`**：`category: 'memory'`, `capabilityId: 'skill.memory-query'`, `resumable: false`, `inputSchema: [{ key: 'query', label: '检索关键词', type: 'text', required: true, maxLength: 120, placeholder: '例如：迷宫、奖励、探索率' }, { key: 'includeStale', label: '包含已过期条目', type: 'select', options: [{ value: 'no', label: '仅活跃条目' }, { value: 'yes', label: '包含已过期' }], defaultValue: 'no' }]`, `outputKind: 'markdown'`（纯本地确定性检索记忆库并生成带出处的结构化 Markdown 摘要，排除 `revoked` 策略清理项）。
  - **`skill.engine-prompt`**：`category: 'engine'`, `capabilityId: 'skill.engine-prompt'`, `resumable: false`, `requiresEngine: true`, `inputSchema: [{ key: 'prompt', label: '任务说明', type: 'textarea', required: true, maxLength: 4000, placeholder: '描述想让本机推理引擎分析或起草的问题…' }, { key: 'contextMode', label: '附加本地记忆事实', type: 'select', options: [{ value: 'none', label: '不附加记忆' }, { value: 'facts_only', label: '仅附加活跃事实标题（最多 5 条）' }], defaultValue: 'none' }]`, `outputKind: 'markdown'`（`facts_only` 严格仅读取活跃且所属来源未撤销的事实标题并截断单条长度）。
- **`src/runtime-registry.js` 跨预设与涌现 SSOT**：
  - 默认统一初始化 `agent-core`（`origin: 'core'`，持有全部基础能力与 Skill）+ 6 位 `origin: 'seed'` 成员（保持原能力不变，189 项旧测试 100% 兼容）；`VALID_ORIGINS` 扩展为 `['core', 'seed', 'emergent']`，`retireAgent` 保护所有 `origin !== 'emergent'` 成员。
  - 静态工位白名单取 `minimal ∪ classic` 仅约束 `core`/`seed`；对 `origin === 'emergent'` 允许 `stationId` 为 `null` 或符合 `isValidId` 的动态工位 ID，并持久化可选 `avatar: { color, accessory }` 与 `workshop: { roomId, name, x, z, yaw, width, depth, wallSide, wall, accent, stationId, deskId }` 作为涌现空间 SSOT。

### 2. `src/engine-provider.js`（受控本机智能引擎适配器）
- 持久化至 `.local/engine-<port>.json`（`.tmp` 刷盘 + `renameSync` + `sha256` + 独立 `storageBlocked`）。
- **默认完全关闭**：`{ enabled: false, provider: 'none', model: '', endpoint: '', cliCommand: '', dailyLimit: 20, usedToday: 0, usageDate: 'YYYY-MM-DD', timezone: 'local', timeoutMs: 30000, audit: [] }`（按本机自然日重置，UI 明确注明「按本机自然日重置」）。
- **支持 4 种模式与安全防线**：
  - `none`：未启用，调用返 `403`。
  - `local-cli`：严格白名单可执行命令（仅 `codex` / `claude` / `gemini` / `ollama`），使用固定受控参数模板，prompt 通过 `stdin` 传入（禁止用户自定义 CLI flags 防止参数注入），`shell: false`（严禁降级 `shell: true`），输出按 64 KiB 字节上限截断并主动 `kill()`，超时强制中止。
  - `openai-compatible`：**SSRF 防护**：仅允许 `https:`；仅当 hostname 为严格环回地址（`127.0.0.1` / `localhost` / `::1`）时允许 `http:`；禁止 URL 内嵌用户名/密码，请求强制 `redirect: 'error'`；`POST /api/engine` 省略 `apiKey` 时保留已存密钥，仅显式传 `clearApiKey: true` 时清除；支持读取环境变量 `SELF_OS_ENGINE_API_KEY`；**GET 响应、错误文案与审计日志永不回传明文密钥**（仅返回 `hasApiKey: boolean`）。
  - `mock`：仅测试模式（`allowMock: true`）允许。
- **并发防击穿预算预占（reserve-before-execute）**：发起异步调用前同步原子校验并递增 `usedToday` 落盘，彻底消除并发 TOCTOU 穿透 `dailyLimit`（超限返 `429`）；记录结构化审计条目（最多 100 条），不含密钥与本机路径。

### 3. `src/run-engine.js` & `src/world-feed.js` & `src/studio-server.js`
- `src/run-engine.js`（`.local/runs-<port>.json`，独立 `storageBlocked`）、`src/world-feed.js`（`.local/feed-<port>.json`，独立 `storageBlocked`）与 `src/studio-server.js`：
  - 新增 `GET /api/skills`、`GET/POST /api/runs`（16 KiB 上限）、`GET/POST /api/engine`（8 KiB 上限）、`GET /api/feed`；
  - 完全保留 `/api/spark`、`/api/memory`、`/api/runtime`、`/api/tasks` 向后兼容，所有 189 项既有测试零回归。

---

## 三、声明式 5 原语前端宿主与实时 3D 涌现（UC-03）

### 1. 默认单核心画布、动态圆桌座位与实时 3D 涌现
- `src/entry.js` 启动时检查 URL 参数 `preset`：
  - 默认（无参数或 `?preset=minimal`）加载 `createMinimalWorld()` + 独立 `minimal` 本地存储键；
  - `?preset=classic` 加载 `createWorld()` + 原 `classic` 本地存储键；
  - 动态按 `studio.agents.length` 更新顶栏人数与会议室/操作指南通用文案（彻底消除写死的「6 位成员」「六人」「四座岛」）。
- 3D 机器人建模彻底移除 `if (id === 'agent-yaya')` / `if (id === 'agent-spark')` 硬编码，统一按 `agent.avatar?.accessory`（`halo` / `antenna` / `ears` / `none`）渲染。
- **动态 `hubSeatsLayer`**：将中央圆桌凳子与桌面笔记本从静态 `batch(hub)` 拆出为可重建的 `hubSeatsLayer`（类比 `bridgeLayer`），随 `studio.agents` 变化自动重建并释放旧几何体/材质，确保任意人数开会时都有精准对应的圆桌座位。
- **实时 3D 涌现幂等还原与退休清理**：
  - 监听 `/api/runtime` 中按当前预设过滤的活跃 `emergent` 成员：若已在 3D 世界中跳过；若未在世界中，优先按持久化的 `workshop` 精确坐标挂载（碰撞时安全回退 `findOpenRoomSlot`）并同步 `agentDirector.syncWorld(studio)`；退休时对称卸载 3D 机器人与空涌现工坊。

### 2. 5 个通用 UI 原语与 `390×844` 顶部防溢出（`src/universal-host.js`）
1. **顶部统一「中枢」入口（`#hub-center-btn`，仅运行时显示，`?preview=1` 与静态 `5173` 零显示零请求）**：
   - 为确保 `390×844` 窄屏（`358px` 可用宽）绝不溢出或遮挡 `nav`，顶栏右侧统一收束为**单个紧凑「中枢」按钮**（窄屏成员按钮同步精简为 `N 人`，总宽稳控在 `330px` 内）；点击「中枢」打开带 3 个清晰 Tab 的统一弹层：
     - Tab 1 **`记忆`**：世界级共享记忆总线（复用 `memory-view` 的 `intake` + `curate` 双槽位）
     - Tab 2 **`授权与引擎`**：集中管理 3 个记忆来源授权、配置本机 `EngineProvider`（`none` / `local-cli` / `openai-compatible`）、设置本机自然日预算上限与查看脱敏审计日志
     - Tab 3 **`动态`**：世界动态时间线（`/api/feed`）
2. **通用实体检视器（核心或任意涌现成员）**：
   - 展示身份、来源（`核心内核` / `种子成员` / `涌现成员`）、父级与权限子集、位置状态；
   - **「能力与技能」绑定区** + **「派生涌现成员」轻量表单**（输入名字、职责、外观、勾选能力子集 -> 自动找空位并提交带 `workshop` SSOT 的 `register_agent` -> 3D 画布实时长出新工坊与新机器人）+ 涌现成员「退休成员」按钮。
3. **Schema 驱动表单与通用运行控制（`renderSchemaForm`）**：按 `/api/skills` 的 `inputSchema` 自动生成表单与运行/暂停/继续/取消按钮。
4. **通用结果渲染器（`renderRunResult`）**：按 `outputKind`（`metrics` / `markdown` / `json` / `log`）纯 `textContent` 安全渲染（预留 Phase 4 `sandbox-app` 沙箱视口槽位）。
5. 兼顾键盘可达性、日夜模式对比度与 `390×844` 移动端适配，更新操作指南文案。
