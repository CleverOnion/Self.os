# Self.os · Orca 多模型研发编排与规划器交接

核心原则：**项目的长期记忆属于 Self.os，模型是可以替换的。**

Self.os 使用本机 Orca 作为研发编排中心，将规划、编码、独立审查与验收拆分为标准化角色。所有长期上下文、决策、任务书、审查意见与交接快照保存在本仓库的 Git 与文档中，不绑定单一模型供应商或单一聊天窗口。

## 研发编排架构

```text
用户（产品负责人）
  │
  ▼
Orca 编排中心（任务分发 · 会话管理 · 工作树隔离 · 浏览器验收）
  ├── Planner（规划与架构）   首选 Codex (gpt-6.3-astra) ｜ 备用 Antigravity (gemini-4-neon)
  ├── Developer（实现与测试） 首选 Antigravity (gemini-helium) ｜ 备用其他可用编码模型
  ├── Reviewer（独立审查）    首选 Codex (gpt-6.3-astra) ｜ 备用 Antigravity 独立会话 (gemini-4-neon, effort medium)
  └── Tester（自动化与实测）  npm.cmd run check + Orca 内置浏览器验收
```

## 工具定位与边界

| 工具 | 定位 | 约束 |
|---|---|---|
| Orca | 多模型编排、任务分发、会话与工作树管理、浏览器验收 | 同一工作树一次只派发一个写入者 |
| Superpowers | 开发方法论、测试驱动开发（TDD）、完成前验证、审查规范 | 所有实现任务先写失败测试，再做最小实现 |
| Ralph | 单个执行器的连续任务循环（备用） | 禁止与 Orca 同时调度同一任务或同一工作树 |
| Git + 项目文档 | 跨模型共享的长期记忆 | 长期决策、基线、审查意见与交接状态以仓库为准 |

## 角色协议

### 1. Planner（规划器 / 编排协调者）

- **职责**：维护产品目标、架构边界与里程碑拆分；起草自包含的任务书（含目标、允许写入文件、禁止改动范围、验收标准与测试样例）；通过 Orca 派发 Developer 与 Reviewer；协调修复闭环、浏览器实测、提交集成与文档更新。
- **权限**：可读写文档与发起编排任务；除非用户另行指定，不代写功能实现代码。
- **模型选择**：首选 Codex（`codex` / `gpt-6.3-astra`）；当 Codex 额度耗尽或不可用时，由 Gemini 高级模型（`antigravity` / `gemini-4-neon`）接管，额度恢复后可反向接手。

### 2. Developer（实现者）

- **职责**：核对分支、起点提交和任务书；严格限定在任务书允许的文件范围内执行 Superpowers TDD（先写失败测试 -> 最小实现 -> `npm.cmd run check`）；按需要完成自测；交付改动摘要、命令结果、未验证项与风险，随后停止写入。
- **权限**：只读写任务书白名单内的源码与测试文件；不得改写项目文档、状态页、无关模块，不切分支、不合并主分支、不启动 Ralph。
- **模型选择**：首选 Antigravity 中的 Gemini Helium（`antigravity` / `gemini-helium`）。

### 3. Reviewer（独立审查者）

- **职责**：在独立会话中只读审查 Developer 留下的真实 `git diff`、新增文件与测试覆盖；对照任务书逐项核对边界条件与对抗用例；独立复跑 `npm.cmd run check` 及额外专项校验；给出明确结论（通过 / 需修复清单，含文件行号、复现步骤与期望结果）。
- **权限**：**严格只读**，不直接修改源码、测试或文档。
- **模型选择**：首选 Codex（`codex` / `gpt-6.3-astra`）；当 Codex 不可用时，按用户确认的**方案 A**由新的独立 Antigravity 会话（`antigravity` / `gemini-4-neon`，`--effort medium`）执行首轮独立审查。若首轮仅提出 1–2 项范围明确的小修复，修复后的复审可由当前 Planner 主会话直接核对 `git diff`、复跑测试与浏览器验证，避免重复消耗独立 Reviewer 额度。

## 标准编排循环

```text
Planner 制定任务书与干净基线
  │
  ▼
Orca 派发 Developer（--agent antigravity --model gemini-helium）
  │
  ▼
Developer 按 TDD 实现、测试并交付（worker_done）
  │
  ▼
Orca 派发独立 Reviewer（只读审查 + 复跑验证）
  ├── 不通过 ─► Planner 通过 orca orchestration send 发回 Developer 修复 ─► 重新复审
  └── 通过   ─► Planner 核验浏览器实测、提交集成、更新 STATUS / 计划 / 交接快照 ─► 规划下一项
```

## Orca CLI 标准命令（本机已验证）

本机使用 Orca `1.4.327`，活跃开发工作树为 `F:/code/new/Self.os`（selector：`id:50a3443f-db56-4807-9cb1-4581a95479f9::F:/code/new/Self.os`）。

1. **派发 Developer**：
   ```powershell
   & $env:ORCA_CLI_COMMAND orchestration worker-start --environment local `
     --worktree "id:50a3443f-db56-4807-9cb1-4581a95479f9::F:/code/new/Self.os" `
     --agent antigravity --model gemini-helium `
     --task-title "<TASK-ID>: <简短标题>" `
     --spec-file "<绝对路径-spec.txt>" --json
   ```
2. **派发独立只读 Reviewer**（Codex 额度充足时将 `--agent` / `--model` 换为 `codex` / `gpt-6.3-astra`；备用默认方案 A 为 `gemini-4-neon` + `--effort medium`）：
   ```powershell
   & $env:ORCA_CLI_COMMAND orchestration worker-start --environment local `
     --worktree "id:50a3443f-db56-4807-9cb1-4581a95479f9::F:/code/new/Self.os" `
     --agent antigravity --model gemini-4-neon --effort medium `
     --task-title "<TASK-ID>-Review: 独立审查" `
     --spec-file "<绝对路径-review-spec.txt>" --json
   ```
3. **审查不通过时发回原 Developer 修复**：
   ```powershell
   & $env:ORCA_CLI_COMMAND orchestration send --to "dispatch:<developer_dispatch_id>" `
     --type dispatch --subject "<TASK-ID> 审查修复" --body-file "<绝对路径-fixes.txt>" --json
   ```
4. **巡检与防重复启动**（重启或接班前必跑）：
   ```powershell
   & $env:ORCA_CLI_COMMAND orchestration worker-list --environment local --json
   & $env:ORCA_CLI_COMMAND agent list --json
   git -C "F:/code/new/Self.os" status -sb
   ```

## 规划器跨模型交接机制

由于跨供应商自动额度接管尚未由 Orca 原生合并，当任一 Planner 接近额度上限或需要换班时，遵守以下协议：

1. **立即停止新派发**：不再启动新 worker，先运行巡检命令确认有无活动中的 worker 或未提交差异。
2. **写入交接快照**：更新本页底部「当前规划器交接快照」，写明：
   - 交接时间、交出方与预期接手方
   - 当前分支、最新提交与工作树状态
   - 这次规划/编排进行到了哪里
   - 哪些问题尚未解决或待复核
   - 接下来应该做什么（精确到下一步命令或验收动作）
3. **接手与反向接手**：接班 Planner（Gemini 高级模型或恢复额度后的 Codex）只需阅读 `AGENTS.md`、`docs/STATUS.md`、本页交接快照及当前任务书，核对 `git status` 与 `orca orchestration worker-list` 即可无缝继续，无需原始聊天记录。

## 演进三步走

- **第一步（已完成）**：角色标准化，确立 Orca 编排中心、角色协议与规划器交接机制。
- **第二步（已完成）**：用 P1.2 / `WS-02` 在 Orca 上完整跑通「规划 -> Developer 实现 -> 独立 Reviewer 对抗审查（查出 R1-1/R1-2/R1-3） -> Developer 修复 -> Reviewer R2 复审通过 -> Orca 内置浏览器 5 组实测 -> 提交集成」全闭环。
- **第三步（后续规划）**：在真实多任务迭代中逐步引入任务队列、额度切换检测、自动复审与有边界的连续开发，同时反哺未来 Self.os 自主项目引擎设计。

## 当前规划器交接快照

- **更新时间**：2026-12-30
- **交出方 Planner**：Antigravity · Gemini Neon（高推理）
- **预期接手方**：当前值班 Planner 或额度重置后的 Codex · GPT-6.3-Astra
- **工作目录与分支**：`F:\code\new\Self.os` · `phase1/world-gen`（已关联公开仓库 `https://github.com/CleverOnion/Self.os`，`main` 与 `phase1/world-gen` 均已推送）
- **当前最新功能提交**：`d749e64`（`feat: WG-03 接入自由拖拽防碰撞与多房间无碰撞布局存档`，其后紧跟本轮收尾文档提交）
- **本次规划与编排已完成事项**：
  1. 将 P1.2 `phase1/world-save` fast-forward 合入 `main`，经用户授权创建并关联公开仓库 `https://github.com/CleverOnion/Self.os`，推送 `main` 与 `phase1/world-gen`。
  2. 在 `phase1/world-gen` 通过 Orca Run `run_c2b5978ba6bd` 连续跑通 **P1.3 全部三项任务（WG-01 + WG-02 + WG-03）全闭环**：
     - **WG-01（`cdc2969`）**：扩展 `src/world.js` 与新增 `src/world-geometry.js`，独立 Reviewer `APPROVED`，62/62 通过。
     - **WG-02（`1d95b34`）**：新增 `src/room-builder.js` 与 `roomFabricFor`，改造 `src/entry.js` 动态生成房间与连桥；R1 检出 R1-1~R1-4 全部修复通过复审，69/69 通过，隔离浏览器完成默认 4 岛回归 + 第 5 座木工坊昼夜/拖拽/零污染实测。
     - **WG-03（`d749e64`）**：升级 `src/layout-snapshot.js` 为无碰撞多房间快照，改造 `src/entry.js` 自由拖拽防碰撞与碰撞提示；独立 Reviewer `APPROVED`，73/73 通过并构建，隔离浏览器完成跨象限拖拽保存、圆岛碰撞阻挡、碰撞存档保护态与旧布局迁移 4 组实测，控制台零异常。
- **尚未解决 / 待用户拍板事项**：
  - `phase1/world-gen`（P1.3 全里程碑）已验收完成，待用户确认是否 fast-forward 合入 `main` 并推送 `origin/main`。
  - 下一项可选方向：P1.4（模块化家具与设备复用）、P1.5（画布内建造/撤销）、或优先做一个轻量产品体验项「研究室 3D 可点击收件箱物件」。
- **下一步建议**：与用户确认将 `phase1/world-gen` 合入 `main` 并推送远端后，再按用户选择的下一里程碑切分支、起草任务书并通过 Orca 派发。
