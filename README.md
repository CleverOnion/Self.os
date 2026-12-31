# Self.os

**Self.os 是一个只属于主人的、极致的私有自我进化母体（`C -> A / B`）。** 它以不可变微内核守卫权限、预算、记忆与防自毁回滚，以自我演进为根发动机驱动能力进化、Agent 组织自然涌现与自由 3D 空间造物，最终生长为活体数字生态与个人 AI 操作系统。

当前已交付 **U0 单核心通用底座**（`npm run studio` 启动本机运行时 `http://127.0.0.1:5174`）：支持极简单核心 3D 画布启动（可选 `?preset=classic` 体验 6 人样板）、统一「中枢」（共享记忆 / 受控本机引擎与预算 / 世界动态）、Schema 驱动通用 Skill、实时 3D 涌现建房与退休。下一阶段进入 **E1 · 唤醒母体大脑与自然共创**。

## 从哪里开始

| 我想知道 | 阅读入口 |
|---|---|
| 终极形态、核心因果链与微内核宪章红线 | [终极愿景与进化宪章](docs/VISION.md) · [决策记录 D12](docs/DECISIONS.md) |
| 现在做到哪了，下一个阶段是什么 | [项目状态](docs/STATUS.md) · [进化路线图 E1~E4](docs/ROADMAP.md) |
| Orca 多模型编排、角色协议与跨模型交接 | [研发编排手册](docs/ORCHESTRATION.md) · [接手指南](docs/HANDOFF.md) · [协作约定](AGENTS.md) |
| 双模式体验与 3D 自由造物空间 | [产品愿景与体验](docs/PRODUCT.md) |
| 不可变微内核与可自由进化层架构 | [系统架构](docs/ARCHITECTURE.md) |
| 长期项目治理与转向/止损参考 | [自主项目引擎](docs/PROJECT-ENGINE.md) |

## 本地启动

使用 Node 22 和 Git for Windows。首次执行 `npm ci`：

- `npm run studio`：启动本机运行时工作室（`http://127.0.0.1:5174`，仅监听本机，含共享记忆、涌现与通用技能运行时）；
- `npm run dev`：启动纯静态前端预览（`http://127.0.0.1:5173`，零后端请求）；
- `npm run check`：运行全量自动化测试与构建。

## 当前协作方式

Self.os 使用本机 Orca 作为研发编排中心，详情见 [研发编排手册](docs/ORCHESTRATION.md)。Planner 与独立 Reviewer 首选 Codex，额度耗尽时由 Gemini 高级模型接班并在额度恢复后反向交接；Developer 首选通过 Orca 派发 Antigravity 中的 Gemini Helium。所有长期上下文保存在本仓库。Ralph 保留为备选。

## Ralph 与 Superpowers

- 使用 [snarktank/ralph](https://github.com/snarktank/ralph/tree/6c53cb0b831ebe8739c6a003e22af14902d8b0b5) 的循环，增加 Codex CLI 入口并保留 Claude Code 入口。保留 MIT 授权。项目改动包括移除 Amp 与跳过权限的参数、指定 Git Bash、分支检查、逐项验证和本地提交。只有 PRD 全部通过才报告全部完成。
- [Superpowers 7.1.0](https://github.com/obra/superpowers/tree/v7.1.0) 的技能和许可证位于 .agents/skills/superpowers。Claude Code 使用本机已安装的 superpowers@superpowers-marketplace，由 .claude/settings.json 在项目启用。新会话加载更新。Ralph 的 prd 和 ralph 技能在 .claude/skills。
- 本机 .local/bin/jq.exe 已校验。新工作树需从 [jq 1.8.1](https://github.com/jqlang/jq/releases/tag/jq-1.8.1) 下载 jq-windows-amd64.exe 到该位置，启动器检查 SHA-256。
- 仅当明确改用 Ralph，才在与 PRD 匹配的干净分支运行 npm run ralph -- -Check 只检查环境。npm run ralph 启动一轮，npm run ralph -- 3 最多三轮。默认走本机 Codex CLI 和 workspace-write 沙箱，使用当前 Codex 账户额度。npm run ralph -- -Tool claude 可改用 Claude Code，Claude 每轮 CLI 预算参数为 1 美元。只在可信代码上运行，测试会执行本地代码。失败时检查 git diff 和进度，处理后再启动。
- PRD、完成状态与进度在 scripts/ralph/。里程碑结束时主会话先验收，再合入 main。启用 Ralph 的新里程碑从已集成的 main 创建分支，同时更新计划、PRD 和进度。不会自动推送、发布或定时运行。
- node scripts/test-ralph.mjs 在 .local 下生成隔离测试仓库，验证基线变化、越界写入、单项验收和提交。若循环因断电留下 .local/ralph.lock，确认没有执行中的写入任务后才清理空锁目录。
