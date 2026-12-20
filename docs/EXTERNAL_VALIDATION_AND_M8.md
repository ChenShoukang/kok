# 外部实测验收与 M8 正式版交付清单

> 对应总规划：[长期技术与产品规划](LONG_TERM_PLAN_0.17_TO_1.0.md) · [里程碑清单](MILESTONES_0.17_TO_1.0.md) · [测试指南](TESTING.md)

本文把当前从 `v0.18.1` 推进到 `v1.0`（M8）最关键的四项外部实测与工程交付收拢为可直接执行的步骤。

---

## 1. 多厂商真实模型 5 题冒烟（`evaluate-agent.ps1 -Smoke`）

[evaluate-agent.ps1](../tools/evaluate-agent.ps1) 已支持 `-Smoke`（自动读取 [smoke-v017.json](../tests/fixtures/smoke-v017.json) 的 5 个固定用例并默认将单轮上限锁为 40 次请求）和 `-Endpoint`（任意 OpenAI 兼容 HTTPS 接口或本机回环模型）。

建议至少覆盖 **2–3 家真实厂商**（例如 DeepSeek + OpenAI / Qwen / OpenRouter + 本地 Ollama），对比工具选择稳定性、流式/非流式兼容及请求消耗：

```powershell
# 1) DeepSeek（默认端点，需本机只读密钥文件）
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\evaluate-agent.ps1 `
  -Live -Smoke -Round ds-v0181-r1 -Model deepseek-chat -ApiKeyFile "$env:USERPROFILE\.secrets\deepseek.key"

# 2) 其他 OpenAI 兼容云厂商（示例：DashScope / OpenRouter / OpenAI）
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\evaluate-agent.ps1 `
  -Live -Smoke -Round qwen-v0181-r1 `
  -Endpoint "https://dashscope.aliyuncs.com/compatible-mode/v1" `
  -Model "qwen-plus" -ApiKeyFile "$env:USERPROFILE\.secrets\dashscope.key"

# 3) 本机回环模型（示例：Ollama，无需密钥文件）
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\evaluate-agent.ps1 `
  -Live -Smoke -Round local-v0181-r1 `
  -Endpoint "http://127.0.0.1:11434/v1" -Model "qwen2.5:14b"
```

**验收记录位置**：`test-output/evaluation-v0181/<Round>/evaluation.json` 与累计请求账本 `request-ledger.txt`（均在 `.gitignore` 内，不会混入 Git）。若某用例失败，先记录原始 `result.json` 与 `stopReason`，再决定是否补丁兼容层，不静默重试掩盖失败。

---

## 2. 真实 Office / WPS 复杂模板与两期用户试用

本地回环测试只覆盖合成样例，真正影响留存的是**用户现有文件能否不破坏版式地完成第二期交稿**。在真实用户试用前，先用 5 类真实复杂模板逐一验证：

| 模板场景 | 重点核对项 | 通过标准 |
| --- | --- | --- |
| **复杂 DOCX 周报** | 页眉/页脚、多级编号、嵌套表格、人工修订的结论段 | 换表更新后数值准确、人工手改段落逐字保留、Word 与 WPS 打开无修复弹窗 |
| **带母版与备注的 PPTX** | 中文表名被拆分为多 `<a:t>` run、已有图表数据绑定、演讲者备注 | 目标页数据与图表同步刷新、未绑定页与备注字节/内容不受影响 |
| **多 Sheet / 公式 XLSX** | 跨表引用、合并单元格、`SUMIF`/`IFERROR` 重算 | IronCalc 重算与 Excel 实开结果一致，原表字节零改动 |
| **WPS 保存回写循环** | 先在 WPS 修改并保存首期成品，再用 kok 交付第二期 | 绑定标记与命名空间兼容，不因 WPS 重写 XML 导致引用失效 |
| **整批撤销与重开** | 确认写入后整批撤销、关闭重开应用后再次交付 | 撤销后上期成品与引用状态完全复原，无残留临时文件 |

两期用户试用直接沿用 [长期规划中的五人观察表](LONG_TERM_PLAN_0.17_TO_1.0.md#两期试用记录)，优先记录“最费时的一步”和“次期是否愿意主动重开”。

---

## 3. 独立干净 Windows 10 / 11 验收清单

在一台**未装 Node / Visual Studio / 开发证书**的干净 Windows 10 或 Windows 11 x64 机器上按顺序核对：

1. **下载与核验**：核对 `kok-<ver>-win-x64.7z` / `.zip` 的 `.sha256`，解压到含中文和空格的用户路径，验证 `kok.exe` 首启无缺失 DLL 报错。
2. **权限与安全提示**：记录 SmartScreen 拦截提示与 [install-current-user.ps1](../tools/install-current-user.ps1) 在默认 `ExecutionPolicy` 下的实际摩擦（作为 M8 替换安装包形态的直接依据）。
3. **显示与无障碍**：在 125% / 150% DPI 缩放、深/浅色主题、440 px 窄屏和纯键盘焦点下走通：模式选择 → 导入样例 → 个人档案 → 周报两期修订 → 撤销。
4. **升级与异常恢复**：从 `v0.18.0` 旧资料库平滑升级到 `v0.18.1`，验证历史项目、暂停任务和加密配置完好；开启 AppContainer 沙箱执行一次命令并强制结束进程，确认重启后 ACL 自动复原。

---

## 4. M8（v1.0）安装包、代码签名与自动更新落地方案

当前 PowerShell 安装脚本 + 便携 ZIP 适合技术预览，但面向普通 Windows 用户存在 **SmartScreen 拦截、ExecutionPolicy 阻断、无标准卸载入口、无应用内更新** 四个障碍。M8 建议按以下最小闭环推进：

1. **标准每用户安装包（替代 `.ps1` 主入口，保留 `.7z` 便携包）**
   - 已落地 Inno Setup 6 模板 [kok-installer.iss](../tools/kok-installer.iss) 与构建脚本 [build-installer.ps1](../tools/build-installer.ps1)（`PrivilegesRequired=lowest`、支持 `CloseApplications=yes` 平滑升级与控制面板「应用和功能」卸载，且 `uninsneveruninstall` 保证卸载绝不删除 `%LOCALAPPDATA%\kok\Library` 用户资料库），产物为单个 `kok-<ver>-win-x64-setup.exe` 及 `.sha256`。
   - 保留现有版本隔离思路：构建前校验源 ZIP 的 SHA-256 与防路径穿越，不破坏资料库数据。
2. **代码签名（消除 SmartScreen 与杀软误报）**
   - CI 发布作业接入 **Azure Trusted Signing**（或合规 EV/OV Authenticode 证书），通过 `KOK_SIGN_COMMAND` 或 `-SignCommand` 传入 [build-installer.ps1](../tools/build-installer.ps1)，对 `kok.exe`、`kok-agent.exe` 与 `kok-<ver>-win-x64-setup.exe` 统一签名并加 RFC 3161 时间戳。
3. **克制的显式更新机制（不静默后台强更）**
   - 应用内仅在用户主动点击「检查更新」或非纯净模式下低频拉取签名的 `latest-win-x64.json`（含版本号、Release 说明、SHA-256 与安装包地址），由用户确认后下载校验 SHA-256 并拉起安装器；纯净模式零网络请求。
4. **C# 收口与 `safeStorage` 迁移原则**
   - 仅迁移直接受益于单进程/免维护的模块（如凭据存储向 Electron `safeStorage` 的双读平滑过渡）；对稳定且低变更的 Windows 原生能力（AppContainer、UIA、OCR、旧 DPAPI 解密）保持薄原生边界，不为了单纯压缩 C# 行数做高风险重写。
