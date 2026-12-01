using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;

namespace kok {
    internal sealed class VideoTimeline {
        internal readonly string Resolution;
        internal readonly bool Proxy;
        internal readonly double Duration;
        readonly SubtitleTrack subtitles;

        internal VideoTimeline(Dictionary<string, object> options, List<MediaEditClip> clips, bool proxy) {
            Resolution = ModuleContext.Text(options, "resolution");
            if (Resolution != "1080p" && Resolution != "source") throw new InvalidDataException("视频导出分辨率无效。");
            Proxy = proxy;
            Duration = clips.Sum(ClipDuration);
            object value;
            if (options.TryGetValue("subtitles", out value) && value != null) {
                subtitles = ValidateSubtitles(Library.Json.Deserialize<SubtitleTrack>(Library.Json.Serialize(value)), Duration);
            }
        }

        internal bool NeedsRender { get { return Proxy || Resolution == "1080p" || subtitles != null; } }

        internal static double ClipDuration(MediaEditClip clip) {
            return (CreativeEdits.Number(clip.edit, "end", 0, 0, 86400) - CreativeEdits.Number(clip.edit, "start", 0, 0, 86400)) /
                CreativeEdits.Number(clip.edit, "rate", 1, .5, 2);
        }

        internal static SubtitleTrack ImportSubtitles(string file) {
            if (!Path.GetExtension(file).Equals(".srt", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("请选择 SRT 字幕文件。");
            return ValidateSubtitles(Subtitles.Read(file), null);
        }

        internal static SubtitleTrack ValidateSubtitles(SubtitleTrack track, double? duration) {
            if (track?.cues == null || track.cues.Count < 1 || track.cues.Count > 2000 || (track.name ?? "").Length > 260)
                throw new InvalidDataException("每个视频工程支持 1 至 2,000 条 SRT 字幕。");
            int characters = 0;
            var cues = new List<Cue>();
            foreach (var cue in track.cues) {
                if (cue == null || String.IsNullOrWhiteSpace(cue.text) || cue.text.Length > 2000 || cue.text.IndexOf('\0') >= 0 ||
                    Double.IsNaN(cue.start) || Double.IsNaN(cue.end) || cue.start < 0 || cue.end > 3600000 || cue.end - cue.start < .001)
                    throw new InvalidDataException("字幕文字或时间无效，每条字幕最多 2,000 字。");
                if (duration.HasValue && cue.end > duration.Value + .001) throw new InvalidDataException("字幕超出时间线，请调整片段时长或更换 SRT 文件。");
                characters += cue.text.Length;
                string text = NormalizeSubtitleText(cue.text);
                cues.Add(new Cue { start = cue.start, end = cue.end, text = text });
            }
            if (characters > 300000) throw new InvalidDataException("工程字幕超过 30 万字。");
            return new SubtitleTrack { name = track.name ?? "", generated = track.generated, cues = cues.OrderBy(cue => cue.start).ToList() };
        }

        internal static string NormalizeSubtitleText(string text) {
            return String.Join("\n", text.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n').Where(line => !String.IsNullOrWhiteSpace(line)));
        }

        internal static string Timestamp(double seconds) {
            long milliseconds = (long)Math.Round(seconds * 1000, MidpointRounding.AwayFromZero);
            return String.Format(CultureInfo.InvariantCulture, "{0:00}:{1:00}:{2:00},{3:000}",
                milliseconds / 3600000, milliseconds / 60000 % 60, milliseconds / 1000 % 60, milliseconds % 1000);
        }

        internal static string SubtitleFilter(string directory, string stamp, List<string> temporary, string text) {
            if (text.Length == 0) return null;
            string name = stamp + ".srt", file = Path.Combine(directory, name);
            temporary.Add(file);
            File.WriteAllText(file, text, new UTF8Encoding(false));
            return "subtitles=filename=" + name + ":force_style='FontName=Microsoft YaHei,FontSize=19,Outline=1.25,MarginV=26'";
        }

        internal string SegmentSubtitles(double start, double duration) {
            if (subtitles == null) return "";
            double end = start + duration;
            var cues = subtitles.cues.Where(cue => cue.start < end && cue.end > start)
                .Select(cue => new Cue { start = Math.Max(0, cue.start - start), end = Math.Min(duration, cue.end - start), text = cue.text });
            return WriteSubtitles(cues.Where(cue => Timestamp(cue.start) != Timestamp(cue.end)), true);
        }

        internal string SubtitleText() {
            if (subtitles == null) throw new InvalidDataException("请先添加时间线字幕。");
            return WriteSubtitles(subtitles.cues, false);
        }

        internal static string WriteSubtitles(IEnumerable<Cue> cues, bool escapeMarkup) {
            var text = new StringBuilder();
            int index = 1;
            foreach (var cue in cues) {
                string content = escapeMarkup ? cue.text.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;") : cue.text;
                text.Append(index++).Append('\n').Append(Timestamp(cue.start)).Append(" --> ").Append(Timestamp(cue.end)).Append('\n')
                    .Append(content).Append("\n\n");
            }
            return text.ToString();
        }
    }

    public partial class Library {
        internal object ReadVideoDraftSource(Entry item) {
            lock (gate) return new { signature = CreativeEdits.SourceSignature(item.path), draft = item.editDraft, draftVersion = StudyHash(item.editDraft) };
        }

        internal string SaveVideoDraft(string id, Dictionary<string, object> draft, string expected) {
            lock (gate) {
                var item = Find(id);
                if (item?.kind != "video") throw new InvalidDataException("请选择视频工程。");
                string current = StudyHash(item.editDraft);
                if (!String.IsNullOrEmpty(expected) && current != expected)
                    throw new InvalidOperationException(AgentVideoProjectTools.Changed);
                if (draft == null || Json.Serialize(draft).Length > 2 * 1024 * 1024) throw new InvalidDataException("编辑草稿过大。");
                string version = StudyHash(draft);
                if (version == current) return version;
                var previous = item.editDraft;
                item.editDraft = draft;
                try { Save(false, new[] { id }); }
                catch { item.editDraft = previous; throw; }
                return version;
            }
        }
    }
}
