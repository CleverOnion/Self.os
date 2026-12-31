# Self.os 当前状态

更新于 2026-12-31。项目目录 `F:\code\new\Self.os`，页面署名 **CleverOnion**。当前版本用 `git log -1 --oneline` 核对。

## 当前状态

- **D10 通用能力协议与去角色硬编码（CP-01 ~ CP-03）已完成验收并本地合入 `main`**，尚未推送远端（Phase 3 `915bdc4` 已推送至 `origin/main`，本次成果外部发布需另行确认授权）。下一步可进入 **Phase 4 · 创造环境**，以通用能力插件形态接入隔离沙箱与私有作品运行。
- 当前主会话按 D09 备用协议由 Gemini 高级模型负责（Codex 额度已恢复，可按需反向接手）；子会话保持 Medium 档位，见[交接快照](ORCHESTRATION.md)。
- `npm.cmd run studio` 启动[本地运行时工作室](http://127.0.0.1:5174/)（仅监听 `127.0.0.1`，基于通用能力协议运行任务执行器、本地记忆库与动态能力绑定，数据隔离落盘于 `.local/`）；`npm.cmd run dev` 继续提供纯静态[本地工作室](http://127.0.0.1:5173/)，`npm.cmd run check` 运行测试与构建。尚无外部模型调用、跨设备同步、磁盘自动扫描或自动发布。

## 已验收的工作

- [D10 通用能力协议与 3D 通用宿主](superpowers/plans/2026-12-31-capability-runtime.md)（CP-01 `94a0ee6`、CP-02 `6a8c84c`、CP-03）已通过独立设计检查与两轮首轮 `APPROVED` 独立代码审查、189/189 自动化测试与构建、真实进程验收（蓝鲸动态授权执行迷宫实验并跨强杀续跑至 `1,050/1,050`、涌现成员父级权限子集校验 `403`、撤权/退休自动停机与 `/api/spark` 联动 `403`），以及隔离浏览器实测（蓝鲸动态挂载多能力槽位、开发室 2D 聚合标签与 3D 状态条、桌面与 `390×844` 夜间 9 标签零重叠、`?preview=1` 零请求、控制台零错误）。
- [Phase 3 · 感知与记忆](superpowers/plans/2026-12-30-perception-memory.md)（PM-01 `53d8c46`、PM-02 `7069dde`、PM-03 `915bdc4`，已推送 `origin/main`）已通过独立设计检查、两轮独立代码审查、178/178 自动化测试与构建、真实进程崩溃与撤权持久化验收，以及隔离浏览器端到端实测。
- [Phase 2 · 火花本地运行时](superpowers/plans/2026-12-30-spark-runtime.md)（RT-01 `38096db`、RT-02 `9dadd6d`、RT-03 `a4fb30d`，已推送 `origin/main`）已通过两轮独立代码审查、159/159 自动化测试与构建、真实进程强杀恢复与基准分布核对（`458 / 453 / 139`），以及隔离浏览器端到端实测（3D 工位与状态条、双页同步、开会并行、断线重连、`?preview=1` 与静态版零请求、桌面与 `390×844` 夜间竖屏截图、控制台零错误）。

- [P1.8 综合验收](superpowers/plans/2026-12-30-p1-8-world-acceptance.md)（VA-01 `96e94c6`、VA-02）已通过独立测试审查、133 项测试和构建。浏览器验证恢复、碰撞保护、预览隔离、六工坊与 12 步撤销重做。性能数据来自桌面 Chrome。
- [P1.7 成员寻路与角色动作](superpowers/plans/2026-12-30-p1-7-agent-navigation.md)（NA-01 `48ddc15`、NA-02 `2b1a199`）已通过独立复审。131 项测试、构建和隔离浏览器桌面与竖屏验证通过，覆盖工坊派遣、召回、多人抵达、开会和镜头跟随。
- P1.6 已合入 `main` 并推送 `origin/main`（`phase1/object-bindings` fast-forward 合入）：包含 [OB-01](superpowers/plans/2026-12-30-p1-6-object-bindings.md)（`73f4adb`）与 [OB-02](superpowers/plans/2026-12-30-p1-6-object-bindings.md)（`06481af`），建立物件功能绑定协议、独立便签存储（`self.os.object.notes.v1`）、确定性 6×6 迷宫策略实验台与存储（`self.os.object.experiments.v1`）、收件箱直达与建造绑定选择；119/119 测试与构建通过，独立 Reviewer 全过，隔离浏览器实测通过、控制台零异常。
- P1.5 已合入 `main` 并推送 `origin/main`（`phase1/canvas-builder` fast-forward 合入）：包含 [BD-01](superpowers/plans/2026-12-30-p1-5-canvas-builder.md)（`6b498b7`）与 [BD-02](superpowers/plans/2026-12-30-p1-5-canvas-builder.md)（`aceb081`），实现受约束世界建造命令引擎、撤销/重做栈、`self.os.world.custom.v1` 独立增量存档、画布建造工具栏、3D 资源与灯光清理、以及跨视口自动重排；107/107 测试与构建通过，隔离浏览器 4 组实测通过、控制台零异常。
- P1.4 已合入 `main` 并推送 `origin/main`（`phase1/modular-assets` fast-forward 合入）：包含 [MA-01](superpowers/plans/2026-12-30-p1-4-modular-assets.md)（`7251000`）与 [MA-02](superpowers/plans/2026-12-30-p1-4-modular-assets.md)（`457c03e`），建立 8 类模块化家具与设备目录（`src/asset-catalog.js`）、世界物件索引（`index.objects`/`index.roomObjects`）、3D 资产渲染工厂（`src/asset-renderer.js`）与画布物件点击检视；85/85 测试与构建通过，隔离浏览器实测 8 类资产跨房间白昼/夜晚渲染与检视通过、控制台零异常。
- P1.3 已合入 `main` 并推送 `origin/main`（`phase1/world-gen` fast-forward 合入）：包含 [WG-01](superpowers/plans/2026-12-30-p1-3-world-gen.md)（`cdc2969`）、[WG-02](superpowers/plans/2026-12-30-p1-3-world-gen.md)（`1d95b34`）与 [WG-03](superpowers/plans/2026-12-30-p1-3-world-gen.md)（`d749e64`），实现房间占地几何、精确 2D OBB/圆岛碰撞与贴边滑动、动态连桥选边、自定义工坊生成、跨象限自由拖拽与碰撞保护态存档；73/73 测试与构建通过，独立 Reviewer 全过，隔离浏览器端到端实测通过、控制台零异常。
- P1.2 已合入 `main`（`phase1/world-save` fast-forward 合入 `main`）：包含 [WS-01 · 内存快照](superpowers/plans/2026-12-30-layout-snapshot.md)（`086bcd2`）与 [WS-02 · 浏览器布局存档与旧布局迁移](superpowers/plans/2026-12-30-world-save.md)（`6905151`）。WS-02 通过 Orca 编排全流程验收：Developer（Gemini Helium）按 TDD 交付，独立 Reviewer（Gemini Neon）首轮发现 R1-1/R1-2/R1-3 经修复后 R2 复审通过，53 项全量测试与构建通过，Orca 内置隔离浏览器 5 组端到端实测通过、控制台零异常。
- P1.1 的 [Ralph 清单](../scripts/ralph/prd.json) 和 [记录](../scripts/ralph/progress.txt) 只保留已完成的 WM-01 与 WM-02。当前任务从本页领取。

- P1.1 · `7aca04c` 建立版本化世界数据和校验，`aa99a08` 接入场景与布局。28 项测试、构建、浏览器原始与倒序数据回归通过，详见[实施计划](superpowers/plans/002-world-model.md)。
- VIS-01 · `7dc3274` 提升材质和日夜光影。用户认可方向，`main` 已快进到 `bdda147`。

- `ef769be` 保留 3D 画布、四个工位岛、六个角色、会议区、桥梁、昼夜与布局交互。
- `3b861e7` 完成 IN-01。手动文本存在当前浏览器同一来源的 `localStorage`，10 项测试通过。
- `fc06295` 完成 IN-02。Ralph 通过 Codex 自动提交，14 项测试和构建通过。主会话在浏览器验证刷新、排序、纯文本显示、写入失败保留草稿、手机布局和开会往返。未保存草稿刷新会丢失。
- `9a9d0d6` 完成 IN-03。18 项测试和构建通过。浏览器验证键盘归档、同文不同 ID、重开默认待处理、刷新后恢复、原记录与顺序不变、写入失败提示、窄屏夜间布局、会议与相机缩放。
- DEV-01 审查发现并发写入和验证顺序问题。`f665975` 与 `a0b6e52` 加入工作树互斥、基线校验、统一测试前后范围检查和隔离仓库测试。检查不能替代代码审查与执行隔离。

## 阅读路线

新会话看 [接手指南](HANDOFF.md)。产品讨论从 [愿景](PRODUCT.md) 和 [决策](DECISIONS.md) 开始。设计后端先看 [架构](ARCHITECTURE.md) 与 [自主项目引擎](PROJECT-ENGINE.md)。当前里程碑验收后再从 [路线图](ROADMAP.md) 拆分下一批任务。
