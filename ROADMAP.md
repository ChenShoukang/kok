# kok 开发路线图（v0.17 → v1.0）

中文 · [English](ROADMAP.en.md)

> 更新于 2026-12-17。kok 要做 **一个有审美、了解个人工作习惯的 Windows 本地 Agent**。用户可以回到自己的资料、项目和作品，接着完成下一次交付。v0.18.0 现已作为公开预览版发布（含同任务 DOCX + XLSX 联合修订、Agent 常驻个人档案、单一 Electron 运行时、零拷贝 AppContainer 沙箱及生产 C# 净减 20%+），后续将继续按路线图推进真实场景打磨与演进。[长期技术与产品规划](docs/LONG_TERM_PLAN_0.17_TO_1.0.md) · [M0–M8 里程碑清单](docs/MILESTONES_0.17_TO_1.0.md) · [v0.18.0 验证记录](docs/CANDIDATE_0.18.0_2026-12-17.md)

## v0.18.0 · Windows 桌面优先（已发布 Preview）

[发布说明](docs/RELEASE_NOTES.md) · [版本计划与迁移清单](docs/PLAN_0.18.0.md) · [实测与轻量化记录](docs/CANDIDATE_0.18.0_2026-12-17.md) · [可交互桌面原型](docs/design/kok-desktop-018.html) · [界面规范与验收](docs/design/DESKTOP_0.18.0.md)

一个任务贯穿文档和表格，先找出受影响的文件，再逐项确认、局部调整、重启续做、逐份核对；新增 Agent 常驻「个人档案」面板（4 套预设 + 协作风格 / 个人画像 / 默认交付约定）；完成单一 Electron 运行时、零拷贝 AppContainer 沙箱与共享懒加载分词器轻量化，生产 C# 较 v0.17.0 净减 20.02% 行数与 25.23% 字节。下方早期工期和版本标签保留作历史参考。

## 个人 Agent 与设计

首页以对话、待确认事项和可继续的任务为主。项目详情保留给想核对来源、手动修订或打开历史成果的人。用户可以中途补充要求、跳过一项、暂停后继续。完成时列出已改、未改和需要决定的事项。

到 M7，让用户主动保存交付格式、常用模板和用语风格，并能查看、编辑或清除偏好。到 M8，把应用界面与实际导出的报告、演示和画面一起纳入发布验收。[体验目标与设计验收](docs/LONG_TERM_PLAN_0.17_TO_1.0.md#个人-agent-与设计)

## 四项核心原则

1. **按交付任务选择能力。** 沿用 `v0.16.3-baseline` 的报告与演示编辑器，复用 M2 表格绑定，把新增工作集中在项目重开、更新预览和保留人工修改。
2. **轻量验收门槛**：每个里程碑使用「确定性单测/集成测试 + 单轮 5 题真实冒烟（上限约 40 次请求）」验证；冒烟发现的问题记入待办，不阻塞推进。完整分领域评测集中在 v1.0 前做一次。
3. **v0.17 直接切 Electron（绞杀式迁移）**：主壳切为 Electron，承载现有 `ui/`，Agent 内核常驻 Node `utilityProcess`；C# 退为后台无界面 JSON-RPC 进程，随各领域里程碑逐步迁走。
4. **新代码只写 TypeScript，主内核单一化**：专注 Deep Agents / LangGraph 单一主内核（停止 Pi 对照），所有新领域执行器直接用 TypeScript 编写，最终 C# 仅保留极薄 Windows 原生助手（Office COM、Windows OCR、UIA、AppContainer 沙箱、旧 DPAPI 解密）。

## 技术里程碑与初版估算

表中版本标签和工期取自初版估算；M0–M4 及 M5/M7 主体均已交付，逐项进度见[里程碑清单](docs/MILESTONES_0.17_TO_1.0.md)。

| 阶段 | 目标与主要交付 | C# → TS 迁移与退出 |
| --- | --- | --- |
| **M0 · v0.17a 收口**（1 周） | 精简旧功能（删除下载器/修图器/图谱/私密空间），恢复语音/字幕模块；打 `v0.16.3-baseline` tag；归档旧规划至 `docs/archive/`；建立 5 题常驻冒烟集 | 清理 14+ 个废弃 C# 文件与 39 份散落 CSS（收敛为 9 源表 → 4 bundle） |
| **M1 · v0.17 Electron 新壳**（3–4 周） | 1–2 天验证 Electron 承载 `ui/` + C# JSON-RPC 桥 + `utilityProcess` 常驻 Agent；完成后日常资料库/播放/阅读/Agent 均在新壳运行，旧 WebView2 入口暂作回退 | `AgentRuntime` 迁入常驻 Node 进程，消除按任务启停子进程开销 |
| **M2 · v0.17.0 表格与数据**（2–3 周） | 读写 XLSX/CSV、公式重算（IronCalc）、生成可编辑 PPT 图表；改源表数值后联动更新报告与 PPT 引用 | 迁移 `AgentCalculator` 及文档/PPT 导出相关模块 |
| **M3 · v0.19 图像与海报**（3 周） | TS + `sharp` 图像执行器（裁剪/旋转/调色/文字层/多尺寸导出/批处理）、可重开工程文件、可选生图 API 适配器；仅做预览与参数面板 | 新执行器全 TS，不重建传统修图器 |
| **M4 · v0.20 视频 + 字幕 + 语音**（4–5 周） | FFprobe 素材索引 → 时间线 JSON → 编译 FFmpeg 命令 → 代理预览 → 渲染；语音识别接入 Agent 工具（生成/翻译/烧录字幕） | 迁移 `MediaSequence`、`Subtitles`、`Speech`、`VideoFrame` |
| **M5 · v0.21 浏览器与电脑操作**（4 周） | 从网页和桌面版 Excel 预览、保存指定表格或选区并记录来源。在周报试用中验证真实网站和桌面流程 | 随用例迁移 `AgentBrowser`、`AgentWeb`、`AgentVision` |
| **M7 · v0.23 组合与内核收口**（3 周） | 从客户周报已验证的关联扩展到跨领域依赖追踪，素材变更后提示哪些成品需要更新 | 迁完剩余 `Agent*.cs`，删除 `AgentLegacyRuntime`、`LegacyBridge` 与旧 WebView2 入口 |
| **M8 · v1.0 正式版准备**（3–4 周） | 旧版 SQLite / 加密日志 / DPAPI 凭据迁移至 Electron `safeStorage`；全领域 40 题单轮真实评测；安装包、自动更新与帮助文档 | C# 仅留 Windows 原生薄助手 |

## 历史规划与验证归档

早期规划文档已归档至 `docs/archive/`（[总规划 3.0](docs/archive/PROJECT_PLAN_0.14_TO_1.0.md) · [v0.16.x–v0.18 旧执行计划](docs/archive/NEXT_PHASE_0.16_TO_0.18.md) · [开源复用路线](docs/archive/OPEN_SOURCE_REUSE_PLAN.md) · [v0.16 收尾清单](docs/archive/V016_COMPLETION_CHECKLIST.md) · [资料库可视化规划](docs/archive/LIBRARY_VISUALIZATION_PLAN.md)）。历史版本验证记录仍保留在 [文档索引](docs/README.md) 与 [CHANGELOG.md](CHANGELOG.md)。
