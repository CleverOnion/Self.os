# Self.os 当前状态

更新于 2026-12-30。`main` 已合入 P1.1 ~ **P1.6（OB-01 + OB-02）** 并同步至 `https://github.com/CleverOnion/Self.os`（`origin/main`），页面署名已统一更新为 **`CleverOnion`**；现已立项 **P1.7（成员寻路与角色动作）**。精确版本看 `git log -1 --oneline`。本页由当前值班 Planner 维护。

## 当前状态 · P1.6 已合入 main，已立项 P1.7（启动 NA-01）

- **P1.6（为物品绑定真实功能，OB-01 `73f4adb` + OB-02 `06481af`）已 fast-forward 合入 `main` 并推送 `origin/main`**（119/119 测试与构建通过，独立 Reviewer 闭环 `APPROVED`，Orca 隔离浏览器完成迷宫策略实验台调参截屏与持久化、研究便签 XSS 防护、收件箱直达与弹窗互斥全量实测）。
- **P1.7（成员寻路与角色动作）已立项拆分**，总计划与首个任务书 [NA-01](superpowers/plans/2026-12-30-p1-7-agent-navigation.md) 已就绪，正在 `phase1/agent-navigation` 持续自主推进 Phase 1 收官（P1.7 -> P1.8）。

**Orca 多模型研发编排体系已稳定跑通连续 10 项完整闭环**（WS-02、WG-01~03、MA-01~02、BD-01~02、OB-01~02，详见 [研发编排手册](ORCHESTRATION.md) 与 D09）。Codex 额度重置后可直接读取 [ORCHESTRATION.md](ORCHESTRATION.md) 底部交接快照反向接手。

| 项目 | 接手信息 |
|---|---|
| 开发目录 | `F:\code\new\Self.os`，GitHub 公开仓库 `https://github.com/CleverOnion/Self.os`（`origin`） |
| 分支 | `main` 已同步至 `origin/main`（包含 VIS-01、P1.1~P1.6 与 Orca 编排体系）；当前正在 `phase1/agent-navigation` 执行 P1.7（NA-01 -> NA-02）。启动前核实实际分支和干净状态 |
| 协调者 | Orca 编排中心（Planner 首选 Codex，备用 Gemini Neon，当前交接快照见 [ORCHESTRATION.md](ORCHESTRATION.md)） |
| 运行 | `npm.cmd run dev` 打开 [本地工作室](http://127.0.0.1:5173/)，支持跨象限自由布置、画布新建工坊/放置绑定功能物件（收件箱/研究便签/迷宫策略实验台）、撤销重做与竖屏自适应。`npm.cmd run check` 测试并构建 |
| 工具 | 本机 Orca 1.4.327 编排。Developer 默认 Gemini Helium（Antigravity）；Planner 首选 Codex、备用 Gemini Neon；Reviewer 首选 Codex、备用方案 A 为 `gemini-4-neon --effort medium`（小修复由主会话顺手复审）。Superpowers 7.1.0。Ralph 保留为备选 |
| 现有边界 | 没有后台常驻服务、真实 Agent 协作、连接器、跨设备同步或自动发布。3D 动作和任务文案是演示 |

## 已验收的工作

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
