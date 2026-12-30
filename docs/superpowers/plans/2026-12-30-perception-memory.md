# Phase 3 · 感知与记忆（Perception & Memory）实施计划

> 由 Orca 分别派发 Developer 和独立 Reviewer，遵循 Superpowers 测试驱动开发（TDD）与完成前验证，按 PM-01 -> PM-02 -> PM-03 顺序执行。

**目标**　在本地运行时工作室中实现主动分享、单次 `.md`/`.txt` 文件导入、想法收件箱桥接、幂等去重、确定性事实/推断分离、纠错传播与按来源撤销授权闭环，接入研究室芽芽与布丁工位。

**架构**　记忆状态与确定性推断由本地单进程 `studio-server.js` 持有并原子落盘至 `.local/memory-<port>.json`；浏览器仅在服务端运行标记存在且非预览时通过同源 `/api/memory` 读写。

**技术**　Node 22+、ESM、内置 HTTP / crypto / fs、已有 Three.js、esbuild、`node:test`。见 [设计规格](../specs/2026-12-30-perception-memory-design.md)。

## 全局约束

基线分支 `phase3/perception-memory`，由主会话给出各任务具体基线提交。仅在白名单文件内写入，保留 `.agents/skills/{prd,ralph}/`，禁止新增依赖、改动其他无关测试、推送或自行提交、启动 Ralph 或子代理。先跑基线，写出失败测试后再做最小实现，复跑专项测试、`npm.cmd run check`、`git diff --check`。交付包含修改文件、红绿证据与局限，随后停止写入。

## PM-01 · 本地记忆存储、去重、确定性推断与同源 API

文件白名单：
- 新增：`src/memory-inference.js`、`src/memory-store.js`、`tests/memory-store.test.js`
- 修改：`src/studio-server.js`、`tests/studio-server.test.js`

验收要点：
- [ ] 先运行 `node --test tests/memory-store.test.js` 观察缺模块红灯。实现 `src/memory-inference.js`：中英文关键词/主题提取、跨条目关联（共享主题或域名）、肯定/否定冲突检测，支持排除 `stale` 及 `purge_derived` 来源事件，支持持久化的 `confirm` / `reject` / `edit` 审阅状态。
- [ ] 实现 `src/memory-store.js`：三个受管来源（`source-share` / `source-file` / `source-inbox`）、幂等去重（重放同一文本/文件/收件箱条目不重复创建）、严格 URL 协议白名单（仅 `http:` / `https:`）、事实更正与标过期立即触发下游推断重算、撤销授权立即拒读（返回授权错误）并严格执行 `keep_history` / `purge_derived` / `delete_all` 三种策略、同目录 `.tmp` 原子替换 + `sha256` 校验与坏档保护（`storageBlocked: true` 且不覆盖坏档）。
- [ ] 扩展 `src/studio-server.js`：增加 `GET /api/memory` 与 `POST /api/memory`（复用 `Host`、`Origin`、`Content-Type`、`no-store`、`nosniff` 校验；`/api/memory` 大小上限 128 KiB，`/api/spark` 保持 1 KiB 及现有所有断言不变；端口隔离 `.local/memory-<port>.json`；不泄露本机文件路径）。
- [ ] 扩充 `tests/studio-server.test.js` 覆盖 `/api/memory` 鉴权、大小上限、撤权 403、去重重放、纠错传播与跨重启恢复，同时保持既有 4 项 `/api/spark` 测试全部通过。

## PM-02 · 研究室芽芽/布丁 3D 工位与记忆交互面板

文件白名单：
- 新增：`src/memory-view.js`、`tests/memory-view.test.js`
- 修改：`src/entry.js`、`src/main.css`

验收要点：
- [ ] 先运行 `node --test tests/memory-view.test.js` 观察缺模块红灯。测试零请求门禁（无 meta 或 `?preview=1`）、控制器防乱序与防重入、断线离线提示与自动重连、撤权 403 反馈、芽芽面板输入/文件导入/收件箱桥接/撤权策略 UI、布丁面板事实与推断分层/出处定位/更正与过期/推断审阅 UI、以及局部更新不丢输入焦点。
- [ ] 在 `src/entry.js` 中按世界模型 `agent-yaya` / `agent-pudding` 动态解析各自的 `stationId` 与 `roomId`（零硬编码），为研究室两位成员挂载紧凑 2D 状态标签与独立 3D 工位状态条，绝不与同房另一工位或实验室火花串位，不改变会议、寻路、建造或静态版行为。
- [ ] 芽芽详情面板提供主动分享、`.md`/`.txt` 文件导入、收件箱一键桥接（只读 `self.os.inbox.v1` 待处理项，不破坏原存储）与三来源授权/撤销管理；布丁详情面板提供原文事实与系统推断分离展示、出处高亮跳转、事实更正/标过期与推断确认/修正/否决。
- [ ] 安全渲染（纯 `textContent`，外链仅限 `http:`/`https:`），兼顾键盘、日夜主题对比度与 `390×844` 移动端适配，更新操作指南补充本地记忆库与授权边界说明。

## PM-03 · Planner 综合验收

- [ ] 独立复审 PM-01 与 PM-02 实际差异并闭环所有阻塞项。
- [ ] 在临时端口用真实 `studio-server` 进程验证：入库、重复重放不重复、跨进程重启恢复、事实更正与过期向下游推断传播、撤销授权后拒读（403）及 `purge_derived`/`delete_all` 持久化。
- [ ] 隔离浏览器端到端验证：芽芽主动分享 + `.md` 文件导入 + 收件箱桥接、布丁事实/推断分离与出处高亮、更正传播、否决推断刷新不复活、撤销授权停读、开会并行、断线重连、纯静态（`5173`）与 `?preview=1` 零请求、桌面与 `390×844` 夜间竖屏截图、控制台零错误。
- [ ] 复跑 `npm.cmd run check` 与 `git diff --check`，记录证据并本地合入 `main`（外部推送另按授权执行）。
