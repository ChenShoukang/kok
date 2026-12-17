using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Collections.Generic;

namespace kok {
    public partial class Library {
        static PreparedCapture PrepareWebTable(CaptureRequest request, CancellationToken token) {
            token.ThrowIfCancellationRequested();
            var check = AgentBusinessCore.Invoke<Dictionary<string, object>>("capture_validate_web_table", new {
                request.url, request.text, request.imageBase64, request.table
            });
            if (!AgentTaskState.Get<bool>(check, "ok")) throw new InvalidDataException(ModuleContext.Text(check, "error"));
            string url = ModuleContext.Text(check, "normalizedUrl");
            var snapshot = AgentTaskState.Get<string[][]>(check, "rows");
            var workbook = SpreadsheetTools.Run("captureTable", new { rows = snapshot }, token);
            return new PreparedCapture {
                request = new CaptureRequest { title = request.title, url = url },
                workbook = Convert.FromBase64String(ModuleContext.Text(workbook, "base64")),
                fingerprint = StudyHash(new { kind = "table", url, request.title, rows = snapshot })
            };
        }

        static bool IsCurrentWorkbookCapture(Entry item, CaptureOrigin requested) {
            var origin = item.sourceInfo;
            if (origin?.kind != requested.kind || origin.fingerprint != requested.fingerprint || String.IsNullOrEmpty(origin.contentHash)) return false;
            try { return DocumentHash(item.path) == origin.contentHash; }
            catch (IOException) { return false; }
            catch (UnauthorizedAccessException) { return false; }
        }

        Entry SaveCapturedWorkbook(byte[] workbook, string title, CaptureOrigin origin) {
            EnsureNormalContent();
            lock (gate) {
                var existing = Db.items.FirstOrDefault(item => IsCurrentWorkbookCapture(item, origin));
                if (existing != null) return existing;
                CheckDocumentDirectory();
                string stage = Path.Combine(DocumentDirectory, ".kok-capture-" + Guid.NewGuid().ToString("N") + ".xlsx");
                try {
                    File.WriteAllBytes(stage, workbook);
                    origin.captured = DateTime.UtcNow.ToString("o");
                    origin.contentHash = BytesHash(workbook);
                    return InsertAgentFile(stage, title, "xlsx", Guid.NewGuid().ToString("N"), "capture", "workspace", "document", true,
                        collection: "Inbox", origin: origin);
                } finally {
                    if (File.Exists(stage)) File.Delete(stage);
                }
            }
        }

        internal Entry SaveExcelSelection(ExcelDesktop.Selection source, CancellationToken token) {
            var result = SpreadsheetTools.Run("captureExcelSelection", new {
                rows = source.cells, selection = new { source.sheet, source.row, source.column }
            }, token);
            token.ThrowIfCancellationRequested();
            return SaveCapturedWorkbook(Convert.FromBase64String(ModuleContext.Text(result, "base64")),
                CaptureTitle(Path.GetFileNameWithoutExtension(source.workbook) + " · " + source.sheet + " · " + source.range),
                new CaptureOrigin { kind = "excel", fingerprint = source.signature, workbook = source.workbook, sheet = source.sheet, range = source.range });
        }
    }
}
