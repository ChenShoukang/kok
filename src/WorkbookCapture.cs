using System;
using System.IO;
using System.Linq;
using System.Threading;

namespace kok {
    public partial class Library {
        static PreparedCapture PrepareWebTable(CaptureRequest request, CancellationToken token) {
            if (!Uri.TryCreate(request.url, UriKind.Absolute, out var uri) ||
                (uri.Scheme != "http" && uri.Scheme != "https") || uri.UserInfo != "" ||
                request.text != "" || request.imageBase64 != "") {
                throw new InvalidDataException("A web table capture requires one HTTP or HTTPS page.");
            }

            // Keep the page address stable when session parameters or fragments change.
            string url = uri.GetLeftPart(UriPartial.Path);
            var rows = request.table;
            int width = rows.Length == 0 ? 0 : rows[0]?.Length ?? 0;
            if (rows.Length < 1 || rows.Length > 500 || width < 1 || width > 64)
                throw new InvalidDataException("The web table exceeds the supported row or column limit.");
            var snapshot = new string[rows.Length][];
            int textLength = 0;
            for (int i = 0; i < rows.Length; i++) {
                token.ThrowIfCancellationRequested();
                var row = rows[i];
                if (row == null || row.Length != width) throw new InvalidDataException("The table rows must have the same width.");
                snapshot[i] = (string[])row.Clone();
                foreach (string cell in snapshot[i]) {
                    if (cell == null || cell.Length > 2000) throw new InvalidDataException("A table cell exceeds the text limit.");
                    textLength += cell.Length;
                    if (textLength > 180000) throw new InvalidDataException("The table exceeds the text limit.");
                }
            }
            if (textLength == 0) throw new InvalidDataException("The web table is empty.");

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
