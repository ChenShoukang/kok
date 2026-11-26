# kok 开发路线图（v0.17 → v1.0）

中文 · [English](ROADMAP.en.md)

> 更新于 2026-11-26。产品定位不变：**通用个人 Agent**；当前暂不发布（`release.publish: false`），专注本地架构重构与多领域能力扩展。详细规划见 [长期技术与产品规划](docs/LONG_TERM_PLAN_0.17_TO_1.0.md) 与 [M0–M8 里程碑清单](docs/MILESTONES_0.17_TO_1.0.md)。

## 四项核心原则

1. **先扩领域、报告/PPT 冻结**：v0.16.3 已作为冻结基线（tag `v0.16.3-baseline`），报告与 PPT 仅修缺陷，不再反复打磨高成本边缘评测。
2. **轻量验收门槛**：每个里程碑使用「确定性单测/集成测试 + 单轮 5 题真实冒烟（上限约 40 次请求）」验证；冒烟发现的问题记入待办，不阻塞推进。完整分领域评测集中在 v1.0 前做一次。
3. **v0.17 直接切 Electron（绞杀式迁移）**：主壳切为 Electron，承载现有 `ui/`，Agent 内核常驻 Node `utilityProcess`；C# 退为后台无界面 JSON-RPC 进程，随各领域里程碑逐步迁走。
4. **新代码只写 TypeScript，主内核单一化**：专注 Deep Agents / LangGraph 单一主内核（停止 Pi 对照），所有新领域执行器直接用 TypeScript 编写，最终 C# 仅保留极薄 Windows 原生助手（Office COM、Windows OCR、UIA、AppContainer 沙箱、旧 DPAPI 解密）。

## 里程碑总览（预计 26–30 周）

| 阶段 | 目标与主要交付 | C# → TS 迁移与退出 |
| --- | --- | --- |
| **M0 · v0.17a 收口**（1 周） | 精简旧功能（删除下载器/修图器/图谱/私密空间），恢复语音/字幕模块；打 `v0.16.3-baseline` tag；归档旧规划至 `docs/archive/`；建立 5 题常驻冒烟集 | 清理 14+ 个废弃 C# 文件与 39 份散落 CSS（收敛为 9 源表 → 4 bundle） |
| **M1 · v0.17 Electron 新壳**（3–4 周） | 1–2 天验证 Electron 承载 `ui/` + C# JSON-RPC 桥 + `utilityProcess` 常驻 Agent；完成后日常资料库/播放/阅读/Agent 均在新壳运行，旧 WebView2 入口暂作回退 | `AgentRuntime` 迁入常驻 Node 进程，消除按任务启停子进程开销 |
| **M2 · v0.18 表格与数据**（2–3 周） | 读写 XLSX/CSV、公式重算（HyperFormula）、生成可编辑 PPT 图表；改源表数值后联动更新报告与 PPT 引用 | 迁移 `AgentCalculator` 及文档/PPT 导出相关模块 |
| **M3 · v0.19 图像与海报**（3 周） | TS + `sharp` 图像执行器（裁剪/旋转/调色/文字层/多尺寸导出/批处理）、可重开工程文件、可选生图 API 适配器；仅做预览与参数面板 | 新执行器全 TS，不重建传统修图器 |
| **M4 · v0.20 视频 + 字幕 + 语音**（4–5 周） | FFprobe 素材索引 → 时间线 JSON → 编译 FFmpeg 命令 → 代理预览 → 渲染；语音识别接入 Agent 工具（生成/翻译/烧录字幕） | 迁移 `MediaSequence`、`Subtitles`、`Speech`、`VideoFrame` |
| **M5 · v0.21 浏览器与电脑操作**（4 周） | 远程网页采用 Playwright（按域名授权 + 每步截图留痕）；桌面操作由 Windows UIA 小助手配合截图与视觉定位 | 迁移 `AgentBrowser`、`AgentWeb`、`AgentVision` |
| **M6 · v0.22 音乐与音频**（3 周） | 音频剪辑、混音、响度标准化、基础 MIDI 与可选生图/生乐适配器 | 迁移 `MusicLibrary` |
| **M7 · v0.23 组合与内核收口**（3 周） | 跨领域依赖追踪（素材变更自动标记引用成品过期并支持一键重做） | 迁完剩余 `Agent*.cs`，删除 `AgentLegacyRuntime`、`LegacyBridge` 与旧 WebView2 入口 |
| **M8 · v1.0 正式版准备**（3–4 周） | 旧版 SQLite / 加密日志 / DPAPI 凭据迁移至 Electron `safeStorage`；全领域 40 题单轮真实评测；安装包、自动更新与帮助文档 | C# 仅留 Windows 原生薄助手 |

## 历史规划与验证归档

早期规划文档已归档至 `docs/archive/`（[总规划 3.0](docs/archive/PROJECT_PLAN_0.14_TO_1.0.md) · [v0.16.x–v0.18 旧执行计划](docs/archive/NEXT_PHASE_0.16_TO_0.18.md) · [开源复用路线](docs/archive/OPEN_SOURCE_REUSE_PLAN.md) · [v0.16 收尾清单](docs/archive/V016_COMPLETION_CHECKLIST.md) · [资料库可视化规划](docs/archive/LIBRARY_VISUALIZATION_PLAN.md)）。历史版本验证记录仍保留在 [文档索引](docs/README.md) 与 [CHANGELOG.md](CHANGELOG.md)。
