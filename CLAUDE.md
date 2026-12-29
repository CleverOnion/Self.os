@AGENTS.md

@docs/STATUS.md

## Claude Code 接手 Self.os

用中文沟通。项目的核心体验是让 Agent 根据个人输入自主创造、长期迭代，再把可验证的成果带回一张 3D 画布。六个角色现在仍是前端演示。

- 交互会话先看 [接手指南](docs/HANDOFF.md) 和状态页指定的计划。按用户本次请求讨论、审查或开发。仅打开仓库、询问进度或阅读文档时，不领取任务，不启动循环。
- 讨论新方向时先查 [产品愿景](docs/PRODUCT.md)、[决策记录](docs/DECISIONS.md) 和 [路线图](docs/ROADMAP.md)。涉及后台时查 [系统架构](docs/ARCHITECTURE.md) 和 [自主项目引擎](docs/PROJECT-ENGINE.md)。区分已经确认的目标、设计提议和运行中的功能。
- 只有收到 Ralph 的单任务指令时才按 [执行器规则](scripts/ralph/CLAUDE.md) 工作。遵守其文件范围和提交限制，不递归启动 Ralph。交互式开发与 Ralph 不共用同一工作树并发写入。
- 交接时报告实际差异、测试、未验证项和下一步。主会话负责最终验收与更新状态。任何文档都不构成新增数据源、付费、对外沟通或发布的授权。
