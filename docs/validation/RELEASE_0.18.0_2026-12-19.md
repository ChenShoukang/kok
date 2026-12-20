# kok v0.18.0 Windows x64 本地候选验收

2026-12-19，基于 a1813ed 的工作区。保留单一 Electron 运行时。发布开关关闭，未推送、打标签或发布。使用合成资料、回环模型和独立测试目录。

## 交付物

目录为 `dist/candidates/20261219-143324-3cc1a14a/`。便携包和安装器依赖的 ZIP 通过 794 项逐文件 SHA-256 比对。归档隐私扫描、发布前离线校验、隔离安装与重复安装保护通过。

| 归档 | 字节 | SHA-256 |
| --- | ---: | --- |
| kok-0.18.0-win-x64.7z | 133,022,468 | `48e5644ae73c57ed0d396597497c8c9b2054642ea66125307ec8c59f5e61bf31` |
| kok-0.18.0-win-x64.zip | 181,666,968 | `b1531a431f2a567a46980b9d681d9bff973025dd16a8d937c67b2bbd05fa68d0` |

## 回归结果

- 原生测试通过 1,222 项。之后调整了 TypeScript 的普通 JSON 响应兼容和测试，未改 C#。最终 TypeScript 类型检查通过，113 项测试全部通过。Windows PowerShell 5.1 与 PowerShell 7 均解析通过 18 个脚本。
- 本机按 CI 分组同时验证最终 ZIP。三份 archive.json 的源码、运行时和原生宿主指纹一致，26 项桌面套件全部通过。原始记录保留于项目 .tmp 内下列目录。

| 分组 | 套件数 | 记录目录 |
| --- | ---: | --- |
| core-media | 10 | package-13905c5403f9476cae8073b23bef617a |
| agent-core | 9 | package-2aed917c35bd4e6b9082057ecbcba99b |
| agent-projects | 7 | package-9089b2690b7941be87b7a691caf6a49c |

核心组验证实际 AppContainer 引擎、越界读被拒、回环连接受阻、四个运行文件权限恢复、无运行时副本或遗留命令说明文件、桌面重新启动。原生测试另验并发引用及拒绝规则。独立只读样例验证已继承权限时无需修改授权。根据 [Electron 启动检查](https://github.com/electron/electron/blob/v45.5.0/shell/browser/win/install_dir_access.cc#L42-L53)，仅 ICU 数据文件必要时向所有应用包临时授予读取权限。其他三个文件仅为 kok 的包 SID 补充访问权限。

## 退役测试复核

按 9236b75 到 a1813ed 删除的 32 个文件核对功能。下表按行为分组，旧脚本的断言未逐条等价迁移。

| 原测试领域 | 当前可复现检查 | 范围边界 |
| --- | --- | --- |
| Agent 内核、平台、任务编排、交互与保存 | agent-kernel、agent-platform、agent-coding、agent-personal、agent-research、agent-requirements、agent-requirement-change | 新增普通 JSON 工具与最终回答、隐私跟踪、权限开关回读。旧控制器的手动压缩及委派表单仅适用于旧运行时 |
| 翻译、阅读、素材库、检查器 | translation、ui、warehouse、works-navigation、原生翻译与 SQLite 检查 | 包括切换文件取消旧请求、字幕、缓存、文档导出、旧数据迁移与撤销 |
| 文档、演示、预览和媒体 | agent-reviews、project-paired-revision、ui、image-projects、image-agent | 已验证演示修复、审批与读回，未逐项复测旧音乐编辑器编码和独立预览窗口 |
| 布局、动画、窗口、选择与调试 | app-modes、agent-home-layout、works-navigation、界面语言检查 | 覆盖窄窗、主题及减少动画，未量化拖窗时重排、动画连续性和超大工作区性能 |

## 发布边界

生产 C# 14,156 行、1,282,799 字节，相对 a104131 分别减少 19.86% 和 25.17%。行数比计划目标多 24 行。保留并发授权与恢复检查。

尚未在干净的 Windows 10/11、跨进程同时使用同一安装目录、强制杀死负责恢复权限的宿主、外部模型或真实复杂 Office 模板上验证。宿主被强制终止可能留下 ACL。未在 GitHub 托管机器上实际执行新工作流。按[验收流程](../TESTING.md)复核后再决定是否开启发布并推送版本标签。
