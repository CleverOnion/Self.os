# P1.7 · 成员寻路与角色动作

基线 `main`（已合入 P1.1 ~ P1.6，最新提交 `7188ccf`），功能分支 `phase1/agent-navigation`。保留 [视觉基准](../specs/2026-12-30-studio-finish-design.md) 与 [Orca 多模型编排手册](../../ORCHESTRATION.md) 规范。

**里程碑目标**　让 6 位工作室成员从“只能原地待机或全员开会”升级为**真正的数据驱动跨房间寻路与差异化动作执行**：成员可沿动态木桥经中央圆岛步行前往任意内置房间、用户新建的自定义工坊或特定模块化设备（如「实验终端」「便签板」），抵达后面向目标执行差异化查看/工作/会议姿态与状态展示，并在房间被移动或自定义房间被移除时安全重算路径或自动召回工位；同时 **100% 保持既有 119 项测试、召集开会往返与全部持久化存储零回归**。

**明确不做**　本里程碑不引入自由多边形避障 A* 引擎（以稳定可预测的房间-连桥-圆岛环形路径图为主）、不引入真实后台 Agent 进程（留给 Phase 2）。

## 阶段拆分

| 任务编号 | 名称 | 核心交付 | 状态 |
|---|---|---|---|
| **NA-01** | 跨房间动态路径图与成员动作状态机（纯逻辑层） | 新增零 DOM / Three.js 依赖的 `src/agent-navigation.js`（动态路径图构建、跨岛/跨自定义房/至物件平滑路径规划、6 成员状态机 `idle/walking/working/meeting/inspecting` 与房间移动/删除自愈召回）；新增 `tests/agent-navigation.test.js` | 已验收（`APPROVED`） |
| **NA-02** | 3D 场景接入跨房间寻路、差异化动作与派遣交互 | 在 `src/entry.js` 用 `agent-navigation.js` 统一驱动成员行走、圆岛过桥弧线与差异化动作姿态（`working` / `meeting` / `inspecting`）；在成员详情面板增加「派去访问…」与「回到工位」，在房间/物件详情面板增加「派成员来查看」；隔离浏览器全量实测 | 已验收（`2b1a199`） |

---

## NA-01 任务书 · 跨房间动态路径图与成员动作状态机

**任务定位**　纯数学路径规划与成员动作状态机模块（零 DOM、零 Three.js 依赖），通过 Superpowers TDD 交付并由独立 Reviewer 审查。

### 1. 开工前核对

- 工作目录：`F:\code\new\Self.os`，分支：`phase1/agent-navigation`（从包含本计划的最新 `main` 切出）。
- 核对 `git status -sb` 与 `Test-Path .local/ralph.lock`，先跑 `npm.cmd run check` 确认 119/119 通过。
- 保留 `.agents/skills/`；不切分支、不合并 `main`、不提交 `git commit`、不启动 Ralph、不新增依赖。

### 2. 允许写入的文件白名单

| 文件 | 职责 |
|---|---|
| 新增 `src/agent-navigation.js` | 纯 2D 跨房间路径规划与成员动作状态机（支持内置房间、动态自定义工坊与目录物件目标，房间移动/删除自愈） |
| 新增 `tests/agent-navigation.test.js` | 覆盖工位/会议/跨内置岛/跨自定义工坊/至模块化物件路径合法性、圆岛过桥弧线、状态转换、房间移动重算、删房自动召回与不可变性 |

**禁止修改**：任何现有源码、测试、HTML/CSS、脚本、依赖或 `docs/` 文档。

### 3. `src/agent-navigation.js` 规范

1. **常量与姿态枚举**：
   - `AGENT_STATES = Object.freeze({ WORKING: 'working', WALKING: 'walking', MEETING: 'meeting', INSPECTING: 'inspecting' })`
   - `WALK_SPEED = 2.8`（与现有开会步行速度一致）、`HUB_WALK_RADIUS = 2.12`（中央圆岛外缘安全通行半径，绕过圆桌与座椅不穿模）。
   - 使用与 `src/world-geometry.js` 一致的 Three.js 绕 Y 轴 `yaw` 变换：`wx = room.x + lx * cos(yaw) + lz * sin(yaw)`，`wz = room.z - lx * sin(yaw) + lz * cos(yaw)`。
2. **导出纯函数 `roomLocalToWorld(room, lx, lz)` 与 `computeRoomEntryPoints(room, hub)`**：
   - 基于 `computeBridgeAnchor(room, hub)`（来自 `./world-geometry.js`）计算该房间的：
     - `gate`（世界坐标开敞门）
     - `approach`（世界坐标门内过渡点）
     - `hubEnd`（世界坐标木桥在圆岛边缘落点）
     - `hubRing`（从圆岛中心朝向 `hubEnd` 半径 `HUB_WALK_RADIUS` 的圆岛环路切入点）
     - `center`（房间内安全落脚点世界坐标，默认局部 `(0, 0.72)` 位于地毯前方步行通道区，避免站在桌子中间）
3. **导出纯函数 `planAgentPath(world, agentId, destination, fromPose = null)`**：
   - 校验 `indexWorld(world)` 与 `agentId` 存在；`destination` 支持 4 种纯对象规格：
     - `{ kind: 'home' }`：回到成员自己所属 `station` 站立点，目标状态 `working`，目标朝向 `homeRoom.yaw + station.yaw`；
     - `{ kind: 'meeting' }`：前往中央会议室圆桌座位 `V(1.51 * sin(seat), 1.51 * cos(seat))`，目标状态 `meeting`，目标朝向面向圆心 `atan2(-x, -z)`；
     - `{ kind: 'room', roomId }`：前往任意存在的非会议室房间 `roomId`（含自定义工坊！）的 `center` 安全通道点，目标状态 `inspecting`，目标朝向面向房间内部（`room.yaw + Math.PI` 或面向后墙）；
     - `{ kind: 'object', objectId }`：前往任意存在的目录物件 `objectId`（通过 `index.objects.get(objectId)` 找到所属 `roomId`），在其房间内前方安全站位停下（地面物件取其局部前移 `0.75` 并钳制在房间地板安全内框内，墙面物件取局部 `(obj.x, Math.min(halfD - 0.55, obj.z + 1.05))`），目标状态 `inspecting`，目标朝向精确面向该物件的世界坐标！
   - **路径拓扑（绝不穿墙、绝不跨海直飞）**：
     - 确定起点所在区域（来自 `fromPose?.roomId` 或默认成员工位所属房间；若 `fromPose` 给出当前位置 `{ x, z, roomId }` 则从当前位置出发）：
     - 若起点与终点在**同一房间**（或同在会议室）：直接平滑连接 `[startPoint, targetPoint]`；
     - 若起点与终点在**不同岛**（岛 A -> 会议室、会议室 -> 岛 B、或岛 A -> 岛 B）：
       1. 若起点在非会议室岛 A：经 `[startPoint, A.approach, A.gate, A.hubEnd, A.hubRing]` 沿木桥离开 A；
       2. 在中央圆岛上：沿较短圆弧插值经过圆岛外环（至少 2–3 个弧线中继点，半径 `HUB_WALK_RADIUS`，保证绝不穿模中央会议桌！）；
       3. 若终点在会议室：直接连至目标座位；
       4. 若终点在非会议室岛 B：经 `[B.hubRing, B.hubEnd, B.gate, B.approach, targetPoint]` 沿木桥进入 B。
     - 去除距离 `< 1e-4` 的连续重复点，计算分段折线总长 `length` 与预计时长 `duration = Math.max(0.25, length / WALK_SPEED)`。
   - 返回 `{ agentId, destination, targetRoomId, targetObjectId, targetState, points, length, duration, endYaw }`。非法 `agentId` 或不存在的 `roomId`/`objectId` 抛错；**绝不修改 `world`**。
4. **导出 `createAgentDirector(initialWorld)`**：
   - 内部深克隆并校验 `initialWorld`，为每位成员维护 `{ agentId, state, x, z, yaw, currentRoomId, destination, path, progress, duration, delay, elapsed, statusText }`（初始全部在各自工位、`state: 'working'`）；
   - 提供核心方法：
     - `getAgent(agentId)` / `listAgents()`：返回只读快照副本（含 `state`、`x`、`z`、`yaw`、`currentRoomId`、`targetRoomId`、`targetObjectId`、`statusText`、`moving`）；
     - `isSettled()`：当且仅当所有成员都不处于 `walking` 时返回 `true`；
     - `isMeeting()`：当前是否处于会议召集模式；
     - `dispatchToRoom(agentId, roomId)`：退出会议态下派指定成员跨岛前往 `roomId`（允许派去自定义工坊！会议中或目标不存在返回 `{ ok: false, message }`）；
     - `dispatchToObject(agentId, objectId)`：派指定成员前往特定目录物件前查看，抵达后 `state: 'inspecting'` 并生成清晰中文 `statusText`（如 `正在查看「工坊 1」的实验终端`）；
     - `recallAgent(agentId)`：召回指定成员沿木桥返回自己工位；
     - `gatherMeeting()` / `dismissMeeting()`：全员错峰（按 `agent.delay`）前往会议室入座 / 返回各自工位，兼容原有召集开会体验；
     - `step(dt)`：按时间步长 `dt > 0` 沿当前 `points` 折线匀速推进位置并计算平滑朝向，抵达终点后自动切换为 `targetState` 并更新 `currentRoomId` 与 `statusText`；
     - `syncWorld(nextWorld)`：当用户拖动房间或增删自定义房间/物件后调用——校验 `nextWorld` 后：
       - 若某成员当前所在或正前往的自定义房间/物件已被删除，自动安全重置并规划回自己工位（或已归位时对齐工位坐标），绝不留下悬空坐标或崩溃；
       - 若成员静止在某房间（工位或访问中），坐标随父房间最新世界坐标同步刷新；若正在移动，按新世界重算平滑路径继续前行。

### 4. 必测用例与验收标准

1. `tests/agent-navigation.test.js` 覆盖：
   - 成员初始均在各自工位、`state === 'working'`、`isSettled() === true`；
   - `gatherMeeting()` -> `step()` 全员最终到达会议座位 `state === 'meeting'`，`dismissMeeting()` -> `step()` 全员回到工位 `state === 'working'`；
   - 派成员跨内置岛（如 `agent-yaya` 从研究室去开发室）及派去新建自定义「工坊 1」：路径必经过出发岛木桥 `gate`/`hubEnd`、圆岛环路（所有圆岛中继点距原点 `>= 1.8` 不穿圆桌）与目标岛木桥，推进后抵达目标点且 `state === 'inspecting'`；
   - 派成员前往「工坊 1」内的「实验终端」物件：抵达后朝向物件、`targetObjectId === 'obj-custom-1'`、`statusText` 包含房间名与物件名；
   - `syncWorld` 移动房间后静止成员同步跟随新坐标；删除成员当前所在/前往的自定义工坊或物件后，`syncWorld` 自动安全召回成员回到工位且不抛错；
   - 非法参数抛错或安全返回 `{ ok: false }`，全程不修改入参 `world`。
2. `npm.cmd run check` 全部通过并构建成功，`git diff --check` 零问题，仅新增白名单 2 个文件。

### 2026-12-30 · NA-01 审查与验收记录

- **执行记录**：Orca Run `run_c2b5978ba6bd`，基线 `a2eae14`，`phase1/agent-navigation`。
- [x] **Developer TDD 交付（Antigravity · Gemini Helium）**：新增零 DOM/Three.js 依赖的 `src/agent-navigation.js` 与 `tests/agent-navigation.test.js`，127/127 测试与构建通过。
- [x] **独立 Reviewer 对抗审查（Antigravity · Gemini Neon, medium，只读）**：结论 **`APPROVED`**，零阻塞项；留 1 项低优先级建议 `R1-1`（删除房间召回时将 `currentRoomId` 清为合法安全房 ID），纳入 NA-02 顺手收口。

---

## NA-02 任务书 · 3D 场景接入跨房间寻路、差异化动作与派遣交互

**任务定位**　把 NA-01 的跨房间路径图与动作状态机接入 `src/entry.js`，让 6 位成员真正沿木桥跨岛/进自定义工坊/查设备并呈现差异化动作与状态文案，同时在成员、房间、物件详情面板提供克制的派遣与召回交互，保持原有开会往返、建造撤销与持久化 100% 零回归。

### 1. 开工前核对

- 工作目录：`F:\code\new\Self.os`，分支：`phase1/agent-navigation`，基线为包含 NA-01 与本任务书的最新提交。
- 先跑 `npm.cmd run check` 确认 127/127 通过；保留 `.agents/skills/`；不切分支、不合并 `main`、不提交 `git commit`、不启动 Ralph。

### 2. 允许写入的文件白名单

| 文件 | 职责 |
|---|---|
| 修改 `src/agent-navigation.js` | 收口 NA-01 审查建议 `R1-1`：删除成员当前所在房召回时，确保 `currentRoomId` 立即切换为已存在的 `hub.id`（不残留已删房 ID） |
| 修改 `tests/agent-navigation.test.js` | 补充回归断言验证删除自定义房后 `currentRoomId` 不指向已删房间 |
| 修改 `src/entry.js` | 接入 `createAgentDirector` 驱动全部 6 位成员的 3D 位移、朝向与 4 种动作姿态（`working` / `walking` / `meeting` / `inspecting`）；接管 `gather()`、`rebuild()`、`syncWorldViews()`；在成员/房间/物件详情面板增加「派去查看」「派成员来查看」「回到工位」快捷交互 |
| 修改 `src/main.css` | 仅按需补充成员详情面板内紧凑派遣按钮组（`.dispatch-row` 等）的克制样式，兼顾桌面/竖屏与日夜主题 |

**禁止修改**：`src/world.js`、`src/world-geometry.js`、`src/room-builder.js`、`src/studio-finish.js`、`src/asset-catalog.js`、`src/asset-renderer.js`、`src/object-bindings.js`、`src/object-app-view.js`、`src/world-builder.js`、`src/custom-world-store.js`、`src/layout-snapshot.js`、`src/layout-store.js`、`src/index.html`、收件箱、脚本、依赖或 `docs/` 文档。

### 3. 核心设计规范

1. **驱动替换与 4 种差异化动作姿态（`src/entry.js`）**：
   - 使用 `agentDirector = createAgentDirector(studio)` 取代原有仅支持 0..1 往返开会的 `b.route`/`b.f` 硬编码。
   - `animateBots(t, dt)` 每帧调用 `agentDirector.step(dt)`，读取每位成员快照 `{ state, x, z, yaw, moving }` 更新 `g.position.set(x, 0, z)` 与平滑旋转 `g.rotation.y`：
     - `walking`：迈腿摆臂、身体上下起伏、脚下投影可见；
     - `meeting`：入座姿态（手臂前倾、双腿坐姿、`shade.visible = false`）；
     - `inspecting`：站立在目标房间或物件前，身体微倾、头部缓慢左右端详点头、单手轻幅示意，明显区别于普通待机；
     - `working`：保持原有工位轻摆待机姿态；
     - 成员被选中且静止时仍平滑面向镜头挥手致意。
   - `gather()` 统一调用 `agentDirector.gatherMeeting()` / `agentDirector.dismissMeeting()`，全员抵达时保持原有完成 `banner` 提示；`rebuild()` 与 `syncWorldViews()` 统一调用 `agentDirector.syncWorld(studio)`（仅在合法世界时同步）。
   - 进入布置模式 `setMode(true)`、恢复布局、新建/移除房间或物件前，检查 `agentDirector.isMeeting() || !agentDirector.isSettled()`（若成员正在开会或在路上，提示先等成员停稳或返回工位）。
2. **克制的成员派遣与召回交互**：
   - **成员详情面板**（`inspect(agentId, true)`）：
     - 状态框展示实时 `agentState.statusText`（例如在工位显示原任务、在路上显示前往提示、在查看自定义工坊或实验终端显示 `正在查看「工坊 1」的实验终端`）；
     - 若成员当前不在自己工位且未开会，显示「回到工位」按钮（`data-action="recall-bot:<agentId>"`）；
     - 提供紧凑按钮行「派去查看」列出除当前所在房外的其他非会议室房间（含用户新建自定义工坊！`data-action="send-bot:<agentId>:<roomId>"`）。
   - **房间与目录物件详情面板**：
     - 非会议室房间详情面板增加「派成员来查看」（`data-action="visit-room:<roomId>"`）；
     - 目录物件详情面板增加「派成员来查看」（`data-action="visit-object:<objectId>"`）；
     - 自动选择首个不在目标处且空闲的成员（优先 `agent-yaya`，若忙碌或已在目标处则顺延选下一位空闲成员），调用 `dispatchToRoom` / `dispatchToObject` 并通过 `banner` 提示「正在派 <成员名> 前往 <目标>…」，点击后如详情面板仍打开则刷新状态文案。
   - **缩放隔离 `isolated`**：查看单个成员时聚焦其当前所在的有效房间（`agentState.currentRoomId`），查看房间时保持当前位于该房间内的所有成员可见（包括前来访问的客座成员！）。

### 4. 测试与验收标准

1. **单元测试**：`tests/agent-navigation.test.js` 补充 `R1-1` 删房后 `currentRoomId` 合法性回归测试；`npm.cmd run check` 全部通过并构建成功。
2. **隔离浏览器端到端实测（由 Planner 在验收阶段执行）**：
   - 新建「工坊 1」并放入「实验终端」-> 在「实验终端」详情点「派成员来查看」-> 观察 `banner` 提示并推进等待成员沿木桥抵达「工坊 1」-> 打开该成员详情确认 `statusText` 更新为正在查看实验终端且展示「回到工位」按钮 -> 点「回到工位」确认安全返回；
   - 测试「召集开会」与「返回工位」往返全员归位正常、布置模式/昼夜切换/竖屏零回归、控制台零异常。

## NA-02 验收记录

在 `f8aec0f` 上接入场景。独立审查要求修复删房后坐标悬空、选中成员移出镜头、途中转会议穿桌、多人抵达时详情滞后。另补非法目标提示、会议召回限制、占位与自动选择空闲成员。第一轮失败测试 5 项，修复后导航 12/12、全套 131/131 与构建通过。Codex Medium 独立复审 APPROVED。

Planner 在 6 位成员、5 个目的房间、32 个中断时点共 960 组模拟中测得最小圆心距离 1.51，桌半径 1.12。隔离 Chrome 复验桌面新建工坊与实验终端、物件派遣、召回跟镜、六人开会往返、390×844 夜间派遣与刷新。另测布丁先到时芽芽仍在路上、重复目的地被拒、空闲成员接替。两组均无控制台错误。
