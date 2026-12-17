# kok 里程碑跟踪清单：M0 → M8（v0.17 → v1.0）

> 对应总路线：[ROADMAP.md](../ROADMAP.md) · [ROADMAP.en.md](../ROADMAP.en.md) · [长期技术与产品规划](LONG_TERM_PLAN_0.17_TO_1.0.md)  
> 冻结基线：`v0.16.3-baseline`（`ea2e0a5`） · v0.17.0 为公开预览版（`a104131`） · 真实模型请求总账基线：`660`

下一阶段按 [v0.18.0 桌面计划](PLAN_0.18.0.md) 推进。以同一任务跨文件修订、按成果验收与生产 C# 净减为本期重点。下列清单保留此前的各项验证记录。

## 已锁定架构决策

| 决策项 | 结论 |
| --- | --- |
| 桌面壳 | 锁定 **Electron**（M1 仅用 1–2 天跑通最小原型验证，不再单独做 Tauri 评估） |
| 领域顺序 | **表格（M2） → 图像（M3） → 视频（M4）**。先验证同一客户周报的第二次交付，再根据试用中的手工步骤扩展浏览器或桌面能力（M5） |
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
  - [x] 资料库、阅读（EPUB/DOCX/PDF）、音视频播放（含 HTTP 206 分段流）、翻译与 Agent 报告/PPT 任务在 Electron 新壳通过 8 组桌面端回归。当时的 WebView2 回退入口已在 M7 退役。
- [x] **M2 · v0.17.0 表格与数据**
  - [x] TS 执行器读写 XLSX/CSV，使用 IronCalc 重算，本地查看器支持切换工作表和按值或公式筛选
  - [x] 表格 Agent 工具接入逐次审批、文件版本与撤销，迁移 `AgentCalculator`
  - [x] 从表格选区生成原生 PPTX 柱状图、折线图和饼图，DOCX / PPTX 导出保留表格绑定
  - [x] 预算样表重算后，预览并刷新 DOCX、PPTX 文字和图表数据，支持整批撤销。已验证 Word 和 PowerPoint 保存后的副本仍能刷新
  - [x] DeepSeek 固定 5 题冒烟全部通过，共 23 次请求
  - [x] 修正 DOCX 编号列表的章节判定后，DeepSeek 预算样表复测通过。报告与 PPT 随 B4 从 30 更新到 55，撤销逐字节恢复。真实模型验收累计 37 次请求
- [x] **M3 · v0.19 图像与海报**
  - [x] TypeScript + `sharp` 本地执行器支持裁剪、旋转、调色、文字层、批量导出和可重开的图片工程
  - [x] Electron 图片预览与参数面板通过两条演示。12 张照片批量导出，三尺寸海报重开后可单独移动并重新导出第二张的标题
  - [x] Agent 可读取已保存的图片工程并定点修改所选尺寸的标题。支持修改前后预览、逐项审批、回读及撤销
  - [x] DeepSeek 固定 5 题冒烟全部通过，本轮共 24 次请求。图片定点编辑另用本地模拟模型验证
  - [ ] 可选生图 API 适配器（延后）
- [x] **M4 · 视频 + 字幕 + 语音**（于 2026-12-03 在 v0.17.0 开发版完成）
  - [x] FFprobe 探测素材，时间线和字幕保存为可重开的 JSON 草稿，FFmpeg 渲染低分辨率预览和 MP4
  - [x] 在 Electron 用两段素材剪出 60 秒 1080p 短片，导入跨片段 SRT。重开工程后修改第 3 条字幕，核对预览画面与重新导出的 MP4
  - [x] 视频工程按裁切、排序、倍速和静音拼接音轨，复用本地 Whisper 与语音 API。结果可预览、选用、校对和重开，可导出 SRT 或烧录进 MP4
  - [x] Agent 可读取已保存视频工程的指定字幕条目。审批卡显示编号、时间码和前后文字，确认后回读，并可撤销
  - [x] 预览和 MP4 导出按片段复用渲染缓存。60 秒双片段样片修改第 3 条字幕后，导出复用第 1 段并重编码第 2 段
  - [x] Agent 为剪辑后的音轨生成字幕。识别与写入分开确认，可以核对整轨时间码、替换已有字幕、从空轨开始和撤销。真实 Whisper 样片可在编辑器导出 SRT 和 1080p MP4
  - [x] Agent 先显示目标语言和服务地址，经确认后发送字幕文字。第二次确认时可逐条核对原文、译文和原时间码，保存后可撤销回原轨
  - [x] 在成果卡直接打开外挂 SRT 和烧录 MP4。60 秒双片段样片保留了跨片段时码和第 3 条字幕的 40–49 秒区间，实际 MP4 为 1920 × 1080、60.021 秒。桌面验收使用本地模拟翻译服务与真实文件渲染。[桌面回归](../tests/video-projects.cjs) · [操作说明](help/works/edit-media.md)
  - [x] 视频编辑器改为 ES Module，由工程编辑器与 Agent 按需打开。[视频工程模块](../ui/modules/video-project.mjs)
  - [x] TypeScript 接管时间线校验、逐片段 FFmpeg 渲染和缓存、字幕解析、剪辑音轨的 Whisper 分段识别与视频取帧。Windows 端负责解析资料库路径、调用受审批的语音 API、管理进程和原子保存。[视频执行器](../runtime/executors/video/)
    - 按 `src/` 下生产 `.cs` 文件的物理行数统计，迁移前的 `0584927` 为 17,994 行，视频迁移提交 `01d9201` 为 17,655 行，净减 339 行。计入同轮的作品关联快照修复后为 17,679 行，比基线少 315 行。
    - 同一双片段工程和语音样片的四份 MP4、两份 SRT 经 SHA-256 核对均与基线一致。旧工程可直接重开，旧版片段缓存会在首次预览或导出时重建。[桌面回归](../tests/video-projects.cjs)
    - 字幕翻译与直接交付提交 `a08d007` 的生产 C# 为 17,805 行，比上一轮增加 126 行，比迁移前少 189 行。Windows 宿主负责审批、凭据调用和成果入库。译轨校验、SRT 生成、MP4 渲染和成品回读由 TypeScript 执行。
  - [x] 1,394 项原生检查、77 项 TypeScript 测试、10 组 Electron 桌面回归通过。样片还验证了撤销导出后收起成果入口且保留磁盘文件
  - [x] 2026-12-03 使用 DeepSeek 跑完固定 5 题，单轮 5/5 通过。研究、文档、演示、代码和中途改交付物分别使用 3、5、8、7、4 次请求，合计 27/40 次。v0.17.0 评测账本由 61 增至 88
- [ ] **把客户周报做成可连续交付的项目**（本地候选已走通，真实用户试用待完成）
  - [x] 空资料库可从「我的作品 → 新建客户周报」选择表格和纪要，经确认保存项目后填好首期起草请求。两份成果经各自确认后自动登记到项目。隔离 Electron 使用本地模拟模型验收过首期至次期。[首期操作说明](help/getting-started/first-agent-project.md#做一期可接着更新的客户周报)
  - [x] 从「我的作品」重开客户项目，看到上期成品、来源表格和待更新的位置。确认后换入另存的新一期表格，缺失工作表或范围时提示对应引用位置
  - [x] 用本周表格更新 DOCX 与 PPTX，保留 Word 中手改的结论和 PowerPoint 中手改的演讲备注。2026-12-06 使用两份由本机 Office 实际保存的文件验收，金额由 30 更新到 55，旧文件逐字节一致。再次启动后能打开两期四份文件并整批撤销。[桌面回归](../tests/spreadsheet-links.cjs) · [操作说明](help/works/continue-editing.md#用新表格交付下一期)
  - [x] 准备双周表格样例、会议纪要和五人观察表。[试用记录模板](LONG_TERM_PLAN_0.17_TO_1.0.md#两期试用记录)
  - [x] Agent 空白任务页显示最近项目、当前来源和交付记录。已有明确关联时直接进入换表。桌面回归核对生成第二期及撤销后的首页状态。[Agent 首页](AGENT_HOME_UI.md)
  - [x] 已联动的周报项目支持从 Agent 一句话续做。kok 识别本期表格、预览 Word 与 PPT 差异，并在一次确认后交付两份文件。同一项目连续验收 30 → 55 → 82，保留手写结论和演讲备注，旧文件逐字节一致。[操作说明](help/works/continue-editing.md#用新表格交付下一期) · [双期桌面验收](../tests/agent-weekly-report.cjs)
  - [x] 导入已有 DOCX/PPTX，通过文本标记绑定单元格并保存联动副本。工作表或范围迁移后可修复引用并预览。PowerPoint 将中文表名拆成多段文字时也可取值。2026-12-09 用本机 Office 实际保存的合成模板完成 30 → 73、原稿逐字节一致与批量撤销，并用 Word 和 PowerPoint 打开新版核对取值。[操作说明](help/works/continue-editing.md#沿用已有-word-或-powerpoint)
  - [ ] 用真实用户的 Office 和 WPS 文件扩大模板兼容性覆盖，完善已有图表的指定位置绑定。[模板验收](LONG_TERM_PLAN_0.17_TO_1.0.md#近期执行顺序)
  - [ ] 观察同一批 5 位项目负责人连续两个真实交付周期的使用，记录首期交付、次期自主重开交付及核对改错的人工时间。[试用口径](LONG_TERM_PLAN_0.17_TO_1.0.md#近期执行顺序)
  - [ ] 核对最近项目、数据差异、历史交付和撤销能否被用户自主找到。桌面验收已检查浅色、深色、Electron 125% 缩放和键盘确认。用户能否自行完成该流程将在试用中观察。[设计验收](LONG_TERM_PLAN_0.17_TO_1.0.md#个人-agent-与设计)
- [ ] **M5 · 按试用需求接入浏览器与电脑操作**
  - [x] 迁移本地验证浏览器到 Electron，并移除 `AgentBrowser.cs` 和 WebView2 验证浏览器入口。桌面回归核对同源任务间的 Cookie、存储和会话隔离，逐项确认，填写、选择、点击后的实际回读，以及过期控件、跨来源请求和会话关闭。[桌面回归](../tests/agent-browser.cjs)
  - [x] 已配对的扩展可预览并导入当前页面指定的 HTML 表格，在本地生成保留网址和取数时间的 XLSX。隔离 Chromium 验证选表与确认保存，Electron 以网页预算表验证换源、生成 DOCX/PPTX 及整批撤销。[操作说明](help/works/continue-editing.md#从网页取表) · [桌面回归](../tests/spreadsheet-links.cjs)
  - [ ] 在周报试用中验证真实站点的取数，用反复发生的需求决定是否增加按站点授权的自动化步骤
  - [x] Windows UIA 识别桌面版 Excel 的工作簿窗口，选区经预览确认后保存为 XLSX，保留工作表名称和单元格地址。在本机真实 Excel 的两个合成工作簿中验证了窗口隔离、隐藏行拒绝、内容变化后重新确认。选区的未保存金额 94 用于生成 DOCX/PPTX，两份成果可整批撤销，源工作簿的磁盘文件逐字节一致。[操作说明](help/works/continue-editing.md#从-excel-取表) · [测试步骤](TESTING.md#v0170-本地候选)
  - [ ] 在真实周报试用中观察桌面取表需求和当前 Excel 入口的使用情况
  - [x] 将网页字符解码、正文提取和 SearXNG 结果整理迁入 TypeScript。发行包移除 SmartReader、AngleSharp 和旧编码程序集。[桌面回归](../tests/agent-web.cjs) · [原生验收](../tests/AgentWebTests.cs)
  - [x] 网页请求、重定向校验、解压和正文提取在同一 TypeScript 执行器完成。搜索确认卡显示服务来源和关键词，修改服务地址后需新建任务。桌面回归核对逐项确认和最终网页来源，原生回归核对搜索重定向和解压后大小上限。[桌面回归](../tests/agent-web.cjs) · [原生验收](../tests/AgentWebTests.cs)
  - [x] Agent 可从网页读取结果将已提取正文与最终来源网址保存到收件箱，并在新对话中作为普通资料引用。[操作说明](help/agent/results-history.md#保存网页资料) · [桌面回归](../tests/agent-web.cjs)
  - [x] 联网搜索的结果可查看标题、网址和摘要。选择一条可带入当前草稿，发送后按所选网址确认读取。[桌面回归](../tests/agent-web.cjs)
  - [x] 图片、PDF 页面和视频帧使用同一个 TypeScript JPEG 执行器。Electron Agent 将选定来源的当前画面附到模型请求，标出 PDF 页码或视频时间。桌面回归核对 WebP、PDF 第 2 页、源文件修改后重读和关闭视觉后的本机 OCR，并检查保存的研究检查点。[桌面回归](../tests/agent-vision.cjs) · [原生回归](../tests/AgentVisionTests.cs)
- [ ] **M7 · v0.23 组合与内核收口**
  - [x] 将旧会话的分支恢复、摘要、分叉和历史成果整理迁入 TypeScript，继续沿用加密会话格式。按 `src/` 下 `.cs` 文件的物理行数计算，生产 C# 由 18,573 行降至 18,465 行，净减 108 行。[会话回归](../tests/AgentSessionTests.cs) · [桌面重开与续接](../tests/agent-coding.cjs)
  - [x] 项目详情按标题列出历史会话，点开即回到已保存的对话和当前分支。最近会话的草稿随原会话恢复。[操作说明](help/works/continue-editing.md#在同一个项目里接着做) · [桌面回归](../tests/agent-project-sources.cjs)
  - [ ] 跨领域依赖追踪（素材变更自动标记引用成品过期并支持一键重做）
    - [x] 项目可以核对 Agent 生成或修改成果前已读取的本地资料和当前版本，并从成果带入相关资料继续修改。[操作说明](help/works/continue-editing.md#项目搜索与交付记录) · [桌面回归](../tests/agent-project-sources.cjs)
    - [x] 项目详情汇总资料变更影响到的已追溯成果，可从列表带资料准备修订并逐项确认写入。[桌面回归](../tests/agent-project-sources.cjs)
    - [x] 从项目内成果的来源记录追踪间接影响，显示经过的上游成果。修订上游后，仍可逐份确认修改引用其旧版的成果。[桌面回归](../tests/agent-project-sources.cjs)
  - [x] 保存、查看、编辑及清除个人交付偏好，项目详情标出继承来源。桌面回归核对另一个项目继承该偏好、项目约定覆盖与清除后的状态。[桌面回归](../tests/agent-personal.cjs) · [个人档案回归](../tests/agent-profile.cjs)
  - [x] 项目详情统一展示受影响的文档、表格、海报和视频工程。一个旧项目验证文字、单元格、标题和字幕的前后差异，拒绝批量审批，逐项确认后打开新版。[桌面回归](../tests/project-revisions.cjs)
  - [x] 新对话可调用项目搜索和影响查询。用本地模拟模型从一份成果名找到旧项目，核对四项影响和检查前后的文件内容。[桌面回归](../tests/project-revisions.cjs)
  - [x] 一句话执行多步任务。2026-12-12 用 DeepSeek Flash 验收一个隔离采购任务，共 8 次模型请求。模型读取清单、计算出 1961 元、形成四步计划，分别提出两份样稿的修改。测试程序仅对这两份临时样稿逐项确认。核对批准前后的内容、回读和计划依据均通过。[真实模型任务](../tests/agent-live-autonomy.cjs)
  - [ ] 验证不同措辞下的工具选择。在同一任务中按需调用多个不同的编辑器，支持中途改要求、跳过、逐项确认、回读和继续。[体验验收](LONG_TERM_PLAN_0.17_TO_1.0.md#下一步验收)
  - [x] 退役旧 C# 模型循环和 WebView2 桌面入口。新任务统一由 Deep Agents 和 LangGraph 执行。用上一版 C# Agent 创建的一个项目验收，Electron 重开原会话、在同一项目续做并逐项确认两处修改。[桌面回归](../tests/agent-legacy-project.cjs)
  - [x] 将任务状态转换、恢复判断和逐项审批编排迁到 TypeScript。用一个旧项目验收暂停、重启、继续原任务，以及审批后完成剩余修改。[桌面回归](../tests/agent-legacy-project.cjs)
- [ ] **M8 · v1.0 正式版准备**
  - [ ] 旧版 SQLite、加密日志与 DPAPI 凭据迁移至 Electron `safeStorage`
  - [ ] 全领域 40 题单轮真实评测与原始结果报告
  - [x] 生成可启动的本地 Electron ZIP 和 SHA-256。从解压后的包验证模式、首页、周报和模板、图像、视频字幕及项目偏好。[整包验收](TESTING.md#v0170-本地候选)
  - [ ] 最终安装与升级验证、自动更新、能力矩阵与帮助文档
  - [ ] 在干净 Windows 环境检查核心页面与交付样例，验收可读性、键盘焦点、缩放和实际 Office 排版

## 常驻 5 题冒烟集（M0 锁定）

来源：`tests/fixtures/reliability-v0161.json`；配置见 [tests/fixtures/smoke-v017.json](../tests/fixtures/smoke-v017.json)，单轮请求预算上限 40 次：

| 用例 ID | 分组 | 验证核心 |
| --- | --- | --- |
| `research-conflict` | `research` | 全文覆盖、冲突修订采信与真实来源引用 |
| `document-length` | `document` | DOCX 实际创建、字数范围约束与当前版本回读 |
| `presentation-create` | `presentation` | 8 页可编辑 PPTX 创建与待确认事项保留 |
| `code-fix` | `coding` | 工作区代码修复、保留用户注释与真实测试执行 |
| `combined-switch-report` | `combined` | 中途将 PPT 切换为 DOCX 报告并停止旧交付 |
