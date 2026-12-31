# U0 · 通用底座一步到位收敛（UC-01 ~ UC-04）实施计划

> 由 Orca 分别派发 Developer 和独立 Reviewer，遵循 Superpowers 测试驱动开发（TDD）与完成前验证，按 UC-01 -> UC-02 -> UC-03 -> UC-04 顺序执行。

**目标**　将 Self.os 已有的世界引擎、任务运行时、本地记忆库与 3D 宿主一步到位通用化：默认单核心极简世界、真实 3D Agent 与工坊涌现、自描述 Skill/Run 协议、世界级共享记忆与授权/引擎预算中心、声明式 5 原语前端宿主。

**设计规格**　见 [U0 通用底座设计规格](../specs/2026-12-31-universal-core-design.md) 与 [D11 决策记录](../../DECISIONS.md)。

## 全局约束

基线分支 `arch/universal-core`，由主会话给出各任务具体基线提交。仅在白名单文件内写入，保留 `.agents/skills/{prd,ralph}/`，禁止新增 npm 依赖、破坏既有 189 项测试、自行提交或推送、启动 Ralph 或子代理。所有实现任务必须先跑失败测试（红灯），再写最小实现（绿灯），复跑专项测试、`npm.cmd run check`、`git diff --check`。

## UC-01 · 通用数据驱动世界模型（已验收 `36a9e79` + `6c98a6d`）

文件白名单：
- 修改：`src/world.js`、`src/layout-store.js`、`src/custom-world-store.js`、`src/world-builder.js`、`src/agent-navigation.js`、`src/studio-finish.js`（以及 UC-04 浏览器验收发现并补测修复的 `src/room-builder.js`）
- 新增：`tests/universal-world.test.js`

验收要点：
- [x] 先跑 `node --test tests/universal-world.test.js` 观察红灯。在 `src/world.js` 新增 `createMinimalWorld()`（`preset: 'minimal'`，含 `room-meeting` + `room-core` + `agent-core` + `station-core-main` + `desk-core-main` + `bridge-core`）及 `getBuiltInRoomIds(world)` / `isProtectedRoomId(roomId, world)`；支持 `room.theme = 'core'`、可选 `agent.avatar`、`agent.origin`、`room.emergent`/`room.ownerAgentId`；在 `src/studio-finish.js` 补 `core` 主题织物映射、`src/room-builder.js` 补 `'core'` 主题校验；保持 `createWorld()` 及全部既有 `tests/world.test.js` 零回归。
- [x] 升级 `src/layout-store.js` 与 `src/custom-world-store.js`：支持可选 `preset = 'classic'`（`minimal` 使用独立键 `self.os.layout.minimal.v1.*` 与 `self.os.world.custom.minimal.v1`，不迁移旧 4 房键，防止误触损坏保护态），统一改用 `getBuiltInRoomIds` / `isProtectedRoomId`；`extractCustomWorld` 与 `layoutStore.save` 均跳过 `room.emergent === true` 或含 `room.ownerAgentId` 的涌现工坊（SSOT 归属 `runtimeRegistry`）。
- [x] 在 `src/world-builder.js` 统一使用 `isProtectedRoomId`（保护 `room-core`），新增 `addEmergentAgent`（支持优先按持久化 `workshop` 精确坐标无碰撞还原或自动新建标记 `emergent: true, ownerAgentId` 的专属工坊/工位/书桌/连桥、重排圆桌座位、纳入 `undo`/`redo`）与 `removeEmergentAgent`（保护核心/种子成员并回收空涌现工坊）。
- [x] 在 `src/agent-navigation.js` 升级 `syncWorld` 支持成员动态增删与任意人数（1~12 位）圆桌开会寻路与召回，不破坏既有 12 项导航测试。
- [x] `tests/universal-world.test.js` 覆盖单核心世界校验、经典兼容、`minimal`/`classic` 存储键隔离、涌现工坊不进 `customWorldStore` 与 `layoutStore`、涌现 Agent 建房/精确还原/撤回/撤销重做、动态成员开会与跨桥寻路；全量 `npm.cmd run check` 通过。

## UC-02 · 通用后端协议（已验收 `90a0420`）

文件白名单：
- 新增：`src/skill-registry.js`、`src/engine-provider.js`、`src/run-engine.js`、`src/world-feed.js`、`tests/universal-backend.test.js`
- 修改：`src/capability-registry.js`、`src/runtime-registry.js`、`src/studio-server.js`、`tests/studio-server.test.js`

验收要点：
- [x] 先跑 `node --test tests/universal-backend.test.js` 观察红灯。实现 `src/skill-registry.js`（冻结自描述 Skill 清单：`skill.maze-batch`、`skill.memory-query`、`skill.engine-prompt`，带严格 `inputSchema` 校验函数）并接入 `capability-registry.js` 与 `runtime-registry.js`（统一初始化 `agent-core` `origin: 'core'` + 6 位 `origin: 'seed'`，静态工位白名单取 `minimal ∪ classic` 仅限核心/种子，涌现成员允许动态 `stationId` 并持久化 `avatar` 与 `workshop` SSOT）。
- [x] 实现 `src/engine-provider.js`：默认关闭（`provider: 'none'` 返 `403`）、`local-cli`（白名单命令 + 固定参数模板 + `stdin` 传 prompt + `shell: false` + 64 KiB 截断与超时中止）、`openai-compatible`（仅 `https:` 或严格环回 `http:` + 禁 URL 凭据 + `redirect: 'error'` + 省略 `apiKey` 保留原值、`clearApiKey` 清除 + 响应/日志永不泄露密钥）、测试用 `mock` 模式；采用**预占机制（reserve-before-execute）**按本机自然日硬限额（超限 `429`）、审计日志与独立 `storageBlocked`。
- [x] 实现 `src/run-engine.js`（统一桥接可恢复批量任务与单次参数化 Skill 运行，持久化 `.local/runs-<port>.json`，`facts_only` 严格排除 `stale`/`revoked` 记忆）与 `src/world-feed.js`（持久化 `.local/feed-<port>.json` 动态时间线）。
- [x] 扩展 `src/studio-server.js` 增加 `GET /api/skills`、`GET/POST /api/runs`、`GET/POST /api/engine`、`GET /api/feed`（复用 Host/Origin/JSON/no-store/nosniff 安全防线与独立故障隔离），100% 兼容既有 `/api/spark`、`/api/memory`、`/api/runtime`、`/api/tasks` 与全部既有测试。

## UC-03 · 声明式 5 原语前端宿主与实时 3D 涌现渲染（已验收 `898e321` + `6c98a6d`）

文件白名单：
- 新增：`src/universal-host.js`、`tests/universal-host.test.js`
- 修改：`src/capability-host.js`、`src/entry.js`、`src/index.html`、`src/main.css`

验收要点：
- [x] 先跑 `node --test tests/universal-host.test.js` 观察红灯。实现 `src/universal-host.js`：统一「中枢」弹层（3 Tab：`记忆` / `授权与引擎` / `动态`）、Schema 驱动参数表单渲染器、通用结果渲染器（`metrics`/`markdown`/`json`/`log`），以及实体的「派生涌现成员」与「退休成员」面板；全程纯 `textContent` 安全渲染。
- [x] 升级 `src/entry.js` 与 `src/index.html` / `src/main.css`：
  - 默认启动 `createMinimalWorld()` + `minimal` 存储键，`?preset=classic` 加载经典 4 房 6 人样板 + 原 `classic` 存储键；按 `isProtectedRoomId` 保护 `room-core` 并动态显示成员人数与通用文案；
  - 彻底移除 3D 建模中 `agent-yaya`/`agent-spark` 外观硬编码，统一按 `agent.avatar?.accessory` 渲染；将中央圆桌凳子与笔记本拆出为可重建的 `hubSeatsLayer` 随成员增删动态重建并释放旧资源；
  - 顶部统一增加单个紧凑运行时「中枢」入口（`390×844` 窄屏零溢出，纯静态与 `?preview=1` 隐藏且零请求）；
  - 监听运行时注册表幂等同步 3D 涌现成员（优先按持久化 `workshop` 精确还原，退休时对称清理释放 WebGL 资源）；
  - 兼顾桌面与 `390×844` 夜间竖屏防重叠布局与键盘可达性，更新操作指南。

## UC-04 · Planner 综合验收（已验收）

- [x] 独立复审 UC-01、UC-02、UC-03 全部实际差异并闭环所有阻塞项。
- [x] 真实进程验收：验证 `minimal` 单核心启动、`skill.memory-query` 参数化执行、`skill.engine-prompt` 默认拒跑 `403` 与 SSRF `400`、密钥脱敏跨重启、涌现成员权限子集 `403`、跨重启还原涌现成员与运行记录、以及 `classic` / `/api/spark` / `/api/memory` 零回归。
- [x] 隔离浏览器端到端验收：默认单核心 3D 画布启动 -> 顶部「中枢」（记忆/授权与引擎/动态）-> 在「核心」面板运行 Schema 表单 `skill.memory-query` -> 一键派生涌现成员「回声」（实时建出「回声工坊」、连桥与新 3D 机器人）-> 刷新无保护态持久还原 -> 召集开会看核心与回声共赴动态双凳圆桌 -> 退休清理回退至单核心 -> 验证 `?preset=classic` 与 `?preview=1` 零请求 -> 核对桌面与 `390×844` 夜间截图无重叠、顶栏零溢出。
- [x] 复跑全量 `npm.cmd run check` 与 `git diff --check`，更新项目文档并本地合入 `main`（外部推送另按授权执行）。

### UC-04 验收证据（2026-12-31）

- **独立设计检查与代码审查**：
  - `U0-00` 独立设计检查（Gemini Neon Medium）提前闭环 5 项 P0（预设存储隔离与 4 房硬编码、`runtimeRegistry` 跨预设与动态 `stationId`、涌现工坊 SSOT 与可重建 `hubSeatsLayer`、`EngineProvider` SSRF/预占预算/CLI 边界、`390×844` 顶栏收束为统一「中枢」），写入 `08b6188`。
  - `UC-01`（`36a9e79`）：首轮审查查出 `layoutStore.save` 未过滤涌现工坊导致重载保护态，补测修复后 R2 `APPROVED`（198/198）。
  - `UC-02`（`90a0420`）：首轮独立审查 `APPROVED`（204/204）。
  - `UC-03`（`898e321`）：首轮审查查出 4 秒轮询重建表单丢草稿与退休清理 `stationIndicators` 时序倒置 2 项阻塞，补测修复后 R2 `APPROVED`（213/213）。
  - 浏览器验收捕获 `room-builder.js` 漏加 `'core'` 主题并补 TDD 回归测试与 `eyeMat` 声明提前（`6c98a6d`，214/214）。
- **真实进程端到端验收**（临时端口 `5193`，测后清理）：
  - `GET /api/skills` 返回 3 项自描述 Skill，`GET /api/runtime` 含 `agent-core` (`origin: 'core'`) 与 6 位种子成员；
  - `skill.engine-prompt` 默认未启用返 `403`，SSRF 端点 `http://169.254.169.254/...` 返 `400`，配置密钥经跨重启 `GET /api/engine` 始终脱敏（`hasApiKey: true`、无明文）且更新预算不丢密钥；
  - `skill.memory-query` 检索返回带出处 Markdown；涌现成员 `agent-echo` 越权调用未授权 Skill 返 `403`；强杀重启后涌现 `avatar` + `workshop` SSOT、运行历史与 6 条世界动态均完整还原。
- **隔离浏览器端到端验收**（Orca 隔离配置 `uc04-verify`，临时端口 `5192`）：
  - `?preview=1` 确认 `#hub-center-btn` 隐藏、`badges: 0`、`/api/*` 请求数为 `0`；`?preset=classic` 正常加载 `6 位成员`。
  - 默认单核心画布渲染中央广场（动态单凳）+ 核心中枢 + 光环核心，顶栏显示「中枢」与「1 位成员」。
  - 通过「中枢」共享记忆提交笔记、校验引擎预算与动态时间线；在核心面板用 Schema 表单执行 `skill.memory-query` 命中笔记；一键派生涌现成员「回声」，3D 画布实时长出「回声工坊」、连桥、蓝色机器人与圆桌第 2 张凳子（`2 位成员`），刷新后无保护态完整还原，双人沿木桥共赴圆桌会议；点击「退休成员」后干净回收成员与空工坊回到 `1 人`。
  - `390×844` 夜间竖屏实测顶栏 `brandRight: 110 < toolsLeft: 197 < toolsRight: 374 <= 390`（`headerOverflow: false`、与 `nav` 零重叠），全部可见标签重叠数为 `0`。
- **全量检查**：`npm.cmd run check` 通过 `214/214` 测试与打包，`git diff --check` 无异常；已本地 fast-forward 合入 `main`，尚未推送远端。
