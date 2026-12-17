using System;
using System.IO;
using System.Linq;
using System.Text;
using System.IO.Compression;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace kok {
    public class PresentationShape {
        public string id, kind = "text", text = "", fontFamily = "Microsoft YaHei", color = "222222", fill = "", line = "", image = "", align = "left", valign = "top";
        public double x, y, w = 5, h = 1, fontSize = 24, rotation, padX, padY;
        public bool bold, italic;
        public SpreadsheetChartData chart;
    }
    public class PresentationSlide { public string id, title = "", notes = "", background = "FFFFFF"; public List<PresentationShape> shapes = new List<PresentationShape>(); }
    public class PresentationDeck { public string name = ""; public double width = 13.333333, height = 7.5; public int unsupported; public bool linked; public List<PresentationSlide> slides = new List<PresentationSlide>(); }

    public static class PresentationFiles {
        const int Limit = 32 * 1024 * 1024;

        public static PresentationDeck Read(string path, bool images = true) {
            if (new FileInfo(path).Length > Limit) throw new InvalidDataException("PPTX 超过 32 MB，请使用系统应用。");
            var reply = LocalExecutors.Run("ooxml.cjs", "演示文稿", "read_presentation", new { file = path, images },
                System.Threading.CancellationToken.None, maxResultLength: 48000000);
            return AgentTaskState.Get<PresentationDeck>(reply, "deck");
        }

        public static PresentationDeck Read(Stream stream, bool images = true) {
            using (var buffer = new MemoryStream()) {
                stream.CopyTo(buffer);
                byte[] bytes = buffer.ToArray();
                if (bytes.Length > Limit) throw new InvalidDataException("PPTX 超过 32 MB，请使用系统应用。");
                var reply = LocalExecutors.Run("ooxml.cjs", "演示文稿", "read_presentation",
                    new { base64 = Convert.ToBase64String(bytes), images }, System.Threading.CancellationToken.None, maxResultLength: 48000000);
                return AgentTaskState.Get<PresentationDeck>(reply, "deck");
            }
        }

        public static byte[] Decode(string encoded) {
            if (encoded == null || encoded.Length > 44 * 1024 * 1024) throw new InvalidDataException("PPTX 超过 32 MB，请使用系统应用。");
            byte[] bytes;
            try { bytes = Convert.FromBase64String(encoded); } catch { throw new InvalidDataException("PPTX 文件结构无效。"); }
            if (bytes.Length > Limit) throw new InvalidDataException("PPTX 超过 32 MB，请使用系统应用。");
            using (var stream = new MemoryStream(bytes)) Read(stream, false);
            return bytes;
        }
    }

    public partial class Library {
        public Entry CreatePresentation(string name, string collection, byte[] bytes, string operationId = "", string operationSource = "") {
            if (IsPrivate) throw new InvalidOperationException("请先返回普通资料库新建或保存文档。");
            name = (name ?? "").Trim();
            if (name.EndsWith(".pptx", StringComparison.OrdinalIgnoreCase)) name = name.Substring(0, name.Length - 5);
            collection = collection ?? "";
            if (name.Length < 1 || name.Length > 100 || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || name.EndsWith(".") || Regex.IsMatch(name, @"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", RegexOptions.IgnoreCase) || collection.Length > 100 || collection.Any(Char.IsControl))
                throw new InvalidDataException("请输入有效的文档名称，最多 100 个字符。");
            lock (gate) {
                CheckDocumentDirectory();
                string file = null;
                for (int n = 1; n < 10000; n++) {
                    var candidate = Path.Combine(DocumentDirectory, name + (n == 1 ? "" : " (" + n + ")") + ".pptx");
                    try {
                        using (var stream = new FileStream(candidate, FileMode.CreateNew, FileAccess.Write)) stream.Write(bytes, 0, bytes.Length);
                        file = candidate; break;
                    } catch (IOException) { if (!File.Exists(candidate)) throw; }
                }
                if (file == null) throw new IOException("同名文档过多，请更换名称。");
                var info = new FileInfo(file);
                var entry = new Entry { id = Guid.NewGuid().ToString("N"), name = Path.GetFileNameWithoutExtension(file), path = file, agentOperationId = operationId, ext = "PPTX", kind = "document", ownedDocument = true, collection = collection, size = info.Length, added = DateTime.UtcNow.ToString("o"), modified = info.LastWriteTimeUtc.ToString("o") };
                Db.items.Add(entry);
                bool added = collection != "" && !Db.collections.Contains(collection);
                if (added) Db.collections.Add(collection);
                Operation createdOp = null;
                try {
                    if (operationSource != "") createdOp = TrackCreatedOperation(entry, operationId, operationSource, "presentations");
                    Save();
                } catch {
                    if (createdOp != null) Db.operations.Remove(createdOp);
                    Db.items.Remove(entry);
                    if (added) Db.collections.Remove(collection);
                    File.Delete(file);
                    throw;
                }
                return entry;
            }
        }
    }

    public partial class MainWindow {
        async Task<object> HandlePresentation(string action, Dictionary<string, object> args, System.Windows.Forms.Form owner) {
            var target = library;
            if (action == "previewPresentation") {
                string tool = StringArg(args, "tool");
                if (tool != "create_presentation" && tool != "edit_presentation") throw new InvalidDataException("Agent 修改无效。");
                var values = Library.Json.Deserialize<Dictionary<string, object>>(Library.Json.Serialize(args["args"]));
                AgentRules.ValidateAction(new AgentAction { tool = tool, args = values }, id => target.Find(id) != null);
                return await Task.Run(() => {
                    byte[] preview = tool == "create_presentation" ? AgentSlides.Build(values) : target.PresentationEditPreview(values);
                    using (var memory = new MemoryStream(preview)) return PresentationFiles.Read(memory);
                });
            }
            if (action == "readPresentation") {
                var entry = RequireEntry(args);
                if (entry.ext != "PPTX") throw new InvalidDataException("请使用 PPTX 格式；旧版 PPT 请先转换。");
                var deck = await Task.Run(() => PresentationFiles.Read(entry.path));
                if (library != target) throw new InvalidOperationException("文件已切换。");
                deck.name = entry.name;
                return deck;
            }
            byte[] bytes = PresentationFiles.Decode(StringArg(args, "base64"));
            if (action == "savePresentation") {
                var entry = RequireEntry(args);
                backgroundLibraryWrites++;
                try { var result = await Task.Run(() => target.SavePresentation(entry.id, bytes, StringArg(args, "signature"))); Notify("libraryChanged", null); return result; } finally { backgroundLibraryWrites--; }
            }
            if (action == "newPresentation") {
                backgroundLibraryWrites++;
                try { var item = await Task.Run(() => target.CreatePresentation(StringArg(args, "name"), StringArg(args, "collection"), bytes)); Notify("libraryChanged", null); return item; } finally { backgroundLibraryWrites--; }
            }
            var original = RequireEntry(args);
            string destination = ChooseEditDestination(owner, original, ".pptx", "PowerPoint|*.pptx");
            if (destination == null) return new { cancelled = true };
            backgroundLibraryWrites++;
            try {
                string temp = destination + "." + Guid.NewGuid().ToString("N") + ".tmp";
                try { File.WriteAllBytes(temp, bytes); if (File.Exists(destination)) File.Replace(temp, destination, null); else File.Move(temp, destination); } finally { if (File.Exists(temp)) File.Delete(temp); }
                target.Import(new[] { destination }, null);
                Notify("libraryChanged", null);
                return new { saved = true, name = Path.GetFileName(destination) };
            } finally { backgroundLibraryWrites--; }
        }
    }
}
