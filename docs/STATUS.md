# Self.os 当前状态

更新于 2026-12-30。P1.1 实现基线为 `aa99a08`。精确版本看 `git log -1 --oneline`。本页由主会话维护。

## P1.1 已验收

[世界数据模型计划](superpowers/plans/002-world-model.md) · [任务清单](../scripts/ralph/prd.json) · [执行记录](../scripts/ralph/progress.txt)。WM-01 和 WM-02 已通过本地验收，当前没有可执行的 Ralph 故事。[工作室预览](http://127.0.0.1:5173/?studio=p11) 维持既有界面。

## 当前交接 · P1.2 待启动

**WS-01 · [按房间 ID 生成和还原布局快照](superpowers/plans/2026-12-30-layout-snapshot.md)**。任务说明已备好，尚未开始实现。由用户在 Antigravity 中将 WS-01 交给 Gemini Helium，Codex 主会话负责规划与验收。交接步骤见[接手指南](HANDOFF.md)。Ralph 清单保留 P1.1 完成记录，不用于领取这项任务。

起点为包含本说明的 `ralph/world-model` 分支，P1.1 交接提交 `40bd85c`。当前 `main` 尚无 P1.1。先验证纯数据往返，后续再规划浏览器存档迁移、失败恢复和画布操作。

| 项目 | 接手信息 |
|---|---|
| 开发目录 | `F:\code\new\Self.os`，本地 Git，未配置远程 |
| 分支 | `main` 保留已认可的 VIS-01，`ralph/world-model` 为 P1.1 交付分支。启动前核实实际分支和干净状态 |
| 协调者 | Codex 置顶的「Self.os · 主会话｜产品与开发」。每项任务独立交接，验收后归档执行会话 |
| 运行 | `npm.cmd run dev` 打开 [本地工作室](http://127.0.0.1:5173/)，顶部「想法」可录入、归档与恢复。`npm.cmd run check` 测试并构建 |
| 工具 | 日常实现由 Gemini Helium 在 Antigravity 中完成。Ralph 备选执行器为 Codex CLI 或 Claude Code。Superpowers 7.1.0。Claude 已通过本机配置预检，上次实际模型请求返回 HTTP 402，额度恢复情况未验证 |
| 现有边界 | 没有后台常驻服务、真实 Agent 协作、连接器、跨设备同步或自动发布。3D 动作和任务文案是演示 |

## 已验收的工作

- P1.1 · `7aca04c` 建立版本化世界数据和校验，`aa99a08` 接入场景与布局。28 项测试、构建、浏览器原始与倒序数据回归通过，详见[实施计划](superpowers/plans/002-world-model.md)。
- VIS-01 · `7dc3274` 提升材质和日夜光影。用户认可方向，`main` 已快进到 `bdda147`。

- `ef769be` 保留 3D 画布、四个工位岛、六个角色、会议区、桥梁、昼夜与布局交互。
- `3b861e7` 完成 IN-01。手动文本存在当前浏览器同一来源的 `localStorage`，10 项测试通过。
- `fc06295` 完成 IN-02。Ralph 通过 Codex 自动提交，14 项测试和构建通过。主会话在浏览器验证刷新、排序、纯文本显示、写入失败保留草稿、手机布局和开会往返。未保存草稿刷新会丢失。
- `9a9d0d6` 完成 IN-03。18 项测试和构建通过。浏览器验证键盘归档、同文不同 ID、重开默认待处理、刷新后恢复、原记录与顺序不变、写入失败提示、窄屏夜间布局、会议与相机缩放。
- DEV-01 审查发现并发写入和验证顺序问题。`f665975` 与 `a0b6e52` 加入工作树互斥、基线校验、统一测试前后范围检查和隔离仓库测试。检查不能替代代码审查与执行隔离。

## 阅读路线

新会话看 [接手指南](HANDOFF.md)。产品讨论从 [愿景](PRODUCT.md) 和 [决策](DECISIONS.md) 开始。设计后端先看 [架构](ARCHITECTURE.md) 与 [自主项目引擎](PROJECT-ENGINE.md)。当前里程碑验收后再从 [路线图](ROADMAP.md) 拆分下一批任务。
