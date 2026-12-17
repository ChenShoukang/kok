# kok v0.18.0 Preview

kok 是 Windows 上的本地个人 AI 工作台。本版重点让你能把跨文件的多步修改放心交给 kok：在同一个任务里查清影响、逐项确认、随时改口或中断续做，同时引入常驻「个人档案」并完成运行时与沙箱的全链路轻量化。使用在线模型前请检查服务配置及允许发送的资料范围。

## v0.18.0 主要更新

- **同一任务联合修订 DOCX 与 XLSX。** 询问某项目有哪些材料受影响，只读检查阶段零写入并标注依据；选定一份 kok 管理的 DOCX 与一份 XLSX 后，在同一任务内分别展示正文与单元格修改预览、逐项确认与独立撤销。两份同时待确认时可点「只调整这份」保留另一份；中途重启可从原停住处继续，已保存文件保留回执。外部修改表格或来源会使旧预览失效，跳过必选修改明确标记为部分完成。
- **Agent 常驻「个人档案」。** 在 Agent 顶栏和菜单新增「个人档案」面板，集中配置「协作风格」「个人画像」与「默认交付约定」。内置 4 套实用预设（简明执行、严谨审校、汇报演示、技术开发）和快捷风格标签，支持查看生效提示预览、自由编辑和一键清空；记录加密保存在本机并跨会话生效，清空档案不会误删你已保存的其他工作习惯与技能。
- **单一运行时与零拷贝 AppContainer 沙箱。** 直接复用随应用分发的 Electron 宿主承载 Node 运行时，移除独立 `node.exe`（-92.5 MB）、`SharpToken.dll` / `NCrontab.dll` 及 5 个冗余 `.NET` 依赖（-8.9 MB），由常驻 TypeScript 守护进程懒加载共享分词器（后台加载中位数约 25 ms、空闲 RSS 约 45 MiB）。AppContainer 沙箱改为原地授予 `ALL APPLICATION PACKAGES`（`S-1-15-2-1`）只读/执行权限，彻底消除每作业 ~250 MiB 的临时磁盘复制，并通过无网络隔离与强制终止无残留验证。
- **更稳妥的交付验收与 TypeScript 迁移。** 生产 C# 代码较 `v0.17.0` 净减 20.02% 行数与 25.23% 字节，生产编译零警告；修复字数上下限反向、多文件交付漏判与表格单元格改值误判；保留并覆盖既有周报表格联动、Office 模板标记、网页/Excel 取表、多尺寸海报、视频字幕工程、个人技能与本地验证浏览器能力。

## 安装与使用

完整解压 `kok-0.18.0-win-x64.zip`（核对同名 `.sha256`）后运行顶层 `kok/kok.exe`，或把 `kok-0.18.0-install.ps1` 放在 ZIP 同目录运行可选的当前用户安装脚本。系统要求：Windows 10 / 11 x64 与 .NET Framework 4.8。升级前请备份原有资料库目录。[安装与升级](help/getting-started/install.md) · [周报入门](help/getting-started/first-agent-project.md) · [本版验证记录](CANDIDATE_0.18.0_2026-12-17.md)

## 验证范围与已知边界

本版已通过本地 1,220 项原生测试、110 项 TypeScript 运行时测试、23 套 Electron 端到端套件（含开启 AppContainer 沙箱、零拷贝与沙箱后二次冷启动验证）、联合修订 5 条边界分支、旧项目升级与隔离安装脚本测试。上述自动化测试使用合成资料与本地模拟模型；复杂第三方 Office/WPS 模板排版、真实付费模型表现及独立干净机器体验仍建议在备份原件后核对。

## English

kok is a local-first personal AI workspace for Windows. **v0.18.0 Preview** connects coordinated multi-file revisions in a single task, adds a persistent **Personal Profile** panel inside Agent, and cuts package and sandbox overhead without reducing capabilities. Check your provider configuration and selected scope before sending material to a remote model.

- **Coordinated DOCX + XLSX revisions in one task.** Inspect affected project files read-only first, then preview, approve and undo DOCX text edits and XLSX cell updates independently within the same task. Use “Revise this only” to adjust one pending preview without discarding the other, resume cleanly across restarts, and block stale writes whenever a workbook or source changes externally.
- **Persistent Agent Personal Profile.** Open **Personal profile** from the Agent toolbar or menu to configure Collaboration Style, User Profile and Default Delivery Conventions in one place. Switch between four practical presets (Direct & Practical, Rigorous Review, Executive & Slides, Engineering & Code), toggle quick style rules, inspect the effective prompt preview, or clear the profile safely without touching unrelated habits or skills.
- **Lean single-runtime package & zero-copy AppContainer sandbox.** Reuses the bundled Electron executable as the single Node runtime (dropping standalone `node.exe`, `SharpToken.dll`, `NCrontab.dll` and five transitive .NET DLLs) with lazy module loading in the persistent TypeScript daemon (~25 ms load, ~45 MiB idle RSS). AppContainer jobs run `kok.exe` in-place via `ALL APPLICATION PACKAGES` (`S-1-15-2-1`) with **0 bytes** of temporary runtime copying, verified network isolation and clean forced-termination cleanup.
- **Install & scope.** Verify `kok-0.18.0-win-x64.zip.sha256`, extract the full `kok-0.18.0-win-x64.zip` and run `kok/kok.exe` (or place `kok-0.18.0-install.ps1` beside the ZIP for optional per-user installation). Requires Windows 10 / 11 x64 and .NET Framework 4.8. Back up your existing library before upgrading. [Install and upgrade](help/getting-started/install.md) · [Validation record](CANDIDATE_0.18.0_2026-12-17.md)
