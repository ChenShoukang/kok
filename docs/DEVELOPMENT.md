# Windows 开发与验证

[English](DEVELOPMENT.en.md) · [项目首页](../README.md) · [v0.18.0 计划](PLAN_0.18.0.md)

当前仓库版本为 **v0.18.0 Preview**。版本号、发布开关和打包结果由 `tools/check-version.cjs` 与 CI 分别核对；本地开发候选包输出到 `dist/candidates/` 独立目录。

## 从入口追踪一次任务

| 位置 | 职责 |
| --- | --- |
| `shell/main.cjs`、`shell/preload.cjs` | Electron 窗口、渲染进程沙箱、隔离的消息桥与本地资源协议 |
| `ui/index.html`、`ui/modules/` | 兼容脚本按顺序加载。Agent 入口为 `agent-runtime.mjs`，个人档案、结果、差异和项目选择分别见 `agent-profile.mjs`、`agent-results.mjs`、`agent-markup.mjs` 和 `agent-project-results.mjs` |
| `shell/bridge-client.cjs`、`src/` | 通过 JSON-RPC 调用无界面的 `kok-agent.exe`。宿主校验读写范围、持久化任务与执行文件操作 |
| `runtime/research/src/` | 常驻内核、工具规划、任务控制与交付判定。部分业务调用仍通过独立 Node 进程执行 |
| `runtime/executors/` | TypeScript 执行器。迁移统计使用 `node tools/measure-migration.ts` |

## 本地构建

桌面发行包直接使用 Electron 内置的 Node。开发构建仍可在没有桌面窗口时用本地 Node 测试。工作区命令请读取 `workspace_info.bundledNode` 并将结果原样传给 `start_command_job`。打包版的 `kok-node` 由 kok 在审批后解析，在系统终端中无此别名。详见[运行时与验证说明](CANDIDATE_0.18.0_2026-12-17.md)。

使用 Windows x64、PowerShell、Node.js 24 与 .NET Framework 4.8。首次构建需要联网准备锁定依赖，构建本身无需模型密钥。

```powershell
npm ci
npm --prefix shell ci
npm --prefix runtime/research ci
npm --prefix runtime/research run check
npm run check
.\build.ps1
npm run dev:electron
```

`build.ps1` 使用 Roslyn 编译原生桥，并将 UI 和运行时复制进 `dist/kok/`。开发模式优先读取这个目录中的 UI。修改界面后重新构建，或在已有构建上运行 `node tools/build-styles.cjs` 和 `.\tools\copy-runtime-ui.ps1 -Destination "$PWD\dist\kok\ui"`。用 `.\build.ps1 -Test` 追加原生测试。

## 定向回归

在仓库根目录执行 `.\tools\test-electron.ps1 -Suites project-paired-revision`。脚本使用 `test-output/` 中的独立资料库、本机模拟模型和两次 Electron 启动。它会建立合成项目，修改来源，检查只读阶段文件字节，验证同一任务中的两次独立审批、重启续做、逐份回执和撤销。保留项为海报文案文件。此用例没有使用真实模型、真实用户资料或海报工程。

项目检查依赖先前的读取记录。联合修订要求自动选择工具、全部资料范围、已完成的检查、有效的直接来源变更和由 kok 管理的 DOCX 与 XLSX。读写权限在宿主校验。两份成果互为来源、资料不可用或范围超限时，应分开核对。只读策略不能通过联合修订扩权。

## 打包

```powershell
.\package.ps1 -Candidate
$zip = Get-ChildItem .\dist\candidates -Recurse -Filter *.zip |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
.\tools\test-package.ps1 -Archive $zip.FullName -ElectronSuites project-paired-revision
```

`-Candidate` 将 ZIP、SHA-256 和可选安装脚本放在 `dist/candidates/` 的新目录。默认会跑原生测试，`-SkipTests` 跳过原生测试，暂存和归档隐私审计仍执行。可加 `-Compact` 生成另一个 7z 包。打包保留简繁中文和英美英语的 Electron 语言资源、顶层周报练习文件和原生助手所需的示例。

完整发布门槛见 [Windows 工作流](../.github/workflows/build.yml) 和[版本计划](PLAN_0.18.0.md)。本地定向通过仅覆盖运行过的用例。旧库升级、真实服务和独立用户试用需分别记录。
