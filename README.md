# Self.os

Self.os 把个人学习、想法和作品放在同一张 3D 画布上。长期目标是让 Agent 在授权范围内发现需求、自主立项、交付可以使用的作品，并依据真实反馈持续改进。

当前能体验 3D 工作室，通过顶部「想法」记录灵感、归档和恢复。记录只保存在当前浏览器来源。持续运行的 Agent、动态扩建与公开展示仍在设计中。

## 从哪里开始

| 我想知道 | 阅读入口 |
|---|---|
| 现在做到哪了，下一个任务是什么 | [项目状态](docs/STATUS.md) · [P1.2 已验收 WS-02](docs/superpowers/plans/2026-12-30-world-save.md) |
| Orca 多模型编排、角色协议与跨模型交接 | [研发编排手册](docs/ORCHESTRATION.md) · [接手指南](docs/HANDOFF.md) · [协作约定](AGENTS.md) |
| 为什么做这个产品，用户回来时应该看到什么 | [产品愿景与交互](docs/PRODUCT.md) · [决策记录](docs/DECISIONS.md) |
| 从输入到作品需要哪些模块 | [系统架构](docs/ARCHITECTURE.md) |
| 一个 Agent 团队怎样连续几个月做同一个产品 | [自主项目引擎](docs/PROJECT-ENGINE.md) |
| 哪些功能已排期，如何验收 | [开发路线图](docs/ROADMAP.md) · [Ralph 任务记录](scripts/ralph/prd.json) |

## 本地启动

使用 Node 22 和 Git for Windows。首次执行 npm ci，然后 npm run dev 打开 http://127.0.0.1:5173 。修改静态 HTML 或样式后重启开发服务器。npm run check 执行测试和构建。

## 当前协作方式

Self.os 使用本机 Orca 作为研发编排中心，详情见 [研发编排手册](docs/ORCHESTRATION.md)。Planner 与独立 Reviewer 首选 Codex，额度耗尽时由 Gemini 高级模型接班并在额度恢复后反向交接；Developer 首选通过 Orca 派发 Antigravity 中的 Gemini Helium。所有长期上下文保存在本仓库。Ralph 保留为备选。

## Ralph 与 Superpowers

- 使用 [snarktank/ralph](https://github.com/snarktank/ralph/tree/6c53cb0b831ebe8739c6a003e22af14902d8b0b5) 的循环，增加 Codex CLI 入口并保留 Claude Code 入口。保留 MIT 授权。项目改动包括移除 Amp 与跳过权限的参数、指定 Git Bash、分支检查、逐项验证和本地提交。只有 PRD 全部通过才报告全部完成。
- [Superpowers 7.1.0](https://github.com/obra/superpowers/tree/v7.1.0) 的技能和许可证位于 .agents/skills/superpowers。Claude Code 使用本机已安装的 superpowers@superpowers-marketplace，由 .claude/settings.json 在项目启用。新会话加载更新。Ralph 的 prd 和 ralph 技能在 .claude/skills。
- 本机 .local/bin/jq.exe 已校验。新工作树需从 [jq 1.8.1](https://github.com/jqlang/jq/releases/tag/jq-1.8.1) 下载 jq-windows-amd64.exe 到该位置，启动器检查 SHA-256。
- 仅当明确改用 Ralph，才在与 PRD 匹配的干净分支运行 npm run ralph -- -Check 只检查环境。npm run ralph 启动一轮，npm run ralph -- 3 最多三轮。默认走本机 Codex CLI 和 workspace-write 沙箱，使用当前 Codex 账户额度。npm run ralph -- -Tool claude 可改用 Claude Code，Claude 每轮 CLI 预算参数为 1 美元。只在可信代码上运行，测试会执行本地代码。失败时检查 git diff 和进度，处理后再启动。
- PRD、完成状态与进度在 scripts/ralph/。里程碑结束时主会话先验收，再合入 main。启用 Ralph 的新里程碑从已集成的 main 创建分支，同时更新计划、PRD 和进度。不会自动推送、发布或定时运行。
- node scripts/test-ralph.mjs 在 .local 下生成隔离测试仓库，验证基线变化、越界写入、单项验收和提交。若循环因断电留下 .local/ralph.lock，确认没有执行中的写入任务后才清理空锁目录。
