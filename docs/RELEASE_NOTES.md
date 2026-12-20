# kok v0.18.1

## Windows x64

- **安装与资料库。** 安装器先在独立目录解压并检查关键文件。新版安装后，直接打开程序和从开始菜单打开程序默认使用同一资料库。如果安装目录下已有便携资料库，双击程序继续打开原数据。显式指定的资料路径优先。
- **后台连接恢复。** 后台进程意外退出后，下一次操作可重新连接。已经发出但未收到回执的写入不会自动重试，请先查看文件或操作记录，确认结果后再决定是否重试。
- **共享安装。** 对已经继承所需权限的运行文件，沙箱不再写入临时授权或启动权限守护进程。不同 Windows 用户请使用各自的资料库。

- **沙箱作业可并发运行。** 同一 Windows 账户从同一安装路径启动的多个进程可共享运行文件访问权限。单个宿主意外退出时，独立守护进程释放该任务的访问权。最后一个任务退出后恢复原权限。
- **异常退出后可恢复。** 若宿主和守护进程一起终止，下一次启动或申请权限时会核对本机加密记录。外部改动过的权限不会被强行覆盖。出现权限冲突时，请保留提示并检查安装目录。
- **零拷贝。** 继续复用 Electron，无需另装 Node 或为每个沙箱作业复制运行库。仅 ICU 数据文件在必要时对所有应用包临时开放读取。其他三个运行文件只为 kok 的沙箱补充权限。
- **模型兼容。** 兼容部分服务在流式请求中返回的普通 JSON 工具调用与最终回答，无需重新发起请求。
- 保留跨文件修订、逐项审批、个人档案、翻译、多媒体、项目与素材库功能。启用在线模型前请确认可发送的资料范围。

### 安装与升级

核对同名 SHA-256 文件后完整解压 `kok-0.18.1-win-x64.7z`，运行 `kok/kok.exe`。可选安装脚本 `kok-0.18.1-install.ps1` 使用内容相同的 ZIP。升级前退出旧版并备份资料库。需要 Windows 10/11 x64 和 .NET Framework 4.8。

[安装与升级](help/getting-started/install.md) · [验收流程](TESTING.md) · [版本历史](../CHANGELOG.md)

## English

Windows installations use the Start menu library by default, while existing portable data is preserved. The next request reconnects after a native process failure without replaying an interrupted write. Check the saved file before retrying.

Sandbox jobs under the same Windows account and installation path share access to the bundled Electron runtime without copying it. A separate guard releases access after host termination. If both processes stop, the next startup checks the encrypted recovery record and preserves external permission changes. The model adapter also handles JSON replies to streaming requests without repeating the request.

Verify the checksum, extract the complete 7z and run `kok/kok.exe`. The optional per-user installer uses the equivalent ZIP. Close prior versions and back up your library before upgrading.
