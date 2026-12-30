# P1.6 · 为物品绑定真实功能

基线 `main`（已合入 P1.1 ~ P1.5，最新提交 `91d2b6b`），功能分支 `phase1/object-bindings`。保留 [视觉基准](../specs/2026-12-30-studio-finish-design.md)、[产品愿景](../../PRODUCT.md) 与 [Orca 多模型编排手册](../../ORCHESTRATION.md) 规范。

**里程碑目标**　兑现“场景中的每个关键物件都可以打开真实可交互内容”的产品承诺：为目录物件引入标准化的功能绑定协议（`binding: { app }`），打通三类真实可持久化互动能力——① **想法收件箱**（直连 `src/inbox.js`）、② **按物件 ID 隔离的研究便签板**（`self.os.object.notes.v1`）、③ **可调参的微型迷宫策略实验台**（`self.os.object.experiments.v1`，呼应愿景中的“改奖励、看策略与轨迹变化”）——同时为内置「研究室」与「会议室」也提供直达真实功能的入口，并 **100% 保持既有 107 项测试、旧布局、自定义世界与收件箱零破坏**。

**明确不做**　本里程碑不引入后台常驻服务、真实 LLM 调用或外部网络请求，不做新增成员与寻路动画（留给 P1.7）。

## 阶段拆分

| 任务编号 | 名称 | 核心交付 | 状态 |
|---|---|---|---|
| **OB-01** | 物件功能绑定协议、独立便签存储与确定性迷宫实验模拟引擎 | 扩展 `src/asset-catalog.js` 支持可选 `binding: { app }` 校验；新增纯逻辑模块 `src/object-bindings.js`（功能注册表、按 `objectId` 持久化的便签存储与损坏保护态、确定性 6×6 迷宫奖励调参模拟器与实验配置存储）；新增 `tests/object-bindings.test.js` 并补充 `tests/asset-catalog.test.js` | 已验收（`73f4adb`） |
| **OB-02** | 3D 物件功能面板、互动弹窗（收件箱 / 便签板 / 迷宫实验台）与建造绑定接入 | 新增 `src/object-app-view.js` 与 `tests/object-app-view.test.js`；在 `src/index.html`、`src/main.css`、`src/entry.js` 接入物件绑定状态卡片、一键启动真实收件箱 / 物件便签弹窗 / Canvas 迷宫策略实验台弹窗，并在「+ 物件」放置对话框支持选择功能绑定；隔离浏览器全量实测 | 已验收（`06481af`） |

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

### 2026-12-30 · OB-01 审查与验收记录

- **执行记录**：Orca Run `run_c2b5978ba6bd`，基线 `78b612e`，交付提交 `73f4adb`（`phase1/object-bindings`）。
- [x] **Developer TDD 交付（Antigravity · Gemini Helium）**：扩展 `src/asset-catalog.js` `binding` 校验，新增零 DOM/Three.js 依赖的 `src/object-bindings.js` 与 `tests/object-bindings.test.js`，114/114 测试与构建通过。
- [x] **独立 Reviewer 对抗审查（Antigravity · Gemini Neon, medium，只读）**：结论 **`APPROVED`**，零阻塞项，完成原型污染对抗与 294 组迷宫参数扫描，确认确定性、隔离存储与损坏保护态全部达标。

---

## OB-02 任务书 · 3D 物件功能面板、互动弹窗与建造绑定接入

**任务定位**　把 OB-01 的真实功能（想法收件箱、物件专属便签板、可调参 6×6 迷宫策略实验台）接入 3D 工作室画布详情面板与弹窗交互，让用户点击任意绑定物件即可操作真实功能并持久化保存。

### 1. 开工前核对

- 工作目录：`F:\code\new\Self.os`，分支：`phase1/object-bindings`，基线为包含本任务书的最新提交（紧跟 `73f4adb`）。
- 先跑 `npm.cmd run check` 确认 114/114 通过；保留 `.agents/skills/`；不切分支、不合并 `main`、不提交 `git commit`、不启动 Ralph。

### 2. 允许写入的文件白名单

| 文件 | 职责 |
|---|---|
| 新增 `src/object-app-view.js` | 物件便签弹窗与 6×6 迷宫实验台弹窗的 DOM 控制器与 Canvas 绘图（可注入假 DOM 单元测试，防 XSS 纯文本渲染） |
| 新增 `tests/object-app-view.test.js` | 用轻量假 DOM 覆盖便签弹窗增删/空白拒绝/保护态，以及实验台弹窗调参运行/Canvas 绘制/重置/写入失败降级展示 |
| 修改 `src/index.html` | 在 `<dialog>` 内新增 `#object-notes`、`#object-experiment` 两个 `<section hidden>`；在 `#build-panel` 新增 `<select id="build-binding-select">` |
| 修改 `src/main.css` | 适配便签弹窗、迷宫实验台 Canvas 与参数控件在桌面/390×844 竖屏及日夜主题下的克制排版 |
| 修改 `src/entry.js` | 在物件详情面板展示真实绑定状态卡片与启动按钮；接入 `open-app:<objectId>` 打开收件箱 / 便签板 / 实验台弹窗；在「+ 物件」对话框传递所选功能绑定；保持 4 岛、旧布局、自定义世界与收件箱零回归 |

**禁止修改**：`src/world.js`、`src/world-geometry.js`、`src/room-builder.js`、`src/studio-finish.js`、`src/asset-catalog.js`、`src/asset-renderer.js`、`src/object-bindings.js`、`src/world-builder.js`、`src/custom-world-store.js`、`src/layout-snapshot.js`、`src/layout-store.js`、`src/inbox.js`、`src/inbox-view.js`、脚本、依赖或 `docs/` 文档。

### 3. 核心设计规范

1. **`src/object-app-view.js`（参考 `src/inbox-view.js` 零全局依赖风格）**：
   - 导出 `drawMazeCanvas(canvas, result, night = false)`：在 `240×240` Canvas 上绘制 6×6 网格、墙格、陷阱格（橙红色标记）、起点/终点标记、以及 `result.path` 策略折线；Canvas 无 `getContext` 时安全跳过不抛错。
   - 导出 `bindObjectNotesView(els, store)`：返回 `{ open(objectId, title) }`：
     - 展示标题、当前物件的便签列表（`textContent` 纯文本渲染绝不用 `innerHTML` 拼用户文本防 XSS）、每条带「删除」按钮；
     - 提交表单调用 `store.add(objectId, value)`，成功清空草稿并刷新列表，失败保留草稿并在 `#object-notes-message` 显示中文错误提示（保护态下禁用提交并显示保护提示）。
   - 导出 `bindExperimentView(els, store)`：返回 `{ open(objectId, title, night), redraw(night) }`：
     - 加载 `store.get(objectId)` 同步 3 个参数控件（`goalReward`、`stepPenalty`、`exploreRate`）及数值读数，运行并渲染初始/最近一次迷宫轨迹与统计（策略名、步数、成功率、总奖励、累计运行次数）；
     - 表单提交（或「运行实验」按钮）调用 `store.run(objectId, params)`，实时重绘 Canvas 与统计（即使写入失败或处于保护态也展示本次模拟结果并提示未保存）；「重置默认」调用 `store.reset(objectId)` 恢复默认参数并重绘。
2. **`src/entry.js` 物件功能接入**：
   - 实例化 `objectNotesStore = createObjectNotesStore(() => window.localStorage)` 与 `experimentStore = createExperimentStore(() => window.localStorage)`（若 `previewMode === true`，改用只读内存存储避免触碰 `localStorage`！）。
   - 在 `inspectObject(objectId)` 中调用 `resolveObjectBinding(view.item)`：
     - 若存在有效绑定 `binding`（`appSpec = getBindingApp(binding.app)`）：
       - 渲染功能状态摘要卡片（`inbox` 读取 `listIdeas` 显示待处理条数；`notes` 读取 `objectNotesStore.summary(objectId)` 显示便签条数；`experiment` 读取 `experimentStore.get(objectId)` 显示运行次数与最近成功率）；
       - 展示主按钮 `<button class="cta" data-action="open-app:<objectId>">${appSpec.cta}</button>`。
   - 在点击事件处理 `open-app:<objectId>`：
     - `inbox` -> `popup('inbox')`；
     - `notes` -> 打开 `<dialog>` 仅显示 `#object-notes`（隐藏 `#popup` / `#inbox` / `#build-panel` / `#object-experiment`）并调用 `notesView.open(objectId, spec.label)`；
     - `experiment` -> 打开 `<dialog>` 仅显示 `#object-experiment` 并调用 `experimentView.open(objectId, spec.label, night)`。
   - 在「+ 物件」对话框 `#build-panel` 中，放置物件时读取 `#build-binding-select`：
     - `default`：不传 `binding`（使用品类默认绑定）；
     - `none`：显式传 `binding: null`；
     - `inbox` / `notes` / `experiment`：传 `binding: { app }`；
     - 放置成功后如未在开会且房间有效，提示包含绑定的功能名。
   - 昼夜切换 `changeLight()` 时若实验台弹窗正打开，调用 `experimentView.redraw(night)` 同步配色。

### 4. 测试与验收标准

1. **单元测试**：`tests/object-app-view.test.js` 覆盖便签增删/纯文本防注入/保护态，以及迷宫实验台调参运行/Canvas 绘图/重置/写入失败降级；`npm.cmd run check` 全部通过并重新构建 `dist/studio.js`。
2. **隔离浏览器端到端实测（由 Planner 在验收阶段执行）**：
   - 布置模式新建「工坊 1」并放入「实验终端」（默认绑定迷宫实验台）与「便签板」（绑定研究便签 / 想法收件箱）；
   - 点击「实验终端」详情 -> 验证状态卡片与「启动实验台」按钮 -> 打开实验台，修改 `stepPenalty` 分别为低值（`0.2`）和高值（`3.5`）运行实验 -> 观察策略标签/步数/路径真实变化并截屏 -> 刷新页面重新打开同一终端，确认参数与运行次数完整保留！
   - 打开「便签板」绑定功能（研究便签录入并刷新验证保留 + 想法收件箱直达录入）；
   - 验证 390×844 竖屏弹窗、昼夜切换、默认 4 岛与收件箱全部零回归、控制台零异常。

### 2026-12-30 · OB-02 审查与隔离浏览器验收记录（P1.6 全里程碑收官）

- **执行记录**：Orca Run `run_c2b5978ba6bd`，基线 `e152dbf`，交付提交 `06481af`（`phase1/object-bindings`）。
- **经 Planner 批准的白名单扩展**：因 `src/world-builder.js` `OPTIONAL_OBJECT_KEYS` 未包含 `'binding'` 会静默丢弃 `spec.binding`，批准额外扩展修改 `src/world-builder.js`（加入 `'binding'`）并在 `tests/world-builder.test.js` 补齐回归测试。
- [x] **Developer TDD 交付（Antigravity · Gemini Helium）**：119/119 测试与构建通过。
- [x] **独立 Reviewer 对抗审查（Antigravity · Gemini Neon, medium，只读）**：结论 **`APPROVED`**，零阻塞项，验证弹窗互斥、XSS 防护、预览隔离、昼夜重绘与绑定持久化全部达标。
- [x] **Orca 隔离浏览器端到端实测**（profile `wg02-verify`）：
  1. 新建「工坊 1」并放入「实验终端」（默认迷宫实验台）、绑定「研究便签」的便签板、绑定「想法收件箱」的挂画；
  2. 打开实验终端详情卡片与迷宫实验台弹窗：`stepPenalty=0.2` 得出「稳健绕行 · 14 步 · 100%」，调至 `stepPenalty=3.5` 切换为「激进捷径 · 10 步 · 63.8%」，截屏核验 6×6 迷宫 Canvas 轨迹与滑块卡片视觉清晰；
  3. 便签板录入 `<b>安全便签</b> 测试记录` 验证纯文本渲染防 XSS（`hasBoldTag: false`）；收件箱绑定直达真实 `#inbox` 且弹窗互斥（`exclusive: true`）；
  4. 整页刷新后 6 标签、实验参数与 `runs: 2`、物件便签与自定义物件 `binding` 全部持久化恢复，控制台零异常。
