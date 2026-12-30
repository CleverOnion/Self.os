# WS-01 · 按房间 ID 生成和还原布局快照

**状态**　P1.2 首项提案，待用户交给 Antigravity 中的 Gemini Helium。仅执行 WS-01，Codex 负责验收。遵循[项目协作约定](../../../AGENTS.md)的测试先行和完成前验证流程。

**目标**　将一次房间布置保存为独立的纯数据。即使房间数组换序，研究室仍能回到保存时的位置。第一步只验证内存中的数据往返，不写入用户浏览器。

**依据**　[路线图](../../ROADMAP.md) · [现有世界模型](../../ARCHITECTURE.md) · [源文件](../../../src/world.js) · [现有测试](../../../tests/world.test.js)。

## 工作范围

- 在 `F:\code\new\Self.os` 核对 `git status -sb`、`git log -3 --oneline`、`Test-Path .local/ralph.lock`。从含本任务的 `ralph/world-model` 最新提交建立 `phase1/world-save` 分支，记录起点哈希。该起点须包含 `40bd85c`。若已在该任务分支，先检查现有差异，避免重做。保留原有未跟踪的 `.agents/skills/prd/` 和 `.agents/skills/ralph/`。
- 只新增 `src/layout-snapshot.js` 和 `tests/layout-snapshot.test.js`。沿用原生 JavaScript、Node 内置测试和现有依赖。不得改动页面、旧存储、收件箱、依赖、Ralph 文件或项目文档。不要手改 `dist/`。
- 先做单个视口的快照。今后由存档层分别管理桌面和竖屏。当前不实现历史列表、自动保存、迁移、跨设备同步或完整世界导入。

## 接口与验收标准

建议导出 `captureLayout(world)` 与 `restoreLayout(world, snapshot)`。输入为 `createWorld()` 生成的有效世界。可移动房间由桥梁的 `fromId` 标识，中央会议室保持固定。快照采用独立的 `version: 1`，`rooms` 为仅含 `id`、`x`、`z` 的记录数组。恢复时返回一个新的世界，按 ID 替换可移动房间坐标。不得修改输入或共享可变对象。

| 检查 | 预期 |
|---|---|
| 快照经过 JSON 往返，原世界和快照的数组顺序分别打乱 | 四座岛按 ID 还原，改名不影响归属，恢复结果通过 `indexWorld` |
| 保存后移动原房间，再修改恢复结果 | 原世界、快照、恢复结果互不影响。成员、工位、物品与桥梁数据保持原值 |
| 版本不支持、结构错误、ID 缺失或重复、含未知房间或会议室 | 拒绝整个快照并给出可定位的错误，两个输入保持原样 |
| 数字字符串、非有限坐标、超出旧布局边界或跨象限 | 拒绝整份数据。与 `applyLayout` 一致，x、z 的绝对值上限分别为 14、12，等于上限有效，两轴须与该房间默认位置同号且非零。禁止静默回退或部分生效 |
| 对同一世界重复恢复同一份快照 | 结果一致，不增加房间、物品或成员 |

## 交付步骤

- [ ] 在测试文件中用合成数据覆盖上表，运行 `node --test tests/layout-snapshot.test.js`，记录预期失败。
- [ ] 仅实现快照模块，复跑专项测试。再运行 `npm.cmd run check`，原有 28 项与新增测试全部通过，构建成功。
- [ ] 核对 `git status -sb`、`git diff --check` 以及两个新增文件。若已暂存，另查 `git diff --cached --check`。只交付本任务文件，不推送或合并。
- [ ] 返回任务编号、工作目录、分支、起点和交付提交或未提交文件清单、失败与通过证据、未验证项。完成后停止写入，等主会话审查。
