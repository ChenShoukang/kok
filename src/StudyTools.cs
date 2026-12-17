using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Threading.Tasks;

namespace kok {
    public class StudyReport {
        public string id, kind, title, body, fingerprint, created, language;
        public List<string> fileIds = new List<string>();
        public List<ChatReference> references = new List<ChatReference>();
        public bool sampled;
    }
    public class VideoChapter { public double start; public string title, summary; }
    public class VideoOutline { public string fingerprint, created, language, track; public bool sampled; public List<VideoChapter> chapters = new List<VideoChapter>(); }
    public class OutlinePart { public string id, text; public double start; }

    public partial class Library {
        public void SaveStudy(string id, StudyReport report) { lock (gate) { var entry = Find(id); if (entry == null) throw new FileNotFoundException("资料已移除。"); if (report.fileIds.Any(x => Find(x) == null)) throw new FileNotFoundException("资料已移除。"); if (entry.aiStudies == null) entry.aiStudies = new List<StudyReport>(); entry.aiStudies.RemoveAll(x => x.fingerprint == report.fingerprint); entry.aiStudies.Insert(0, report); while (entry.aiStudies.Count > 8) entry.aiStudies.RemoveAt(entry.aiStudies.Count - 1); Save(); } }
        public void SaveOutline(string id, VideoOutline outline) { lock (gate) { var entry = Find(id); if (entry == null) throw new FileNotFoundException("资料已移除。"); entry.videoOutline = outline; Save(); } }
        static string StableStudyJson(object value) {
            var map = value as Dictionary<string, object>;
            if (map != null) return "{" + String.Join(",", map.Keys.OrderBy(k => k, StringComparer.Ordinal).Select(k => Json.Serialize(k) + ":" + StableStudyJson(map[k]))) + "}";
            var list = value as object[];
            if (list != null) return "[" + String.Join(",", list.Select(StableStudyJson)) + "]";
            return Json.Serialize(value);
        }
        public static string StudyHash(object value) { var canonical = StableStudyJson(Json.DeserializeObject(Json.Serialize(value))); using (var hash = SHA256.Create()) return String.Concat(hash.ComputeHash(Encoding.UTF8.GetBytes(canonical)).Select(b => b.ToString("x2"))); }
    }

    public partial class MainWindow {
        sealed class StudyPromptReply { public string question = "", subject = "", title = ""; }
        sealed class OutlinePartsReply { public List<OutlinePart> parts = null; public bool sampled = false; public string context = "", prompt = "", error = ""; }
        sealed class ParseOutlineReply { public List<VideoChapter> chapters = null; public string error = ""; }

        async Task<object> RunStudyTask(Dictionary<string, object> args) {
            library.RequireAiMode();
            if (fileChatCancellation != null) throw new InvalidOperationException("请先停止当前回答。");
            var owner = library;
            string kind = StringArg(args, "kind"), jobId = StringArg(args, "jobId"), context = StringArg(args, "context"), source = StringArg(args, "source");
            List<string> ids;
            try { ids = Library.Json.Deserialize<List<string>>(Library.Json.Serialize(args["ids"])); } catch { throw new InvalidDataException("请选择有效的对比或回顾资料。"); }
            if (!new[] { "compare", "review" }.Contains(kind) || ids == null || ids.Count < (kind == "compare" ? 2 : 1) || ids.Count > 50 || ids.Any(String.IsNullOrEmpty) || ids.Distinct().Count() != ids.Count || ids.Any(id => owner.Find(id) == null) || context.Length > 38000 || String.IsNullOrWhiteSpace(context) || source.Length > 200 || jobId.Length < 1 || jobId.Length > 80)
                throw new InvalidDataException("请选择有效的对比或回顾资料。");
            var references = Library.ReadChatReferences(args);
            if (references == null || references.Count == 0 || references.Any(r => String.IsNullOrEmpty(r.fileId) || !ids.Contains(r.fileId)) || ids.Any(id => !references.Any(r => r.fileId == id)))
                throw new InvalidDataException("引用来源与所选资料不匹配。");
            bool english = owner.Db.settings.ContainsKey("uiLanguage") && Convert.ToString(owner.Db.settings["uiLanguage"]) == "en", sampled = args.ContainsKey("sampled") && Convert.ToBoolean(args["sampled"]);
            string language = english ? "en" : "zh", fingerprint = Library.StudyHash(new { version = 2, kind, ids, context, source, references, language, provider = translations.PublicConfig() });
            var previous = (owner.Find(ids[0]).aiStudies ?? new List<StudyReport>()).FirstOrDefault(r => r.fingerprint == fingerprint);
            if (previous != null) return new { report = previous, cached = true };
            var spec = AgentResearchKernel.RunLocal<StudyPromptReply>("study_prompt", new { kind, english, count = ids.Count }, 200000);
            using (var cancel = ModuleCancellation()) {
                fileChatCancellation = cancel; fileChatJob = jobId;
                try {
                    string answer = await translations.ChatAsync(spec.subject, context, source, spec.question, null, "", english, cancel.Token, delta => Notify("fileChatDelta", new { jobId, text = delta }));
                    cancel.Token.ThrowIfCancellationRequested(); owner.RequireAiMode();
                    if (library != owner) throw new OperationCanceledException(cancel.Token);
                    var report = new StudyReport { id = Guid.NewGuid().ToString("N"), kind = kind, title = spec.title, body = answer, fingerprint = fingerprint, created = DateTime.UtcNow.ToString("o"), language = language, fileIds = ids, references = references, sampled = sampled };
                    owner.SaveStudy(ids[0], report);
                    return new { report, cached = false };
                } catch (OperationCanceledException) { throw new InvalidOperationException("AI 回答已停止。"); } finally { fileChatCancellation = null; fileChatJob = ""; }
            }
        }

        public static List<OutlinePart> OutlineParts(List<Cue> cues, out bool sampled) {
            var reply = AgentResearchKernel.RunLocal<OutlinePartsReply>("outline_parts", new { cues }, 8000000);
            if (!String.IsNullOrEmpty(reply.error) || reply.parts == null)
                throw new InvalidDataException(String.IsNullOrEmpty(reply.error) ? "字幕内容为空、过长或格式无效。" : reply.error);
            sampled = reply.sampled;
            return reply.parts;
        }

        public static List<VideoChapter> ParseOutline(string answer, List<OutlinePart> parts) {
            var reply = AgentResearchKernel.RunLocal<ParseOutlineReply>("parse_outline", new { answer, parts }, 2000000);
            if (!String.IsNullOrEmpty(reply.error) || reply.chapters == null)
                throw new InvalidDataException(String.IsNullOrEmpty(reply.error) ? "字幕目录格式无效，请重试。" : reply.error);
            return reply.chapters;
        }

        async Task<object> GenerateVideoOutline(Dictionary<string, object> args) {
            library.RequireAiMode();
            if (fileChatCancellation != null) throw new InvalidOperationException("请先停止当前回答。");
            var owner = library;
            var item = RequireEntry(args);
            if (item.kind != "video") throw new InvalidDataException("请选择视频文件。");
            string jobId = StringArg(args, "jobId"), track = StringArg(args, "track");
            if (jobId.Length < 1 || jobId.Length > 80 || track.Length > 200) throw new InvalidDataException("字幕内容为空、过长或格式无效。");
            List<Cue> cues;
            try { cues = Library.Json.Deserialize<List<Cue>>(Library.Json.Serialize(args["cues"])); } catch { throw new InvalidDataException("字幕内容为空、过长或格式无效。"); }
            var built = AgentResearchKernel.RunLocal<OutlinePartsReply>("outline_parts", new { cues }, 8000000);
            if (!String.IsNullOrEmpty(built.error) || built.parts == null) throw new InvalidDataException(String.IsNullOrEmpty(built.error) ? "字幕内容为空、过长或格式无效。" : built.error);
            bool english = owner.Db.settings.ContainsKey("uiLanguage") && Convert.ToString(owner.Db.settings["uiLanguage"]) == "en";
            string language = english ? "en" : "zh", fingerprint = Library.StudyHash(new { version = 1, cues, language, provider = translations.PublicConfig() });
            if (item.videoOutline != null && item.videoOutline.fingerprint == fingerprint) return new { outline = item.videoOutline, cached = true };
            using (var cancel = ModuleCancellation()) {
                fileChatCancellation = cancel; fileChatJob = jobId;
                try {
                    string answer = await translations.ChatAsync(item.name, built.context, built.sampled ? "Subtitle segments, sampled" : "Subtitle segments", built.prompt, null, "", english, cancel.Token, delta => { });
                    var chapters = ParseOutline(answer, built.parts);
                    cancel.Token.ThrowIfCancellationRequested(); owner.RequireAiMode();
                    if (library != owner) throw new OperationCanceledException(cancel.Token);
                    var outline = new VideoOutline { fingerprint = fingerprint, created = DateTime.UtcNow.ToString("o"), language = language, track = track, sampled = built.sampled, chapters = chapters };
                    owner.SaveOutline(item.id, outline);
                    return new { outline, cached = false };
                } catch (OperationCanceledException) { throw new InvalidOperationException("AI 回答已停止。"); } finally { fileChatCancellation = null; fileChatJob = ""; }
            }
        }
    }
}
