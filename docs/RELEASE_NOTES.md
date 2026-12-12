# kok v0.17.0 Preview

kok 是 Windows 上的个人 Agent。选中一份可编辑文档，试试“核对活动安排，把周六签到改成周日，保留其他内容，改完再检查”。在工作区查看计划、工具记录、核对依据和成果。使用在线模型前请检查服务配置及允许发送的资料范围。

- **从一句话开始。** kok 在授权范围内选择工具，按执行回执更新进度。部分读取失败可自动换一种读法。每次实际修改前先审阅并逐项确认。重开任务后可继续处理待确认项，结果不明的写入不会自动重放。
- **保留个人习惯。** 输入“记住：先给结论再列出依据”。核对通过的任务可以保存为可编辑技能。下次按名称调用，或在开启记忆后让 kok 根据要求匹配。技能改进由你审阅后保存。
- **使用本地验证浏览器。** 可以检查本机网页、逐项确认页面操作并回读结果。此入口仅支持本地页面。
- **组合多个工具。** 搜索、表格计算、文档和演示可以共用一份任务计划。遇到读取问题时，kok 会在当前权限范围内寻找其他读法。浏览器选择框支持按可见文字指定选项，确认后显示页面回读结果。
- **可选安装。** 随 ZIP 提供当前用户安装脚本，可创建使用独立资料库的开始菜单快捷方式。便携版仍可直接解压运行。[安装与升级](help/getting-started/install.md)

- **接着做上期项目。** Agent 首页显示最近项目、当前来源和上次交付。客户周报可以用表格和会议纪要起草首期，下期换进 XLSX 或 CSV，先看 Word、PPT 数值和图表的变化，再生成新版。旧稿可以照常打开，本期改动可以整批撤销。
- **沿用手里的 Office 文件。** 在 Word 正文或 PowerPoint 幻灯片放入 `{{sheet:Sheet1!B4}}`，选定源表后生成联动副本。换表时可以修正工作表和引用范围。首版模板入口更新文本标记，Agent 生成的演示另可关联可编辑图表。
- **从网页或 Excel 取表。** 从配对的浏览器扩展保存网页表格，或预览桌面版 Excel 窗口中选好的单元格。确认后生成带来源的 XLSX，可用于本期交付。[网页取表](help/works/continue-editing.md#从网页取表) · [Excel 取表](help/works/continue-editing.md#从-excel-取表)
- **继续做图像和视频。** 多尺寸海报可保存工程并只改指定尺寸。视频可继续编辑时间线、翻译字幕并导出 SRT 或烧录字幕的 MP4。视频导出需要 FFmpeg / FFprobe，转录依赖配置好的语音服务或本地引擎。
- **从 Electron 启动。** 完整解压 ZIP 后运行顶层 `kok.exe`。需要 Windows 10 / 11 x64 和 .NET Framework 4.8，Electron 和 Node.js 随包提供。

从 ZIP 中的 `samples/weekly-report` 开始练习。在 **我的作品 → 新建客户周报** 选第一周表格和纪要，确认 Agent 的首期文件。第二周从 **交付下一期** 换表，样例的预算合计从 30 更新到 55。[周报入门](help/getting-started/first-agent-project.md) · [继续交付和沿用模板](help/works/continue-editing.md)

本版为公开预览版，附 SHA-256 校验文件与可选当前用户安装脚本，功能和体验仍在持续优化。真实用户的两期交付和更广的 Office/WPS 模板兼容性仍在验证清单上。[安装与升级](help/getting-started/install.md) · [后续计划](LONG_TERM_PLAN_0.17_TO_1.0.md)

## English

Describe a goal and review the plan, tool receipts, checks and saved files in one workspace. Approve changes individually. Reopen interrupted tasks to review pending actions. Uncertain writes are never replayed automatically. Save verified workflows as skills and review suggested improvements before saving. The verification browser supports local pages only. Check the provider and data scope before using a remote model.

- Resume recent projects from Agent Home. Replace the workbook in a weekly report project, review the changes across Word and PowerPoint, keep earlier editions and undo the delivery as a batch.
- Populate linked copies of existing DOCX and PPTX templates using markers like `{{sheet:Sheet1!B4}}`. Adjust worksheet names and ranges when the source changes. The template feature fills text markers. Agent-generated decks can also contain linked editable charts.
- Bring a table from the paired browser extension or a selected range in Microsoft Excel into the next edition. Review the selection before saving an XLSX with its source details.
- Reopen poster projects and revise a single size. Edit or translate video captions and export SRT or MP4 with burned-in captions. Video export uses optional FFmpeg and FFprobe. Transcription uses a configured service or local recognizer.
- Extract the whole Windows x64 ZIP, check its SHA-256, then run `kok.exe` (or place `kok-0.17.0-install.ps1` beside the ZIP for optional per-user Start menu installation). Electron and Node.js are included. The native helper requires .NET Framework 4.8. This is a public preview under active refinement; back up your existing library before upgrading and keep the original source paths. [Install and upgrade](help/getting-started/install.md)
