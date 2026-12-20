# 版本与更新

这一页说明当前 kok 的版本状态、如何查看版本，以及怎样把已有数据带到新版本。

## v0.18.1

保留单一运行时，修复并发沙箱作业之间的权限冲突。宿主异常退出后自动清理，整组进程中断后在下次启动恢复。详见[发布说明](../../RELEASE_NOTES.md)。

## v0.18.0 Preview

- **同一任务联合修订 DOCX 与 XLSX**：先只读检查项目受影响的成果并给出依据，再在同一个任务里分别预览、逐项确认和独立撤销文档正文与表格单元格修改；两份同时待确认时可点「只调整这份」保留另一份，重启后可续做，外部改表或改来源时旧预览自动失效。
- **Agent 常驻「个人档案」**：在 Agent 顶栏和菜单集中配置「协作风格」「个人画像」与「默认交付约定」，提供 4 套实用预设、快捷风格规则、生效提示预览与安全清空，加密保存在本机并跨会话生效。
- **单一运行时与零拷贝沙箱轻量化**：复用 Electron 作为唯一 Node 运行时并移除 `SharpToken.dll` / `NCrontab.dll` 等冗余依赖，改由常驻 TypeScript 守护进程懒加载共享分词器；AppContainer 沙箱改为原地执行（0 字节临时大文件占用），并通过无网络隔离与强制终止无残留验证。

[GitHub 发布页与下载](https://github.com/ChenShoukang/kok/releases/tag/v0.18.0) · [发布说明](../../RELEASE_NOTES.md) · [本版验证记录](../../CANDIDATE_0.18.0_2026-12-17.md)

## v0.17.0 Preview

- Electron 成为 ZIP 的桌面入口。Agent 首页可以查看最近项目、源表和交付，继续下一期周报。
- 借助表格绑定更新 Word 和 PowerPoint 成果，查看差异，保留上期文件并整批撤销。现有模板可以在正文或幻灯片中标出要填的单元格。
- 海报工程可以只改一个尺寸，视频字幕工程可以只处理受影响的片段。

[GitHub 发布页与下载](https://github.com/ChenShoukang/kok/releases/tag/v0.17.0) · [发布说明](../../RELEASE_NOTES.md)

## v0.16.3 开发候选（历史）

这一候选的工作沿用到后续版本。[v0.16 整体收尾](../../archive/V016_COMPLETION_CHECKLIST.md)

- 复杂文件表达、长度和自定义章节可补入当前要求；中途修改保留未提及要求，暂停恢复沿用已保存的版本。
- 默认新任务通过原生工具保存成品，框架临时文件不能代替实际交付。
- 本次是首批需求补齐；复杂取消与未见任务质量仍需继续验证。内核继续使用 Deep Agents / LangGraph。

[本版验证](../../VALIDATION_0.16.3.md) · [发布页](https://github.com/ChenShoukang/kok/releases)

## v0.16.2 Preview

- 关键结论可核对到当前来源的原文位置、版本和阅读记录，并核对是否写进已保存报告。
- 用户要求的报告章节必须有独立标题和正文；缺项反馈定位到章节，便于局部修复。
- 定位检查不证明事实或逻辑支撑；PPT 专业视觉质量、媒体与桌面迁移继续按规划推进。

[本版验证](../../VALIDATION_0.16.2.md) · [发布页](https://github.com/ChenShoukang/kok/releases)

## v0.15.0 Preview

- 工作区代码搜索、分段读取、SHA-256 保护补丁、Git 状态与差异。
- 实际命令验证绑定文件与工作区版本；独立浏览器支持本地网页观察、输入与点击。
- 通用远程网页、桌面操作和专业媒体引擎按后续计划推进。

[本版验证](../../VALIDATION_0.15.0.md) · [发布页](https://github.com/ChenShoukang/kok/releases)

## v0.14.0 Preview

- TypeScript 通用运行时、版本化任务与资产协议；新检查点通过公开接口恢复，并兼容 v0.13.0 状态。
- 工作区后台命令需逐项批准，可查看真实完成状态、退出码与文件结果；中断后不自动重跑。
- 能力与权限中显示九类能力的实际状态，视频、音乐生成和电脑操作等按后续计划推进。

[本版验证与边界](../../VALIDATION_0.14.0.md) · [后续计划](../../archive/PROJECT_PLAN_0.14_TO_1.0.md) · [发布页](https://github.com/ChenShoukang/kok/releases)

## v0.13.0 Preview

- 新任务接入 Deep Agents / LangGraph 研究内核，优先支持资料阅读、研究与内容创作；审批、实际文件操作、成品回读和用量限制继续由 kok 执行。
- 默认单 Agent，Node 运行组件随包提供，任务结束退出；等待审批的 SDK 状态可随任务日志恢复。
- 修复中文传输，以及“采用最终修订预算”误判为额外改稿的问题。旧任务保留原运行方式。

[内核说明](../../RESEARCH_KERNEL_0.13.0.md) · [本版验证](../../VALIDATION_0.13.0.md) · [发布页](https://github.com/ChenShoukang/kok/releases)

## v0.12.2 Preview

- 任务要求按消息顺序更新：后续消息可增加、替换或取消字数、页数、交付物、全文读取和改稿要求；“改成写报告”“先不要修改只分析”“取消字数限制”“只看开头”“改为全部资料”都生效。
- 工具组、提示与验收读取同一份当前要求：聊天回复改为保存文件后，创建工具会重新开放。
- 完成验收绑定最终交付物 ID 与版本：格式（DOCX/MD/TXT）、字数（字符/汉字/单词）、页数、回读在同一文件上同时成立；不同文件拼条件、旧版凑页数、只读一页、改稿后无回读都不再通过。
- PPT 页覆盖计入来源全文；约束保留区优先最终修订并提示旧版本可能作废。

[GitHub 发布页与下载](https://github.com/ChenShoukang/kok/releases/tag/v0.12.2) · [上一版说明](https://github.com/ChenShoukang/kok/releases/tag/v0.12.1)

## v0.12.1 Preview

- 中途改要求后，交付验收与可用工具按最新要求重新派生：8 页改 5 页按 5 页验收；追加“保存成文档”会开放创建工具。
- 交付验收支持多个成果并存、来源范围收窄与“只在聊天回复不建文件”；区分成果页数与来源页码；新增字数按去格式汉字计数与创建后回读充分性检查。
- `read_document` 与 `read_items` 统一精确覆盖：全文检查认可任一工具，长结果不再被二次裁中段，单条容量与多结果预算更可靠，较早来源的开头原文和约束句会保留。
- 评测口径拆分完整完成/部分完成/需要输入/失败；引用与“无不实声明”指标改名写明范围，并新增事实与禁止项检查。

[GitHub 发布页与下载](https://github.com/ChenShoukang/kok/releases/tag/v0.12.1) · [上一版说明](https://github.com/ChenShoukang/kok/releases/tag/v0.12.0)

## v0.12.0 Preview

- Agent 可以回读本任务刚创建的成果：创建、定点修改与结束能在同一任务内完成；重启、撤销和范围外读取仍按原边界校验。
- 长资料改为精确原文分页读取：`read_items` 返回字符区间、`has_more` 与 `next_offset`，并记录来源覆盖率；全文任务要读完全部来源才能标记完成。
- `finish_task` 的 completed 增加宿主交付验收：真实成果、演示文稿实际页数、创建/编辑后的当前回读与全文覆盖；未通过时只修失败项，已补救的失败不再阻断完成。
- 按报告、改稿、演示等目标自动选择工具组；默认请求上限保持不变。

[GitHub 发布页与下载](https://github.com/ChenShoukang/kok/releases/tag/v0.12.0) · [上一版说明](https://github.com/ChenShoukang/kok/releases/tag/v0.11.2)

## v0.11.2 Preview

- 空白的 Agent 首页和「我的作品」可以用示例创建一份笔记。练习在本机完成。[第一篇笔记](../getting-started/first-work.md)
- 「全部项目」支持按名称或目标搜索。在项目内可以添加成果并查找已经导出的副本。[继续创作项目](../works/continue-editing.md)
- 中文帮助中心补充了从资料到报告与 PPT 的教程。[创作项目教程](../getting-started/first-agent-project.md)

[GitHub 发布页与下载](https://github.com/ChenShoukang/kok/releases/tag/v0.11.2) · [上一版说明](https://github.com/ChenShoukang/kok/releases/tag/v0.11.1)

## 查看版本

打开 **设置 → 资料库 → 关于 kok**，可以看到 kok 版本、界面内核和资料库位置。反馈问题时可附上版本和内核。

## 更新方式

退出 kok 并备份当前资料库。下载并解压新 ZIP，使用原资料库启动新版本。默认资料库位于程序目录的 `data/`，另装到新目录时需要复制它。若使用了 `--data-dir`，启动时继续指向原目录。[安装 kok](../getting-started/install.md)

> [!warning]+ 更新前先备份
> `data/` 里是资料索引、笔记、进度和设置，不是可以随手重建的缓存。预览版仍在持续调整，更新前请保留 `data/` 的独立备份。

> [!info]+ Preview 预览版
> 当前版本是未签名的 Preview 预览版，功能和界面仍可能调整。发布包提供 SHA-256 校验文件，请从 Release 页面下载；重要资料请另外保留副本。

## 更新记录与验证

版本变化和本版验收范围分别见[版本记录](../../../CHANGELOG.md)与[v0.18.0 验证记录](../../CANDIDATE_0.18.0_2026-12-17.md)。

---

**相关**

- [v0.18.0 验证记录](../../CANDIDATE_0.18.0_2026-12-17.md)
- [v0.18.0 开发计划](../../PLAN_0.18.0.md)
- [版本记录](../../../CHANGELOG.md)
- [安装 kok](../getting-started/install.md)
- [帮助与支持](../help-and-support.md)

[返回帮助中心](../index.md)
