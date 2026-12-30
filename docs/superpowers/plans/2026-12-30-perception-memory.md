# Phase 3 · 感知与记忆（Perception & Memory）实施计划

> 由 Orca 分别派发 Developer 和独立 Reviewer，遵循 Superpowers 测试驱动开发（TDD）与完成前验证，按 PM-01 -> PM-02 -> PM-03 顺序执行。

**目标**　在本地运行时工作室中实现主动分享、单次 `.md`/`.txt` 文件导入、想法收件箱桥接、幂等去重、确定性事实/推断分离、纠错传播与按来源撤销授权闭环，接入研究室芽芽与布丁工位。

**架构**　记忆状态与确定性推断由本地单进程 `studio-server.js` 持有并原子落盘至 `.local/memory-<port>.json`；浏览器仅在服务端运行标记存在且非预览时通过同源 `/api/memory` 读写。

**技术**　Node 22+、ESM、内置 HTTP / crypto / fs、已有 Three.js、esbuild、`node:test`。见 [设计规格](../specs/2026-12-30-perception-memory-design.md)。

## 全局约束

基线分支 `phase3/perception-memory`，由主会话给出各任务具体基线提交。仅在白名单文件内写入，保留 `.agents/skills/{prd,ralph}/`，禁止新增依赖、改动其他无关测试、推送或自行提交、启动 Ralph 或子代理。先跑基线，写出失败测试后再做最小实现，复跑专项测试、`npm.cmd run check`、`git diff --check`。交付包含修改文件、红绿证据与局限，随后停止写入。

## PM-01 · 本地记忆存储、去重、确定性推断与同源 API（已验收 `53d8c46`）

文件白名单：
- 新增：`src/memory-inference.js`、`src/memory-store.js`、`tests/memory-store.test.js`
- 修改：`src/studio-server.js`、`tests/studio-server.test.js`

验收要点：
- [x] 先运行 `node --test tests/memory-store.test.js` 观察缺模块红灯。实现 `src/memory-inference.js`：中英文关键词/主题提取、跨条目关联（共享主题或域名）、肯定/否定冲突检测，为每条推断生成稳定 `key` 与语义指纹 `signature`；支持排除 `stale` 及 `purge_derived` 来源事件；审阅仅在 `key` 与 `signature` 同时匹配时生效。
- [x] 实现 `src/memory-store.js`：三个受管来源（`source-share` / `source-file` / `source-inbox`）与 `kind` 强制配对、归一化幂等去重（重放同一文本/文件/收件箱条目不重复创建）、严格 URL 协议白名单（仅 `http:` / `https:`）、`ingest_batch` 全量先校验+批内去重+单次原子落盘、事实更正（`stale` 返 `409`）与标过期/恢复（按是否更正还原 `corrected`/`active`）立即触发下游推断重算并清理失配旧审阅、`review_inference` 校验存在性与参数、撤销授权必填 `policy`（允许对已撤销来源升级策略）且立即拒读（`403`）、`delete_all` 级联清理关联审阅、同目录 `.tmp` 原子替换 + `sha256` 校验与独立 `storageBlocked` 保护态（不抛错阻断启动、写失败当次 `500`、保护态后续写请求 `409`）。
- [x] 扩展 `src/studio-server.js`：增加 `GET /api/memory` 与 `POST /api/memory`（复用 `Host`、`Origin`、`Content-Type`、`no-store`、`nosniff` 校验；`/api/memory` 大小上限 128 KiB，`/api/spark` 保持 1 KiB 及现有所有断言不变；端口隔离 `.local/memory-<port>.json` 且坏档不影响 `/api/spark`；不泄露本机文件路径）。
- [x] 扩充 `tests/studio-server.test.js` 覆盖 `/api/memory` 鉴权、大小上限、撤权 403、去重重放、纠错传播、坏档隔离（memory 坏档时 `/api/spark` 仍正常 200）、首次写失败 500 与保护态后续 409、以及跨重启恢复，同时保持既有 4 项 `/api/spark` 测试全部通过。

## PM-02 · 研究室芽芽/布丁 3D 工位与记忆交互面板（已验收 `7069dde`）

文件白名单：
- 新增：`src/memory-view.js`、`tests/memory-view.test.js`
- 修改：`src/entry.js`、`src/main.css`

验收要点：
- [x] 先运行 `node --test tests/memory-view.test.js` 观察缺模块红灯。测试零请求门禁（无 meta 或 `?preview=1`）、控制器防乱序与防重入、断线离线提示与自动重连、撤权 403 反馈、芽芽面板输入/文件导入（含后缀与体积校验）/收件箱桥接/撤权策略 UI、布丁面板事实与推断分层/出处定位/更正与过期/推断审阅 UI、以及局部更新不丢输入焦点。
- [x] 在 `src/entry.js` 中按世界模型 `agent-yaya` / `agent-pudding` 动态解析各自的 `stationId` 与 `roomId`（零硬编码），为研究室两位成员挂载极简 2D 状态标签（在 `placeTags()` 中纳入共享 `used` 碰撞矩形错层偏移，避免与「研究室」及彼此重叠）与独立 3D 工位状态条（位于书桌左前角避开咖啡杯，独立 `MeshBasicMaterial` 并在 `unmountRoom` 中清理），绝不与同房另一工位或实验室火花串位，不改变会议、寻路、建造或静态版行为。
- [x] 芽芽/布丁与火花详情面板互斥卸载并清理各自 class，就地更新校验 `dataset.agentId` 且表单草稿区与只读快照区解耦；输入区与记忆正文启用 `user-select: text`；芽芽面板提供主动分享、`.md`/`.txt` 文件导入、收件箱一键桥接与三来源授权/撤销管理；布丁面板提供原文事实与系统推断分离展示、出处高亮跳转、事实更正/标过期与推断确认/修正/否决。
- [x] 安全渲染（纯 `textContent`，外链二次校验 `http:`/`https:`），兼顾键盘、日夜主题对比度与 `390×844` 移动端适配（放宽 `#inspector.memory-open` 高度），更新操作指南补充本地记忆库与授权边界说明。

## PM-03 · Planner 综合验收（已验收）

- [x] 独立复审 PM-01 与 PM-02 实际差异并闭环所有阻塞项。
- [x] 在临时端口用真实 `studio-server` 进程验证：入库、重复重放不重复、跨进程重启恢复、事实更正与过期向下游推断传播、撤销授权后拒读（403）及 `purge_derived`/`delete_all` 持久化。
- [x] 隔离浏览器端到端验证：芽芽主动分享 + `.md` 文件导入 + 收件箱桥接、布丁事实/推断分离与出处高亮、更正传播、否决推断刷新不复活、撤销授权停读、开会并行、断线重连、纯静态（`5173`）与 `?preview=1` 零请求、桌面与 `390×844` 夜间竖屏截图、控制台零错误。
- [x] 复跑 `npm.cmd run check` 与 `git diff --check`，记录证据并本地合入 `main`（外部推送另按授权执行）。

### PM-03 验收证据（2026-12-30）

- **独立设计检查与代码审查**：
  - 设计检查（Gemini Neon Medium）提前识别 3 项 P0 缺口（推断语义指纹与 `delete_all` 级联清理、研究室双标签防遮挡、记忆坏档与 `/api/spark` 独立隔离）及 2 项 P1 校验边界，纳入 `627577c`。
  - PM-01（`53d8c46`）：Gemini Helium Medium 按 TDD 实现，Gemini Neon Medium 独立复审首轮 `APPROVED`（169/169 通过）。
  - PM-02（`7069dde`）：Gemini Helium Medium 按 TDD 实现，Gemini Neon Medium 独立复审首轮查出 2 项阻塞（复用卡片二次打开更正/修正捕获陈旧闭包、409 冲突提示被紧随自动刷新清空），修复并补回归测试后 R2 `APPROVED`（178/178 通过）。
- **真实进程与崩溃/撤权持久化验收**（独立临时端口 `5197`，测后清理）：
  - 主动分享入库与重复重放返回 `deduplicated: true` 且 `revision` 不变；第二条对立笔记触发 `relation` 与 `conflict` 推断；否决推断经 `SIGKILL` 重启后仍保持 `rejected` 不复活；更正事实后旧冲突自动清除；标过期后恢复保持 `factStatus: 'corrected'`；撤销 `source-share`（`purge_derived`）后新增写入返回 `403` 且重启仍保持 `403`；升级策略为 `delete_all` 后该来源记录彻底清除。
- **隔离浏览器端到端验收**（Orca 隔离配置 `pm03-verify`，临时端口 `5196`，控制台零错误）：
  - 芽芽面板完成主动分享、重复去重提示（`已去重（沿用原记录）`）、真实 `.md` 文件上传（`pm03-sample.md`）与收件箱一键桥接（共 3 条）。
  - 布丁面板验证「原文事实（3）」与「系统推断（15）」分层、点击出处切换定位、事实内联更正（`已更正`）、推断否决经刷新后仍保留 `已否决`。
  - 芽芽撤销 `source-share` 后再次提交显示 `403` 提示「该来源授权已撤销，已停止新增读取。」；恢复授权正常；会议并行与操作指南记忆边界说明均已验证。
  - 停服后记忆面板切换为 `离线` 并禁用按钮；重启后自动恢复 `3 条` 且重新启用。
  - `?preview=1` 确认 `memBadges: 0`、`sparkBadges: 0`、`/api/memory` 与 `/api/spark` 请求数为 `0`。
  - 桌面与 `390×844` 夜间竖屏实测 `agent-yaya` 标签、`agent-pudding` 标签与「研究室」标签边界框零重叠（`ovYayaPud/ovYayaRoom/ovPudRoom` 全为 `false`），双书桌左前角 3D 状态条避让咖啡杯且不串位。
- **全量检查**：`npm.cmd run check` 通过 `178/178` 测试与构建，`git diff --check` 无异常；已本地 fast-forward 合入 `main`，尚未推送远端。
