# 通用能力协议与去角色硬编码（CP-01 ~ CP-03）实施计划

> 由 Orca 分别派发 Developer 和独立 Reviewer，遵循 Superpowers 测试驱动开发（TDD）与完成前验证，按 CP-01 -> CP-02 -> CP-03 顺序执行。

**目标**　把现有后端与 3D 工作室从“按角色 ID 写死特化模块”收束为“通用能力目录 + 可插拔任务引擎 + 持久化能力注册表 + 3D 通用能力宿主”，为 Phase 4 创造环境与未来 Agent 自然涌现奠定通用底座。

**设计规格**　见 [通用能力协议设计规格](../specs/2026-12-31-capability-runtime-design.md) 与 [D10 决策记录](../../DECISIONS.md)。

## 全局约束

基线分支 `arch/capability-runtime`，由主会话给出各任务基线提交。仅在白名单文件内写入，保留 `.agents/skills/{prd,ralph}/`，禁止新增依赖、破坏既有 178 项测试、自行提交或推送、启动 Ralph 或子代理。先跑红灯测试再做最小实现，复跑专项测试、`npm.cmd run check`、`git diff --check`。

## CP-01 · 通用能力注册表、可插拔任务引擎与 `/api/runtime` + `/api/tasks` 接口

文件白名单：
- 新增：`src/capability-registry.js`、`src/runtime-registry.js`、`src/task-engine.js`、`tests/capability-runtime.test.js`
- 修改：`src/task-runtime.js`、`src/studio-server.js`、`tests/studio-server.test.js`

验收要点：
- [ ] 先跑 `node --test tests/capability-runtime.test.js` 观察红灯。实现 `src/capability-registry.js`（冻结 `CAPABILITY_CATALOG`、`SEED_CAPABILITIES`、能力校验/解析/权限子集纯函数）。
- [ ] 实现 `src/runtime-registry.js`：原子持久化 `.local/runtime-<port>.json`（`.tmp` 刷盘替换 + `sha256` + 独立 `storageBlocked` 坏档回退 6 位种子成员与 `SEED_CAPABILITIES` 且不阻断启动）；`set_agent_capabilities`（带 `parentAgentId` 的涌现成员同步校验父级活跃与权限子集，越权 `403`）、`register_agent`（`id` 全局唯一含已退休返 `409`、非空 `stationId` 必须存在世界模型返 `400`/占用返 `409`、父级权限子集校验 `403`）、`retire_agent`（保护种子成员 `403`、重复退休 `409`）。
- [ ] 泛化 `src/task-runtime.js`（支持自定义 `agentId` 与 `executor: { id, label, total, accumulate, summarize, validateAggregate, failureMessage }`，不改变 `version: 1` 落盘结构与默认行为，保持原测试零回归），并实现 `src/task-engine.js`：注册 `maze-batch` 执行器、按 `(agentId, executorId)` 管理检查点与恢复（`agent-spark` + `maze-batch` 复用 `.local/spark-<port>.json`，其他成员用双下划线分隔 `.local/task-<agentId>__<executorId>__<port>.json`）、移除能力或退休时先自动暂停运行中任务并 `close()` 停止调度、启动自动恢复活跃任务、优雅 `close()`。
- [ ] 扩展 `src/studio-server.js`：新增 `GET/POST /api/runtime`（8 KiB 上限）与 `GET/POST /api/tasks`（1 KiB 上限，单查必须成对传 `agentId`+`executorId` 否则 `400`，未持能力返 `403`），`/api/spark` 代理到 `taskEngine` 并校验能力保持默认 100% 兼容。扩充 `tests/studio-server.test.js` 覆盖 `/api/runtime`、`/api/tasks`、移除运行中任务能力自动停机、涌现成员 `set_agent_capabilities` 防越权、跨重启持久化、坏档回退隔离及既有 `/api/spark` 与 `/api/memory` 全部通过。

## CP-02 · 3D 工作室通用能力宿主（`capability-host.js`）与去角色硬编码重构

文件白名单：
- 新增：`src/capability-host.js`、`tests/capability-host.test.js`
- 修改：`src/spark-view.js`、`src/memory-view.js`、`src/entry.js`、`src/main.css`

验收要点：
- [ ] 先跑 `node --test tests/capability-host.test.js` 观察红灯。实现 `src/capability-host.js`：门禁零请求（无 meta 或 `?preview=1`）、轮询 `/api/runtime` 并按成员能力动态挂载/卸载 `task.runner:*` / `memory.intake` / `memory.curate` 子槽位（`div[data-capability]`）、支持单成员多能力共存、支持详情面板内动态修改能力绑定（`POST /api/runtime`）、统一提供 1 工位 1 聚合 2D 标签、统一优先级的 3D 桌面状态条色值与 `isAgentWorking(agentId)`。
- [ ] 泛化 `src/spark-view.js`（`isValidSnapshot` 按传入 `agentId` 校验，支持 `executorId` 对接 `/api/tasks`，默认 `/api/spark` 保持既有 15 项测试零回归）与 `src/memory-view.js`（支持 `mountMode(container, 'intake' | 'curate')` 双独立槽位同时挂载与独立卸载，保留 `mount(container, agentId)` 兼容既有 9 项测试）。
- [ ] 重构 `src/entry.js`：彻底移除 `createSparkView` / `createMemoryView` 直接引用及所有 `agent-spark` / `agent-yaya` / `agent-pudding` 业务分支，统一对接 `capabilityHost`；共享 `placeTags()` 碰撞避让、书桌左前角 `z = station.z + 0.41` 3D 状态条避开实验室试剂瓶与各书桌咖啡杯并对称释放、统一 `#capability-panel` 与 `.capability-open`（含昼夜与 `390×844` 适配）；更新操作指南文案。
- [ ] `tests/capability-host.test.js` 覆盖：静态/`?preview=1` 零请求、动态给 `agent-whale` 绑定 `task.runner:maze-batch` 自动出现标签与面板、单成员同时持有 `memory.intake` + `task.runner:maze-batch` 不串位、移除能力后自动隐藏标签与停止轮询、断线与 `storageBlocked` 禁用操作。

## CP-03 · Planner 综合验收

- [ ] 独立复审 CP-01 与 CP-02 实际差异并闭环所有阻塞项。
- [ ] 真实进程验证：动态给 `agent-whale` 授予 `task.runner:maze-batch` 并启动实验、强杀重启自动续跑至 1,050 组；校验未授权成员调用 `/api/tasks` 返回 `403`；校验派生涌现成员越权申请能力返回 `403`、合法子集成功持久化并可退休。
- [ ] 隔离浏览器端到端验证：在 3D 工作室点开蓝鲸（`agent-whale`）勾选 `迷宫批量实验` 能力，确认开发室立即出现 2D 工位标签、3D 状态条与任务面板且可实际运行；同时核对火花、芽芽、布丁无回归、`?preview=1` 零请求、桌面与 `390×844` 夜间防重叠截图、控制台零错误。
- [ ] 复跑 `npm.cmd run check` 与 `git diff --check`，记录证据并本地合入 `main`（外部推送另按授权执行）。
