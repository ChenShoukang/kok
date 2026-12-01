using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace kok {
    internal static class AgentVideoProjectTools {
        internal const string Read = "read_video_project", Edit = "edit_video_subtitle", Module = "video-projects";
        internal const string Transcribe = "transcribe_video_project", Apply = "apply_video_subtitles";
        internal const string Changed = "视频工程已变化，请重新读取并确认修改。";
        internal static string Target(AgentTaskOptions options) { return options?.videoProjectId ?? ""; }
        internal static bool IsTool(string tool) { return tool == Read || tool == Transcribe || SavesDraft(tool); }
        internal static bool SavesDraft(string tool) { return tool == Edit || tool == Apply; }
        internal static string ExpectedSave(AgentTaskOptions options) { return options.videoSubtitleGeneration ? Apply : Edit; }

        static object Index(int max, string description) {
            return AgentRules.Props("type", "integer", "minimum", 1, "maximum", max, "description", description);
        }

        static AgentToolSpec Tool(string name, string title, string description, Dictionary<string, object> properties, params string[] required) {
            var schema = CapabilitySchema.Obj(properties, required);
            return new AgentToolSpec {
                Name = name, Title = title, Description = description, Signature = name + "{" + String.Join(",", properties.Keys) + "}",
                Requires = Need.NormalLibrary, Write = name != Read, Properties = properties, Required = required,
                Validate = (action, exists) => {
                    try { CapabilitySchema.Check(schema, action.args); }
                    catch (InvalidDataException error) { throw new FormatException(error.Message, error); }
                }
            };
        }

        internal static AgentToolSpec[] Tools() {
            var read = Tool(Read, "读取视频工程", "Read subtitle cues from the saved video project attached to this task. Cue indexes are one-based. Page to the requested cue.", AgentRules.Props(
                "start", Index(2000, "First cue index. Defaults to 1."), "limit", Index(12, "Maximum number of cues. Defaults to 8.")));
            read.Read = (library, state, call, token) => Task.Run(() => library.ReadAgentVideoProject(state.options, call), token);
            var edit = Tool(Edit, "修改视频字幕", "Read the project first. Propose replacing the text of one exact cue in the current video project. The host shows the full text change and time code for individual approval.",
                AgentRules.Props("cue", Index(2000, "One-based cue index"), "text", AgentRules.Str("Replacement subtitle text", 2000)), "cue", "text");
            edit.Execute = (library, state, call, token) => library.ApplyAgentVideoProject(state, call, token);
            var transcribe = Tool(Transcribe, "识别工程音轨", "Request individual approval to transcribe the saved, edited timeline with the configured speech engine. Returns a candidate track; the project is saved only by apply_video_subtitles.", AgentRules.Props());
            transcribe.Requires = Need.NormalLibrary | Need.Ai | Need.Network;
            transcribe.ExecuteWithContext = (context, state, call, token) => context.Library.TranscribeAgentVideoProject(context, state, call, token);
            var apply = Tool(Apply, "写入工程字幕", "Propose saving the latest recognized track from this task to the same project. The host previews all cues and times before individual approval. Wait for the verified save receipt.", AgentRules.Props());
            apply.Execute = (library, state, call, token) => library.ApplyAgentVideoProject(state, call, token);
            return new[] { read, edit, transcribe, apply };
        }
    }

    public partial class Library {
        sealed class SavedVideoProject {
            public Entry item;
            public Dictionary<string, object> draft, video;
            public SubtitleTrack subtitles;
            public List<MediaEditClip> clips;
            public double duration;
            public string version;
        }

        SavedVideoProject ScopedVideoProject(AgentTaskOptions options) {
            string id = AgentVideoProjectTools.Target(options);
            if (IsPrivate || options.scope?.mode != "selected" || !AgentJournal.ValidId(id) || !options.allowed.Contains(id))
                throw new FormatException("请从视频工程打开 Agent 并选中该工程。");
            var item = Find(id);
            var draft = item?.editDraft;
            if (item == null || item.kind != "video" || draft == null || ModuleContext.Text(draft, "kind") != "video"
                || !File.Exists(item.path) || ModuleContext.Text(draft, "signature") != CreativeEdits.SourceSignature(item.path))
                throw new AgentConflictException("请先保存当前视频工程。");
            var recipe = Json.Deserialize<Dictionary<string, object>>(Json.Serialize(draft));
            var video = AgentTaskState.Get<Dictionary<string, object>>(recipe, "video");
            if (video == null) throw new FormatException("请先保存当前视频工程。");
            var track = AgentTaskState.Get<SubtitleTrack>(video, "subtitles");
            var clips = CreativeEdits.ResolveClips(this, item, recipe, ".mp4", savedDraft: true);
            var timeline = new VideoTimeline(video, clips, false);
            return new SavedVideoProject { item = item, draft = recipe, video = video, subtitles = track, clips = clips,
                version = StudyHash(draft), duration = timeline.Duration };
        }

        internal void CheckVideoProjectScope(AgentTaskOptions options) { lock (gate) ScopedVideoProject(options); }

        internal Dictionary<string, object> ReadAgentVideoProject(AgentTaskOptions options, AgentCall call) {
            lock (gate) {
                var project = ScopedVideoProject(options);
                int first = call.args.ContainsKey("start") ? AgentTaskState.Get<int>(call.args, "start") : 1;
                int limit = call.args.ContainsKey("limit") ? AgentTaskState.Get<int>(call.args, "limit") : 8;
                var rows = project.subtitles?.cues ?? new List<Cue>();
                int total = rows.Count;
                var cues = rows.Skip(first - 1).Take(limit).Select((cue, index) => new { cue = first + index, cue.start, cue.end, cue.text });
                return new Dictionary<string, object> {
                    { "text", Json.Serialize(new { project.item.name, project.duration, total, cues, next = first + limit <= total ? (int?)(first + limit) : null }) },
                    { "videoProjectId", project.item.id }, { "projectVersion", project.version }, { "firstCue", first }, { "lastCue", Math.Min(total, first + limit - 1) }
                };
            }
        }

        static Cue EditVideoCue(SavedVideoProject project, AgentCall call) {
            int index = AgentTaskState.Get<int>(call.args, "cue") - 1;
            if (project.subtitles == null || index < 0 || index >= project.subtitles.cues.Count) throw new FormatException("请选择有效的字幕条目。");
            var cue = project.subtitles.cues[index];
            string text = VideoTimeline.NormalizeSubtitleText(ModuleContext.Text(call.args, "text"));
            if (text == cue.text) throw new FormatException("字幕文字没有变化。");
            string position = String.Format(CultureInfo.InvariantCulture, "#{0} · {1} – {2}", index + 1, VideoTimeline.Timestamp(cue.start), VideoTimeline.Timestamp(cue.end));
            string before = position + "\n" + cue.text;
            cue.text = text;
            VideoTimeline.ValidateSubtitles(project.subtitles, project.duration);
            string after = position + "\n" + cue.text;
            if (call.projectSignature != null && (call.beforeText != before || call.afterText != after))
                throw new AgentConflictException(AgentVideoProjectTools.Changed);
            call.beforeText = before;
            call.afterText = after;
            return cue;
        }

        internal void PrepareAgentVideoProject(AgentTaskState state, AgentCall call) {
            try {
                var project = ScopedVideoProject(state.options);
                call.sources = AgentSourceStamps(project.clips.Select(clip => clip.id).Concat(new[] { project.item.id }));
                if (call.tool == AgentVideoProjectTools.Read) return;
                if (call.tool == AgentVideoProjectTools.Edit) {
                    int cue = AgentTaskState.Get<int>(call.args, "cue");
                    if (!state.calls.Any(read => read.tool == AgentVideoProjectTools.Read && read.status == "done" && read.result != null
                        && ModuleContext.Text(read.result, "projectVersion") == project.version
                        && AgentTaskState.Get<int>(read.result, "firstCue") <= cue && AgentTaskState.Get<int>(read.result, "lastCue") >= cue))
                        throw new FormatException("请先读取当前视频工程的目标字幕。");
                    EditVideoCue(project, call);
                } else if (call.tool == AgentVideoProjectTools.Transcribe) {
                    string provider;
                    call.bindingSignature = new SpeechService(DataDir).AgentTimelinePlan(out provider);
                    call.beforeText = project.item.name + " · " + VideoTimeline.Timestamp(project.duration);
                    call.afterText = provider;
                } else {
                    var candidate = state.calls.LastOrDefault(row => row.tool == AgentVideoProjectTools.Transcribe && row.status == "done");
                    if (candidate == null) throw new FormatException("请先识别当前工程的音轨。");
                    call.bindingSignature = candidate.id;
                    var track = RecognizedVideoTrack(state, project, call);
                    call.beforeText = project.subtitles == null ? "" : VideoTimeline.WriteSubtitles(project.subtitles.cues, false);
                    call.afterText = VideoTimeline.WriteSubtitles(track.cues, false);
                }
                call.projectSignature = project.version;
            } catch (InvalidDataException error) { throw new FormatException(error.Message, error); }
        }

        static bool VideoSourcesMatch(Dictionary<string, string> expected, Dictionary<string, string> current) {
            return expected.Count == current.Count && expected.All(pair => current.ContainsKey(pair.Key) && current[pair.Key] == pair.Value);
        }

        SavedVideoProject ApprovedVideoProject(AgentTaskState state, AgentCall call) {
            var project = ScopedVideoProject(state.options);
            if (project.version != call.projectSignature || !VideoSourcesMatch(call.sources, AgentSourceStamps(call.sources.Keys)))
                throw new AgentConflictException(AgentVideoProjectTools.Changed);
            return project;
        }

        static SubtitleTrack RecognizedVideoTrack(AgentTaskState state, SavedVideoProject project, AgentCall call) {
            var source = state.calls.FirstOrDefault(row => row.id == call.bindingSignature && row.tool == AgentVideoProjectTools.Transcribe && row.status == "done");
            if (source?.result == null || ModuleContext.Text(source.result, "videoProjectId") != project.item.id
                || source.projectSignature != project.version || !VideoSourcesMatch(source.sources, call.sources))
                throw new FormatException(AgentVideoProjectTools.Changed);
            return VideoTimeline.ValidateSubtitles(AgentTaskState.Get<SubtitleTrack>(source.result, "recognizedTrack"), project.duration);
        }

        internal async Task<AgentToolReceipt> TranscribeAgentVideoProject(ModuleContext context, AgentTaskState state, AgentCall call, CancellationToken token) {
            Dictionary<string, object> args;
            lock (gate) {
                var project = ApprovedVideoProject(state, call);
                args = new Dictionary<string, object> {
                    { "id", project.item.id }, { "jobId", call.id }, { "speechSignature", call.bindingSignature },
                    { "clips", project.clips.Select(clip => new Dictionary<string, object> { { "id", clip.id }, { "edit", clip.edit } }).ToList() }
                };
            }
            token.ThrowIfCancellationRequested();
            var result = await context.Jobs.WithCancellation(() => context.Invoke("generateTimelineSubtitles", args), token);
            token.ThrowIfCancellationRequested();
            var track = result as SubtitleTrack;
            if (track == null) throw new InvalidOperationException("语音识别已取消。");
            lock (gate) {
                var project = ApprovedVideoProject(state, call);
                return new AgentToolReceipt { result = new Dictionary<string, object> {
                    { "text", "Recognized " + track.cues.Count + " timed cues. Call apply_video_subtitles to preview and save them." },
                    { "videoProjectId", project.item.id }, { "projectVersion", project.version }, { "cueCount", track.cues.Count }, { "recognizedTrack", track }
                } };
            }
        }

        internal bool VideoRecognitionCurrent(AgentCall call) {
            lock (gate) return VideoProjectCurrent(call.result) && VideoSourcesMatch(call.sources, AgentSourceStamps(call.sources.Keys));
        }

        internal bool VideoProjectCurrent(Dictionary<string, object> result) {
            if (result == null) return false;
            lock (gate) {
                var item = Find(ModuleContext.Text(result, "videoProjectId"));
                return item?.editDraft != null && StudyHash(item.editDraft) == ModuleContext.Text(result, "projectVersion");
            }
        }

        internal Dictionary<string, object> VideoProjectOperationReceipt(Operation op) {
            if (op.state != "applied" || op.patches.Count != 1 || !op.patches[0].after.ContainsKey("editDraft")) return null;
            var change = op.patches[0];
            return new Dictionary<string, object> {
                { "text", "Saved the approved subtitles and verified the video project draft." },
                { "videoProjectId", change.id }, { "projectVersion", StudyHash(change.after["editDraft"]) }, { "readBackVerified", true }
            };
        }

        internal AgentToolReceipt ApplyAgentVideoProject(AgentTaskState state, AgentCall call, CancellationToken token) {
            lock (gate) {
                var project = ApprovedVideoProject(state, call);
                if (call.tool == AgentVideoProjectTools.Apply) {
                    var recognized = RecognizedVideoTrack(state, project, call);
                    if (VideoTimeline.WriteSubtitles(recognized.cues, false) != call.afterText) throw new AgentConflictException(AgentVideoProjectTools.Changed);
                    project.video["subtitles"] = recognized;
                } else {
                    var cue = EditVideoCue(project, call);
                    // Patch the original JSON row so untouched cue properties and draft fields stay intact.
                    var track = AgentTaskState.Get<Dictionary<string, object>>(project.video, "subtitles");
                    var rows = AgentTaskState.Get<List<Dictionary<string, object>>>(track, "cues");
                    rows[AgentTaskState.Get<int>(call.args, "cue") - 1]["text"] = cue.text;
                    track["cues"] = rows;
                    project.video["subtitles"] = track;
                }
                project.draft["video"] = project.video;
                string expected = StudyHash(project.draft);
                var changes = new List<AgentChange> { new AgentChange { id = project.item.id,
                    before = new Dictionary<string, object> { { "editDraft", project.item.editDraft } },
                    after = new Dictionary<string, object> { { "editDraft", project.draft } } } };
                token.ThrowIfCancellationRequested();
                var op = OperationPropose(call.tool == AgentVideoProjectTools.Apply ? "写入工程字幕" : "修改视频字幕", AgentVideoProjectTools.Module, "agent:" + state.id, changes, call.id);
                if (op.module != AgentVideoProjectTools.Module || op.patches.Count != 1 || StudyHash(op.patches[0].after["editDraft"]) != expected)
                    throw new AgentConflictException(AgentVideoProjectTools.Changed);
                op = OperationApply(call.id, true);
                if (StudyHash(Find(project.item.id).editDraft) != expected) throw new IOException("无法核对写入的视频工程。");
                return new AgentToolReceipt { result = VideoProjectOperationReceipt(op) };
            }
        }
    }
}
