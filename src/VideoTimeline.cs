using System;
using System.Collections.Generic;
using System.IO;

namespace kok {
    internal sealed class VideoTimeline {
        internal readonly double Duration;
        internal readonly bool NeedsRender;
        internal readonly object Options;
        readonly SubtitleTrack track;

        internal VideoTimeline(Dictionary<string, object> options, List<MediaEditClip> clips, bool proxy) {
            var result = VideoExecutor.Value<Dictionary<string, object>>("inspect", new { clips, timeline = options });
            Duration = AgentTaskState.Get<double>(result, "duration");
            track = AgentTaskState.Get<SubtitleTrack>(result, "subtitles");
            string resolution = ModuleContext.Text(options, "resolution");
            NeedsRender = proxy || resolution == "1080p" || track != null;
            Options = new { resolution, subtitles = track, proxy };
        }
        internal static SubtitleTrack ImportSubtitles(string file) {
            if (!Path.GetExtension(file).Equals(".srt", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("请选择 SRT 字幕文件。");
            return ValidateSubtitles(Subtitles.Read(file), null);
        }
        internal static SubtitleTrack ValidateSubtitles(SubtitleTrack track, double? seconds) {
            return VideoExecutor.Value<SubtitleTrack>("validateTrack", new { track, seconds });
        }
        internal static string WriteSubtitles(List<Cue> cues) { return VideoExecutor.Value<string>("srt", new { cues }); }
        internal string SubtitleText() {
            if (track == null) throw new InvalidDataException("请先添加时间线字幕。");
            return WriteSubtitles(track.cues);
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
