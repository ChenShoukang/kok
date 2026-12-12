using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace kok {
    internal static class AgentVideoProjectTools {
        internal const string Read = "read_video_project", Edit = "edit_video_subtitle", Module = "video-projects";
        internal const string Transcribe = "transcribe_video_project", Apply = "apply_video_subtitles";
        internal const string Translate = "translate_video_subtitles", Export = "export_video_project";
        internal const string Changed = "视频工程已变化，请重新读取并确认修改。";
        internal static string Target(AgentTaskOptions options) { return options?.videoProjectId ?? ""; }
        internal static bool IsTool(string tool) { return tool == Read || IsCandidate(tool) || tool == Export || SavesDraft(tool); }
        internal static bool SavesDraft(string tool) { return tool == Edit || tool == Apply; }
        internal static bool IsCandidate(string tool) { return tool == Transcribe || tool == Translate; }
        internal static string CandidateTool(AgentTaskOptions options) {
            if (options.videoSubtitleGeneration) return Transcribe;
            return String.IsNullOrEmpty(options.videoTranslationLanguage) ? null : Translate;
        }
        internal static string ExpectedSave(AgentTaskOptions options) { return CandidateTool(options) == null ? Edit : Apply; }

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
            var translate = Tool(Translate, "翻译工程字幕", "Request individual approval to translate the attached project cues into the user-selected language. Use apply_video_subtitles to review and save the timed candidate.", AgentRules.Props());
            translate.Requires = Need.NormalLibrary | Need.Ai | Need.Network;
            translate.ExecuteWithContext = (context, state, call, token) => context.Library.TranslateAgentVideoProject(state, call, token);
            var apply = Tool(Apply, "写入工程字幕", "Propose saving the latest recognized or translated track from this task to the same project. The host previews all cues and times before individual approval. Wait for the verified save receipt.", AgentRules.Props());
            apply.Execute = (library, state, call, token) => library.ApplyAgentVideoProject(state, call, token);
            var export = Tool(Export, "导出工程成品", "Deliver the user-selected SRT or burned-in MP4 from this saved project. Wait for the actual file receipt before finishing.", AgentRules.Props());
            export.ExecuteWithContext = (context, state, call, token) => context.Library.ExportAgentVideoProject(context, state, call, token);
            return new[] { read, edit, transcribe, translate, apply, export };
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
            var clips = CreativeEdits.ResolveClips(this, item, recipe, savedDraft: true);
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

        static string EditVideoCue(SavedVideoProject project, AgentCall call) {
            var edit = VideoExecutor.Value<Dictionary<string, string>>("editCue", new { track = project.subtitles, seconds = project.duration,
                index = AgentTaskState.Get<int>(call.args, "cue"), text = ModuleContext.Text(call.args, "text") });
            if (call.projectSignature != null && (call.beforeText != edit["before"] || call.afterText != edit["after"]))
                throw new AgentConflictException(AgentVideoProjectTools.Changed);
            call.beforeText = edit["before"];
            call.afterText = edit["after"];
            return edit["text"];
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
                    call.beforeText = project.item.name + " · " + VideoExecutor.Value<string>("timestamp", new { seconds = project.duration });
                    call.afterText = provider;
                } else if (call.tool == AgentVideoProjectTools.Translate) {
                    if (project.subtitles == null) throw new FormatException("请先添加时间线字幕。");
                    call.bindingSignature = new TranslationService(DataDir).VideoTranslationProvider();
                    call.beforeText = project.item.name + " · " + project.subtitles.cues.Count + " 条字幕";
                    call.afterText = state.options.videoTranslationLanguage + "\n" + call.bindingSignature;
                } else if (call.tool == AgentVideoProjectTools.Export) {
                    if (project.subtitles == null) throw new FormatException("请先添加时间线字幕。");
                    if (AgentVideoProjectTools.CandidateTool(state.options) != null && !state.calls.Any(row =>
                        row.tool == AgentVideoProjectTools.Apply && row.status == "done" && VideoProjectCurrent(row.result)
                        && OperationStatus(row.id) == "applied"))
                        throw new FormatException("请先确认并保存当前任务的字幕，再导出成品。");
                    call.beforeText = project.item.name;
                    call.afterText = VideoExportName(project, state.options.videoExportFormat) + "." + state.options.videoExportFormat;
                } else {
                    var candidate = state.calls.LastOrDefault(row => row.tool == AgentVideoProjectTools.CandidateTool(state.options) && row.status == "done");
                    if (candidate == null) throw new FormatException("请先生成当前工程的候选字幕。");
                    call.bindingSignature = candidate.id;
                    var track = CandidateVideoTrack(state, project, call);
                    call.beforeText = project.subtitles == null ? "" : VideoTimeline.WriteSubtitles(project.subtitles.cues);
                    call.afterText = VideoTimeline.WriteSubtitles(AgentTaskState.Get<List<Cue>>(track, "cues"));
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

        static Dictionary<string, object> CandidateVideoTrack(AgentTaskState state, SavedVideoProject project, AgentCall call) {
            var source = state.calls.FirstOrDefault(row => row.id == call.bindingSignature && row.tool == AgentVideoProjectTools.CandidateTool(state.options) && row.status == "done");
            if (source?.result == null || ModuleContext.Text(source.result, "videoProjectId") != project.item.id
                || source.projectSignature != project.version || !VideoSourcesMatch(source.sources, call.sources))
                throw new FormatException(AgentVideoProjectTools.Changed);
            string key = source.tool == AgentVideoProjectTools.Translate ? "translatedTrack" : "recognizedTrack";
            VideoTimeline.ValidateSubtitles(AgentTaskState.Get<SubtitleTrack>(source.result, key), project.duration);
            return AgentTaskState.Get<Dictionary<string, object>>(source.result, key);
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

        internal async Task<AgentToolReceipt> TranslateAgentVideoProject(AgentTaskState state, AgentCall call, CancellationToken token) {
            SavedVideoProject project;
            lock (gate) project = ApprovedVideoProject(state, call);
            var service = new TranslationService(DataDir);
            if (service.VideoTranslationProvider() != call.bindingSignature) throw new AgentConflictException("翻译服务已变化，请重新确认。");
            var result = await service.TranslateAsync(project.subtitles.cues.Select(c => c.text).ToList(), token,
                (done, total) => {}, false, state.options.videoTranslationLanguage);
            var track = await VideoExecutor.Run<Dictionary<string, object>>("translatedTrack",
                new { track = project.video["subtitles"], seconds = project.duration, parts = result.parts }, token);
            lock (gate) {
                ApprovedVideoProject(state, call);
                token.ThrowIfCancellationRequested();
                return new AgentToolReceipt { result = new Dictionary<string, object> {
                    { "text", "Translated " + result.parts.Count + " cues. Call apply_video_subtitles to review and save." },
                    { "videoProjectId", project.item.id }, { "projectVersion", project.version },
                    { "cueCount", result.parts.Count }, { "translatedTrack", track }
                } };
            }
        }

        static string VideoExportName(SavedVideoProject project, string format) {
            string name = Path.GetFileNameWithoutExtension(project.item.path);
            return (format == "mp4" ? "烧录字幕-" : "外挂字幕-") + (name.Length > 80 ? name.Substring(0, Char.IsHighSurrogate(name[79]) ? 79 : 80) : name);
        }

        internal async Task<AgentToolReceipt> ExportAgentVideoProject(ModuleContext context, AgentTaskState state, AgentCall call, CancellationToken token) {
            string format = state.options.videoExportFormat;
            if (format != "srt" && format != "mp4") throw new InvalidDataException("请选择 SRT 或 MP4。");
            SavedVideoProject project;
            lock (gate) {
                project = ApprovedVideoProject(state, call);
                CheckDocumentDirectory();
                var previous = FindOperation(call.id);
                if (previous != null) return ExistingVideoExport(previous, project, format);
            }
            var tools = new LocalMediaTools(DataDir, context.AppDirectory);
            return await VideoExecutor.InWorkDirectory(DocumentDirectory, async work => {
                await VideoExecutor.Run<object>("deliver", new {
                    extension = "." + format, encoder = tools.LocalEncoder, probe = tools.LocalProbe, clips = project.clips,
                    work, timeline = project.video, cache = Path.Combine(DataDir, "video-render-cache")
                }, token);
                lock (gate) {
                    ApprovedVideoProject(state, call);
                    token.ThrowIfCancellationRequested();
                    CheckDocumentDirectory();
                    var existing = FindOperation(call.id);
                    if (existing == null) InsertAgentFile(Path.Combine(work, "output." + format), VideoExportName(project, format), format, call.id,
                        "agent:" + state.id, AgentVideoProjectTools.Module, format == "mp4" ? "video" : "document", false, project.item.id, project.version);
                    return ExistingVideoExport(existing ?? FindOperation(call.id), project, format);
                }
            });
        }

        AgentToolReceipt ExistingVideoExport(Operation op, SavedVideoProject project, string format) {
            if (op.module != AgentVideoProjectTools.Module || op.videoProjectId != project.item.id || op.videoProjectVersion != project.version)
                throw new AgentConflictException(AgentVideoProjectTools.Changed);
            var receipt = VideoProjectOperationReceipt(op);
            if (receipt == null || ModuleContext.Text(receipt, "format") != format) throw new AgentConflictException(AgentVideoProjectTools.Changed);
            return new AgentToolReceipt { result = receipt, stamp = op.createdStamp };
        }

        internal bool VideoExportCurrent(AgentCall call) {
            lock (gate) {
                var op = FindOperation(call.id);
                return op?.state == "applied" && op.createdItemId == ModuleContext.Text(call.result, "id")
                    && VideoProjectSourcesCurrent(call) && AgentCreatedStamp(op.createdItemId) == op.createdStamp;
            }
        }

        internal bool VideoProjectSourcesCurrent(AgentCall call) {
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
            if (op.state != "applied") return null;
            if (op.createdItemId != null) {
                var file = Find(op.createdItemId);
                if (file == null || !File.Exists(file.path) || AgentCreatedStamp(file.id) != op.createdStamp) return null;
                return new Dictionary<string, object> {
                    { "text", "Exported and verified " + file.name + "." + file.ext.ToLowerInvariant() }, { "id", file.id }, { "name", file.name },
                    { "format", file.ext.ToLowerInvariant() }, { "stamp", op.createdStamp }, { "videoProjectId", op.videoProjectId },
                    { "projectVersion", op.videoProjectVersion }, { "readBackVerified", true }
                };
            }
            if (op.patches.Count != 1 || !op.patches[0].after.ContainsKey("editDraft")) return null;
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
                    var recognized = CandidateVideoTrack(state, project, call);
                    if (VideoTimeline.WriteSubtitles(AgentTaskState.Get<List<Cue>>(recognized, "cues")) != call.afterText) throw new AgentConflictException(AgentVideoProjectTools.Changed);
                    project.video["subtitles"] = recognized;
                } else {
                    string text = EditVideoCue(project, call);
                    // Patch the original JSON row so untouched cue properties and draft fields stay intact.
                    var track = AgentTaskState.Get<Dictionary<string, object>>(project.video, "subtitles");
                    var rows = AgentTaskState.Get<List<Dictionary<string, object>>>(track, "cues");
                    rows[AgentTaskState.Get<int>(call.args, "cue") - 1]["text"] = text;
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
