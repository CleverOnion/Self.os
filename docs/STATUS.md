# Self.os 当前状态

更新于 2026-12-31。项目目录 `F:\code\new\Self.os`，页面署名 **CleverOnion**。当前版本用 `git log -1 --oneline` 核对。

## 当前状态

- **D11 / U0 · 通用底座一步到位收敛（UC-01 ~ UC-04）已推送至 `origin/main`（`21a78a2`）**。
- **D12 终极愿景宪章 + D13 完整 12 步开发路线已全部对齐留迹**：确立 **`C（自我进化母体）-> A（活体数字生态 / 多心智共生文明） / B（个人 AI OS）`** 与 **`自我演进 -> 能力进化、组织涌现`** 为最高北极星，锁定不可变微内核红线、**宏观慢而深 / 微观高频活跃**节奏、三路原始信号、OpenAI 兼容热插拔多模型池、双阶层级三 3D 自由造物 + 空间新陈代谢，并将从 U0 到终态拆解为前后咬合的 **12 步里程碑（`E1.1~E1.3 -> E2.1~E2.4 -> E3.1~E3.3 -> E4.1~E4.2`）**，详见 [VISION.md](VISION.md)、[DECISIONS.md](DECISIONS.md) 与 [ROADMAP.md](ROADMAP.md)。
- 下一步精确启动 **`E1.1 · 可热插拔 OpenAI 兼容多模型池与微内核预算账本`** 的设计规格与实施（D12/D13 留迹提交待确认是否同步推送至 `origin/main`）。
- 当前主会话按 D09 备用协议由 Gemini 高级模型负责（Codex 额度已恢复，可按需反向接手）；子会话保持 Medium 档位，见[交接快照](ORCHESTRATION.md)。
- `npm.cmd run studio` 启动[本地运行时工作室](http://127.0.0.1:5174/)（仅监听 `127.0.0.1`）：默认加载单核心极简世界（中央广场 + 核心中枢 + 1 位核心内核，可选 `?preset=classic` 加载经典 6 人样板），支持实时派生涌现 3D 成员与专属工坊、统一「中枢」（共享记忆 / 受控本机引擎与预算 / 世界动态）、Schema 驱动通用 Skill 执行与可恢复批量任务；`npm.cmd run dev` 继续提供纯静态[本地工作室](http://127.0.0.1:5173/)，`npm.cmd run check` 运行测试与构建。本机推理引擎默认关闭，需在「中枢 -> 授权与引擎」显式配置启用。

## 已验收的工作

- [D11 / U0 · 通用底座一步到位收敛](superpowers/plans/2026-12-31-universal-core.md)（UC-01 `36a9e79`、UC-02 `90a0420`、UC-03 `898e321`、UC-04 修复 `6c98a6d`、验收合入 `21a78a2`，已推送 `origin/main`）已通过独立架构审查与三轮独立代码复审、214/214 自动化测试与构建、真实进程验收（Skill 清单、默认引擎 `403` 与 SSRF `400`、密钥脱敏跨重启、`skill.memory-query`、涌现成员 `avatar`/`workshop` SSOT 跨重启还原），以及隔离浏览器端到端实测（单核心默认启动、统一「中枢」三 Tab、Schema 表单查询、实时派生「回声」与「回声工坊」并刷新持久还原、动态圆桌双凳开会、退休对称清理、`?preset=classic` 与 `?preview=1` 零请求、`390×844` 夜间顶栏与标签零重叠）。
- [D10 通用能力协议与 3D 通用宿主](superpowers/plans/2026-12-31-capability-runtime.md)（CP-01 `94a0ee6`、CP-02 `6a8c84c`、CP-03 `b2fd386`，已推送 `origin/main`）已通过独立设计检查与两轮首轮 `APPROVED` 独立代码审查、189/189 自动化测试与构建、真实进程及隔离浏览器综合验收。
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

新会话必读 [终极愿景与进化宪章](VISION.md) 与 [接手指南](HANDOFF.md)。产品与决策取舍查 [愿景](PRODUCT.md) 和 [决策](DECISIONS.md)。系统分层与长期治理查 [架构](ARCHITECTURE.md) 与 [自主项目引擎](PROJECT-ENGINE.md)。新里程碑从 [路线图 E1~E4](ROADMAP.md) 拆分任务。
