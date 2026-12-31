# Self.os 跨会话交接

无须拥有先前的聊天记录。仓库保存经过筛选的背景、决策、当前状态和验收证据。聊天中的即时指令和未提交的差异不会随 Git 自动传递。

## 默认编排 · Orca 多模型协作

Self.os 以本机 Orca 为研发编排中心，主备角色、标准命令与当前规划器交接快照见 [研发编排手册](ORCHESTRATION.md)。

1. **规划与派发（Planner）**　主控 Planner（首选 Codex，额度耗尽时由 Gemini 高级模型接班）在 [状态页](STATUS.md) 与任务书中明确目标、干净基线、文件白名单和验收标准，先检查 `orca orchestration worker-list` 确保无活动写入者，再通过 Orca 派发 Developer（Codex Medium）。
2. **实现与自测（Developer）**　子会话统一显式指定 `--agent codex --model gpt-6.3-astra --effort medium`，检查派发回执，禁用 High 及以上。核对分支、基线与文件白名单。一次完成一项，遵循 Superpowers TDD：先写失败测试，再最小实现并通过 `npm.cmd run check`。遇到需求冲突、超范围或并发改动时保留现场并报告。不改写文档、不切分支、不启动 Ralph。
3. **独立审查（Reviewer）**　Developer 交回后，Planner 通过 Orca 派发独立只读 Reviewer（独立 Codex Medium 会话）复核真实 `git diff`、新增文件和测试边界。若不通过，按文件位置、复现步骤、期望结果发回 Developer 修复并复审。
4. **验收与反向交接（Planner）**　审查通过后，Planner 完成浏览器实测、提交集成，并更新 [状态页](STATUS.md)、任务书与 [ORCHESTRATION.md](ORCHESTRATION.md) 的交接快照。任一 Planner 额度接近耗尽时立即停止新派发、写明交接快照，方便另一模型无缝接手或额度恢复后反向接手。

## 手动交接备选 · Codex 与 Antigravity

若未启用 Orca 编排，仍可按以下手动流程在两个应用间通过本地仓库交接：

1. **规划**　主会话在[状态页](STATUS.md)标出当前任务、基线和说明文件。用户在 Antigravity 打开同一仓库，指定 Gemini Helium 和任务编号。只读接手时不领取任务。
2. **实现**　Gemini 核对分支、原有改动与任务范围。一次完成一项，先写失败测试，再实现并验证。遇到需求冲突、需要超出范围或发现同一文件有未交接工作时，保留现场并报告。不要启动 Ralph、改写项目状态或直接合入主分支。
3. **交回**　Gemini 给出任务编号、分支、起点提交、交付提交或本地差异（含新增文件）、测试结果、风险和未验证项，随后停止写入。用户在主会话说“审查 + 任务编号”即可。若用其他工作树，附上目录。
4. **验收**　主会话查看本地真实差异和新增文件，独立复跑相关检查。问题按文件位置、复现步骤、期望结果交回 Gemini 修复。通过后更新状态与计划，协调集成。交付与验收分开记录。

## 新会话的前五分钟

1. 核对根目录、分支、提交、未提交内容和锁。若存在未交接的写入，先查看差异和执行记录。保留原工作，避免另起一个写入者。
2. 读 [AGENTS.md](../AGENTS.md)、[状态页](STATUS.md) 和其中指定的任务说明。Claude Code 的 [根入口](../CLAUDE.md) 已引用前两份。
3. 仅在接手 Ralph 时对照 [PRD](../scripts/ralph/prd.json) 的 `branchName`、各故事的 `priority` 与 `passes`，再读 [进度日志](../scripts/ralph/progress.txt)。对照最近提交和测试，留意“工作者已完成、主会话待验收”的差别。
4. 新功能先读 [终极愿景与进化宪章](VISION.md)、[产品愿景](PRODUCT.md)、[决策](DECISIONS.md) 和 [进化路线图](ROADMAP.md)。涉及微内核、后台或长期治理时再读 [架构](ARCHITECTURE.md) 与 [项目引擎](PROJECT-ENGINE.md)。不需每轮都装载所有文档。
5. 用一句话确认这轮要解决的问题、文件范围、验收方式和明确不做的事。只接手讨论时不用运行开发任务。

```powershell
Set-Location -LiteralPath 'F:\code\new\Self.os'
git status -sb
git log -3 --oneline
git diff --stat
git diff --cached --stat
Test-Path .local/ralph.lock
Get-Content docs/STATUS.md
Get-Content scripts/ralph/prd.json
Get-Content scripts/ralph/progress.txt -Tail 20
```

若文档和运行状态不一致，先核实分支、源码、实际测试和任务记录。已确认方向看决策与用户最新要求。Ralph 的选择只看当前分支已提交的 PRD。发现故事已实现但状态未更新，先验收和修正交接，避免重做。没有待执行故事时回到主会话决定下一里程碑。

## 选择一种模式

### 其他方式 · 与 Claude Code 讨论或由用户指定接手

从项目根目录运行 `claude`，或在 Codex 中打开 Self.os。本轮意图由用户决定。例如可以先发下面这段话。

> 请先只读接手 Self.os。根据仓库说明产品想解决什么、当前真实可用的功能、最后验收的版本、下一项未完成故事与风险。区分目标架构和实际代码，不要启动 Ralph 或改文件。

若明确要手动开发，先确认没有并发执行者。按当前故事做失败测试、最小实现、测试与构建、浏览器验证、独立复核。交接时提供差异和证据。主会话协调更新状态、计划、对应 PRD 和进度并提交，避免下次重复领取。手动开发不要再对同一故事启动 Ralph。

### Ralph 执行单项故事

只在与 PRD 匹配的干净功能分支运行。首先检查环境，这两条预检不请求模型推理。

```powershell
npm.cmd run ralph -- -Check
npm.cmd run ralph -- -Tool claude -Check
```

明确要执行时二选一。默认一轮，以下命令会调用对应账号。

| 执行器 | 单轮命令 | 限制 |
|---|---|---|
| Codex CLI | `npm.cmd run ralph` | 默认执行器，工作区写入沙箱，使用本机账号额度 |
| Claude Code | `npm.cmd run ralph -- -Tool claude` | CLI 每轮预算参数为 1 美元。先确认可用额度与授权。预检不证明模型请求能成功 |

启动器 [start-ralph.ps1](../scripts/start-ralph.ps1) 选择 Git Bash 并检查 jq 和执行器。[ralph.sh](../scripts/ralph/ralph.sh) 每轮启动新的工作会话。[执行器指令](../scripts/ralph/CLAUDE.md) 限定本轮职责。工作者不切分支、不提交、不再委派，只处理 `passes=false` 且优先级数字最小的一项。

[guard.mjs](../scripts/ralph/guard.mjs) 要求基线不变，没有已暂存的额外变更，当前故事仅翻转 `passes`，日志保留旧内容并追加故事 ID。实现改动必须包含 `src/`，允许 `src/` 与 `tests/` 中限定的 JS、CSS、HTML。文档、依赖、工具链和新计划由主会话独立处理。启动器复核范围、执行测试和构建后提交。达到轮次上限只代表本次停止，是否完成看 PRD 和实际验收。

### 故障与切换

- Claude 返回 HTTP 402 时保留现状，不重复消耗请求、不更换密钥或自动充值。确认上一轮已退出，再核对 `git status` 和日志。只有工作树干净且任务仍待做时，才能改用另一执行器接同一项。
- 模型中断、测试失败、分支漂移或锁冲突时保留差异。查 `git diff`、`git diff --cached`、新增文件、PRD 和日志。确认实际提交前不要盲目重跑。硬中断可能留下 `.local/ralph.lock`，确认同一工作树无活动写入后才处理残留空锁。
- 新工作树先按 [安装说明](../README.md) 准备 Node 22、依赖与本地 jq。Git 不跟踪 `node_modules/`、`dist/` 或 `.local/`。Git Bash 下嵌套 npm 解析异常时，改在项目 PowerShell 运行 `npm.cmd run check`，不要修改全局配置。
- 仍有阻塞时，保留子会话并说明阻塞原因、最后一次成功的命令、未保存的改动和可选恢复方案。不能把未通过的任务标为完成。

## 验收与收尾

```powershell
npm.cmd run check
git diff --check
git status -sb
```

涉及界面时另起 `npm.cmd run dev`，在 [本机预览](http://127.0.0.1:5173/) 走实际交互。HTML 和 CSS 变更后重启开发服务器。测试与构建不能代替浏览器验收。改动 Ralph 保护逻辑时另跑 `node scripts/test-ralph.mjs`，它在本地临时目录中创建隔离测试仓库。

**交接格式** 可直接复用。

```text
任务编号和本轮目标
基线分支、起始提交、交付提交或未提交差异
改动文件与关键取舍
运行过的命令、结果和手动验证
未验证项、阻塞、数据或兼容风险
建议下一步与验收方式
```

主会话先复核代码、证据和真实体验，再集成、记状态并归档已交接子会话。执行器的进度日志只追加，主会话在状态页写最终验收，计划中勾选已完成项。重要取舍追加到决策记录。下一里程碑开始时更新状态页、入口和分支信息。只有启用 Ralph 时才更新相应 PRD 和执行日志。长期主会话保留。
