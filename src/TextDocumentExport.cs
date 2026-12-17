using System;
using System.IO;
using System.Threading;

namespace kok {
    // Thin bridge to runtime/executors/ooxml/executor.ts (ooxml.cjs).
    public static class TextDocumentExport {
        public static byte[] Export(string text, string title, string format, int columns = 1) {
            if (text == null || text.Length > 16 * 1024 * 1024 || columns < 1 || columns > 2)
                throw new InvalidDataException("编辑正文过大。");
            if (format != "docx" && format != "epub")
                throw new InvalidDataException("请选择支持的导出格式。");
            var reply = LocalExecutors.Run("ooxml.cjs", "文档", "export_document_zip",
                new { text, title = title ?? "", format, columns }, CancellationToken.None, maxResultLength: 48000000);
            return Convert.FromBase64String(ModuleContext.Text(reply, "base64"));
        }
    }
}
