# Self.os

在 F:\code\new\Self.os 开发。先读 [项目状态](docs/STATUS.md) 和 [协作约定](AGENTS.md)。

## 本地启动

使用 Node 22 和 Git for Windows。首次执行 npm ci，然后 npm run dev 打开 http://127.0.0.1:5173 。修改静态 HTML 或样式后重启开发服务器。npm run check 执行测试和构建。

## Ralph 与 Superpowers

- 使用 [snarktank/ralph](https://github.com/snarktank/ralph/tree/6c53cb0b831ebe8739c6a003e22af14902d8b0b5) 的循环，增加 Codex CLI 入口并保留 Claude Code 入口。保留 MIT 授权。项目改动包括移除 Amp 与跳过权限的参数、指定 Git Bash、分支检查、逐项验证和本地提交。只有 PRD 全部通过才报告全部完成。
- [Superpowers 7.1.0](https://github.com/obra/superpowers/tree/v7.1.0) 的技能和许可证位于 .agents/skills/superpowers。Claude Code 使用本机已安装的 superpowers@superpowers-marketplace，由 .claude/settings.json 在项目启用。新会话加载更新。Ralph 的 prd 和 ralph 技能在 .claude/skills。
- 本机 .local/bin/jq.exe 已校验。新工作树需从 [jq 1.8.1](https://github.com/jqlang/jq/releases/tag/jq-1.8.1) 下载 jq-windows-amd64.exe 到该位置，启动器检查 SHA-256。
- 在干净的 ralph/idea-inbox 分支运行 npm run ralph -- -Check 只检查环境。npm run ralph 启动一轮，npm run ralph -- 3 最多三轮。默认走本机 Codex CLI 和 workspace-write 沙箱，使用当前 Codex 账户额度。npm run ralph -- -Tool claude 可改用 Claude Code，Claude 每轮 CLI 预算参数为 1 美元。只在可信代码上运行，测试会执行本地代码。失败时检查 git diff 和进度，处理后再启动。
- PRD、完成状态与进度在 scripts/ralph/。里程碑结束时主会话先验收，再合入 main。新里程碑从 main 创建新分支，同时更新计划、PRD 和进度。不会自动推送、发布或定时运行。
- node scripts/test-ralph.mjs 在 .local 下生成隔离测试仓库，验证基线变化、越界写入、单项验收和提交。若循环因断电留下 .local/ralph.lock，确认没有执行中的写入任务后才清理空锁目录。
