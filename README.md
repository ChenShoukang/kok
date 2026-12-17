<p align="center">
  <img src="docs/assets/logo.png" alt="kok" width="72" height="72">
</p>

# kok · Windows 个人 AI 工作台

用一句话交代任务，查看 Agent 读取了哪些资料，再逐项决定是否保存修改。任务记录、项目、个人档案和作品全部保存在本机。

[下载 v0.18.0 公开预览版](https://github.com/ChenShoukang/kok/releases/tag/v0.18.0) · [帮助中心](docs/help/index.md) · [English](README.en.md) · [发布说明](docs/RELEASE_NOTES.md) · [开发文档](docs/DEVELOPMENT.md)

![kok v0.18.0 Agent 工作台](docs/screenshots/v018-agent-zh.png)

## 核心能力（v0.18.0）

| 入口 | 可以做什么 |
| --- | --- |
| **Agent 工作台** | 选定资料范围并配置「个人档案」，提出目标，查看真实读取依据、工具调用与修改差异预览，逐项确认后再写入并自动回读核对 |
| **我的作品** | 管理创作项目，在同一任务中联合修订 DOCX 与 XLSX，持续编辑文档、演示文稿（PPTX）、电子表格、海报与字幕工程，追踪来源变更影响 |
| **本地资料库** | 收录并全文检索视频、照片、音乐、文档（PDF / DOCX / MD / TXT）与电子书（EPUB），记录笔记与摘录，保留阅读与播放进度 |

### v0.18.0 重点更新

- **常驻「个人档案」**：在 Agent 顶栏一键打开，内置「简明执行 / 严谨审校 / 汇报演示 / 技术开发」4 套场景预设与快捷风格规则，可自由编辑协作风格、个人画像与默认交付约定；通过 Windows DPAPI 加密保存在本机，跨会话生效，随时可暂停或清空。
- **DOCX + XLSX 联合修订**：项目内两份关联成果在同一任务中协同更新，各自展示前后差异预览，支持局部「只调整这份」纠偏、中断后重启续做以及独立撤销。
- **单运行时轻量化与零拷贝沙箱**：统一为单一 Electron 运行时与常驻 TypeScript 业务内核（共享懒加载分词器，移除冗余原生依赖），代码执行使用 Windows AppContainer 就地零拷贝沙箱（0 字节临时运行库复制，默认阻断网络连接）。

## 界面一览（v0.18.0 实机截图）

### 个人档案（协作风格、个人画像与交付约定）

![kok v0.18.0 个人档案面板](docs/screenshots/v018-profile-zh.png)

### 我的作品（项目交付、草稿续写与多媒体工具）

![kok v0.18.0 我的作品](docs/screenshots/works-zh.png)

### 本地资料库（五类本地文件统一检索与管理）

![kok v0.18.0 本地资料库](docs/screenshots/v018-library-zh.png)

## 3 分钟上手：先用一份周报试试

1. 下载 `kok-0.18.0-win-x64.zip` 和对应的 `.sha256` 文件，核对后完整解压，运行 `kok/kok.exe`（需要 Windows 10 / 11 x64 与 .NET Framework 4.8）。也可使用同版[当前用户安装脚本](docs/help/getting-started/install.md)。
2. 如需使用 Agent，选择**智能模式**并在「设置 → 功能 → AI 服务」配置[兼容的模型服务](docs/AI_PROVIDERS.md)；若只需离线管理与阅读资料，可随时切换为**纯净模式**。
3. 在「我的作品 → 新建客户周报」选择 `samples/weekly-report` 下的第一周表格和会议纪要，查看生成的报告并核对数字。
4. 回到项目点击「交付下一期」，换入第二周表格，先查看预算合计从 `30` 变为 `55` 对哪些内容产生影响，再逐项决定是否采用更新。[完整示例](docs/help/getting-started/first-agent-project.md)

## 使用边界

- **本地存储与模型传输**：资料库、任务日志与个人档案默认保存在本机；启用远程模型时，当前所选资料、启用的个人档案与任务上下文会发送到你配置的服务商，使用前请确认范围与数据政策。
- **核对责任**：来源关联反映以往读取记录，请自行核对实际原文、单元格与差异预览；保存和回读成功不代表事实内容必然正确。
- **原件保护**：收录文件不会移动原件，资料库索引备份不包含全部原始文件；仅部分操作支持撤销，重要原件请另行备份。
- **格式与组件**：DOCX 基础正文编辑可能改变复杂排版；音视频播放取决于系统编码支持，导出与本地语音识别可能需要可选组件。[支持格式清单](docs/FORMATS.md)

---

[帮助中心](docs/help/index.md) · [使用指南](docs/GUIDE.md) · [文档目录](docs/README.md) · [路线图](ROADMAP.md) · [版本记录](CHANGELOG.md) · [开发计划](docs/PLAN_0.18.0.md) · [MIT 许可](LICENSE) · [第三方许可](THIRD_PARTY_NOTICES.md)
