# kok 0.18.0 Windows x64 单一运行时与轻量化验证

2026-12-17 · 正式发布版构建验证（`package.json` 已开启 `release.publish: true`，随 `main` 推送由 GitHub Actions 自动发布 `v0.18.0`）。本地最终构建目录为 `dist/candidates/20261217-180958-4bf29b3b/`。完整解压 `kok-0.18.0-win-x64.7z` 后运行 `kok/kok.exe`。同目录 ZIP 供安装脚本、GitHub Release 和自动验证使用。两个归档的 796 个文件逐个核对 SHA-256 一致，隐私审计全部通过。

| 指标 | 12 月 16 日候选 | 12 月 17 日 16:16 候选 | 12 月 17 日 18:09 终版（含个人档案） |
| --- | ---: | ---: | ---: |
| 解压字节 | 496,509,542 | 403,989,435 | 387,551,146 |
| 7z 字节 | 164,291,608 | 141,110,495 | 133,010,378 |
| ZIP 字节 | 227,424,988 | 191,779,934 | 177,395,380 |
| 归档文件数 | 915 | 928 | 796 |
| kok-node 沙箱临时磁盘 | — | ~250 MiB / 并发作业 | 0 字节（原地执行） |

当前 7z 的 SHA-256 为 `36599c2b363f07526b33e32a06bc80bd7d8ddc4d5e82cf175081855481ade3d4`。ZIP 为 `9d998b9137bf59a8338b4558f1f483b29d25a46ed8106f873bccc352548d5c8b`。

## 技术取舍与轻量化

1. **AppContainer 沙箱零拷贝原地执行（消除 250 MiB 临时占用）**：[Electron 启动检查](https://github.com/electron/electron/blob/v45.5.0/shell/browser/win/install_dir_access.cc)仅拒绝「含特定 AppContainer 包 SID 但不含 `ALL APPLICATION PACKAGES`（`S-1-15-2-1`）」的文件 ACL。改由 [OsSandbox.cs](../src/OsSandbox.cs) 的 `GrantRuntimeFile` 直接对 4 个只读 Electron 宿主文件（`kok.exe`、`icudtl.dat`、`snapshot_blob.bin`、`v8_context_snapshot.bin`）按需授予 `S-1-15-2-1` 只读/执行权限（先检查含继承规则在内的现有 ACL，在 `Program Files` 下零写入），不写入特定包 SID，也不再向 `%TEMP%` 复制约 250 MiB 临时副本。[AgentExecution.cs](../src/AgentExecution.cs) 移除了 `kok-node-*` 临时目录复制；`OsSandbox.RunHelper` 在读取请求 JSON 后、拉起子进程前即删除临时 `kok-sandbox-*.json`，配合 `DownloadProcessGroup`（`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`）确保强制终止宿主或作业时无残留临时文件且无孤儿进程。
2. **去除重复分词器与 7 个冗余原生 DLL（减重 8.89 MB 未压缩）**：将 [AgentTokenBudget.cs](../src/AgentTokenBudget.cs) 与 [AgentTrace.cs](../src/AgentTrace.cs) 统一迁至常驻 TypeScript 运行时共享的懒加载 `js-tiktoken` `cl100k_base`（[tokenizer.ts](../runtime/research/src/tokenizer.ts) 与 [agent-trace.ts](../runtime/research/src/business/agent-trace.ts)），并批量估算上下文压缩轮次；移除 `SharpToken.dll`（8.53 MB）、已无引用的 `NCrontab.dll` 及 5 个传递依赖的 `System.*.dll` 和对应绑定重定向（[agent-dependencies.json](../tools/agent-dependencies.json)、[kok-agent.exe.config](../src/kok-agent.exe.config)）。[build.mjs](../runtime/research/build.mjs) 将 `src/tokenizer.ts` 纳入启动静态加载守卫，确保后台空闲内存与启动耗时零退化。
3. **打包阶段剔除非运行期仓库媒体与过时非 WASM 回退（减重 ~7.4 MB 未压缩）**：[package.ps1](../package.ps1) 在发行包中保留 `docs/help/`、`docs/licenses/`（含 LGPL 源码包与全部许可文本）及顶层用户指南，剔除仅用于仓库展示和内部开发的 `docs/screenshots/`、`docs/assets/`、`docs/validation/`、`docs/archive/`、`docs/design/`；[stage-runtime.cjs](../tools/stage-runtime.cjs) 剔除 Electron 不会用到的 PDF.js 非 WASM 回退脚本（`openjpeg_nowasm_fallback.js`、`jbig2_nowasm_fallback.js`）及 `node_modules` 冗余 README / CLI 脚本，同时保留全部 `sharp` ESM/CJS 入口。功能零缩水。
4. **Agent 常驻「个人档案」**：新增 [agent-profile.mjs](../ui/modules/agent-profile.mjs)，在 Agent 顶栏与「更多」菜单常驻「个人档案」面板，集中配置「协作风格」「个人画像」（复用加密 `habit` 通道实时注入每次任务）与「默认交付约定」（复用 `projectDeliveryPreference`），内置 4 套实用预设、快捷风格规则标签、生效提示预览与安全清空，支持中英文、深浅色与 440 px 窄屏布局。
5. **修复全量回归暴露的问题与编译警告**：全量回归发现并修复了 [planning.ts](../runtime/research/src/business/planning.ts) 将表格单元格续句误判为文档定点改稿的问题（补齐 [business.test.mjs](../runtime/research/test/business.test.mjs) 回归测试）、修复了 [polish.css](../ui/polish.css) 在 440 px 窄屏下工具栏换行溢出、修复了 [McpService.cs](../src/McpService.cs) 的 CS4014 警告（生产 C# 零警告）以及 [package.ps1](../package.ps1) 在 Windows PowerShell 5.1 下解析锁定 Electron 版本号的引号问题。

## 18:09 终版全量验收

- **静态检查与单元测试**：`npm --prefix runtime/research run check` 通过；`npm --prefix runtime/research test` **110/110** 通过；`npm run check`（3,110 条国际化消息、1,674 条文档本地链接、18 条规划基线、5 条冒烟校验、30 条样本集）、`npm run check:windows`、`npm run audit:dependencies`（0 漏洞）、`tools/audit-release.ps1`、`npm run audit:history` 与 `node tests/audit-history.cjs` 全部通过。
- **原生 C# 编译与测试**：`build.ps1 -Test` **1,220/1,220** 全部通过，生产 C# 零编译警告。新增 [OsSandboxTests.cs](../tests/OsSandboxTests.cs) 实测项全部通过：验证 `GrantRuntimeFile` 仅授予 `S-1-15-2-1` 且无特定包 SID、验证 AppContainer 阻断回环 TCP 连接（无网络能力）、验证强制终止沙箱作业时无临时 spec 残留且子进程被 JobObject 终止。
- **C# 迁移账本**：`node tools/measure-migration.ts` 报告生产 C# 157 文件、**14,129 行**（较 `a104131` 净减 **20.02%**）、**1,281,699 字节**（净减 **25.23%**），运行时 TypeScript 82 文件、19,264 行，双语言范围 C# 行数占比 **42.31%**，`target.met: true`。
- **整包 AppContainer 全量 23 套件验收**：`.tmp/package-76738fba88474db7b0b03b997e3d3587/archive.json` 记录在开启 `-AppContainer` 条件下一次性通过全部 23 套 Electron 套件：`ui`、`app-modes`、`works-navigation`、`agent-home-layout`、`agent-research`、`agent-foundation`（含工作区外文件读取拒绝与本地回环网络隔离探针）、`agent-coding`、`agent-reviews`、`agent-evidence`、`agent-requirements`、`agent-requirement-change`、`agent-project-sources`、`project-paired-revision`、`agent-web`、`agent-vision`、`agent-browser`、`spreadsheet`、`spreadsheet-links`（含 440 px 窄屏）、`image-projects`、`image-agent`、`agent-profile`（个人档案预设、快捷规则、加密持久化、真实提示词注入、中英文/深色窄屏与安全清空）、`agent-presentations`、`agent-personal`。验收同时确认：4 个安装文件均无特定 AppContainer 包 SID、`%TEMP%` 零 `kok-node-*` 临时目录、零 `kok-sandbox-*.json` 残留、沙箱运行后再次冷启动桌面应用（`app-modes`）通过、源/运行时指纹及 ZIP SHA-256 均未改变。
- **联合修订全部 5 条边界分支**：通过 `KOK_TEST_PAIR_CASE` 全部 5 条分支：`adjust`、`parallel`、`skip`、`external`、`source`。
- **旧项目升级与跨编辑器修订**：使用 `537bf88` 旧版助手构造隔离旧库，通过 `agent-legacy-project` 与 `project-revisions`。
- **隔离安装脚本验收**：`tools/test-installer.ps1` 在 `.tmp/install-028a23f2d90c46b7b1ed085b4c562dbf` 通过模板一致、快捷方式、隔离资料库路径与重复安装保护检查。
- **常驻守护进程开销**：用 [measure-daemon.cjs](../tools/measure-daemon.cjs) 在当前解压副本预热一次、采样七次，模块加载中位数 **25.69 ms**，空闲 RSS 中位数 **45.21 MiB**（与 16:16 基线 25.22 ms / 45.21 MiB 持平，较 14:41 的 90.07 ms / 67.98 MiB 保持显著下降）。
- **说明（旧 WebView2 遗留脚本）**：历史脚本 `i18n.cjs`（断言旧版 `README.en.md` 标题 `## Get started`）、`bundled-fonts.cjs`（断言旧版默认 `Smiley Sans` 正文字体）、`mcp.cjs`（使用旧版非流式 `agent-fixture.cjs`，但其前半段真实本地 MCP 连接/加密环境变量/schema 预览/逐工具审批仍通过）、`recovery.cjs`（WebView2 旧入口）属于历史脚本，现代 Electron 覆盖由上述 22 套套件及 1,220 项原生测试承担。

## 历史对照（16:16 与 14:41 候选）

- 16:16 候选（`dist/candidates/20261217-161606-cd738674/`）：引入单一 Electron 运行时与按需加载，解压 403,989,435 字节，7z 141,110,495 字节，ZIP 191,779,934 字节；每个并发 `kok-node` 沙箱作业需复制 ~250 MiB 临时副本；当时仅跑了定向子集且存在 `McpService.cs` CS4014 警告。
- 14:41 候选（`dist/candidates/20261217-144149-c3701455/`）：按需加载前的基线，守护进程加载中位数 90.07 ms、空闲 RSS 67.98 MiB。

## 正式公开发布前剩余外部人工项

本地自动回归、零拷贝 AppContainer 沙箱（含网络隔离与异常退出清理）、全量 22 套 Electron 套件、5 条联合修订分支、旧项目升级与安装器验证已全部完成。开启 `package.json` 的 `release.publish` 并打正式 Tag 前，仍需在仓库外完成以下无法由本机模拟替代的外部验证：

- 独立干净 Windows 10/11 环境解压/安装、升级与首启复验；
- 真实外部模型（5 题单轮冒烟，预算上限 40 次请求）与真实复杂 Office 模板实测；
- 独立用户试用记录与正式发布说明/下载链接切换。

沿用[上一轮记录](CANDIDATE_0.18.0_2026-12-16.md)的版本边界，本轮全程未使用真实资料库，未向外部模型发起付费请求。
