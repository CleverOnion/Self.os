# 通用能力协议与去角色硬编码（Capability Runtime）设计规格

日期：2026-12-31  
分支：`arch/capability-runtime`  
决策依据：[D10 · 通用能力协议与去角色硬编码](../../DECISIONS.md#d10--通用能力协议与去角色硬编码从特化入口收束为通用运行时宿主)

## 目标与原则

将 Phase 2 与 Phase 3 验证成功的底层原语（可恢复后台任务状态机、可溯源可撤权的本地记忆层）收束为**与角色名解耦的通用能力底座**，使 3D 工作室成为**通用能力宿主（Capability Host）**：

1. **能力属于协议，不属于写死角色**：任何已获得某能力的 Agent（无论是 6 位初始种子成员，还是未来按需涌现的成员）都能自动拥有对应的 2D 工位标签、3D 桌面状态条、工作姿态与详情面板，无需改动 `src/entry.js`。
2. **权限子集边界**：动态绑定或注册涌现成员时，能力必须来自受控目录 `CAPABILITY_CATALOG`；指定 `parentAgentId` 派生的涌现成员，其能力集合**必须是父级当前能力的子集**（拒绝越权 `403`），落实 [ARCHITECTURE.md](../../ARCHITECTURE.md)「新成员只能继承授权的子集」。
3. **100% 向后兼容与零回归**：`src/world.js` 保持纯空间几何与世界模型 v1 不变；`/api/spark` 与 `/api/memory` 继续可用且原有 178 项测试零破坏；纯静态版（`5173`）与 `?preview=1` 严格保持零请求隔离。

## 核心架构模块

### 1. 能力与执行器目录（`src/capability-registry.js`，纯模块，前后端共享）

- **`CAPABILITY_CATALOG`**（深度冻结）：
  - `memory.intake`：感知输入与来源授权（模式 `intake`，图标/标签前缀 `感知`）
  - `memory.curate`：记忆策展与纠错传播（模式 `curate`，标签前缀 `记忆`）
  - `task.runner:maze-batch`：后台批量实验执行器（类别 `task.runner`，`executorId: 'maze-batch'`，标签前缀 `实验`）
- **`SEED_CAPABILITIES`**（初始化默认绑定，仅为种子初始配置，运行时可动态调整）：
  - `agent-yaya` -> `['memory.intake']`
  - `agent-pudding` -> `['memory.curate']`
  - `agent-spark` -> `['task.runner:maze-batch']`
  - `agent-grape`、`agent-orange`、`agent-whale` -> `[]`
- 提供纯函数：`isValidCapability(id)`、`parseTaskCapability(id)`（返回 `{ executorId }` 或 `null`）、`normalizeCapabilities(list)`（去重排序校验）、`isCapabilitySubset(childCaps, parentCaps)`。

### 2. 持久化 Agent 与能力注册表（`src/runtime-registry.js`）

- 持久化至 `.local/runtime-<port>.json`（同目录 `.tmp` `flush: true` + `renameSync` 原子替换 + `sha256` 校验），独立 `storageBlocked` 保护态（坏档不抛错、不阻断 `startStudio`、`/api/spark` 或 `/api/memory`）。
- **坏档回退语义**：当 `.local/runtime-<port>.json` 读取或校验失败进入 `storageBlocked: true` 时，内存回退为 6 位初始种子成员 + `SEED_CAPABILITIES` 并拒绝所有 `POST /api/runtime`（返 `409`），确保 `/api/spark`、`/api/memory` 与已有检查点重启续跑完全不受影响。
- 首次启动从 `createWorld().agents` 初始化 6 位 `origin: 'seed'` 成员及 `SEED_CAPABILITIES`；每个成员记录：
  `{ id, name, role, desc, stationId, origin: 'seed' | 'emergent', parentAgentId: null | string, capabilities: string[], status: 'active' | 'retired', createdAt, updatedAt }`。
- 支持显式操作（白名单严格校验，多余字段返 `400`）：
  - `set_agent_capabilities`：`{ agentId, capabilities }` -> 校验 `agentId` 存在且未退休、`capabilities` 全部合法；**若目标为带 `parentAgentId` 的涌现成员，必须同步校验父级存在且活跃、且新 `capabilities` 仍为父级当前能力的子集（越权返 `403`）**；原子落盘并返回 `{ agent, removedTaskExecutors, snapshot }`。
  - `register_agent`：`{ id, name, role, desc?, stationId?, capabilities, parentAgentId? }` -> 校验 `id`（`/^[a-z][a-z0-9-]{1,40}$/`，不含 `_`，且与全部历史成员含 `retired` 全局唯一，冲突返 `409`）、`name`（`trim()` 后 1..40 字）、`role`（`trim()` 后 1..40 字）、`desc`（`trim()` 后 0..200 字）、`capabilities` 合法；若指定 `parentAgentId`，必须存在且活跃，且 `isCapabilitySubset(capabilities, parent.capabilities)` 为真（否则返回 `403` `新成员权限不得超过父级已授权能力子集。`）；若指定非空 `stationId`，校验其存在于世界模型 `stations` 中（不存在返 `400`）且未被其他活跃成员占用（冲突返 `409`），省略或 `null` 视为无固定工位。落盘并标记 `origin: 'emergent'`。
  - `retire_agent`：`{ agentId }` -> 仅允许退休 `origin: 'emergent'` 成员（种子成员返 `403` `内置种子成员不可移除。`；已退休再次调用返 `409`），清空其 `capabilities` 并标记 `status: 'retired'`，返回 `{ agent, removedTaskExecutors, snapshot }`。
- 写失败口径对齐既有契约：写失败当次返回 `500` + `{ error, snapshot }`（`storageBlocked: true`），保护态后续写请求返回 `409`，绝不泄露本机文件路径。

### 3. 通用任务运行引擎（`src/task-engine.js`）

- 维护可插拔执行器映射 `executors`（默认注册 `maze-batch` 执行器），执行器契约明确为：`{ id, label, total, batchSize, accumulate, summarize, validateAggregate, failureMessage }`。
- 扩充 `src/task-runtime.js` 的 `createRuntime({ file, agentId = 'agent-spark', executor = defaultMazeExecutor, simulate, batchSize = 5 })`：`agentId` 与 `executorId` 仅作为运行时参数与快照输出字段（不改变 `version: 1` 落盘结构与 `sha256` 校验），保证既有 `tests/task-runtime.test.js`、`tests/studio-server.test.js` 及旧 `.local/spark-<port>.json` 100% 兼容。
- 按 `(agentId, executorId)` 管理独立运行实例与独立检查点文件：
  - 为保持向后兼容，`agent-spark` + `maze-batch` 固定映射到 `.local/spark-<port>.json`；
  - 其他组合映射到双下划线分隔的 `.local/task-<agentId>__<executorId>__<port>.json`（`agentId` 与 `executorId` 正则均禁止 `_`，彻底杜绝分隔符歧义与路径遍历）。
- **移除任务能力或退休时的任务生命周期**：当 `set_agent_capabilities` 移除某成员的 `task.runner:<exec>` 能力或 `retire_agent` 退休成员时，若对应运行器已加载且处于 `running`（且未 `storageBlocked`），先自动调用 `pause` 落盘检查点，随后统一调用该运行器的 `close()` 立即停止 `setImmediate` 调度并移出活跃运行器表；已落盘检查点保留，重新授予能力后可恢复查看与继续。
- 启动 `startStudio` 时自动扫描当前注册表中持有 `task.runner:*` 能力的活跃成员并恢复其未完成任务（保证关网页后重启进程仍能自动续跑任意成员的任务！）。
- `close()` 统一关闭全部已启动的任务运行器。

### 4. 同源 HTTP 接口扩展（`src/studio-server.js`）

复用现有 `Host`、`Origin`、`Content-Type: application/json`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff` 防线，保持 HTML 仅注入 `<meta name="self-os-runtime" content="spark-v1">`（不破坏既有测试）：

- **`GET /api/runtime`**：返回 `{ version: 1, revision, storageBlocked, error, capabilities: [...], executors: [...], agents: [...] }`。
- **`POST /api/runtime`**（上限 8 KiB）：接受 `set_agent_capabilities`、`register_agent`、`retire_agent`；变更成功后同步通知 `taskEngine` 暂停并停止被移除的任务运行器，或为新授能力按需初始化。
- **`GET /api/tasks`**：
  - 无查询参数：返回 `{ version: 1, tasks: [...] }`（列出注册表中所有具备 `task.runner:*` 能力成员的最新快照，每条含 `agentId`、`executorId` 及完整任务快照字段）。
  - 带查询参数时仅允许成对传入 `?agentId=<id>&executorId=<exec>`（缺一或含多余参数返 `400`），校验该成员活跃且持有 `'task.runner:' + executorId` 能力（否则返 `403`），返回单条任务快照。
- **`POST /api/tasks`**（上限 1 KiB）：接受 `{ action: 'start' | 'pause' | 'resume' | 'cancel', agentId, executorId, runId, controlVersion }`。
  - 先核验 `agentId` 在 `runtimeRegistry` 中活跃且持有 `'task.runner:' + executorId` 能力（否则返回 `403` `该成员尚未获得此任务执行能力。`）；
  - 控制冲突返回 `409`，写失败当次返回 `500` + 快照，成功返回 `200` + 最新快照（含 `agentId` 与 `executorId`）。
- **`/api/spark` 与 `/api/memory`**：保持 100% 向后兼容；其中 `/api/spark` 代理到 `taskEngine` 的 `('agent-spark', 'maze-batch')` 并同步校验 `agent-spark` 当前持有该能力（默认种子态 100% 兼容，若显式移除该能力则 `GET/POST /api/spark` 与 `/api/tasks` 一致返 `403`，避免旧路由成为权限后门）。

### 5. 3D 工作室通用能力宿主（`src/capability-host.js` + `src/entry.js`）

- **`src/entry.js` 去角色硬编码**：
  - 移除 `createSparkView`、`createMemoryView`、`YAYA_AGENT_ID`、`PUDDING_AGENT_ID` 的直接导入与所有 `if (id === 'agent-spark')` / `if (id === YAYA_AGENT_ID || id === PUDDING_AGENT_ID)` 业务分支。
  - 仅挂载单一 **`capabilityHost = createCapabilityHost({ enabled, index, doc, labelsContainer, onSelectAgent, readInboxPending, ... })`**。
  - 统一通过 `capabilityHost` 驱动：
    1. **1 工位 1 聚合 2D 标签**与 `placeTags()` 共享碰撞避让（动态增删任何成员的能力时自动创建或隐藏对应 2D 标签，桌面端多能力可附 `+N` 标记，窄屏精简，零重叠）；
    2. **3D 工位桌面状态条**：凡持有任意能力的活跃成员工位自动挂载于书桌左前角 `x = station.x - width/2 + 0.38`、`y = 1.03`、`z = station.z + 0.41`（安全避开实验室 `z = -0.50` 试剂瓶以及各书桌台灯/咖啡杯/键盘/鼠标），独立 `MeshBasicMaterial` 并在 `unmountRoom` 中对称释放；多能力共享统一优先级颜色与脉动规则：`离线/storageBlocked/failed`（红）> `任务 running`（橙脉动）> `记忆 conflict`（琥珀脉动）> `任务 paused`（琥珀）> `任务 completed / 记忆 active`（绿）> `待机/取消`（灰）；
    3. 3D 动作状态 `capabilityHost.isAgentWorking(agentId)`（任何持有 `task.runner:*` 能力的成员仅在任一任务实际 `running` 且在线时做计算动作，否则平静待机；不持有任务能力的成员保持既有表现）；
    4. 详情面板统一容器 `#capability-panel` 与单一 `.capability-open` 类（取代互斥的 `.spark-open` / `.memory-open`）：
       - 顶部提供**「能力绑定」轻量管理区**（仅运行时可见）：展示该成员已挂载的能力徽标，允许勾选/取消 `CAPABILITY_CATALOG` 中的能力并调用 `POST /api/runtime`（`set_agent_capabilities`），实时生效；
       - 下方为每个能力分配并复用独立子槽位 `div[data-capability="<capId>"]`，按能力顺序挂载对应通用能力面板（例如 `task.runner:maze-batch` 挂载通用任务面板，对接 `/api/tasks?agentId=...&executorId=maze-batch`；`memory.intake` 挂载感知输入与授权槽位；`memory.curate` 挂载记忆策展槽位）；**同一成员同时拥有多个能力（含 `memory.intake` + `memory.curate` + `task.runner:maze-batch`）时各自独立槽位共存，互不覆盖、互不丢焦点**。
- **`src/spark-view.js` 与 `src/memory-view.js` 泛化**：
  - `src/spark-view.js`：`createSparkController` / `createSparkView` 接受可选 `agentId`（默认 `'agent-spark'`）与 `executorId`（默认 `null`）；`isValidSnapshot` 按传入 `agentId` 校验；`executorId` 非空时使用 `/api/tasks?agentId=...&executorId=...` 与带 `agentId`/`executorId` 的 `POST /api/tasks`；缺省时仍用 `/api/spark`，保证既有 15 项 `spark-view.test.js` 100% 通过。
  - `src/memory-view.js`：泛化为支持 `mountMode(container, mode)`（`mode: 'intake' | 'curate'`）双独立槽位同时挂载与独立卸载（互不覆盖彼此 DOM 与草稿），同时保留原 `mount(container, agentId)` 签名兼容既有 9 项 `memory-view.test.js` 测试。
- 更新 `src/entry.js` 操作指南文案，说明本机运行时按通用能力协议挂载任务执行器与本地记忆能力，可在成员详情中动态调整能力绑定。
