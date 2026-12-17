# kok v0.18.0 · Windows 桌面开发计划

2026-12-12 · 基线 `v0.17.0` / `a104131` · 计划草案，尚未发布

[路线图](../ROADMAP.md) · [桌面交互原型](design/kok-desktop-018.html) · [界面规范与验收](design/DESKTOP_0.18.0.md) · [历史里程碑](MILESTONES_0.17_TO_1.0.md)

**桌面优先，核心逻辑迁往 TypeScript。** 第 3 个工作日争取拿到可演示的纵向流程，第 5 个工作日完成首轮候选检查，第 10–15 个工作日争取达到本版迁移与发布标准。前三个时间点都是估算，遇到未通过的验收直接标注差距。

**本版要让用户敢把一件需要改好几份文件的事交给 kok。** 用户说一次目标，在一个任务里看懂影响、逐项决定、核对成品。下次打开，能从上次停住的地方继续。版本范围限定 Windows 10 / 11 x64 桌面。其他平台暂不排期。

[2026-12-17 单一运行时构建与验证记录](CANDIDATE_0.18.0_2026-12-17.md) · [12 月 16 日代码压缩记录](CANDIDATE_0.18.0_2026-12-16.md) · [联合修订内部验证与试用步骤](PAIRED_REVISION_2026-12-14.md)

2026-12-16 更新。联合修订等待确认时，直接发送新要求会替换全部待确认预览。两份同时待确认时，可以在其中一张卡片点「只调整这份」，保留另一份原有的待确认预览。先处理保留的预览，再生成替代预览。已保存文件保留原回执，过期预览不能执行。按 Alt+Enter 仍会把输入排到任务收尾时处理。

[联合修订回归](../tests/project-paired-revision.cjs) 使用临时资料库和本地模拟模型。设置环境变量 `KOK_TEST_PAIR_CASE` 为 `adjust` 可检查重启后补充要求、旧审批重放与独立撤销，设为 `parallel` 可检查两份预览同时待确认时只调整其中一份。未设置时保留普通恢复路径。另有 `skip`、`external`、`source` 三条分支分别检查主动跳过、外部改表和来源变化。

## 1. 用一个真实工作场景验收

> 湖畔放映会改到周日了，帮我看看哪些材料受影响。先别改文件。

1. 在授权项目内查找活动通知、排期表和海报。出现同名项目时先让用户选，找不到依据时说清缺什么。检查阶段零写入，列表说明每条结论来自哪一段、哪个单元格或哪次历史读取。
2. 用户接着说「改通知和排期表，海报先别动」。复用同一个任务 ID。通知展示原句和新句，排期表展示工作表、单元格、旧值和新值。海报标为保留，不产生写入。
3. 用户确认通知，暂停，关闭并重开 kok。已经保存的通知保留回执，排期表仍待处理。用户可以跳过，也可以临时要求「结束时间也往后推半小时」。新要求只让相关旧提案失效。
4. 如果用户在外部改过表格，阻止旧提案，重新读取并生成差异。结果不明的操作先核对磁盘和日志。任何重试都不能重复改写。
5. 收尾展示已更新、保持原样、待处理和失败的文件。每项可回到依据或打开成品。支持撤销的修改按实际能力显示入口。跳过必须交付的成果后，明确显示部分完成或等待用户变更要求。

**本版通过标准**是普通用户从首页独立完成上述流程，无需切到项目详情逐份发起新任务。演示数据用合成文件，真实验收另外使用从未进过回归集的材料。

## 2. 先后顺序与开发边界

| 优先级 | 本版交付 | 何时算完成 |
| --- | --- | --- |
| P0 | 减少 C# 业务实现 | 对照 a104131，生产 C# 的物理行数、源码字节数都净减至少 20%，双语言范围中 C# 行数占比力争降至 65% 以内。新业务实现全部用 TypeScript |
| P0 | 要求理解与逐份验收 | 字数、数量、格式、页数、排除项进入同一份有版本的要求。缺件、过期或回读失败时不能显示全部完成 |
| P0 | 一个任务处理多份文件 | 至少完成 DOCX 正文与 XLSX 单元格的跨编辑器修订，另保住已有 DOCX + PPTX 联动。支持只查、逐项审批、改口、跳过、恢复 |
| P0 | Windows 桌面体验 | 首页、影响列表、差异和交付回执具有统一层次。示例可在独立样例项目中跑完，原作品和资料库仍能直接进入 |
| P0 | 发布与升级回归 | 用隔离的旧资料库升级、恢复、重开旧项目并核对同一 ZIP，记录实际通过项与已知限制 |
| P1 | 增加同任务可编辑类型 | 优先 PPTX 文本，再按真实需求接入海报标题、视频字幕。逐类通过同一套审批和恢复测试后再开放 |
| P1 | 项目约定与个人技能更透明 | 提案旁可查习惯来源、覆盖关系和禁用入口。继续遵守用户明确保存的偏好 |

时间不足时依次推迟新增编辑类型、非必需动效和技能推荐。保留旧入口与既有能力。暂停新建周报专用流程、通用电脑控制、新 Agent 框架、全面重写 C#、云同步和独立编辑器扩建。版本号与发布开关只在独立发行工作中处理。

## 3. 短周期计划

按一名开发者集中投入估算。先做一个可运行的桌面版本，再扩大迁移范围。每天保留一个能启动的构建和一条能重放的任务。样例 UI 和真实运行结果分开标记。

| 检查点 | 主要工作 | 出口条件 |
| --- | --- | --- |
| D1 | 冻结 16 条语义样例，先修上限反向、多文件漏判、少交报告。记录 C# 基线并准备旧项目样本 | 源码和构建业务模块结论一致。原 78 项运行时回归仍通过 |
| D2–3 | 用现有 TypeScript 规则串起 DOCX + XLSX，先接首页、单项差异与回执。暂停新工具开发 | 一个任务从检查到两次独立决定。用合成文件实际读写，核对保留项和磁盘状态，录一段 90 秒演示 |
| D4–5 | 完成迁移第一批，加入中途改要求、跳过、重开与撤销。先验收核心路径 | 交付可内部试用的 Windows 构建与实测报告，列明本轮迁出量、未迁模块及失败。未达到完整版标准时不打正式标签 |
| D6–10 | 完成第二批迁移。对照同样的历史任务和 Office 文件，修复阻塞问题。同步完成深浅色、窄窗口、键盘和英文界面 | 稳定性和净减目标都达标可提前进入候选检查。其余工作按缺口排序 |
| D11–15 机动 | 按缺口迁移第三批，复验旧库升级、重开、交付物和同一份 ZIP。同步更新能力说明 | 发布记录逐项给出通过、失败、未测和证据。迁移或核心行为不达标时保留内部版，不以日期宣告通过 |

### 3.1 C# 迁移账本

在仓库根目录运行 `node tools/measure-migration.ts`。脚本读取 Git 已跟踪的源码和未被忽略的新增源码，按当前磁盘内容计数。物理行包括注释和空行，字节按 UTF-8、LF 计算。仅比较生产 C# 与运行时 TypeScript，不能据此推断整个仓库的语言分布。另报全部 C# 作为交叉核对。

| 指标 | v0.17.0 基线 | v0.18.0 目标 |
| --- | ---: | ---: |
| src 下的 C# | 161 文件，17,665 行 | ≤ 14,132 行，至少净减 3,533 行 |
| 生产 C# 字节 | 1,714,246 | ≤ 1,371,396，至少净减 342,850 字节 |
| runtime/research/src 与 runtime/executors 的 TS | 45 文件，4,380 行 | 新增业务规则和执行器使用 TS，按迁出职责验收 |
| 上述两组中 C# 行数占比 | 80.13% | 力争 ≤ 65%，作为辅助趋势 |
| 全仓 C#，含测试 | 216 文件，24,417 行 | 持续披露。原生集成测试保留，纯业务用例等价迁移后才退役旧断言 |

**每次只迁一个职责。** 保存旧版输入、输出和失败结果，在 TS 实现后用同一数据双跑，切换唯一调用入口，删除已经无调用的旧业务代码，再复测。双跑只对纯计算或隔离副本进行，真实文件不能双写。每次记录行数、字节、已移除入口和回归结果。禁止靠压缩格式、挪目录、隐藏语言、删除测试或填充 TS 达标。

| 批次 | 先读哪些文件 | 要迁出的逻辑 | 留在 Windows 层的部分与验证 |
| --- | --- | --- | --- |
| A · 要求与验收 | [AgentTaskIntent.cs](../src/AgentTaskIntent.cs)、[AgentAcceptance.cs](../src/AgentAcceptance.cs)、[AgentDelivery.cs](../src/AgentDelivery.cs)、[AgentLocalTasks.cs](../src/AgentLocalTasks.cs)、[AgentTaskModel.cs](../src/AgentTaskModel.cs) | 消除现行与兼容规则的重复，迁出本地意图、确定性回答、提示构造和交付判定。沿用业务模块与版本化要求 | 只向 TS 提供获授权的事实。兼容旧任务、只读请求、取消交付及无模型本地回答 |
| B · 来源与 Office | [AgentReading.cs](../src/AgentReading.cs)、`AgentSlideDesign.cs`（已删，迁至 [slide-design.ts](../runtime/research/src/business/slide-design.ts)）、[TextDocumentExport.cs](../src/TextDocumentExport.cs)、[SpreadsheetArtifactXml.cs](../src/SpreadsheetArtifactXml.cs)、[SpreadsheetLinks.cs](../src/SpreadsheetLinks.cs)、`SpreadsheetChartXml.cs`（已删，迁至 [spreadsheet-xml.ts](../runtime/research/src/business/spreadsheet-xml.ts)）、[ProjectSpreadsheetUpdates.cs](../src/ProjectSpreadsheetUpdates.cs) | 阅读覆盖、偏移计算、幻灯片布局、文档导出、表格关联计划和 XML 变换。复用当前执行器与构建链，每个文件只跨进程一次或按批次处理 | 保留受控的文件访问、原子替换与撤销。验证汉字偏移、截断、母版、公式、备注、可编辑图表、损坏输入及原件不变 |
| C · 仍有缺口时 | [AgentSessions.cs](../src/AgentSessions.cs)、[AgentTaskState.cs](../src/AgentTaskState.cs)、[AgentTaskHost.cs](../src/AgentTaskHost.cs)、[AgentVideoProjectTools.cs](../src/AgentVideoProjectTools.cs)、[AgentImageProjectTools.cs](../src/AgentImageProjectTools.cs)、[AgentHeadless.cs](../src/AgentHeadless.cs) | 只迁纯快照投影、回放计算、参数验证、任务的输入输出映射。每项先查调用方，避免给单次状态更新增加新进程 | 保留 DPAPI、原生入口、执行锁、事务与权限最终检查。验证旧会话、CLI、重启和重复确认 |

这些文件是候选池，不能把文件总长度当成可删除量。优先复用 [常驻内核](../runtime/research/src/daemon.ts) 与 [现有构建](../runtime/research/build.mjs)。对比同一组合任务的进程启动数、等待时间和回读结果。单项迁移造成明显退化就保留旧实现并报告差距，调整下一批顺序。后续向累计净减 40% 推进，优先把业务收归 TS，保留 Office COM、Windows OCR、UIA、原生沙箱与系统凭据处理。

#### 2026-12-13 迁移进展

相较上一轮开发包，生产 C# 又减少 1,038 行。相较 `a104131`，生产 C# 从 17,665 行降到 16,481 行，净减 1,184 行、87,515 字节。运行时 TypeScript 为 5,441 行，两个目录组中的 C# 行数占比从 80.13% 降至 75.18%。距离 20% 的净缩减目标仍需迁出至少 2,349 行和 255,335 字节。

- [演示排版](../runtime/research/src/business/slide-design.ts) 接管主题、字号适配和可编辑页面生成。创建、校验与批量修改各自一次传入整组页面，宿主继续处理文档包、图表链接和文件写入。旧版与新版共对比 110 组 XML 和错误结果。
- [本地查询](../runtime/research/src/business/local-library.ts) 负责识别检索条件和生成统计文案。宿主仅检索授权条目，保留本地日期和 64 位文件大小比较。89 组中英文查询的结构化结果一致。
- [精确阅读](../runtime/research/src/business/exact-reading.ts) 负责分页、未读区间和有效约束摘录。宿主继续校验权限、源文件摘要和读取时效。极小预算下先保留正文，再安排提示。见[业务回归](../runtime/research/test/desktop-business.test.mjs)。

桌面端的[本地规则](../runtime/research/src/business/desktop-rules.ts)通过已有的常驻内核执行。独立工具和未连接内核的环境加载同一份 TypeScript 逻辑，进程启动成本需单独评估。

#### 2026-12-14 迁移进展

相较上一轮联合修订验证基线（16,605 行 / 1,636,068 字节），生产 C# 净减 586 行、56,572 字节。相较 `a104131`，生产 C# 从 17,665 行降到 16,019 行，累计净减 1,646 行（9.32%）、134,750 字节（7.86%）；运行时 TypeScript 为 6,795 行，双语言范围中 C# 行数占比从 80.13% 降至 70.22%。距离双项 20% 目标仍需迁出至少 1,887 行和 208,100 字节。

- [文档导出](../runtime/research/src/business/document-export.ts) 接管 Markdown 到 DOCX OOXML 与 EPUB XHTML 的纯构建逻辑，[TextDocumentExport.cs](../src/TextDocumentExport.cs) 缩减为输入边界校验与 ZipArchive 打包薄层。
- [精确阅读](../runtime/research/src/business/exact-reading.ts) 接管演示文稿逐页覆盖、多域全文区间合并、连续前缀回读校验与阅读指导文案（`reading_coverage` / `reading_instructions`），并将 `ReviewSources` 合并为单次批量校验调用；[AgentReading.cs](../src/AgentReading.cs) 仅保留宿主侧原文提取、权限与摘要核验。
- [上下文预算](../runtime/research/src/business/task-model.ts) 接管调用结果的公平预算分配、早期精确阅读开篇摘录保留及代理对安全的中间省略（`shape_call_contents`），[AgentTaskModel.cs](../src/AgentTaskModel.cs) 保留宿主侧结果状态与时效检查。
- [旧版交付验收](../runtime/research/src/business/legacy-acceptance.ts) 接管 `businessVersion < 1` 任务的文档、演示、定点改稿、聊天字数与全文覆盖判定及提示构造（`legacy_delivery_problem`），直接复用 TypeScript `measureBody` 避免重复拉起子进程。

上述四项均通过 TypeScript 类型检查、97 项运行时测试、`npm run check`、1,217 项原生测试（`build.ps1 -Test`）及 Electron 联合修订回归（`project-paired-revision`）。

#### 2026-12-14 后续批次（达成 v0.18.0 双项 20% 净减目标）

对照 `a104131` 基线（161 文件 / 17,665 行 / 1,714,246 字节），生产 C# 已降至 **157 文件 / 14,125 行 / 1,280,993 字节**，累计净减 **3,540 行（20.04%）**、**433,253 字节（25.27%）**；运行时 TypeScript（`runtime/research/src` + `runtime/executors`）为 **81 文件 / 19,142 行 / 943,966 字节**，双语言范围中 C# 行数占比从 80.13% 降至 **42.46%**，`node tools/measure-migration.ts` 的 `target.met` 为 **`true`**（全仓 C# 含测试 212 文件 / 20,897 行）。已删除 4 个过时 C# 文件：`AgentSlideDesign.cs`、`BookNavigation.cs`、`ReadingAppearance.cs`、`SpreadsheetChartXml.cs`。

- **统一工具与动作 Schema 目录**：[schemas.ts](../runtime/research/src/business/schemas.ts) 统一承载所有动作与工具 Schema 及演示文稿参数校验，[ActionSchemas.cs](../src/ActionSchemas.cs) 负责薄层缓存与校验转发。
- **Node 独立执行器群**：新增零依赖 OOXML ZIP 执行器 [ooxml/executor.ts](../runtime/executors/ooxml/executor.ts)（`ooxml.cjs`，含 DOCX/PPTX/EPUB 打包与静态安全检查）、工作区与扩展发现执行器 [workspace/executor.ts](../runtime/executors/workspace/executor.ts)（`workspace.cjs`，接管文件读写、补丁计划/应用、工作区搜索、Git 状态/差异、插件与技能扫描）、远程 MCP OAuth 2.1 [oauth.ts](../runtime/executors/mcp/oauth.ts)（`mcp-oauth.cjs`）与 Streamable HTTP/SSE 客户端 [http-client.ts](../runtime/executors/mcp/http-client.ts)（`mcp-http.cjs`），并扩展 [image/executor.ts](../runtime/executors/image/executor.ts) 承担图片工程清单校验与标题摘要。
- **纯业务规则全量下沉 TS**：新增并接线 [xml-tree.ts](../runtime/research/src/business/xml-tree.ts)、[spreadsheet-xml.ts](../runtime/research/src/business/spreadsheet-xml.ts)、[spreadsheet-links.ts](../runtime/research/src/business/spreadsheet-links.ts)、[presentation-xml.ts](../runtime/research/src/business/presentation-xml.ts)、[translation-documents.ts](../runtime/research/src/business/translation-documents.ts)、[book-reader.ts](../runtime/research/src/business/book-reader.ts)、[headless.ts](../runtime/research/src/business/headless.ts)、[cognition.ts](../runtime/research/src/business/cognition.ts)、[extensions.ts](../runtime/research/src/business/extensions.ts)、[task-contracts.ts](../runtime/research/src/business/task-contracts.ts)、[task-state.ts](../runtime/research/src/business/task-state.ts)、[task-host.ts](../runtime/research/src/business/task-host.ts)、[study-and-schedules.ts](../runtime/research/src/business/study-and-schedules.ts)、[project-history.ts](../runtime/research/src/business/project-history.ts)、[library-rules.ts](../runtime/research/src/business/library-rules.ts)、[session-validation.ts](../runtime/research/src/business/session-validation.ts)、[agent-protocol.ts](../runtime/research/src/business/agent-protocol.ts)、[agent-trace.ts](../runtime/research/src/business/agent-trace.ts)、[memory-ranking.ts](../runtime/research/src/business/memory-ranking.ts)、[music-rules.ts](../runtime/research/src/business/music-rules.ts)、[version-history.ts](../runtime/research/src/business/version-history.ts)、[mcp-schema.ts](../runtime/research/src/business/mcp-schema.ts)，并在 [local-library.ts](../runtime/research/src/business/local-library.ts)、[task-model.ts](../runtime/research/src/business/task-model.ts)、[legacy-acceptance.ts](../runtime/research/src/business/legacy-acceptance.ts) 补齐本地任务 BigInt 过滤、模型消息构造与旧版代码验收。
- **保留的 Windows 原生薄壳边界**：AppContainer 沙箱（[OsSandbox.cs](../src/OsSandbox.cs)）、Win32 JobObject（[DownloadTools.cs](../src/DownloadTools.cs)）、Excel/PowerPoint COM 与 UIA（[ExcelDesktop.cs](../src/ExcelDesktop.cs)、[PresentationRenderer.cs](../src/PresentationRenderer.cs)）、WinRT OCR（[LocalOcr.cs](../src/LocalOcr.cs)）、PDFium P/Invoke（[PdfPage.cs](../src/PdfPage.cs)）、Windows DPAPI 密钥与密封存储、SQLite 原生宿主及 WinForms 系统文件对话框。
- **验证结果**：`npm --prefix runtime/research run check` 通过；`npm --prefix runtime/research test` 106/106 通过；`npm run check`（含 3,106 条国际化消息与 1,607 条文档链接）通过；`build.ps1 -Test` 1,217/1,217 原生测试全部通过（零新增编译警告）；Electron 集成套件 `project-paired-revision`、`spreadsheet-links`、`agent-presentations`、`image-agent`、`agent-evidence` 5/5 全部通过。

#### Windows 便携包

运行 `./package.ps1 -Candidate -Compact` 可在普通 ZIP 旁生成 7z 便携包和独立 SHA-256 校验文件。构建机需要支持 7zip 和 LZMA2 的 Windows bsdtar。打包脚本会重新解压 7z，将文件清单和每个文件的 SHA-256 与已审计的 ZIP 比较，完全一致才输出。两种包任选一种完整解压，启动 `kok/kok.exe`。系统无法解压 7z 时可选择 ZIP，现有安装脚本仍配合 ZIP 使用。压缩方式只影响下载体积，运行时和解压后的占用相同。

### 3.2 90 秒验收演示

- 0–15 秒，在空首页打开样例，查看范围并提出只读检查。
- 15–35 秒，展示项目匹配、两处直接命中和保留的海报。
- 35–60 秒，批准通知，暂停并重开任务，查看表格新旧值。
- 60–80 秒，确认表格，打开实际 DOCX、XLSX，确认未触碰海报。
- 80–90 秒，展示回读证据并演示撤销。另留一条外部修改导致旧提案失效的失败回归。

## 4. 工程实现与测试切入点

### 4.1 同一份要求贯穿工具选择、进度和验收

- [planning.ts](../runtime/research/src/business/planning.ts) 中长度规则先解析完整比较词，避免「超过」吞掉「不超过」。同时支持后置范围。把「报告和 PPT」与「报告改成 PPT」区分开，保护用户表达的保留、取消和排除意图。
- 复用 [requirement-schema.ts](../runtime/research/src/business/requirement-schema.ts)、[requirements.ts](../runtime/research/src/business/requirements.ts) 和现有 `update_task_spec` / `propose_task_spec`。对明确限定直接建立约束，复杂语义由模型补齐。存在冲突时展示变更，不能静默减少交付项。简单只读请求不强制多一轮模型调用。
- 建议在当前要求版本下逐项记录目标类型、目标 ID 或新建份数、来源范围、格式与长度、排除条件、状态和对应回执。模型不能自行扩大授权范围。工具集合由宿主能力、用户范围与当前任务要求取交集。
- [AgentBusinessDelivery.cs](../src/AgentBusinessDelivery.cs) 与 [AgentAcceptance.cs](../src/AgentAcceptance.cs) 在 v0.17.0 取最后一个有效成果。本轮开发版对多份文档按任务归属与不同文件 ID 收集各自最新的有效版本，在 [completion.ts](../runtime/research/src/business/completion.ts) 逐份核对。反复保存同一文件只算一份。删除、撤销、被外部修改、旧要求下的回执均需重新判定。
- [work-plan.ts](../runtime/research/src/business/work-plan.ts) 与 [delivery-guidance.ts](../runtime/research/src/business/delivery-guidance.ts) 共用上述结果。写入成功、结构回读通过、事实已证实、视觉已检查分别呈现。未执行的核对不能标成已完成。
- 给新要求结构加版本。旧任务按原规则回放，新创建的任务开启新验收。保留可选字段和迁移样例，用旧任务重启测试防止新约束追溯污染。

### 4.2 在一个任务中连接不同编辑器

- [AgentProjectTools.cs](../src/AgentProjectTools.cs) 继续只读查找项目。[ProjectArtifactHistory.cs](../src/ProjectArtifactHistory.cs) 根据先前读取推导关联，配合 [影响图](../ui/modules/project-impact-graph.mjs) 提示可能受影响的文件。曾经读过一份资料只说明可能相关。直接绑定或原文命中才显示明确位置，无法核对时显示「待核对」。
- 逐项保留目标文件 ID、基准版本、允许的操作、提案 ID 和要求版本。只有明确选中并在授权范围内的目标能提出修改。避免在不同编辑器间切换时丢掉整份任务的工具或放开无关权限。
- [task-control.ts](../runtime/research/src/task-control.ts) 与 [AgentTaskEngine.cs](../src/AgentTaskEngine.cs) 继续统一审批。执行前校验目标版本及提案新鲜度，已批准的动作不能因重启再次执行。跳过一个独立目标后允许处理其他目标。如果下游依赖被跳过的改动，重新计算或明确暂停。
- 将提案渲染、任务进度和成果预览逐步从 [agent-runtime.mjs](../ui/modules/agent-runtime.mjs) 拆出，延续 ES 模块与 TypeScript 业务边界。先测任务实际耗时，再决定是否优化短进程业务调用。
- 现有 [项目修订](../tests/project-revisions.cjs) 证明多种编辑器可以分别完成任务。本版新增断言要求跨文件时任务 ID 保持一致，并把 [表格联动](../tests/spreadsheet-links.cjs) 的人工正文、备注、图表和撤销保护带入回归。

### 4.3 先锁定的 16 条规则样例

2026-12-13 开发记录。下表 16 条在本地 TypeScript 源码和构建后的业务模块中均符合预期。[业务回归](../runtime/research/test/business.test.mjs) 同时覆盖同一文件重复提交、个别文档未回读和进度计算。旧任务的顺序引用、长度、格式与单条消息诊断已移入 [legacy-intent.ts](../runtime/research/src/business/legacy-intent.ts)。这批结果只覆盖本地规则，真实模型和跨编辑器流程仍待验收。

2026-12-12 用本地 v0.17.0 源码与同版 ZIP 中业务模块核对。以下是专门选取的边界样例，共 9 条偏离预期。结果只覆盖初始规划与模拟文件属性下的交付检查，不能外推真实模型成功率。「左右」暂与「约」同义，先按 450、500、550 三个点验收。

| 编号 | 请求或变化 | v0.17.0 观察 | 目标 |
| --- | --- | --- | --- |
| 01–03 | 请生成一份 DOCX 报告，分别要求「不超过500字」「最多500字」「500字以内」 | 依次按下限、上限、恰好 500 处理 | 三者均允许 450 与 500，拒绝 550 |
| 04–06 | 同上，分别要求「至少500字」「约500字」「500字左右」 | 后一种被当作恰好 500 | 至少 500 拒绝 450。其余两种均接受三个点 |
| 07–11 | 写一份报告和8页PPT ／ 写一份报告以及8页PPT ／ 写一份报告、8页PPT ／ 写一份报告，另做8页PPT ／ 写一份报告并制作8页PPT | 第 1、3、4 种漏掉报告 | 每种都要求报告和 8 页 PPT，并且有对应的创建工具 |
| 12–14 | 分别要求生成一、两、三份报告，只提交一份合格文档的属性 | 三种都通过交付函数 | 只有第一种通过。额外测试相同 ID 重复保存及足量不同 ID |
| 15–16 | 把这份报告改成8页PPT，保留原稿 ／ 把这份报告制作成8页PPT，保留原稿 | 前者丢失页数且要求修改原稿 | 均只要求创建 8 页演示，原稿内容不变 |

另留至少 12 条独立改写，覆盖否定、代词、歧义、只读、改口与中英混排。冻结后再跑，不把留出题作为逐条补规则的训练清单。

## 5. 发布检查清单

- [ ] 对比新旧规则并保存失败样例。先运行 `npm --prefix runtime/research run check`、`npm --prefix runtime/research test` 和 `npm run check`。检查打包业务模块与源码输出一致。
- [ ] 用独立资料库依次验收只读、两份都改、跳过其中一份、先改口再确认、审批时外部变更、保存后中断、重开旧项目、保留人工内容与撤销。写入前后检查实际文件，不能只断言 UI 文案。
- [ ] 在 [打包测试入口](../tools/test-package.ps1) 纳入新任务流程和个人技能回归。旧项目用已有旧版助手准备独立样例，记录助手版本。具备媒体依赖时再单列视频回归，缺少依赖标为未测。
- [ ] 真实模型保持 [5 题单轮冒烟](../tests/fixtures/smoke-v017.json) 和约 40 次请求预算。新场景先用模拟模型与真实文件验收，另记真实模型首轮、重试次数、总请求和失败，不把重跑算首轮。完整 40 题评测留在 v1.0 前。
- [ ] 核对 Windows 旧库升级、退出后再打开、键盘导航、两种语言和浅深主题。每个候选 ZIP 单独记录校验值、用例、成品、错误与未测项。对照 [桌面验收](design/DESKTOP_0.18.0.md) 留下截图。
- [ ] 零容忍项包括只查时写入、未确认写入、重复执行、覆盖外部修改、丢失人工内容、缺件仍宣告全部完成。出现任一项先暂停候选发布。普通体验问题按影响排入待办。
- [ ] 更新发行说明和功能边界，把预览、部分支持和已验证能力分开。独立试用与开发并行记录，不等待完整两期才交付内部版。试用目标为 5 人中至少 4 人独立完成首次修改，至少 3 人在下次真实变化时主动回来并采用新版。人数只是探索性目标，未观察到的结果填「未测」。

## 6. 后续方向

- **v0.18.x** 优先修复高频失败、误判影响、恢复和排版问题，比较人工复核时间与修改前的差异。
- **v0.19 候选方向** 根据重复使用次数决定下一个跨文件组合，优先放大用户已经反复采用的工作方式。验证个人技能在另一个项目能否正确应用、解释与关闭。
- **v1.0 前** 完成跨版本升级与恢复演练、全领域真实评测、安装更新与能力清单。旧里程碑表中的版本号保留为历史估算，近期执行以本计划与实际验收为准。
