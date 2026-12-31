# 通用能力协议与去角色硬编码（CP-01 ~ CP-03）实施计划

> 由 Orca 分别派发 Developer 和独立 Reviewer，遵循 Superpowers 测试驱动开发（TDD）与完成前验证，按 CP-01 -> CP-02 -> CP-03 顺序执行。

**目标**　把现有后端与 3D 工作室从“按角色 ID 写死特化模块”收束为“通用能力目录 + 可插拔任务引擎 + 持久化能力注册表 + 3D 通用能力宿主”，为 Phase 4 创造环境与未来 Agent 自然涌现奠定通用底座。

**设计规格**　见 [通用能力协议设计规格](../specs/2026-12-31-capability-runtime-design.md) 与 [D10 决策记录](../../DECISIONS.md)。

## 全局约束

基线分支 `arch/capability-runtime`，由主会话给出各任务基线提交。仅在白名单文件内写入，保留 `.agents/skills/{prd,ralph}/`，禁止新增依赖、破坏既有 178 项测试、自行提交或推送、启动 Ralph 或子代理。先跑红灯测试再做最小实现，复跑专项测试、`npm.cmd run check`、`git diff --check`。

## CP-01 · 通用能力注册表、可插拔任务引擎与 `/api/runtime` + `/api/tasks` 接口（已验收 `94a0ee6`）

文件白名单：
- 新增：`src/capability-registry.js`、`src/runtime-registry.js`、`src/task-engine.js`、`tests/capability-runtime.test.js`
- 修改：`src/task-runtime.js`、`src/studio-server.js`、`tests/studio-server.test.js`

验收要点：
- [x] 先跑 `node --test tests/capability-runtime.test.js` 观察红灯。实现 `src/capability-registry.js`（冻结 `CAPABILITY_CATALOG`、`SEED_CAPABILITIES`、能力校验/解析/权限子集纯函数）。
- [x] 实现 `src/runtime-registry.js`：原子持久化 `.local/runtime-<port>.json`（`.tmp` 刷盘替换 + `sha256` + 独立 `storageBlocked` 坏档回退 6 位种子成员与 `SEED_CAPABILITIES` 且不阻断启动）；`set_agent_capabilities`（带 `parentAgentId` 的涌现成员同步校验父级活跃与权限子集，越权 `403`）、`register_agent`（`id` 全局唯一含已退休返 `409`、非空 `stationId` 必须存在世界模型返 `400`/占用返 `409`、父级权限子集校验 `403`）、`retire_agent`（保护种子成员 `403`、重复退休 `409`）。
- [x] 泛化 `src/task-runtime.js`（支持自定义 `agentId` 与 `executor: { id, label, total, accumulate, summarize, validateAggregate, failureMessage }`，不改变 `version: 1` 落盘结构与默认行为，保持原测试零回归），并实现 `src/task-engine.js`：注册 `maze-batch` 执行器、按 `(agentId, executorId)` 管理检查点与恢复（`agent-spark` + `maze-batch` 复用 `.local/spark-<port>.json`，其他成员用双下划线分隔 `.local/task-<agentId>__<executorId>__<port>.json`）、移除能力或退休时先自动暂停运行中任务并 `close()` 停止调度、启动自动恢复活跃任务、优雅 `close()`。
- [x] 扩展 `src/studio-server.js`：新增 `GET/POST /api/runtime`（8 KiB 上限）与 `GET/POST /api/tasks`（1 KiB 上限，单查必须成对传 `agentId`+`executorId` 否则 `400`，未持能力返 `403`），`/api/spark` 代理到 `taskEngine` 并校验能力保持默认 100% 兼容。扩充 `tests/studio-server.test.js` 覆盖 `/api/runtime`、`/api/tasks`、移除运行中任务能力自动停机、涌现成员 `set_agent_capabilities` 防越权、跨重启持久化、坏档回退隔离及既有 `/api/spark` 与 `/api/memory` 全部通过。

## CP-02 · 3D 工作室通用能力宿主（`capability-host.js`）与去角色硬编码重构（已验收 `6a8c84c`）

文件白名单：
- 新增：`src/capability-host.js`、`tests/capability-host.test.js`
- 修改：`src/spark-view.js`、`src/memory-view.js`、`src/entry.js`、`src/main.css`

验收要点：
- [x] 先跑 `node --test tests/capability-host.test.js` 观察红灯。实现 `src/capability-host.js`：门禁零请求（无 meta 或 `?preview=1`）、轮询 `/api/runtime` 并按成员能力动态挂载/卸载 `task.runner:*` / `memory.intake` / `memory.curate` 子槽位（`div[data-capability]`）、支持单成员多能力共存、支持详情面板内动态修改能力绑定（`POST /api/runtime`）、统一提供 1 工位 1 聚合 2D 标签、统一优先级的 3D 桌面状态条色值与 `isAgentWorking(agentId)`。
- [x] 泛化 `src/spark-view.js`（`isValidSnapshot` 按传入 `agentId` 校验，支持 `executorId` 对接 `/api/tasks`，默认 `/api/spark` 保持既有 15 项测试零回归）与 `src/memory-view.js`（支持 `mountMode(container, 'intake' | 'curate')` 双独立槽位同时挂载与独立卸载，保留 `mount(container, agentId)` 兼容既有 9 项测试）。
- [x] 重构 `src/entry.js`：彻底移除 `createSparkView` / `createMemoryView` 直接引用及所有 `agent-spark` / `agent-yaya` / `agent-pudding` 业务分支，统一对接 `capabilityHost`；共享 `placeTags()` 碰撞避让、书桌左前角 `z = station.z + 0.41` 3D 状态条避开实验室试剂瓶与各书桌咖啡杯并对称释放、统一 `#capability-panel` 与 `.capability-open`（含昼夜与 `390×844` 适配）；更新操作指南文案。
- [x] `tests/capability-host.test.js` 覆盖：静态/`?preview=1` 零请求、动态给 `agent-whale` 绑定 `task.runner:maze-batch` 自动出现标签与面板、单成员同时持有 `memory.intake` + `task.runner:maze-batch` 不串位、移除能力后自动隐藏标签与停止轮询、断线与 `storageBlocked` 禁用操作。

## CP-03 · Planner 综合验收（已验收）

- [x] 独立复审 CP-01 与 CP-02 实际差异并闭环所有阻塞项。
- [x] 真实进程验证：动态给 `agent-whale` 授予 `task.runner:maze-batch` 并启动实验、强杀重启自动续跑至 1,050 组；校验未授权成员调用 `/api/tasks` 返回 `403`；校验派生涌现成员越权申请能力返回 `403`、合法子集成功持久化并可退休。
- [x] 隔离浏览器端到端验证：在 3D 工作室点开蓝鲸（`agent-whale`）勾选 `迷宫批量实验` 能力，确认开发室立即出现 2D 工位标签、3D 状态条与任务面板且可实际运行；同时核对火花、芽芽、布丁无回归、`?preview=1` 零请求、桌面与 `390×844` 夜间防重叠截图、控制台零错误。
- [x] 复跑 `npm.cmd run check` 与 `git diff --check`，记录证据并本地合入 `main`（外部推送另按授权执行）。

### CP-03 验收证据（2026-12-31）

- **独立设计检查与代码审查**：
  - `CP-00` 独立设计检查（Gemini Neon Medium）提前闭环 3 项 P0（撤权/退休自动暂停并停机、`set_agent_capabilities` 父级权限子集校验、实验室左前角 3D 状态条前移至 `z + 0.41` 避开三支试剂瓶）与 4 项 P1 契约，写入 `607cd74`。
  - `CP-01`（`94a0ee6`）：Gemini Helium Medium 按 TDD 实现，Gemini Neon Medium 独立复审首轮 `APPROVED`（184/184 通过）。
  - `CP-02`（`6a8c84c`）：Gemini Helium Medium 按 TDD 实现，Gemini Neon Medium 独立复审首轮 `APPROVED`（189/189 通过）。
- **真实进程端到端验收**（临时端口 `5195`，测后清理）：
  - `agent-whale` 初始调用 `/api/tasks` 返 `403`；经 `/api/runtime` 动态授予 `task.runner:maze-batch` 后启动至 45 组强杀重启，无网页自动续跑至 `1,050 / 1,050`（分布 `458 / 453 / 139`，落盘 `task-agent-whale__maze-batch__5195.json`），同时 `agent-spark` 独立保持 `idle`。
  - 派生涌现成员 `agent-scout`（`parentAgentId: 'agent-whale'`）在 `register_agent` 与 `set_agent_capabilities` 中越权申请能力均返 `403`，合法子集成功持久化为 `origin: 'emergent'`；运行中调用 `retire_agent` 自动停机，重复退休返 `409`。
  - 显式移除 `agent-spark` 任务能力后，旧路由 `GET /api/spark` 同步返回 `403`（无权限绕过后门）。
- **隔离浏览器端到端验收**（Orca 隔离配置 `cp03-verify`，临时端口 `5194`，控制台零错误）：
  - `?preview=1` 确认 `badges: 0`、`/api/*` 请求数为 `0`。
  - 在 3D 工作室点开蓝鲸（`agent-whale`）勾选 `迷宫批量实验` 与 `感知输入与授权`，`#capability-panel` 立即同时挂载双能力槽位，蓝鲸在开发室运行迷宫实验至 `290 / 1,050` 后暂停，开发室自动出现 `实验已暂停 +1` 聚合 2D 标签与左前角琥珀色 3D 状态条；实验室状态条前移 `z + 0.41` 无试剂瓶穿模。
  - 桌面与 `390×844` 夜间竖屏全景实测全部 9 个可见标签（5 房间 + 4 能力工位）边界框重叠数为 `0`。
- **全量检查**：`npm.cmd run check` 通过 `189/189` 测试与打包，`git diff --check` 无异常；已本地 fast-forward 合入 `main`，尚未推送远端。
