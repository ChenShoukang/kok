# kok 里程碑跟踪清单：M0 → M8（v0.17 → v1.0）

> 对应总路线：[ROADMAP.md](../ROADMAP.md) · [ROADMAP.en.md](../ROADMAP.en.md) · [长期技术与产品规划](LONG_TERM_PLAN_0.17_TO_1.0.md)  
> 冻结基线：`v0.16.3-baseline`（`ea2e0a5`） · 发布开关：`release.publish = false` · 真实模型请求总账基线：`660`

## 已锁定架构决策

| 决策项 | 结论 |
| --- | --- |
| 桌面壳 | 锁定 **Electron**（M1 仅用 1–2 天跑通最小原型验证，不再单独做 Tauri 评估） |
| 领域顺序 | **表格/数据（M2） → 图像/海报（M3） → 视频+字幕+语音（M4） → 浏览器/电脑操作（M5） → 音乐/音频（M6）** |
| Agent 内核 | 单一主内核 **Deep Agents / LangGraph**，停止 Pi 对照 |
| 验收门槛 | 每个里程碑：确定性单测/集成测试 + 5 题单轮冒烟（上限 ~40 次请求），失败入待办不卡推进；v1.0 前做一次全领域 40 题单轮评测 |

## 进度总表

- [x] **M0 · v0.17a 收口**
  - [x] 清理下载器、照片编辑器、知识图谱、私密空间及散落 CSS/死代码（CSS 收敛为 9 源表 → 4 bundle）
  - [x] 恢复语音识别与字幕模块（`src/Speech.cs`、`src/SpeechToolDefinitions.cs`、`ui/speech.js` 及样式并入 `ui/editors-reading.css`）
  - [x] 为 `v0.16.3` 候选打冻结 tag：`v0.16.3-baseline`
  - [x] 旧规划文档归档至 `docs/archive/`，更新双语 `ROADMAP` 与本清单
  - [x] 选定 5 题常驻冒烟集：[tests/fixtures/smoke-v017.json](../tests/fixtures/smoke-v017.json) + 确定性校验 [tools/smoke-eval-check.mjs](../tools/smoke-eval-check.mjs)（0 模型请求）
- [x] **M1 · v0.17 Electron 新壳（绞杀式切换 — 已收口）**
  - [x] Electron 45.5.0 承载现有 `ui/` + `preload` 兼容桥（`window.kokWebview` shim）+ headless C# JSON-RPC 后台进程（`kok-agent.exe --bridge`）
  - [x] Agent 研究内核迁入 Electron 常驻 `utilityProcess`（`runtime/research/src/daemon.ts` -> `daemon.mjs`，环回 TCP + 随机令牌，免去按任务冷启动 Node）
  - [x] 补齐退出前会话落盘（`bridge.saveSession`）、视频无边框全屏切换、一键开发/测试脚本（`npm run dev:electron` / `npm run test:electron`）
  - [x] 资料库、阅读（EPUB/DOCX/PDF）、音视频播放（含 HTTP 206 分段流）、翻译与 Agent 报告/PPT 任务在 Electron 新壳通过 8 组桌面端回归；旧 WebView2 入口仍保持完整可用作为回退
- [ ] **M2 · v0.18 表格与数据**
  - [ ] TS 执行器读写 XLSX/CSV + HyperFormula 公式重算 + 可编辑 PPT 图表
  - [ ] 迁移 `AgentCalculator` 及文档/PPT 导出相关 C# 模块
  - [ ] 演示闭环：修改源表数值，报告与 PPT 引用数字联动更新
- [ ] **M3 · v0.19 图像与海报**
  - [ ] TS + `sharp` 执行器（裁剪/旋转/调色/文字层/指定尺寸导出/批处理）+ 可重开工程文件 + 可选生图 API 适配器
  - [ ] 预览 + 参数面板（由 Agent 驱动，不重写完整修图器）
  - [ ] 演示闭环：12 张照片批处理；产品图出 3 种尺寸海报并定点修改第二张标题位置
- [ ] **M4 · v0.20 视频 + 字幕 + 语音**
  - [ ] FFprobe 素材索引 → 时间线 JSON → 编译 FFmpeg 命令 → 代理预览 → 渲染
  - [ ] 语音识别接入 Agent 工具（生成/翻译/烧录或外挂字幕）
  - [ ] 迁移 `MediaSequence`、`Subtitles`、`Speech`、`VideoFrame` 为 TS
  - [ ] 演示闭环：素材剪辑 60 秒 1080p 短片配字幕；定点修改第 3 段字幕并重渲染
- [ ] **M5 · v0.21 浏览器与电脑操作**
  - [ ] Playwright 远程网页操作（按域名授权 + 每步截图留痕）
  - [ ] Windows UIA 桌面助手配合截图与视觉模型定位
  - [ ] 迁移 `AgentBrowser`、`AgentWeb`、`AgentVision`
- [ ] **M6 · v0.22 音乐与音频**
  - [ ] 音频剪辑、混音、响度标准化、基础 MIDI 与可选生乐适配器
  - [ ] 迁移 `MusicLibrary`
- [ ] **M7 · v0.23 组合与内核收口**
  - [ ] 跨领域依赖追踪（素材变更自动标记引用成品过期并支持一键重做）
  - [ ] 迁完剩余 `Agent*.cs`，删除 `AgentLegacyRuntime`、`LegacyBridge` 与旧 WebView2 入口
- [ ] **M8 · v1.0 正式版准备**
  - [ ] 旧版 SQLite、加密日志与 DPAPI 凭据迁移至 Electron `safeStorage`
  - [ ] 全领域 40 题单轮真实评测与原始结果报告
  - [ ] 安装包、自动更新、能力矩阵与帮助文档

## 常驻 5 题冒烟集（M0 锁定）

来源：`tests/fixtures/reliability-v0161.json`；配置见 [tests/fixtures/smoke-v017.json](../tests/fixtures/smoke-v017.json)，单轮请求预算上限 40 次：

| 用例 ID | 分组 | 验证核心 |
| --- | --- | --- |
| `research-conflict` | `research` | 全文覆盖、冲突修订采信与真实来源引用 |
| `document-length` | `document` | DOCX 实际创建、字数范围约束与当前版本回读 |
| `presentation-create` | `presentation` | 8 页可编辑 PPTX 创建与待确认事项保留 |
| `code-fix` | `coding` | 工作区代码修复、保留用户注释与真实测试执行 |
| `combined-switch-report` | `combined` | 中途将 PPT 切换为 DOCX 报告并停止旧交付 |
