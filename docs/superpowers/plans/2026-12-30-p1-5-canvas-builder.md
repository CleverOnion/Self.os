# P1.5 · 画布内建造、编辑与撤销

基线 `main`（已合入 P1.1 ~ P1.4，最新提交 `42676a6`），功能分支 `phase1/canvas-builder`。保留 [视觉基准](../specs/2026-12-30-studio-finish-design.md) 与 [Orca 多模型编排手册](../../ORCHESTRATION.md) 规范。

**里程碑目标**　在 3D 工作室的「布置空间」中提供受约束的画布内建造、拆除、撤销/重做与浏览器持久化能力：用户可新建自定义工坊房间（自动找无碰撞空位并连接动态木桥）、向任意房间放置/移除 `ASSET_CATALOG` 的 8 类模块化家具与设备、一键撤销与重做，并在刷新页面后完整恢复自定义房间、物件与自由布局；同时 **100% 保护内置 4 座工位岛、会议室、工位桌、旧布局键与收件箱不被破坏或覆写**。

**明确不做**　本里程碑暂不给设备绑定真实业务功能弹窗（留给 P1.6）、不做新增成员与寻路动画（P1.7）、不接入后台服务或 AI 自动建造。

## 阶段拆分

| 任务编号 | 名称 | 核心交付 | 状态 |
|---|---|---|---|
| **BD-01** | 世界建造命令引擎、撤销/重做栈与自定义增量存档 | 新增纯逻辑模块 `src/world-builder.js`（空位搜索、建房/删房/摆件/删件受约束命令与撤销/重做栈）与 `src/custom-world-store.js`（独立键 `self.os.world.custom.v1` 增量持久化与损坏保护态）；新增 `tests/world-builder.test.js` 与 `tests/custom-world-store.test.js` | 已验收（`6b498b7`） |
| **BD-02** | 画布内建造工具栏、3D 动态增删挂载、撤销/重做与多房间持久化接入 | 扩展 `src/layout-store.js` 与 `src/custom-world-store.js` 兼容自由布局与多房间保存恢复；在 `src/index.html`、`src/main.css`、`src/entry.js` 接入克制的布置模式建造工具栏、动态 3D/灯光/标签增删与完整清理、撤销/重做与持久化恢复；隔离浏览器全量实测 | 已验收 |

---

## BD-01 任务书 · 世界建造命令引擎、撤销/重做栈与自定义增量存档

**任务定位**　纯数据命令引擎与浏览器增量存储模块（零 DOM、零 Three.js 依赖），通过 Superpowers TDD 交付并由独立 Reviewer 审查。

### 1. 开工前核对

- 工作目录：`F:\code\new\Self.os`，分支：`phase1/canvas-builder`（从包含本计划的最新 `main` 切出）。
- 核对 `git status -sb`、`Test-Path .local/ralph.lock`，先跑 `npm.cmd run check` 确认基线 85/85 测试与构建通过。
- 保留未跟踪目录 `.agents/skills/prd/` 与 `.agents/skills/ralph/`；不切分支、不合并 `main`、不提交 `git commit`、不启动 Ralph、不新增依赖。

### 2. 允许写入的文件白名单

| 文件 | 职责 |
|---|---|
| 新增 `src/world-builder.js` | 纯世界建造命令引擎：房间/物件空位求解、受约束的 `addRoom`/`removeRoom`/`addObject`/`removeObject`、以及深拷贝隔离的 `undo`/`redo` 历史栈 |
| 新增 `tests/world-builder.test.js` | 覆盖空位搜索、自动稳定 ID、内置核心实体防删除保护、冲突拒绝不污染状态、撤销/重做完整恢复与边界上限 |
| 新增 `src/custom-world-store.js` | 独立键 `self.os.world.custom.v1` 增量持久化（保存自定义房间与目录物件、合入内置世界整体验证、损坏/未知版本/碰撞数据进入保护态绝不覆写、零触碰旧布局与收件箱） |
| 新增 `tests/custom-world-store.test.js` | 覆盖缺失零写入、保存重载往返、损坏/未知版本/碰撞进入保护态、存储异常恢复、以及不触碰其他键 |

**禁止修改**：`src/world.js`、`src/world-geometry.js`、`src/room-builder.js`、`src/asset-catalog.js`、`src/asset-renderer.js`、`src/layout-snapshot.js`、`src/layout-store.js`、`src/entry.js`、收件箱、HTML/CSS、脚本、依赖或 `docs/` 文档。

### 3. `src/world-builder.js` 规范

1. **核心内置保护集合**：
   - 内置 4 岛 + 会议室（`room-research`, `room-design`, `room-dev`, `room-lab`, `room-meeting`）受保护，严禁通过 `removeRoom` 删除；
   - 内置 `desk` 与 `board` 物件受保护，严禁通过 `removeObject` 删除；仅允许删除通过 `isCatalogAsset(item.kind)` 登记的目录物件。
   - 默认最大自定义房间数 `MAX_CUSTOM_ROOMS = 6`，默认单房间最大目录物件数 `MAX_ROOM_OBJECTS = 12`，默认历史栈上限 `MAX_HISTORY = 50`（均可通过 `options` 覆盖用于测试）。
2. **导出纯函数 `findOpenRoomSlot(world, roomSpec = {}, options = {})`**：
   - 先通过 `indexWorld(world)` 校验世界；确定房间候选尺寸 `width = roomSpec.width ?? 4.4`、`depth = roomSpec.depth ?? 3.2`、`yaw = roomSpec.yaw ?? 0`、`wallSide = roomSpec.wallSide ?? 'right'`、`theme = roomSpec.theme ?? 'workshop'`。
   - 先测试一组美观的环绕圆岛预设空位（如正上方 `(0, -7.8)`、正下方 `(0, 7.8)`、正左 `(-10.5, 0)`、正右 `(10.5, 0)`、四角外围等），若均碰撞再在 `WORLD_BOUNDS` 内按步长（如 `1.0`）确定性扫描；对每个候选点用 `validateWorldLayout` 验证整图无越界无碰撞，返回第一个合法 `{ x, z }`，全部无空位则返回 `null`。**绝不修改 `world`。**
3. **导出纯函数 `findOpenObjectSlot(room, existingObjects = [], stations = [], kind, overrides = {})`**：
   - 校验 `room` 与 `getAssetSpec(kind)`；
   - 若为 `mount === 'wall'`：在后墙合法 `x` 范围内确定性扫描候选点（优先避开已有墙面物件 `x` 区间重叠），返回首个通过 `validateCatalogObject` 的 `{ x, y, z }`；
   - 若为 `mount === 'floor'`：在房间地板安全内框内按确定性网格（如步长 `0.35`）扫描候选点（避开前缘通道门中心区域优先，无空位再扫其余合法区），返回首个同时通过 `validateCatalogObject` 与 `validateRoomObjects` 的 `{ x, y: 0, z }`；找不到返回 `null`。**绝不修改入参。**
4. **导出 `createBuildSession(initialWorld, options = {})`**：
   - 初始化时校验 `indexWorld(initialWorld)` 并 `structuredClone` 隔离；提供以下方法：
     - `getState()`：返回 `{ world: structuredClone(current), canUndo, canRedo, undoCount, redoCount, customRoomCount, customObjectCount }`；
     - `syncWorld(externalWorld)`：当用户在画布拖动房间改变坐标后同步最新合法世界坐标到当前态（不清空历史栈，或校验合法后更新当前工作副本；不合法抛错）；
     - `addRoom(spec = {})`：
       - 检查自定义房间数上限；自动分配全局唯一稳定 ID（如 `room-custom-1`, `room-custom-2`…跳过已存在 ID）与默认中文名（如 `工坊 1`、`工坊 2`…）；
       - 若未指定 `(x, z)` 则调用 `findOpenRoomSlot` 寻找空位；无空位返回 `{ ok: false, reason: 'no-space', message: '空间已满，请先调整房间布局留出空位' }`；
       - 通过 `computeBridgeAnchor` 生成对应 `bridge`（稳定 ID 如 `bridge-<roomId>`），克隆世界追加房间与连桥后通过 `indexWorld` + `validateWorldLayout` 校验；失败则不改状态返回 `{ ok: false, reason, message }`；
       - 成功则压入撤销栈、清空重做栈、更新当前态并返回 `{ ok: true, world, room, bridge, canUndo, canRedo }`。
     - `removeRoom(roomId)`：
       - 若为内置核心房间或不存在，返回 `{ ok: false, reason: 'protected' | 'not-found', message }`，不改状态；
       - 成功则同步移除该房间、其连桥及归属该房间的全部目录物件，压栈并返回 `{ ok: true, world, removedRoomId, removedObjectIds, canUndo, canRedo }`。
     - `addObject(spec)`：
       - 校验 `roomId` 指向合法非会议室房间、`isCatalogAsset(spec.kind)`、该房间未达 `MAX_ROOM_OBJECTS`；
       - 自动分配全局唯一稳定 ID（如 `obj-custom-1`…）；若未显式给出坐标，调用 `findOpenObjectSlot` 找空位（无空位返回 `{ ok: false, reason: 'no-space', message: '该房间空间已满，无法放置更多物件' }`）；
       - 若显式给出坐标，则经 `validateCatalogObject` + `validateRoomObjects` + `indexWorld` 校验（碰撞/越界返回 `{ ok: false, reason: 'invalid-placement', message }`）；
       - 成功压栈并返回 `{ ok: true, world, object, canUndo, canRedo }`。
     - `removeObject(objectId)`：
       - 若不存在或为内置 `desk`/`board`，返回 `{ ok: false, reason: 'protected' | 'not-found', message }`；
       - 成功移除并压栈返回 `{ ok: true, world, removedObjectId, canUndo, canRedo }`。
     - `undo()` / `redo()`：无记录时返回 `{ ok: false, reason: 'empty', canUndo, canRedo }`；否则恢复对应克隆世界并返回 `{ ok: true, world, canUndo, canRedo }`。

### 4. `src/custom-world-store.js` 规范

1. 导出常量 `CUSTOM_WORLD_KEY = 'self.os.world.custom.v1'` 与 `CUSTOM_WORLD_VERSION = 1`。
2. 导出 `extractCustomWorld(world)`：
   - 校验 `indexWorld(world)`；提取所有非内置 4 岛/会议室的自定义房间，以及所有 `isCatalogAsset(obj.kind)` 的目录物件，返回干净 JSON 结构 `{ version: 1, rooms: [...], objects: [...] }`（深克隆隔离，不含派生索引与渲染字段）。
3. 导出 `mergeCustomWorld(baseWorld, payload)`：
   - 校验 `payload` 为纯对象、仅含 `{ version, rooms, objects }`、`version === 1`、`rooms` 和 `objects` 为数组；
   - 克隆 `baseWorld`，合并自定义房间（自动用 `computeBridgeAnchor` 为每座自定义房间生成标准 `bridge`）与自定义目录物件，随后调用 `indexWorld(merged)` 与 `validateWorldLayout(merged)`（并对有目录物件的房间调用 `validateRoomObjects`）进行整体验证；任意不合法、重复 ID、越界或重叠均抛错，**不修改 `baseWorld` 或 `payload`**。
4. 导出 `createCustomWorldStore(getStorage = () => window.localStorage)`，返回 `{ load(baseWorld = createWorld()), save(world) }`：
   - 只访问 `CUSTOM_WORLD_KEY`，绝不碰 `self-studio-3d-v2*`、`self.os.layout.v1.*`、`self.os.inbox.v1` 或清空存储；
   - **缺失（`getItem === null`）**：返回 `{ world: structuredClone(baseWorld), source: 'empty', canSave: true, protected: false, reason: null, message: '' }`，**零写入**；
   - **有效**：经 `mergeCustomWorld` 验证通过返回 `{ world: merged, source: 'storage', canSave: true, protected: false, reason: null, message: '' }`；
   - **损坏 / 未知版本 / 碰撞 / 存储读取失败**：进入保护态（`canSave: false, protected: true`），返回干净 `baseWorld` 与友好中文提示（绝不泄露底层异常或原文），后续 `save(world)` 在保护态下拒绝覆写原数据；
   - **保存 `save(world)`**：先经 `extractCustomWorld(world)` 与 `mergeCustomWorld(createWorld(), payload)` 校验合法，再一次性 `setItem(CUSTOM_WORLD_KEY, JSON.stringify(payload))`；写入失败返回 `{ ok: false, saved: false, protected: false, reason: 'write-failed', message }` 且不抛未捕获异常。

### 5. 必测用例与验收标准

按 TDD 先写失败测试再实现：
1. `tests/world-builder.test.js`：空位查找、连续建多间房自动避让、删自定义房连带清理连桥与物件、内置 4 岛/会议室/`desk`/`board` 禁止删除、房间内摆件自动避让工位桌与地面物件、满员/越界/重叠拒绝不改状态、撤销与重做全链无损还原（含新操作清空 redo 栈与历史上限裁剪）、输入与输出完全隔离。
2. `tests/custom-world-store.test.js`：缺失键零写入、增删后保存重载完整往返（含自定义房+目录物件+自动重建连桥）、损坏 JSON / 空串 / `"null"` / `version: 99` / 重叠房间 / 越界物件均进入保护态且 `save` 拒绝覆写、存储访问或写入异常恢复与不碰收件箱/布局键。
3. `npm.cmd run check` 全部通过并构建成功，`git diff --check` 零问题，仅改动白名单 4 个文件。

### 2026-12-30 · BD-01 审查与验收记录

- **执行记录**：Orca Run `run_c2b5978ba6bd`，基线 `4cbdd6d`，交付提交 `6b498b7`（`phase1/canvas-builder`）。
- [x] **Developer TDD 交付（Antigravity · Gemini Helium）**：新增 `src/world-builder.js`、`tests/world-builder.test.js`、`src/custom-world-store.js`、`tests/custom-world-store.test.js`，102/102 测试与构建通过。
- [x] **独立 Reviewer 对抗审查（Antigravity · Gemini Neon, medium，只读）**：结论 **`APPROVED`**，零阻塞项；提示 `custom-world-store.js` `save()` 在内置房间移走腾出空位新建自定义房时的校验耦合（已纳入 BD-02 一并解除）。

---

## BD-02 任务书 · 画布内建造工具栏、3D 动态增删挂载、撤销/重做与多房间持久化接入

**任务定位**　把 BD-01 的纯逻辑建造引擎与增量存档完整接入 3D 画布，实现真实可用的「新建工坊」「放置/移除模块化物件」「撤销/重做」与刷新持久化恢复，同时兼容内置房间自由移动后腾位建房的布局保存，保持 4 岛、旧布局与收件箱 100% 零回归。

### 1. 开工前核对

- 工作目录：`F:\code\new\Self.os`，分支：`phase1/canvas-builder`，基线为包含本任务书的最新提交（紧跟 `6b498b7`）。
- 先跑 `npm.cmd run check` 确认 102/102 通过；保留 `.agents/skills/`；不切分支、不合并 `main`、不提交 `git commit`、不启动 Ralph。

### 2. 允许写入的文件白名单

| 文件 | 职责 |
|---|---|
| 修改 `src/custom-world-store.js` | 解除 `save(world)` 对 `createWorld()` 默认坐标的硬耦合（改为校验当前真实 `world` 无碰撞后序列化增量）；`mergeCustomWorld` 支持 `{ validateLayout = true }` 以便先合并结构再叠加视口布局 |
| 修改 `tests/custom-world-store.test.js` | 补充“移走内置研究室后在其原默认位新建自定义工坊，保存与合并均成功”测试 |
| 修改 `src/layout-store.js` | 保持默认 4 岛全部行为与测试 100% 兼容；支持可选 `baseWorld` 参数（或 `getBaseWorld`）在存在自定义房间时保存/恢复多房间坐标，且兼容已有 4 岛旧快照与新自定义房间并存（已保存房间按 ID 恢复，未出现在旧 4 岛快照中的新建房间保留其当前坐标不报损坏） |
| 修改 `tests/layout-store.test.js` | 保留既有全部测试不变，补充含自定义房间的保存重载、以及已有 4 岛新键叠加新增自定义房间时不误判损坏的测试 |
| 修改 `src/index.html` | 在布置模式操作区增加克制的建造控件（`+ 新建工坊`、`+ 放置物件`、`撤销`、`重做`）与轻量放置物件对话框/选择区（不增加杂乱常驻悬浮层） |
| 修改 `src/main.css` | 样式适配桌面与 390×844 竖屏及日/夜主题，置灰 `disabled` 状态的撤销/重做按钮，保持现有奶白微缩克制风格 |
| 修改 `src/entry.js` | 接入 `createBuildSession` 与 `createCustomWorldStore`：实现 `unmountRoom`、`syncWorldViews(nextWorld)`（3D 节点、几何体/材质 dispose、点光源、DOM 标签、连桥、详情面板干净增量同步与零泄漏）；接入新建工坊、放置物件（选目标房间 + 8 类资产一键放置）、移除自定义房间/目录物件、撤销/重做与自动持久化（预览模式 `previewMode` 仍保持零 `localStorage` 写入） |

**禁止修改**：`src/world.js`、`src/world-geometry.js`、`src/room-builder.js`、`src/studio-finish.js`、`src/asset-catalog.js`、`src/asset-renderer.js`、`src/world-builder.js`、`src/layout-snapshot.js`、收件箱模块、脚本、依赖或 `docs/` 文档。

### 3. 核心设计规范

1. **多房间布局 + 自定义世界协同持久化（彻底消除假冲突）**：
   - `src/custom-world-store.js`：`save(world)` 校验 `indexWorld(world)`、`validateWorldLayout(world)` 及各房间 `validateRoomObjects`，校验通过再提取 `{ version: 1, rooms, objects }` 写入 `self.os.world.custom.v1`；`mergeCustomWorld(baseWorld, payload, { validateLayout = true } = {})` 在 `validateLayout: false` 时仍校验 `indexWorld` 与 `validateRoomObjects`（允许先合入结构再由布局层恢复坐标并统一 `validateWorldLayout`）。
   - `src/layout-store.js`：`load(mode, baseWorld)` 可选接收包含自定义房间的 `baseWorld`（省略时默认 `createWorld()`，100% 兼容原有 16+ 项测试）。当新键 `self.os.layout.v1.*` 是合法 v1 快照且只包含部分房间（例如升级前保存的 4 岛快照，而用户刚新建了第 5 间自定义房）：只要快照中每个 ID 都属于当前世界非会议室房间、覆盖全部内置 4 岛且应用后整图通过 `validateWorldLayout`，则按 ID 恢复已存坐标、新房保留自身坐标，绝不误判损坏；反之若出现未知 ID、重复 ID、越界或最终整图碰撞，仍严格进入保护态不覆写！
   - 启动加载顺序（非 `previewMode`）：先 `customWorldStore.load(createWorld(), { validateLayout: false })` 读取自定义房间/物件 -> 再 `layoutStore.load(mode, loadedWorld)` 恢复对应视口坐标并整体验证无碰撞（若自定义世界本身在合并布局后仍冲突或自定义存档损坏，进入自定义世界保护态提示用户且不覆写 `self.os.world.custom.v1`）。
2. **克制的画布建造 UI（`src/index.html`、`src/main.css`）**：
   - 自由漫游模式下界面**保持与之前 100% 一致**，不新增常驻按钮；
   - 进入「布置空间」后，在底部 `.actions` 或其上方紧贴的紧凑胶囊条 `#buildBar`（`hidden` 默认隐藏，进入布置显示）提供：
     - `data-action="build-room"`：「+ 工坊」
     - `data-action="build-object"`：「+ 物件」（打开弹窗 `#build-panel` 在 `<dialog>` 中，选择目标非会议室房间 `<select id="build-room-select">` + 8 类目录资产按钮列表，点击即调用 `buildSession.addObject` 放置并关闭弹窗聚焦提示！）
     - `data-action="undo-build"`（`#undoBuild`）：「撤销」（`disabled` 绑定 `!canUndo`）
     - `data-action="redo-build"`（`#redoBuild`）：「重做」（`disabled` 绑定 `!canRedo`）
   - 在自定义房间详情面板与目录物件详情面板中，分别增加危险/次级按钮 `data-action="remove-room:<id>"`（「移除工坊」）与 `data-action="remove-object:<id>"`（「移除物件」）；**内置 4 岛、会议室、工位桌与会议白板绝不显示移除按钮**！
   - 390×844 竖屏下 `#buildBar` 与 `.actions` 自动换行/紧凑排版，不溢出屏幕、不遮挡画布核心区域。
3. **3D 场景增量同步与防泄漏（`src/entry.js`）**：
   - 封装 `unmountRoom(id)`：从 `scene` 移除房间 Group、`dispose` 合并几何体、从 `glows` 移除归属该房间的点光源、从 DOM 移除该房间的 `.badge` 标签、清理 `roomViews`/`roomLights`/`rooms` 及归属该房间的 `objectViews`。
   - 封装 `syncWorldViews(nextWorld)`：以 `nextWorld` 更新 `studio` 与 `index`，自动 `unmountRoom` 已移除的自定义房间、`mountRoom` 新建房间、对齐既有房间坐标与目录物件层（移除已删物件并挂载新增物件）、调用 `rebuild()` 与 `applyLighting()`，同步更新 `#undoBuild`/`#redoBuild` 按钮 `disabled` 状态。
   - 每次建造/拆除/撤销/重做成功后：
     - 非 `previewMode` 下自动保存 `customWorldStore.save(studio)`（若自定义存档处于保护态则提示且不覆写），同时在自定义房间增删后同步更新当前视口内存快照并调用 `persist({ force: true })`（若布局存储未处于保护态）；
     - 若开会中或成员未归位，阻止建造/拆除/撤销并提示“请先让成员回到工位，再建造或编辑空间”。

### 4. 测试与验收标准

1. **单元测试（TDD 先失败再实现）**：
   - `tests/custom-world-store.test.js` 新增“移走内置研究室并在原默认位建新工坊后保存重载”通过；
   - `tests/layout-store.test.js` 新增“含自定义房间的保存重载”与“旧 4 岛新键叠加新增自定义房无损加载”通过；
   - `npm.cmd run check` 全部通过并构建成功。
2. **隔离浏览器端到端实测（由 Planner 在验收阶段执行）**：
   - 进入布置空间 -> 点击「+ 工坊」新建自定义工坊（验证画布增至 6 标签、木桥自动连接、不与 4 岛重叠）-> 点击「+ 物件」向新工坊放置「实验终端」与「便签板」-> 刷新页面确认新工坊与 2 件物件全部持久化恢复！
   - 点击「撤销」验证物件与工坊依次消失且标签与场景干净无残留 -> 点击「重做」验证重新出现 -> 打开新工坊详情点击「移除工坊」验证连同物件一起移除且刷新后保持移除；
   - 在隔离存储写入损坏 `self.os.world.custom.v1` 验证进入保护态绝不覆写原值；
   - 验证默认 4 岛、390×844 竖屏、昼夜切换、召集开会与收件箱全部零回归、控制台零异常。

### 2026-12-30 · BD-02 审查、修复与隔离浏览器验收记录（P1.5 全里程碑收官）

- **执行记录**：Orca Run `run_c2b5978ba6bd`，基线 `6940d57`，`phase1/canvas-builder`。
- [x] **Developer TDD 交付（Antigravity · Gemini Helium）**：完成 7 白名单文件改动，106/106 测试与构建通过。
- [x] **独立 Reviewer R1 对抗审查（Antigravity · Gemini Neon, medium，只读）**：检出跨视口阻塞缺陷 `R1-1`（桌面 `(0, -7.8)` 工坊切竖屏与竖屏默认 4 岛冲突误入保护态）、`R1-2`（缓存视口切换重叠与 `buildSession` 脱节）及建议 `R1-3`（撤销/重做同步房间坐标变化）；3D 资源与光源清理、内置核心防删守卫与预览零写入全部通过。
- [x] **R1 修复与方案 A 主会话复审**：发回原 Developer 新增 `relocateUnplacedCustomRooms`、升级 `applySnapshotToScene` 与 `sameRoomLayout`，复跑 `npm.cmd run check` **107/107 测试通过并重建 `dist/studio.js`**。
- [x] **Orca 隔离浏览器 4 组端到端实测**（profile `wg02-verify`，核验最新 HTML/JS 一致）：
  1. **B1 建造与刷新恢复**：桌面进入布置空间，`#buildBar` 胶囊条正常显示；一键新建「工坊 1」并放置「实验终端」与「便签板」，截屏视觉协调，刷新页面后 6 标签与 2 件物件全部恢复。
  2. **B2 跨视口竖屏自动重排（R1-1/R1-2 现场实测）**：直接切至 `390 × 844` 竖屏并刷新，截屏核验「工坊 1」自动重排至左侧空位并拉出动态长木桥连接中央会议室，6 标签完好无损、零保护态误报。
  3. **B3 撤销/重做/移除与核心保护**：内置研究室详情无移除按钮；自定义工坊点击移除恢复 5 标签，撤销恢复 6 标签，重做恢复 5 标签且持久化同步为 0 自定义房。
  4. **B4 损坏自定义存档保护态**：写入 `{bad-json` 至 `self.os.world.custom.v1` 刷新进入保护态提示且尝试新建工坊绝不覆写原值，收件箱完好，控制台零异常。
