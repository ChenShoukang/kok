# kok 长期技术与产品规划（v0.17 → v1.0）

> 制定日期：2026-11-26 ｜ 基准分支：`work/v0.17-slim` ｜ 冻结基线：`v0.16.3-baseline`（`ea2e0a5`）  
> 对应概览：[ROADMAP.md](../ROADMAP.md) · [M0–M8 里程碑清单](MILESTONES_0.17_TO_1.0.md)

## 1. 产品北极星

kok 的长期定位是**本地优先的通用个人 Agent 与多领域创作工作台**：

1. **本地真实资料库 + 可追溯证据链**：原文件留在用户磁盘不被静默覆盖，所有 Agent 读改具备来源锚点、变更预览、逐次审批与原子撤销。
2. **多领域原生可编辑工程**：文档（DOCX/MD）、演示（PPTX）、表格（XLSX/CSV）、图像/海报、视频时间线、音乐/音频全部以结构化工程沉淀，支持随时重开、手改与 Agent 定点续改。
3. **跨领域依赖联动**：源表格、素材或文稿变更后，下游报告、PPT、短片自动标记过期并支持一键定点重算/重渲染。

## 2. 四条架构主线

1. **桌面壳（已完成 Electron 45 切换）**：`shell/` 承载现有 `ui/`，通过 `window.kokWebview` shim 零破坏兼容前端；未迁移能力透传至 `kok-agent.exe --bridge`（无 WebView2），新能力直接在 Electron / Node `utilityProcess` 以 TypeScript 实现。
2. **C# → TS 渐进迁出**：
   - M2（表格）：迁出 `AgentCalculator.cs` 与部分文档/PPT 导出拼装
   - M3（图像）：迁出 `CreativeEdits.cs` 图像路径
   - M4（视频+字幕+语音）：迁出 `MediaSequence.cs`、`Subtitles.cs`、`Speech.cs`、`VideoFrame.cs`
   - M5（浏览器/电脑操作）：迁出 `AgentBrowser.cs`、`AgentWeb.cs`、`AgentVision.cs`
   - M6（音乐/音频）：迁出 `MusicLibrary.cs`
   - M7（内核收口）：迁出剩余 `Agent*.cs`、`LegacyBridge.cs` 与旧 WebView2 入口；C# 最终仅保留约 1,500 行 Windows 原生薄助手（Office COM、Windows OCR、UIA、AppContainer、旧 DPAPI 解密）
3. **统一 Artifact Manifest 与依赖图**：M2 起所有新产物采用统一依赖清单（`sourceItemId` + `sourceHash` + `anchor`），M7 收口成全局依赖图。
4. **轻量验收门槛**：每里程碑以「确定性单测 + Electron 端到端回归 + 5 题常驻冒烟（[smoke-v017.json](../tests/fixtures/smoke-v017.json)，上限 40 次请求）」验收，失败入待办不阻塞推进；v1.0（M8）前集中跑一次全领域 ~40 题单轮真实评测。

## 3. 分阶段执行蓝图（预计 26–30 周）

| 阶段 | 预计工期 | 核心交付 | 演示验收 |
| --- | --- | --- | --- |
| **M0 · v0.17a 收口** | 已完成 | 删 4 个冗余模块、恢复语音/字幕、CSS 48→9 源表/4 bundle、打 `v0.16.3-baseline` tag、归档旧文档、锁定 5 题冒烟集 | 全量构建 + 190 原生检查 + 桌面回归通过 |
| **M1 · v0.17 Electron 新壳** | 已完成 | Electron 45.5.0 壳、`kok-agent.exe --bridge`、常驻 `utilityProcess` Research 内核、退出保存/全屏/一键开发脚本 | Electron 下 8/8 桌面回归 + WebView2 回退均通过 |
| **M2 · v0.18 表格与数据** | 2–3 周 | `exceljs` + `hyperformula` 读写与重算、原生可编辑 PPT 图表、表格→报告/PPT 数字联动、内置轻量表格查看器；迁出 `AgentCalculator` | 改源表数值 → 公式重算 → 报告 DOCX 与 PPTX 引用联动更新且可撤销 |
| **M3 · v0.19 图像与海报** | 3 周 | `sharp` 裁剪/旋转/调色/文字层/多尺寸导出/批处理、可重开工程文件、可选生图适配器、轻量预览+参数面板 | 12 张照片批处理；产品图出 3 尺寸海报并定点上移第 2 张标题 |
| **M4 · v0.20 视频+字幕+语音** | 4–5 周 | FFprobe 索引 → 时间线 JSON → 编译 FFmpeg 滤镜图 → 代理预览 → 渲染；语音识别接入 Agent 工具；迁出视频/字幕/语音 C# | 素材剪 60 秒 1080p 短片配字幕；改第 3 段字幕后局部重渲染 |
| **M5 · v0.21 浏览器与电脑操作** | 4 周 | Playwright 网页操作（域名授权+每步截图）；Windows UIA 助手配合截图视觉定位；迁出 Browser/Web/Vision C# | 网页查资料下载入表；操作本机桌面软件完成导出 |
| **M6 · v0.22 音乐与音频** | 3 周 | 音频剪辑、混音、响度标准化、基础 MIDI、可选生乐适配器；迁出 `MusicLibrary` | 给 M4 短片配 60 秒音乐并导出 30 秒短版 |
| **M7 · v0.23 组合与内核收口** | 3 周 | 全局跨领域依赖图与一键重做；迁完剩余 `Agent*.cs`、删除 `LegacyBridge` 与 WebView2 入口 | 改源素材后所有下游产物标红过期并可批量重做 |
| **M8 · v1.0 正式版准备** | 3–4 周 | 旧版 SQLite/加密日志/DPAPI 迁移至 `safeStorage`；全领域 ~40 题单轮真实评测；安装包、自动更新与帮助文档 | 全领域单轮真实评测报告 + 正式发行包 |

## 4. 工程红线

1. **前端不再新增全局 `<script defer>`**：M2 起全部新界面以 ES Module（`ui/modules/*.mjs`）编写并复用现有 4 个 CSS bundle。
2. **模型只输出声明式结构**：禁止模型直接拼接 FFmpeg 命令行或破坏性写盘，一切写入走确定性编译器、副本隔离与原子撤销。
3. **包体与进程边界**：大体积媒体引擎（FFmpeg / Whisper 模型）按需下载或探测；所有后台子进程绑定父进程生命周期防止锁残留。
