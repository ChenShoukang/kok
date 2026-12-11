# 安装 kok

kok 是 Windows 桌面应用，解压已发布的 ZIP 即可运行，不需要安装 Node.js 或 .NET SDK。

## 系统要求

| 项目 | 要求 |
| --- | --- |
| 操作系统 | Windows 10 / 11，x64 |
| 运行库 | .NET Framework 4.8（Windows 10/11 通常已自带） |
| 桌面内核 | 公开版 v0.16.2 使用系统 WebView2。v0.17.0 本地候选附 Electron |
| 可选组件 | FFmpeg / FFprobe（音视频导出）、本地语音识别引擎、系统 OCR（扫描件文字） |

v0.16.x 旧包使用 Microsoft 的 WebView2 Runtime。v0.17.0 开发版使用随包的 Electron。[WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)

## 下载并运行

1. 打开 GitHub 发布页下载 `kok-0.16.2-win-x64.zip` 和对应的 `.sha256` 校验文件。[v0.16.2 Preview](https://github.com/ChenShoukang/kok/releases/tag/v0.16.2)
2. 校验下载的 ZIP（可选）：将文件哈希与 `.sha256` 内容比较。
3. 把完整 ZIP 解压到一个**可写目录**（例如 `D:\Apps\kok`），保留 `kok.exe` 旁随包附带的文件和目录。
4. 双击 `kok.exe` 启动。

## 首次启动

- 首次打开时会要求选择**纯净模式**或**智能模式**，可以稍后再改；两种模式的区别见
  [选择使用模式](modes.md)。
- 资料库为空时，可以导入自己的文件，或选择**体验示例资料**先熟悉界面。
- 资料与设置保存在程序目录下的 `data/` 文件夹，**设置 → 资料库 → 关于 kok** 会显示实际路径。
  整个程序目录可以整体移动到其他位置，`data/` 会跟着走。

> [!tip]- 把资料库放在别处
> 高级用法：启动参数 `--data-dir <目录>` 可以让 kok 使用指定目录作为资料库，便于便携或隔离测试。
> 同一个资料库同时只能被一个 kok 窗口打开。

## 更新

1. 从设置中确认实际资料库路径，退出 kok 后备份该目录。
2. 完整解压新 ZIP。用同一程序目录升级时保留原位置的 `data/`。解压到新目录时，可以用新程序的 `--data-dir` 指向原资料库。
3. 原有文件继续使用原路径。打开新版本后检查作品、笔记和阅读进度。

> [!warning]+ 不要在更新时删除 data/
> `data/` 里是资料索引、笔记、进度和设置，不是程序缓存。删除它会丢失应用内记录（原文件不受影响）。

---

**相关**

- [选择使用模式](modes.md)
- [读一份资料，写下第一篇笔记](first-work.md)
- [导入第一份资料](import.md)
- [数据、备份与更新](../settings/data-backup.md)
- [版本与更新](../reference/versions.md)

[返回帮助中心](../index.md)
