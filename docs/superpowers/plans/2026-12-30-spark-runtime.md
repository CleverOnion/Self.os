# Phase 2 · 火花本地运行时实施计划

> 由 Orca 分别派发 Developer 和独立 Reviewer，使用 Superpowers 测试驱动开发和完成前验证，按任务顺序执行。

**目标**　完成一轮本地 1,050 组迷宫参数比较，在火花工位看到可控制、可恢复的真实进度和结果。

**架构**　纯计算及任务状态由单个 Node 进程持有。浏览器通过同源接口读取完整快照和发出显式控制指令，3D 位置和运行状态互相独立。

**技术**　Node 22、ESM、内置 HTTP 与文件系统、已有 Three.js、esbuild、node:test。见[已确认的任务设计](../specs/2026-12-30-spark-runtime-design.md)。

## 全局约束

基线 `phase2/agent-runtime`，由主会话给出各任务具体提交。仅在白名单写入，保留 .agents，禁止依赖变动、改动其他测试、推送或自行提交、启动 Ralph 或子代理。先跑基线，测试失败后最小实现，再运行专项测试、`npm.cmd run check`、`git diff --check`。交付包含新增文件、红绿证据和局限，此后停止写入。Planner 复跑、验收与提交。

## 重点风险

测试覆盖末批原子交付、过期操作、写入失败、断线期间响应乱序及预览零请求。重启后可重复计算上一批未保存的纯函数，不能重复计入已交付记录。只允许一个任务，以完成组数推进，不使用虚假计时动画。

## RT-01 · 本地执行与恢复（已验收 `38096db`）

仅新增 `src/maze-batch.js`、`src/task-runtime.js`、`src/studio-server.js`、`tests/task-runtime.test.js`、`tests/studio-server.test.js`。仅在 `package.json` 增加 `"studio": "npm run build && node src/studio-server.js"`，保留 dev 与 check。

- [x] 先用 node --test tests/task-runtime.test.js 验证缺少模块。实现固定顺序参数网格和纯累加器，复用现有 simulateMazeExperiment。测试首尾、唯一性、聚合与复现。测试使用小批及注入的计算器，完整真实计算由 Planner 验收。
- [x] 对暂停、继续、取消、完成、计算失败、断点接续、无效存档和写失败先写失败用例。单写入者每批建议 5 组，批间让出事件循环。文件 `.local/spark-<port>.json` 同目录临时文件后替换，校验再接续，坏档禁止覆盖。失败要可见，写失败不推进进度。单条快照单调 revision，每次动作更新 controlVersion，计算批次不修改 controlVersion，便于暂停。旧动作不重放。
- [x] 先运行 node --test tests/studio-server.test.js 观察失败，再实现 127.0.0.1:5174，允许命令行 --port 自选，绑定成功才恢复。仅提供 /、/index.html、/studio.js、/main.css、/THREE-LICENSE.txt 与 /api/spark。HTML 仅服务端插入 <meta name="self-os-runtime" content="spark-v1">。校验 Host，写请求严格匹配 Origin、JSON、大小上限与参数白名单，无跨域开放。快照无缓存。拒绝无效输入及并发过期动作，控制冲突返回 409。测试使用随机端口及独立临时目录，不触碰实际用户存档。
- [x] 接口 GET /api/spark 返回快照；POST 同路径仅接受 {action,runId,controlVersion}，action 为 start/pause/resume/cancel，使用前一快照的 runId（初始 null）及控制版本。成功返回最新快照。至少提供 agentId、runId、revision、controlVersion、status（idle/running/paused/completed/cancelled/failed）、completed、total、result、error。错误不暴露文件路径。交付字段示例供下一任务使用。

## RT-02 · 火花工位与控制（已验收 `9dadd6d`）

RT-01 首轮复审发现，失败快照曾占用末批的完成版本。修复后 revision 只随成功写盘推进，storageBlocked 为临时存储保护标志，保护时停用控制。前端按请求顺序处理相同版本的最新响应，允许失败及恢复在同一版本上显示，不能让迟到的响应覆盖新状态。读档失败可能返回版本 0，重连时应重建基线。

只新增 `src/spark-view.js`、`tests/spark-view.test.js`，修改 `src/entry.js`、`src/main.css`，按需修改 `src/index.html`。保持静态版与预览可用。

- [x] 先运行 node --test tests/spark-view.test.js 观察失败。测试接入开关、乱序、断线与恢复、重复点击、每种状态的可用动作。用可注入的 fetch 和定时器，无真实网络依赖。
- [x] 仅服务标记存在且非预览时启用。定时获取最新快照，控制请求不自动重试，禁用重复操作；离线显示提示并重连。旧响应不覆盖新状态。只更新任务区域，避免丢焦点和滚动。信息安全渲染。
- [x] 在火花详情与实验室工位展示任务，提供开始、暂停、继续、取消、重新开始及可复现的结果。清晰展示策略计数、探索率与成功率对比、代表参数。兼顾键盘、夜间与窄屏，不遮挡现有交互。运行时工作标识随真实状态变化，不改变空间移动或会议规则。更新操作指南，说明本地服务边界。

## RT-03 · Planner 综合验收（已验收）

- [x] 独立复审两项实际差异，在临时端口用真实进程检查无网页运行、杀进程恢复、暂停跨重启、取消、结果唯一与基准分布。
- [x] 隔离浏览器验证 3D 工位、详情控制、双页同步、断线重连、会议、静态与预览零请求，检查桌面与 390×844 夜间截图。
- [x] 复跑完整检查并记录证据；仅本地集成，外部发布另按授权执行。

### RT-03 验收证据（2026-12-30）

- **独立代码审查**：
  - RT-01（`38096db`）：Codex Medium 实现与独立复审；首轮查出末批写失败占用完成版本问题，引入 `storageBlocked` 修复后 R2 `APPROVED`。
  - RT-02（`9dadd6d`）：Codex 触发额度上限后按 D09 备用切换为 Gemini Helium Medium 实现、Gemini Neon Medium 独立复审；首轮查出 3 项阻塞（`?preview=1` 未禁请求、硬编码 `room-lab`/`station-lab-main`、非运行态 3D 动作与工位指示未联动），全部修复并补测后 R2 `APPROVED`。
- **真实进程与崩溃恢复**（独立临时端口 `5199`，测试后清理 `.local/spark-5199.json`）：
  - 无网页直接 `POST /api/spark` 启动，45 组时暂停并 `SIGKILL` 重启，重启后保持 `paused`、同 `runId`/`revision`/`controlVersion`。
  - 继续至 85 组后强杀重启，无网页自动沿同一 `runId` 续跑至 `1,050 / 1,050`（`revision: 213`），结果唯一且再次重启保持 `completed` 与 `revision: 213`。
  - 最终分布与基准完全一致：`稳健绕行 458`、`激进捷径 453`、`未抵达终点 139`，`50%` 探索率平均成功率 `0.709366`，代表示例 `(2, 0.1, 0)` 与 `simulateMazeExperiment` 复现一致。
  - 新建任务后取消并强杀重启，保持 `cancelled` 且 `result: null`。
- **隔离浏览器端到端实测**（Orca 隔离配置 `rt03-verify`，临时端口 `5198`，控制台零错误）：
  - 3D 工位标签（`station-lab-main`）与桌面 3D 状态条、详情局部更新、双标签页启动/暂停/完成同步、召集开会与任务并行（位置状态「正在参加圆桌会议」与任务状态独立）均通过。
  - 停止服务后页面与标签均切换为「服务离线」并禁用操作；重启服务后自动重连并恢复「已完成 · 1,050 / 1,050」。
  - `http://127.0.0.1:5198/?preview=1`（含 `meta` 标记）与 `http://127.0.0.1:5173/`（纯静态版）均确认 `badgeCount: 0`、`/api/spark` 请求数为 `0`、控制台零错误。
  - 已核对桌面日间与 `390×844` 夜间竖屏（含全景工位标签与展开火花详情）截图，对比度清晰且无遮挡。
- **全量检查**：`npm.cmd run check` 通过 `159/159` 测试与打包，`git diff --check` 无异常；已本地 fast-forward 合入 `main`，尚未推送远端。
