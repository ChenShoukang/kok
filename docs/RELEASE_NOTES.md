# kok v0.17.0 本地候选

kok 是一个用本地资料持续交付的 Windows 个人 Agent。这一版从一份客户周报开始，保留源表、项目约定和上期成果，换表后可以核对差异并交付下一版。

- **接着做上期项目。** Agent 首页显示最近项目、当前来源和上次交付。客户周报可以用表格和会议纪要起草首期，下期换进 XLSX 或 CSV，先看 Word、PPT 数值和图表的变化，再生成新版。旧稿可以照常打开，本期改动可以整批撤销。
- **沿用手里的 Office 文件。** 在 Word 正文或 PowerPoint 幻灯片放入 `{{sheet:Sheet1!B4}}`，选定源表后生成联动副本。换表时可以修正工作表和引用范围。首版模板入口更新文本标记，Agent 生成的演示另可关联可编辑图表。
- **从网页或 Excel 取表。** 从配对的浏览器扩展保存网页表格，或预览桌面版 Excel 窗口中选好的单元格。确认后生成带来源的 XLSX，可用于本期交付。[网页取表](help/works/continue-editing.md#从网页取表) · [Excel 取表](help/works/continue-editing.md#从-excel-取表)
- **继续做图像和视频。** 多尺寸海报可保存工程并只改指定尺寸。视频可继续编辑时间线、翻译字幕并导出 SRT 或烧录字幕的 MP4。视频导出需要 FFmpeg / FFprobe，转录依赖配置好的语音服务或本地引擎。
- **从 Electron 启动。** 完整解压 ZIP 后运行顶层 `kok.exe`。需要 Windows 10 / 11 x64 和 .NET Framework 4.8，Electron 和 Node.js 随包提供。

从 ZIP 中的 `samples/weekly-report` 开始练习。在 **我的作品 → 新建客户周报** 选第一周表格和纪要，确认 Agent 的首期文件。第二周从 **交付下一期** 换表，样例的预算合计从 30 更新到 55。[周报入门](help/getting-started/first-agent-project.md) · [继续交付和沿用模板](help/works/continue-editing.md)

本地候选包附 SHA-256 校验。路线图各部分完成后一起公开发布。真实用户的两期交付和更广的 Office/WPS 模板兼容性仍在验证清单上。[安装与升级](help/getting-started/install.md) · [后续计划](LONG_TERM_PLAN_0.17_TO_1.0.md)

## English

- Resume recent projects from Agent Home. Replace the workbook in a weekly report project, review the changes across Word and PowerPoint, keep earlier editions and undo the delivery as a batch.
- Populate linked copies of existing DOCX and PPTX templates using markers like `{{sheet:Sheet1!B4}}`. Adjust worksheet names and ranges when the source changes. The template feature fills text markers. Agent-generated decks can also contain linked editable charts.
- Bring a table from the paired browser extension or a selected range in Microsoft Excel into the next edition. Review the selection before saving an XLSX with its source details.
- Reopen poster projects and revise a single size. Edit or translate video captions and export SRT or MP4 with burned-in captions. Video export uses optional FFmpeg and FFprobe. Transcription uses a configured service or local recognizer.
- Extract the whole Windows x64 ZIP, check its SHA-256, then run `kok.exe`. Electron and Node.js are included. The native helper requires .NET Framework 4.8. Back up your existing library before upgrading and keep the original source paths. [Install and upgrade](help/getting-started/install.md)
