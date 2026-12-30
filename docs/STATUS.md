# Self.os 当前状态

更新于 2026-12-30。P1.1 实现基线为 `aa99a08`。精确版本看 `git log -1 --oneline`。本页由主会话维护。

## 当前交接 · P1.2 / WS-02 待实现（Orca 编排实战）

**[WS-02 · 浏览器布局存档与旧布局迁移](superpowers/plans/2026-12-30-world-save.md)** 已准备好。当前由备用 Planner（Antigravity · Gemini Neon）按 [研发编排手册](ORCHESTRATION.md) 接替额度耗尽的 Codex 推进，通过本机 Orca 派发 Gemini Helium 执行 WS-02，再派发独立 Reviewer（Gemini Neon 独立会话）复核。仅执行 WS-02，不启动 Ralph。

继续使用 `phase1/world-save` 的当前工作目录。WS-01 源码、测试与验收记录已提交于 `086bcd2`，本轮在此基础上补充 Orca 编排体系与 WS-02 任务书作为干净起点。不要从主分支或单独的旧提交重新开始。校验信息及文件范围见任务书。

**交付目标**　桌面与竖屏分别迁移合法旧布局，按稳定 ID 保存到新键，刷新后还原。旧布局与收件箱原文保留。验证异常存档不被覆盖、失败可重试及切换视口时数据隔离。

| 项目 | 接手信息 |
|---|---|
| 开发目录 | `F:\code\new\Self.os`，本地 Git，未配置远程 |
| 分支 | `phase1/world-save` 为 P1.2 工作分支，`ralph/world-model` 为 P1.1 交付分支，`main` 保留 VIS-01。启动前核实实际分支和干净状态 |
| 协调者 | Orca 编排中心（Planner 首选 Codex，当前由 Gemini Neon 接班，交接快照见 [ORCHESTRATION.md](ORCHESTRATION.md)） |
| 运行 | `npm.cmd run dev` 打开 [本地工作室](http://127.0.0.1:5173/)，顶部「想法」可录入、归档与恢复。`npm.cmd run check` 测试并构建 |
| 工具 | 本机 Orca 1.4.327 编排。Developer 默认 Gemini Helium（Antigravity）；Planner / Reviewer 首选 Codex，备用 Gemini Neon 独立会话。Superpowers 7.1.0。Ralph 保留为备选 |
| 现有边界 | 没有后台常驻服务、真实 Agent 协作、连接器、跨设备同步或自动发布。3D 动作和任务文案是演示 |

## 已验收的工作

- P1.2 / [WS-01 · 内存快照](superpowers/plans/2026-12-30-layout-snapshot.md) 通过复审。11 项专项、39 项全量测试和构建通过。未接入浏览器存储。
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
