# U0 · 通用底座一步到位收敛（UC-01 ~ UC-04）实施计划

> 由 Orca 分别派发 Developer 和独立 Reviewer，遵循 Superpowers 测试驱动开发（TDD）与完成前验证，按 UC-01 -> UC-02 -> UC-03 -> UC-04 顺序执行。

**目标**　将 Self.os 已有的世界引擎、任务运行时、本地记忆库与 3D 宿主一步到位通用化：默认单核心极简世界、真实 3D Agent 与工坊涌现、自描述 Skill/Run 协议、世界级共享记忆与授权/引擎预算中心、声明式 5 原语前端宿主。

**设计规格**　见 [U0 通用底座设计规格](../specs/2026-12-31-universal-core-design.md) 与 [D11 决策记录](../../DECISIONS.md)。

## 全局约束

基线分支 `arch/universal-core`，由主会话给出各任务具体基线提交。仅在白名单文件内写入，保留 `.agents/skills/{prd,ralph}/`，禁止新增 npm 依赖、破坏既有 189 项测试、自行提交或推送、启动 Ralph 或子代理。所有实现任务必须先跑失败测试（红灯），再写最小实现（绿灯），复跑专项测试、`npm.cmd run check`、`git diff --check`。

## UC-01 · 通用数据驱动世界模型（单核心世界 + 3D 涌现原语 + 动态导航）

文件白名单：
- 修改：`src/world.js`、`src/world-builder.js`、`src/agent-navigation.js`、`src/studio-finish.js`（仅若需 `core` 主题织物映射）
- 新增：`tests/universal-world.test.js`

验收要点：
- [ ] 先跑 `node --test tests/universal-world.test.js` 观察红灯。在 `src/world.js` 新增 `createMinimalWorld()`（`preset: 'minimal'`，含 `room-meeting` + `room-core` + `agent-core` + `station-core-main` + `desk-core-main` + `bridge-core`），支持 `room.theme = 'core'` 与可选 `agent.avatar: { accessory }`、`agent.origin`；保持 `createWorld()` 及全部既有 `tests/world.test.js` 零回归。
- [ ] 在 `src/world-builder.js` 新增 `addEmergentAgent` 与 `removeEmergentAgent`（纯函数 + 会话方法，支持无碰撞自动建工坊/工位/书桌/连桥或入驻空工位、动态重排圆桌座位、保护核心/种子成员、完整支持 `undo`/`redo` 与空工坊回收）。
- [ ] 在 `src/agent-navigation.js` 升级 `syncWorld` 支持成员动态增删与任意人数（1~12 位）圆桌开会寻路与召回，不破坏既有 12 项导航测试。
- [ ] `tests/universal-world.test.js` 覆盖单核心世界校验、经典兼容、涌现 Agent 建房/撤回/撤销重做、动态成员开会与跨桥寻路；全量 `npm.cmd run check` 通过。

## UC-02 · 通用后端协议（Skills / Runs / EngineProvider / World Feed）

文件白名单：
- 新增：`src/skill-registry.js`、`src/engine-provider.js`、`src/run-engine.js`、`src/world-feed.js`、`tests/universal-backend.test.js`
- 修改：`src/capability-registry.js`、`src/runtime-registry.js`、`src/studio-server.js`、`tests/studio-server.test.js`

验收要点：
- [ ] 先跑 `node --test tests/universal-backend.test.js` 观察红灯。实现 `src/skill-registry.js`（冻结自描述 Skill 清单：`skill.maze-batch`、`skill.memory-query`、`skill.engine-prompt`，带严格 `inputSchema` 校验函数）并接入 `capability-registry.js` 与 `runtime-registry.js`（支持 `agent-core` 核心内核初始化与 `emergent` 成员附带外观/工坊元数据持久化）。
- [ ] 实现 `src/engine-provider.js`：默认关闭（`provider: 'none'` 返 `403`）、支持 `local-cli`（白名单命令 + `shell: false` 防注入 + 超时与输出上限）、`openai-compatible`（HTTP/HTTPS + 密钥脱敏 `hasApiKey` 绝不泄露明文）、测试用 `mock` 模式；强制日限额（超限 `429`）、跨日重置、审计日志与独立 `storageBlocked`。
- [ ] 实现 `src/run-engine.js`（统一桥接可恢复批量任务与单次参数化 Skill 运行，持久化 `.local/runs-<port>.json`，严格校验 Agent 授权与输入 Schema）与 `src/world-feed.js`（持久化 `.local/feed-<port>.json` 动态时间线）。
- [ ] 扩展 `src/studio-server.js` 增加 `GET /api/skills`、`GET/POST /api/runs`、`GET/POST /api/engine`、`GET /api/feed`（复用 Host/Origin/JSON/no-store/nosniff 安全防线与独立故障隔离），100% 兼容既有 `/api/spark`、`/api/memory`、`/api/runtime`、`/api/tasks` 与全部 189 项测试。

## UC-03 · 声明式 5 原语前端宿主与实时 3D 涌现渲染

文件白名单：
- 新增：`src/universal-host.js`、`tests/universal-host.test.js`
- 修改：`src/capability-host.js`、`src/entry.js`、`src/index.html`、`src/main.css`

验收要点：
- [ ] 先跑 `node --test tests/universal-host.test.js` 观察红灯。实现 `src/universal-host.js`：Schema 驱动参数表单渲染器、通用结果渲染器（`metrics`/`markdown`/`json`/`log`）、世界级共享记忆抽屉、统一授权与引擎预算中心（三来源授权 + 引擎配置 + 日预算 + 审计日志）、世界动态时间线，以及实体的「派生涌现成员」与「退休成员」面板；全程纯 `textContent` 安全渲染。
- [ ] 升级 `src/entry.js` 与 `src/index.html` / `src/main.css`：
  - 默认启动 `createMinimalWorld()`（单核心 `核心` + 核心中枢 + 中央广场），`?preset=classic` 加载经典 4 房 6 人样板；
  - 彻底移除 3D 建模中 `agent-yaya`/`agent-spark` 外观硬编码，统一按 `agent.avatar?.accessory` 渲染；
  - 顶部增加运行时世界级入口（`记忆`、`授权与引擎`、`动态`，纯静态与 `?preview=1` 隐藏且零请求）；
  - 监听运行时注册表实时同步 3D 涌现成员（动态创建工坊/书桌/连桥/3D 机器人并更新导航，退休时对称清理释放 WebGL 资源）；
  - 兼顾桌面与 `390×844` 夜间竖屏防重叠布局与键盘可达性，更新操作指南。

## UC-04 · Planner 综合验收

- [ ] 独立复审 UC-01、UC-02、UC-03 全部实际差异并闭环所有阻塞项。
- [ ] 真实进程验收：验证 `minimal` 单核心启动、`skill.memory-query` 参数化执行、`skill.engine-prompt` 默认拒跑 `403` 与超日限额 `429`、涌现成员权限子集 `403`、跨重启还原涌现成员与运行记录、以及 `classic` / `/api/spark` / `/api/memory` 零回归。
- [ ] 隔离浏览器端到端验收：默认单核心 3D 画布启动 -> 在「核心」面板一键派生涌现成员（自动建出新工坊、连桥与新 3D 机器人）-> 召集开会看核心与新成员共同走上圆桌 -> 用通用 Schema 表单执行 `skill.memory-query` 与 `skill.maze-batch` -> 测试顶部「记忆」「授权与引擎」「动态」中心 -> 验证 `?preset=classic`、`?preview=1` 与纯静态零请求 -> 核对桌面与 `390×844` 夜间截图无重叠、控制台零错误。
- [ ] 复跑全量 `npm.cmd run check` 与 `git diff --check`，更新项目文档并本地合入 `main`（外部推送另按授权执行）。
