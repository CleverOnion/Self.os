# P1.5 · 画布内建造、编辑与撤销

基线 `main`（已合入 P1.1 ~ P1.4，最新提交 `42676a6`），功能分支 `phase1/canvas-builder`。保留 [视觉基准](../specs/2026-12-30-studio-finish-design.md) 与 [Orca 多模型编排手册](../../ORCHESTRATION.md) 规范。

**里程碑目标**　在 3D 工作室的「布置空间」中提供受约束的画布内建造、拆除、撤销/重做与浏览器持久化能力：用户可新建自定义工坊房间（自动找无碰撞空位并连接动态木桥）、向任意房间放置/移除 `ASSET_CATALOG` 的 8 类模块化家具与设备、一键撤销与重做，并在刷新页面后完整恢复自定义房间、物件与自由布局；同时 **100% 保护内置 4 座工位岛、会议室、工位桌、旧布局键与收件箱不被破坏或覆写**。

**明确不做**　本里程碑暂不给设备绑定真实业务功能弹窗（留给 P1.6）、不做新增成员与寻路动画（P1.7）、不接入后台服务或 AI 自动建造。

## 阶段拆分

| 任务编号 | 名称 | 核心交付 | 状态 |
|---|---|---|---|
| **BD-01** | 世界建造命令引擎、撤销/重做栈与自定义增量存档 | 新增纯逻辑模块 `src/world-builder.js`（空位搜索、建房/删房/摆件/删件受约束命令与撤销/重做栈）与 `src/custom-world-store.js`（独立键 `self.os.world.custom.v1` 增量持久化与损坏保护态）；新增 `tests/world-builder.test.js` 与 `tests/custom-world-store.test.js` | 待派发 |
| **BD-02** | 画布内建造工具栏、3D 动态增删挂载、撤销/重做与多房间持久化接入 | 扩展 `src/layout-store.js` 支持基于当前世界（含自定义房间）读写布局；在 `src/index.html`、`src/main.css`、`src/entry.js` 接入克制的布置模式建造工具栏、动态 3D/灯光/标签增删与完整清理、撤销/重做与持久化恢复；隔离浏览器全量实测 | 待 BD-01 验收后细化 |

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
