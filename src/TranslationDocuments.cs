using System;
using System.IO;
using System.Linq;
using System.Text;
using System.IO.Compression;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Windows.Forms;
using System.Threading.Tasks;

namespace kok {
    // Translate text nodes while keeping the original archive, relationships and styles.
    public sealed class TranslationDocument {
        public string format, signature;
        public List<string> parts = new List<string>(), displayParts = new List<string>();
        public List<int> sections = new List<int>();
    }

    public static class TranslationDocuments {
        sealed class ValidateReply { public Dictionary<string, string> values = null; public string error = ""; }

        public static Dictionary<int, string> ValidatePart(string source, string translated) {
            var reply = AgentResearchKernel.RunLocal<ValidateReply>("translation_validate_part", new { source, translated }, 2000000);
            if (!String.IsNullOrEmpty(reply.error) || reply.values == null)
                throw new InvalidDataException(String.IsNullOrEmpty(reply.error) ? "译文的格式标记不完整，请重试该段翻译。" : reply.error);
            var map = new Dictionary<int, string>();
            foreach (var pair in reply.values) map[Int32.Parse(pair.Key)] = pair.Value;
            return map;
        }

        public static TranslationDocument Prepare(string file) {
            var reply = LocalExecutors.Run("ooxml.cjs", "原格式翻译", "prepare_translation", new { file },
                System.Threading.CancellationToken.None, maxResultLength: 48000000);
            return new TranslationDocument {
                format = ModuleContext.Text(reply, "format"),
                signature = ModuleContext.Text(reply, "signature"),
                parts = AgentTaskState.Get<List<string>>(reply, "parts") ?? new List<string>(),
                displayParts = AgentTaskState.Get<List<string>>(reply, "displayParts") ?? new List<string>(),
                sections = AgentTaskState.Get<List<int>>(reply, "sections") ?? new List<int>()
            };
        }

        public static byte[] Export(string file, string signature, List<int> indices, List<string> translated, bool bilingual) {
            var reply = LocalExecutors.Run("ooxml.cjs", "原格式翻译", "export_translation",
                new { file, signature, indices, translated, bilingual }, System.Threading.CancellationToken.None, maxResultLength: 64000000);
            return Convert.FromBase64String(ModuleContext.Text(reply, "base64"));
        }
    }

    public partial class MainWindow {
        static readonly string[] DocumentTranslationActions = { "translationDocument", "exportTranslationDocument", "saveTranslationArtifact" };
        async Task<object> HandleDocumentTranslationAction(string action, Dictionary<string, object> args, Form owner) {
            var entry = RequireEntry(args);
            var target = library;
            if (action == "translationDocument") {
                var prepared = await Task.Run(() => TranslationDocuments.Prepare(entry.path));
                return new { format = prepared.format, signature = prepared.signature, parts = prepared.parts, displayParts = prepared.displayParts, sections = prepared.sections };
            }
            string format = StringArg(args, "format");
            byte[] bytes;
            if (action == "exportTranslationDocument") {
                var indices = Library.Json.Deserialize<List<int>>(Library.Json.Serialize(args["indices"]));
                var parts = Library.Json.Deserialize<List<string>>(Library.Json.Serialize(args["parts"]));
                bool bilingual = args.ContainsKey("bilingual") && Convert.ToBoolean(args["bilingual"]);
                backgroundLibraryWrites++;
                try { bytes = await Task.Run(() => TranslationDocuments.Export(entry.path, StringArg(args, "signature"), indices, parts, bilingual)); } finally { backgroundLibraryWrites--; }
                format = Path.GetExtension(entry.path).TrimStart('.').ToLowerInvariant();
            } else if (format == "pdf") {
                string encoded = StringArg(args, "base64");
                if (encoded.Length > 44 * 1024 * 1024) throw new InvalidDataException("译文文件过大，请按章节或页面导出。");
                bytes = Convert.FromBase64String(encoded);
                if (bytes.Length < 8 || Encoding.ASCII.GetString(bytes, 0, 5) != "%PDF-") throw new InvalidDataException("PDF 内容无效。");
            } else if (new[] { "txt", "md", "markdown", "html", "htm", "csv", "json", "log", "srt" }.Contains(format)) {
                string text = StringArg(args, "text");
                if (text.Length > 16 * 1024 * 1024) throw new InvalidDataException("译文过大。");
                bytes = new UTF8Encoding(false).GetBytes(text);
            } else throw new InvalidDataException("请选择支持的导出格式。");
            if (library != target) throw new OperationCanceledException();
            using (var dialog = new SaveFileDialog { Title = L("导出译文"), Filter = format.ToUpperInvariant() + "|*." + format, DefaultExt = format, AddExtension = true, FileName = entry.name + L("-译文") + "." + format }) {
                if (dialog.ShowDialog(owner) != DialogResult.OK) return false;
                EnsureExportDestination(dialog.FileName);
                if (!String.Equals(Path.GetExtension(dialog.FileName), "." + format, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("请选择支持的导出格式。");
                string temp = dialog.FileName + "." + Guid.NewGuid().ToString("N") + ".tmp";
                try { File.WriteAllBytes(temp, bytes); if (File.Exists(dialog.FileName)) File.Replace(temp, dialog.FileName, null); else File.Move(temp, dialog.FileName); } finally { if (File.Exists(temp)) File.Delete(temp); }
                return true;
            }
        }
    }
}
