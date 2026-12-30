# P1.6 · 为物品绑定真实功能

基线 `main`（已合入 P1.1 ~ P1.5，最新提交 `91d2b6b`），功能分支 `phase1/object-bindings`。保留 [视觉基准](../specs/2026-12-30-studio-finish-design.md)、[产品愿景](../../PRODUCT.md) 与 [Orca 多模型编排手册](../../ORCHESTRATION.md) 规范。

**里程碑目标**　兑现“场景中的每个关键物件都可以打开真实可交互内容”的产品承诺：为目录物件引入标准化的功能绑定协议（`binding: { app }`），打通三类真实可持久化互动能力——① **想法收件箱**（直连 `src/inbox.js`）、② **按物件 ID 隔离的研究便签板**（`self.os.object.notes.v1`）、③ **可调参的微型迷宫策略实验台**（`self.os.object.experiments.v1`，呼应愿景中的“改奖励、看策略与轨迹变化”）——同时为内置「研究室」与「会议室」也提供直达真实功能的入口，并 **100% 保持既有 107 项测试、旧布局、自定义世界与收件箱零破坏**。

**明确不做**　本里程碑不引入后台常驻服务、真实 LLM 调用或外部网络请求，不做新增成员与寻路动画（留给 P1.7）。

## 阶段拆分

| 任务编号 | 名称 | 核心交付 | 状态 |
|---|---|---|---|
| **OB-01** | 物件功能绑定协议、独立便签存储与确定性迷宫实验模拟引擎 | 扩展 `src/asset-catalog.js` 支持可选 `binding: { app }` 校验；新增纯逻辑模块 `src/object-bindings.js`（功能注册表、按 `objectId` 持久化的便签存储与损坏保护态、确定性 6×6 迷宫奖励调参模拟器与实验配置存储）；新增 `tests/object-bindings.test.js` 并补充 `tests/asset-catalog.test.js` | 待派发 |
| **OB-02** | 3D 物件功能面板、互动弹窗（收件箱 / 便签板 / 迷宫实验台）与建造绑定接入 | 在 `src/index.html`、`src/main.css`、`src/entry.js` 接入物件绑定状态卡片、一键启动真实收件箱 / 物件便签弹窗 / Canvas 迷宫策略实验台弹窗，在「+ 物件」放置对话框支持选择功能绑定；隔离浏览器全量实测 | 待 OB-01 验收后细化 |

---

## OB-01 任务书 · 物件功能绑定协议、独立便签存储与确定性迷宫实验模拟引擎

**任务定位**　纯数据绑定协议、确定性迷宫模拟与独立持久化存储层（零 DOM、零 Three.js 依赖），通过 Superpowers TDD 交付并由独立 Reviewer 审查。

### 1. 开工前核对

- 工作目录：`F:\code\new\Self.os`，分支：`phase1/object-bindings`（从包含本计划的最新 `main` 切出）。
- 核对 `git status -sb` 与 `Test-Path .local/ralph.lock`，先跑 `npm.cmd run check` 确认基线 107/107 通过。
- 保留 `.agents/skills/`；不切分支、不合并 `main`、不提交 `git commit`、不启动 Ralph、不新增依赖。

### 2. 允许写入的文件白名单

| 文件 | 职责 |
|---|---|
| 修改 `src/asset-catalog.js` | 保持零外部导入；新增可选 `binding` 字段校验（仅允许 `null` 或纯对象 `{ app }` 且 `app ∈ {'inbox','notes','experiment'}`），在 `validateCatalogObject` 返回值中保留 `binding` |
| 修改 `tests/asset-catalog.test.js` | 补充 `binding` 合法/非法（未知 app、多余字段、非纯对象、原型键）校验与不可变性测试 |
| 新增 `src/object-bindings.js` | 功能注册表 `BINDING_APPS`、默认绑定推导 `resolveObjectBinding`、独立便签存储 `createObjectNotesStore`、确定性迷宫策略模拟器 `simulateMazeExperiment` 与实验存储 `createExperimentStore` |
| 新增 `tests/object-bindings.test.js` | 覆盖注册表与默认绑定、便签增删/隔离/持久化/损坏保护态、迷宫模拟确定性与奖励参数敏感性、实验配置存取与保护态 |

**禁止修改**：`src/world.js`、`src/world-geometry.js`、`src/room-builder.js`、`src/studio-finish.js`、`src/asset-renderer.js`、`src/world-builder.js`、`src/custom-world-store.js`、`src/layout-snapshot.js`、`src/layout-store.js`、`src/entry.js`、`src/inbox.js`、HTML/CSS、脚本、依赖或 `docs/` 文档。

### 3. `src/asset-catalog.js` 最小扩展规范

- 允许目录物件可选携带 `binding`：
  - 省略或 `undefined`：合法，规范化结果中 `binding: null`；
  - `null`：显式无绑定，合法，规范化结果中 `binding: null`；
  - 纯对象：必须仅含 `app` 键，且 `app` 必须是 `'inbox' | 'notes' | 'experiment'` 之一（使用白名单集合或 `Object.hasOwn` 防止原型键），规范化结果返回新对象 `{ app }`（不共享引用）；
  - 其他任意类型（数组、字符串、多余字段、未知 `app`、原型键）均抛 `Error('Invalid asset: binding')`。

### 4. `src/object-bindings.js` 规范

1. **常量与注册表**：
   - `OBJECT_NOTES_KEY = 'self.os.object.notes.v1'`
   - `OBJECT_EXPERIMENTS_KEY = 'self.os.object.experiments.v1'`
   - `BINDING_APPS`（深度冻结）：
     - `inbox`：`{ app: 'inbox', label: '想法收件箱', cta: '打开收件箱', description: '直连工作室收件箱，录入、归档与恢复现实想法。' }`
     - `notes`：`{ app: 'notes', label: '研究便签', cta: '打开便签板', description: '按物件稳定 ID 独立保存记录与线索。' }`
     - `experiment`：`{ app: 'experiment', label: '迷宫策略实验台', cta: '启动实验台', description: '调节奖励与探索参数，观察策略路径与成功率变化。' }`
   - 导出 `getBindingApp(app)`（用 `Object.hasOwn` 防原型键，未知返回 `null`）、`listBindingApps()`（返回副本数组）。
   - 导出 `defaultBindingForKind(kind)`：`'terminal' -> { app: 'experiment' }`、`'noticeboard' -> { app: 'inbox' }`、`'workbench' -> { app: 'notes' }`，其余返回 `null`。
   - 导出 `resolveObjectBinding(item)`：若 `item?.binding === null`（显式解绑）返回 `null`；若 `item?.binding?.app` 合法返回 `{ app }`；否则返回 `defaultBindingForKind(item?.kind)`。
2. **`createObjectNotesStore(getStorage = () => window.localStorage)`**：
   - 仅访问 `OBJECT_NOTES_KEY`，绝不触碰其他键；
   - 存储格式：`{ version: 1, byObject: { [objectId]: [{ id, text, createdAt }] } }`；
   - 提供 `load()`、`list(objectId)`、`add(objectId, text)`、`remove(objectId, noteId)`、`summary(objectId)`：
     - `getItem === null` 为空（零写入），`list` 返回 `[]`；
     - 非法 JSON / 空串 / `"null"` / 未知版本 / 结构错误 / 存储访问异常均进入保护态（`canSave: false, protected: true`），`add` / `remove` 返回 `{ ok: false, protected: true, message }` 且绝不覆写原存档；
     - `add(objectId, text)` 校验 `objectId` 非空字符串、`text.trim()` 非空且 `<= 200` 字，最新在前，写入失败返回 `{ ok: false, message }` 保留原状态。
3. **`simulateMazeExperiment(params = {})`（纯确定性 6×6 迷宫策略模拟）**：
   - 参数默认与合法范围：`goalReward`（默认 `10`，范围 `[1, 20]`）、`stepPenalty`（默认 `1`，范围 `[0.1, 5]`）、`exploreRate`（默认 `0.15`，范围 `[0, 1]`）；非法参数抛错；
   - 固定 6×6 迷宫地图：起点 `{ x: 0, y: 0 }`、终点 `{ x: 5, y: 5 }`、障碍墙集合 `walls`（至少 5 个固定格）与高风险陷阱集合 `hazards`（如靠近捷径的 2 个陷阱格，踩中扣固定高惩罚或降成功率）；
   - 根据 `(goalReward, stepPenalty, exploreRate)` 运行**确定性**最短/最优价值评估（如标准值迭代 `gamma = 0.92`，结合 `stepPenalty` 与陷阱风险权重，当 `stepPenalty` 较高且 `goalReward` 较高时倾向走近陷阱的短路径、当 `stepPenalty` 较低时走安全绕行长路径；并用确定性种子计算 `successRate` 与平均步数，使不同参数组合产生可复现、可解释的真实路径与成功率差异！）；
   - 返回 `{ gridSize: 6, start, goal, walls, hazards, params, path, steps, reachedGoal, totalReward, successRate, strategyLabel }`（同参数重复调用返回完全一致结果，绝不依赖 `Math.random()`）。
4. **`createExperimentStore(getStorage = () => window.localStorage)`**：
   - 仅访问 `OBJECT_EXPERIMENTS_KEY`，存储 `{ version: 1, byObject: { [objectId]: { goalReward, stepPenalty, exploreRate, runs, lastSummary } } }`；
   - 提供 `get(objectId)`、`run(objectId, params)`（运行 `simulateMazeExperiment` 并持久化最新参数与运行次数）、`reset(objectId)`；
   - 严格保护态（缺失零写入，损坏/未知版本/读取异常进入保护态绝不覆写原存档，写入失败返回 `{ ok: false, result, message }` 但仍返回当次模拟 `result` 供页面展示）。

### 5. 必测用例与验收标准

1. `tests/asset-catalog.test.js`：验证 `binding` 合法/显式 `null`/未知 app/多余字段/原型键校验及不可变性。
2. `tests/object-bindings.test.js`：验证 `BINDING_APPS` 冻结与原型键防护、默认绑定推导、便签按 `objectId` 隔离增删与损坏保护态、迷宫模拟确定性以及调整 `stepPenalty`/`goalReward`/`exploreRate` 产生不同路径/成功率、实验存储持久化与损坏保护态、绝不触碰收件箱/布局键。
3. `npm.cmd run check` 全部通过并构建成功，`git diff --check` 零问题，仅改动白名单 4 个文件。
