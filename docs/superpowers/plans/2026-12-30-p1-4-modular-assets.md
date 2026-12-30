# P1.4 · 模块化家具与设备复用

基线 `main`（已合入 P1.1、P1.2、P1.3，最新提交 `5059621`），功能分支 `phase1/modular-assets`。保留 [视觉基准](../specs/2026-12-30-studio-finish-design.md) 与 [Orca 多模型编排手册](../../ORCHESTRATION.md) 规范。

**里程碑目标**　把工作室中可复用的家具与设备抽象为标准化的**数据驱动资产目录（Asset Catalog）**，纳入 `world.objects` 的稳定 ID 与索引体系，并从 `src/entry.js` 解耦出可复用的 3D 资产渲染注册表与物件点击检视能力，为后续 P1.5（画布内建造/撤销）与 P1.6（物件绑定真实功能）打下统一底座，同时 **100% 保持既有 4 座工位岛 VIS-01 视觉基准、73 项测试与新旧存档/收件箱零回归**。

**明确不做**　本里程碑不引入画布内摆放/删除家具 UI 与撤销栈（P1.5）、不给设备绑定真实业务功能或收件箱弹窗联动（P1.6）、不引入外部 3D 模型文件（GLTF/OBJ）或第三方依赖、不接入后台服务。

## 阶段拆分

| 任务编号 | 名称 | 核心交付 | 状态 |
|---|---|---|---|
| **MA-01** | 模块化资产目录、房间内摆放校验与世界物件索引 | 新增纯数据模块 `src/asset-catalog.js`（8 类可复用家具/设备目录、参数与房间边界校验、地面物件冲突检测）；向后兼容扩展 `src/world.js` 支持 `roomId` 绑定的目录物件与 `index.objects` / `index.roomObjects` 索引；新增 `tests/asset-catalog.test.js` 并补充 `tests/world.test.js` | 待派发 |
| **MA-02** | 模块化 3D 资产渲染工厂、场景接入与物件检视 | 新增 `src/asset-renderer.js` 解耦可复用 Three.js 家具/设备构建器（含接触阴影、夜晚暖光与屏幕响应）；在 `src/entry.js` 按 `index.roomObjects` 渲染数据驱动物件并支持点击物件检视详情；隔离浏览器实测 4 岛零回归 + 多房间复用资产昼夜/旋转/点击检视 | 待 MA-01 验收后细化 |

---

## MA-01 任务书 · 模块化资产目录、房间内摆放校验与世界物件索引

**任务定位**　纯数据模型与资产目录层（零 DOM、零 Three.js 依赖），通过 Superpowers TDD 交付并由独立 Reviewer 审查。

### 1. 开工前核对

- 工作目录：`F:\code\new\Self.os`，分支：`phase1/modular-assets`（从包含本计划的最新 `main` 切出）。
- 开工前核对 `git status -sb`、`git log -3 --oneline` 与 `Test-Path .local/ralph.lock`，确认无未交接改动、无并发写入者。
- 保留未跟踪目录 `.agents/skills/prd/` 与 `.agents/skills/ralph/`；不切分支、不合并 `main`、不提交 `git commit`、不启动 Ralph、不新增依赖。
- 先跑一次 `npm.cmd run check`，确认基线 73/73 测试与构建通过。

### 2. 允许写入的文件白名单

| 文件 | 职责 |
|---|---|
| 新增 `src/asset-catalog.js` | 纯数据资产目录（8 类家具/设备）、规格查询、参数/房间边界校验、房间内物件坐标规范化与地面冲突检测 |
| 新增 `tests/asset-catalog.test.js` | 覆盖目录不可变性、原型链键防护、8 类资产参数校验、房间边界裁剪/拒绝、地面碰撞检测与不可变性 |
| 修改 `src/world.js` | 保持 `createWorld()` 输出与既有 73 项测试 100% 不变；扩展 `indexWorld(world)` 支持 `ASSET_CATALOG` 中登记的 `roomId` 物件并暴露 `objects` / `roomObjects` 索引 |
| 修改 `tests/world.test.js` | 保留全部既有测试不变，补充世界携带多类目录物件的 JSON 往返、索引查询、跨房间/重排归属与非法物件拒绝测试 |

**禁止修改**：`src/entry.js`、`src/world-geometry.js`、`src/room-builder.js`、`src/studio-finish.js`、`src/layout-snapshot.js`、`src/layout-store.js`、收件箱模块、HTML/CSS、脚本、依赖或 `docs/` 文档。

### 3. `src/asset-catalog.js` 规范

1. **导出不可变目录 `ASSET_CATALOG`**（深冻结 `Object.freeze`），登记以下 **8 类标准可复用资产**：
   - `'workbench'`：`{ kind: 'workbench', label: '工作台', category: 'furniture', mount: 'floor', defaultWidth: 1.8, minWidth: 1.1, maxWidth: 2.8, defaultDepth: 0.8, minDepth: 0.55, maxDepth: 1.1, height: 0.9 }`
   - `'terminal'`：`{ kind: 'terminal', label: '实验终端', category: 'device', mount: 'floor', defaultWidth: 1.15, minWidth: 0.85, maxWidth: 1.8, defaultDepth: 0.78, minDepth: 0.55, maxDepth: 1.0, height: 1.45, defaultScreen: 6 }`
   - `'bookshelf'`：`{ kind: 'bookshelf', label: '书架', category: 'furniture', mount: 'floor', defaultWidth: 0.9, minWidth: 0.65, maxWidth: 1.8, defaultDepth: 0.52, minDepth: 0.4, maxDepth: 0.7, height: 2.4 }`
   - `'cabinet'`：`{ kind: 'cabinet', label: '收纳柜', category: 'furniture', mount: 'floor', defaultWidth: 0.95, minWidth: 0.65, maxWidth: 1.6, defaultDepth: 0.72, minDepth: 0.5, maxDepth: 0.9, height: 0.96 }`
   - `'plant'`：`{ kind: 'plant', label: '绿植', category: 'decor', mount: 'floor', defaultWidth: 0.68, defaultDepth: 0.68, height: 1.05, defaultScale: 1, minScale: 0.4, maxScale: 1.5 }`
   - `'lamp'`：`{ kind: 'lamp', label: '暖光台灯', category: 'device', mount: 'floor', defaultWidth: 0.45, defaultDepth: 0.45, height: 1.25 }`
   - `'poster'`：`{ kind: 'poster', label: '挂画', category: 'decor', mount: 'wall', defaultWidth: 1.1, minWidth: 0.55, maxWidth: 2.0, defaultHeight: 0.82, minHeight: 0.45, maxHeight: 1.35, defaultY: 2.02, defaultArt: 6 }`
   - `'noticeboard'`：`{ kind: 'noticeboard', label: '便签板', category: 'device', mount: 'wall', defaultWidth: 1.6, minWidth: 0.9, maxWidth: 2.4, defaultHeight: 1.1, defaultY: 2.0 }`
2. **导出纯函数**：
   - `listAssets()`：返回冻结目录中 8 类资产规格的浅拷贝数组（修改返回值不影响 `ASSET_CATALOG`）。
   - `getAssetSpec(kind)`：仅通过 `Object.hasOwn(ASSET_CATALOG, kind)` 查询（防 `'toString'` / `'__proto__'` 等原型链键）；不存在或非字符串返回 `null`。
   - `isCatalogAsset(kind)`：`getAssetSpec(kind) !== null`。
   - `validateCatalogObject(item, room)`：
     - 校验 `item` 为对象、`getAssetSpec(item.kind)` 存在；
     - 校验 `room` 为合法非会议室房间（取 `width = room.width ?? DEFAULT_ROOM_WIDTH`、`depth = room.depth ?? DEFAULT_ROOM_DEPTH`）；
     - 校验可选通用字段：
       - `label`：若提供须为非空字符串（trim 后长度 `1..40`）；
       - `description`：若提供须为字符串（长度 `<= 160`）；
       - `color` / `accent`：若提供须为非负整数且 `<= 0xffffff`；
       - `yaw`：若提供须为有限数字（默认 `0`）；
     - 校验尺寸与品类专属字段：
       - 含 `minWidth`/`maxWidth` 的资产：可选 `width` 须为有限数字且在 `[minWidth, maxWidth]`；
       - 含 `minDepth`/`maxDepth` 的资产：可选 `depth` 须为有限数字且在 `[minDepth, maxDepth]`；
       - `'plant'`：可选 `scale` 须为有限数字且在 `[minScale, maxScale]`；
       - `'poster'`：可选 `height` 在 `[minHeight, maxHeight]`、可选 `y` 为有限数字且在 `[1.1, 2.5]`、可选 `art` 为整数且在 `[0, 8]`；
       - `'noticeboard'`：可选 `y` 为有限数字且在 `[1.1, 2.4]`；
       - `'terminal'`：可选 `screen` 为整数且在 `[0, 8]`；
     - 校验坐标 `x`、`z`（以及房间内边界）：
       - `mount === 'floor'`：`x`、`z` 必须为有限数字；计算实际占地半宽 `halfW`、半深 `halfD`（`'plant'` 按 `defaultWidth * scale / 2`；带 `yaw` 时用旋转投影半宽 `halfW * |cos(yaw)| + halfD * |sin(yaw)|` 与半深 `halfW * |sin(yaw)| + halfD * |cos(yaw)|`），要求完整落在房间地板安全内框内（`Math.abs(x) + projHalfW <= roomW / 2 - 0.15` 且 `Math.abs(z) + projHalfD <= roomD / 2 - 0.15`）；
       - `mount === 'wall'`：默认挂在后墙内侧，`x` 必须为有限数字且 `Math.abs(x) + width / 2 <= roomW / 2 - 0.2`；`z` 可省略（默认 `-(roomD / 2 - 0.27)`），若提供须为有限数字且在后墙附近范围 `[-(roomD / 2), -(roomD / 2 - 0.45)]` 内。
     - 全部合法则返回规范化对象（包含 `id`, `kind`, `roomId`, `label`, `category`, `mount`, `x`, `y`, `z`, `yaw`, `width`, `depth`, `height`, `scale`, `screen`, `art`, `color`, `accent`, `description` 等已解析字段），任意违规抛错（`Error('Invalid asset: ...')`）。**绝不修改入参 `item` 或 `room`。**
   - `validateRoomObjects(room, objects, stations = [])`：
     - 对房间内全部目录物件先逐一调用 `validateCatalogObject(item, room)`；
     - 仅对 `mount === 'floor'` 的地面物件之间，以及地面物件与同房间 `stations` 的工位桌（默认桌宽 `2.0` 或由传入 `deskWidth` 指定、桌深 `1.0`，中心在 `(station.x, station.z)`）之间执行 2D 包围盒重叠检测（允许贴合但严格拒绝穿透，重叠容差 `0.02`）；
     - 返回 `{ valid: conflicts.length === 0, conflicts }`（`conflicts` 每项形如 `{ type: 'overlap', objectId, otherId }`），不修改入参。

### 4. `src/world.js` 向后兼容扩展规范

1. **`createWorld()` 输出保持逐字一致**，既有 4 岛 `legacyIds`、`applyLayout`、`legacyLayout` 行为保持不变。
2. **`indexWorld(world)` 扩展**：
   - 遍历 `world.objects` 时：
     - `item.kind === 'desk'`：沿用既有逻辑（绑定 `stationId`，每工位一张桌）；
     - `item.kind === 'board'`：沿用既有逻辑（绑定 `hub.id`，全图唯一会议白板）；
     - `isCatalogAsset(item.kind)`：要求 `island(item.roomId)`（必须挂在存在的非会议室房间上，不得挂在会议室或未知房间），调用 `validateCatalogObject(item, rooms.get(item.roomId))` 校验坐标、尺寸、房间边界与专属字段，并登记进 `objects.set(item.id, item)` 与 `roomObjects.get(item.roomId).push(item)`；
     - 其他未知 `kind` 抛错拒绝（`Invalid world: ...`）。
   - 返回的索引对象在保留原有 `{ rooms, stations, agents, desks, board, hub, bridges, defaults }` 的同时，新增：
     - `objects`：`Map<string, object>`（包含 `world.objects` 中全部物件，按 ID 索引）；
     - `roomObjects`：`Map<string, object[]>`（每个非会议室房间 ID 映射到其目录物件数组，默认空数组 `[]`）。
   - `indexWorld` 全程**不修改**入参 `world`。

### 5. 必测用例与验收标准

按 TDD 先写失败测试再实现，至少覆盖：
1. **目录与查询**：`ASSET_CATALOG` 含全部 8 类资产且深度冻结；`listAssets()` 返回副本不可污染原目录；`getAssetSpec` 拒绝 `'toString'` / `'__proto__'` / `'constructor'` / `null` / 数字等非法键返回 `null`。
2. **单件校验与规范化**：8 类资产合法最小输入与完整参数输入均通过；非法 `width`/`depth`/`scale`/`screen`/`art`/`y`/`color`/`label`/`yaw`、地面物件超出房间地板（含旋转 `yaw = π/4` 后角点越界）、墙面挂画超出后墙宽度或 `z` 脱离后墙均抛错；入参不可变。
3. **房间内地面碰撞检测 `validateRoomObjects`**：同房间两个地面物件安全间距通过、重叠报 `overlap`；地面物件与同房间工位桌重叠报 `overlap`；墙面物件（`poster`/`noticeboard`）不与地面物件误报重叠。
4. **`src/world.js` 集成兼容**：
   - `createWorld()` 输出长度与内容 100% 不变；
   - 在内置世界与附加 `'workshop'` 房间中挂载多类目录物件（`terminal`、`workbench`、`plant`、`poster`、`noticeboard`、`lamp` 等），经 JSON 往返与数组倒序后，`index.objects` 与 `index.roomObjects` 均按稳定 ID 正确解析；
   - 目录物件指向会议室、指向未知房间、使用未知 `kind`、重复 ID 或坐标越界均被 `indexWorld` 拒绝。
5. **回归与构建**：
   - `node --test tests/asset-catalog.test.js tests/world.test.js` 与 `npm.cmd run check` 全部通过并成功构建；
   - `git diff --check` 零问题，仅改动白名单内 4 个文件。
