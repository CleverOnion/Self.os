# Self.os 当前状态

更新于 2026-12-30。`main` 已合入 P1.1 + P1.2 并推送至远端 `https://github.com/CleverOnion/Self.os`，当前 P1.3 开发分支 `phase1/world-gen` 已验收 **WG-01**（`cdc2969`）与 **WG-02**（`1d95b34`）。精确版本看 `git log -1 --oneline`。本页由当前值班 Planner 维护。

## 当前状态 · P1.3 进行中：WG-01 + WG-02 已验收，待派发 WG-03

- **P1.3 / WG-02（3D 场景按世界数据动态生成房间与连桥，`1d95b34`）已通过 Orca 全流程编排验收**：Developer（Gemini Helium）按 TDD 交付 -> 独立 Reviewer（Gemini Neon, medium）检出 R1-1~R1-4 -> Developer 修复并通过 Planner 复审，69/69 测试与构建通过，Orca 隔离浏览器完成默认 4 岛零回归 + 第 5 座木工坊白昼/夜晚/拖拽/复位/零存储污染端到端实测。
- **P1.3 / WG-03（自由布置防碰撞约束与多房间布局存档兼容）任务书已就绪**，详见 [P1.3 实施计划](superpowers/plans/2026-12-30-p1-3-world-gen.md)，待用户确认后在 `phase1/world-gen` 派发 Developer 执行（不启动 Ralph）。

**Orca 多模型研发编排体系已落地并完成多轮闭环实战**（详见 [研发编排手册](ORCHESTRATION.md) 与 D09）。Codex 额度重置后可直接读取 [ORCHESTRATION.md](ORCHESTRATION.md) 底部交接快照反向接手。

| 项目 | 接手信息 |
|---|---|
| 开发目录 | `F:\code\new\Self.os`，GitHub 公开仓库 `https://github.com/CleverOnion/Self.os`（`origin`） |
| 分支 | `phase1/world-gen` 为 P1.3 当前活跃开发分支（已合入 WG-01 `cdc2969` 与 WG-02 `1d95b34`）；`main` 已同步至 `origin/main`（含 VIS-01、P1.1、P1.2 与 Orca 编排体系）。启动前核实实际分支和干净状态 |
| 协调者 | Orca 编排中心（Planner 首选 Codex，备用 Gemini Neon，当前交接快照见 [ORCHESTRATION.md](ORCHESTRATION.md)） |
| 运行 | `npm.cmd run dev` 打开 [本地工作室](http://127.0.0.1:5173/)，桌面/竖屏布局按稳定 ID 持久化保存，顶部「想法」可录入、归档与恢复。`npm.cmd run check` 测试并构建 |
| 工具 | 本机 Orca 1.4.327 编排。Developer 默认 Gemini Helium（Antigravity）；Planner 首选 Codex、备用 Gemini Neon；Reviewer 首选 Codex、备用方案 A 为 `gemini-4-neon --effort medium`（小修复由主会话顺手复审）。Superpowers 7.1.0。Ralph 保留为备选 |
| 现有边界 | 没有后台常驻服务、真实 Agent 协作、连接器、跨设备同步或自动发布。3D 动作和任务文案是演示 |

## 已验收的工作

- P1.3 / [WG-02 · 3D 场景按世界数据动态生成房间与连桥](superpowers/plans/2026-12-30-p1-3-world-gen.md)（`1d95b34`）通过 Orca 编排验收：解除 4 岛索引硬编码，新增 `src/room-builder.js` 与 `roomFabricFor`，接入动态连桥与工坊主题渲染；R1 检出 2 阻塞缺陷与 2 建议全部修复，69/69 测试与构建通过，隔离浏览器实测默认 4 岛回归、第 5 座自定义木工坊昼夜/拖拽/复位及零持久化污染通过、控制台零异常。
- P1.3 / [WG-01 · 房间占地几何、碰撞检测与动态房间数据模型](superpowers/plans/2026-12-30-p1-3-world-gen.md)（`cdc2969`）通过 Orca 编排验收：支持额外数据房间与可选几何字段，新增 `src/world-geometry.js` 精确 2D OBB/圆岛碰撞、布局校验、防碰撞贴边滑动求解与动态连桥选边，62/62 测试与构建通过，独立 Reviewer `APPROVED`。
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
