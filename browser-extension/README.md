# Save to kok / 保存到 kok

Chrome / Edge Manifest V3 扩展。当前提供源代码加载，不代表已上架浏览器商店。

1. 在 kok 的“资料检索与备份”启用浏览器采集，显示连接信息。
2. 打开 `chrome://extensions` 或 `edge://extensions`，启用开发者模式，选择“加载已解压的扩展程序”，选择本文件所在目录。
3. 在扩展设置填写采集地址和配对密钥。
4. 点击扩展保存正文或选区，也可在右键菜单保存选区和图片。内容进入资料库的 Inbox，带来源网址和时间。

## 导入网页表格

在有表格的网页上打开扩展，点 **导入网页表格**。选择一张表，核对行列数和前 8 行预览，再点 **确认保存到 kok**。扩展把整张所选表格保存到 Inbox 的 XLSX 文件中，工作表名为 `Sheet1`。资料库记录来源网址的域名和路径，以及保存时间。[用于下一期周报](../docs/help/works/continue-editing.md#从网页取表)

当前可采集主页面中可见的 HTML 表格，单张最多 500 行、64 列。先在网页上把要保存的数据打开到可见状态。

正文保存为离线 Markdown；不承诺原网页排版、登录态、全部附件或复杂动态页面的完整归档。图片按需请求网站读取权限，不携带登录凭据抓取。关闭 kok 或撤销连接后，旧连接不能继续保存。扩展不调用 AI。

Enable paired capture in kok, load this folder from the extensions page, and enter the address and key in extension options. Use the popup for page text and selection, or context menus for selection and images. To capture a table, open **Import a web table**, select a visible HTML table on the main page, preview the first eight rows, then click **Save to kok**. The full selected table (up to 500 rows and 64 columns) is saved to Inbox as an XLSX with a `Sheet1` worksheet, source address and capture time. Pairing credentials stay in local extension storage; keep them private.
