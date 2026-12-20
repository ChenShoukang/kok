# 发布验证

中文 · [English](TESTING.en.md) · [文档目录](README.md)

本页记录当前本地候选的验收方式，以及各版本的历史检查。[版本记录](help/reference/versions.md)

自动检查通过说明已覆盖的路径能够工作，不代表所有 Windows 电脑、编码或 AI 服务都已验证。

## Windows 沙箱定向回归

在项目根目录运行以下命令。将路径换成本轮候选 ZIP，检查输出目录内 `archive.json` 的 `passed`、`appContainer`、`runtimePermissionsUnchanged` 和 `zeroCopyRuntime`、`concurrentOwnerExitVerified`、`interruptedRecoveryVerified`、`bridgeRecoveryVerified`、`desktopRelaunchVerified` 均为 true。

```powershell
$previous = $env:KOK_TEST_PAIR_CASE
try {
    $env:KOK_TEST_PAIR_CASE = 'parallel'
    .\tools\test-package.ps1 -Archive .\dist\kok-0.18.1-win-x64.zip -AppContainer -ElectronSuites agent-foundation,agent-coding,app-modes,project-paired-revision
} finally {
    $env:KOK_TEST_PAIR_CASE = $previous
}
```

## v0.17.0 本地候选

日常开发只验受影响的入口。会话迁移可用 `npm --prefix runtime/research run check` 做类型检查，更新本地构建后用 `& ./tools/test-electron.ps1 -Suites agent-coding` 验证重开、回执和续接。发布前集中跑整包回归。同一 ZIP 的 SHA-256 一致时，沿用已通过的结果，补验改到的测试或缺失的路径。

用 `./package.ps1 -Compact` 生成同一版本的 7z 和 ZIP，逐文件比对后运行 `./tools/publish-release.ps1 -ValidateOnly` 校验两份摘要与安装脚本。主分支推送只验证。`release.channel` 为 `stable` 时按正式版生成发布信息，`preview` 对应预览版。发布需要显式开启 `release.publish`，并推送与版本和修订号匹配的标签。`tools/test-package.ps1` 校验并解压 ZIP，从其中的 `kok.exe` 启动 Electron，覆盖首页、模式切换、项目、表格和海报等流程。传入包含 FFmpeg 和 FFprobe 的目录时，可以从同一 ZIP 运行视频工程和字幕交付检查。发布以 [路线图各部分的完成状态](MILESTONES_0.17_TO_1.0.md) 和整包验收为准。

旧项目验收用上一版 Windows 助手生成一个带旧任务记录的项目，再用当前 Electron 打开同一资料库。执行 `./tools/test-electron.ps1 -Suites agent-legacy-project -LegacyProjectHelper <旧版 kok-agent.exe 路径>`。在原会话中批准第一处修改，暂停任务，关闭并重启应用。继续原任务后，核对原待审批操作、第二次独立确认、两次写入回执和任务状态记录。第二处批准前保持文件原值和模型请求计数。[旧项目验收](../tests/agent-legacy-project.cjs)

用 `./tools/test-electron.ps1 -Suites project-revisions -LegacyProjectHelper <旧版 kok-agent.exe 路径>` 验证[项目修订](../tests/project-revisions.cjs)。在旧版活动项目里用本地模拟模型驱动实际工具，改期后检查四类差异、逐项批准、回读和打开新版。

[自主执行单任务](../tests/agent-live-autonomy.cjs)仅在明确要求真实模型验收时运行。设置 `KOK_LIVE_AI=1`、`KOK_LIVE_KEY_FILE`（DeepSeek 凭据文件路径）、`KOK_LIVE_LEDGER`（本次计数文件的绝对路径）和 `KOK_LIVE_MAX_REQUESTS=12` 后运行 `./tools/test-electron.ps1 -Suites agent-live-autonomy`。脚本只允许在空白测试资料库中创建样例，在每个修改产生预期的完整文本时单独点击确认。结果保存在隔离目录下的 `autonomy.json` 和 `plan.png`。

会话回归使用旧格式的加密记录验证分支、摘要和成果，以及超过 400 万字符的历史读回。分叉核对旧记录中的长整型字段。桌面验收逐项批准测试工作区的修改和验证命令，重新打开会话后核对消息、退出码、输入散列和加密记录，再在同一会话继续一个新任务。[会话回归](../tests/AgentSessionTests.cs) · [桌面重开与续接](../tests/agent-coding.cjs)

联网工具在隔离测试服务中核对搜索确认卡、单项审批、最终网址和正文。原生回归覆盖 GB18030、短 HTML 片段、纯文本、XML 订阅源、搜索服务变更和跨来源重定向，还会对响应解压后的大小执行限制。[桌面回归](../tests/agent-web.cjs) · [原生回归](../tests/AgentWebTests.cs)

本地验证浏览器从 Electron 的 Agent 正常入口验收。测试先写入 Cookie 和本地存储，再用新任务打开同一来源以核对隔离。填写、选择和点击逐项审批，页面的 HTTP 请求限于已确认的本机来源。回归核对输入值和实际显示的文字、过期控件拒绝、关闭窗口，以及停止任务时结束正在等待的页面读取。预期文字未出现时，操作回执仍记录实际回读。[桌面回归](../tests/agent-browser.cjs) · [Electron 实现](../shell/agent-browser.cjs)

视觉工具用本机模拟模型核对收到的 WebP 和 PDF 第 2 页的像素。替换源图片后会跳过旧画面，重新读取后会发送新版画面。任务中关闭视觉后通过本机 OCR 返回文本或识别状态。研究检查点保存来源和读取回执，图片数据保存在加密帧缓存。原生检查也覆盖 BMP、旧任务的图片引用和视频时间码。[桌面回归](../tests/agent-vision.cjs) · [原生回归](../tests/AgentVisionTests.cs)

安装桌面版 Microsoft Excel 的机子可以追加真实应用验收。运行下列命令后，测试会创建两个隔离工作簿，从项目界面确认选区、生成周报和演示并撤销，测试结束后关闭工作簿。

```powershell
$env:KOK_TEST_REAL_EXCEL = '1'
& ./tools/test-package.ps1 -Suites @('library-services') -ElectronSuites @('spreadsheet-links')
```

## v0.6.2 发布前检查

2026-10-27：127 项原生检查；Graphite、动画、知识图谱、文档与原生拖动六组隔离静音桌面检查；PowerShell 5 兼容、npm 已知漏洞为零、源码 / 历史 / 包隐私检查。使用原创模拟文件，不读取真实 AI 配置；云端构建不能替代不同 Windows 10 / 11 硬件验证。

## 早期版本的历史验证（非当前结果）

| 范围 | 证据与限制 |
| --- | --- |
| 本机桌面 | 已完成 16 组隔离、静音桌面检查，覆盖媒体、阅读、照片、模式、私密文件夹、AI 模拟服务与内核恢复；主要来自同一套 Windows / WebView2 环境 |
| 原生功能 | 88 项自检覆盖数据读写、字幕、范围读取、认证加密、密钥隔离等；构建和打包时执行 |
| 发布历史隐私复核 | 2026-10-24 检查了 6 个历史发布 ZIP、10 份 Actions 日志和 10 个构建附件；6 个发布 ZIP 的 SHA-256 均与随附文件一致，扫描未发现匹配的凭据或私密文件模式 |
| 依赖公告 | npm 官方接口对锁定文件中 14 个包名的查询未返回安全公告；完整 npm audit 由构建工作流继续执行。未发现公告不代表不存在漏洞 |
| 实际编码 | 记录测试时的文件、版本与内核；详见[格式清单](FORMATS.md)，不把容器后缀等同于解码支持 |
| 云端构建 | 工作流覆盖 Windows Server 2022 / 2025，执行依赖审计、源码和历史隐私检查、原生测试及打包；结果以 [Actions](https://github.com/ChenShoukang/kok/actions) 为准。服务器构建不替代 Windows 10 / 11 桌面验证 |
| AI 接口 | 已验证本地模拟服务中的请求、流式响应、取消及配置隔离；每个服务商、模型及版本仍需真实接口验证 |
| 私密文件夹 | 有认证加密与锁定检查，尚无独立安全审计；原始文件不加密 |

## 换一台电脑时检查

Windows 10 x64 和 Windows 11 x64 的全新用户环境仍需独立复核。无需提供个人密钥，可只使用示例和本地模拟服务。

1. 解压 ZIP 到当前用户有写入权限的文件夹，保留配套 DLL、ui 和 samples。核对 SHA-256，启动后应出现纯净 / 智能选择。
2. 不填 API，选择纯净模式。断网后导入示例；验证视频暂停 / 跳转 / 全屏、音乐队列、照片编辑另存、PDF / EPUB 标记与笔记。
3. 退出再打开，确认模式、资料、阅读位置和笔记保留。移除收录记录时确认原文件仍在。
4. 切换中文 / English、深浅主题、100% / 150% / 200% 缩放、小窗口和减少动态效果；检查按钮文字、弹窗、侧栏和阅读区。
5. 新建测试私密文件夹，导入可公开的样例；验证密码、离开窗口自动锁定、重开后解锁。不要把它当作原文件加密。
6. 在智能模式使用本地测试服务验证配置、翻译和取消；检查设置中的地址 / 模型错误提示。真实服务测试需自行授权和承担计费。

开发者可以用自己的文件做真实文件回归：`tools/test-desktop.ps1 -Suites real-files -RealFilesFolder <文件夹>`。它会在隔离资料库中逐个导入、打开并检查文件，结束后移除记录，并核对原文件没有被修改。报告和截图只写入 `test-output/real-files/`，不会上传。

报告中附软件 / Windows / WebView2 版本、屏幕缩放、复现步骤和脱敏证据。请用[问题模板](https://github.com/ChenShoukang/kok/issues/new/choose)，安全问题见[安全报告](../SECURITY.md)。

## 常见首次使用问题

- **提示缺少运行环境**：安装 [.NET Framework 4.8](https://dotnet.microsoft.com/download/dotnet-framework/net48) 与 [WebView2 Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)，再启动。无需 Node.js 或 .NET SDK。
- **无法写入资料库**：先把整个解压目录放到当前用户可写的位置，避免直接放在 Program Files；不要只移动 exe。
- **视频有声音但无画面，或不能播放**：检查实际编码；可使用“系统应用打开”。当前没有独立解码器，不下载来路不明的解码包。
- **窗口提示资料库已打开**：关闭使用同一资料库的另一个 kok 窗口；开发验证使用独立的 `--data-dir`。
- **需要日志**：默认位于解压目录下 `data/logs/kok.log`。发送前检查并遮盖个人路径或其他私人信息。

## 版本与历史下载

下载见 [v0.8.1 Preview](https://github.com/ChenShoukang/kok/releases/tag/v0.8.1)，以 Releases 中实际可见的文件及随附 SHA-256 为准。旧开发版本编号不代表 1.0 稳定版支持。

文档与构建流程可在同一软件版本后继续修订。GitHub Release 的原有 ZIP 不会被静默替换；需要最新源码构建包时，使用对应提交的 Actions 附件。源码、历史和发布包的模式扫描不等同于全面安全审计。
