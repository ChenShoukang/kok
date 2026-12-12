using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Threading;

namespace kok {
    public partial class Library {
        internal string ProjectRevisionKind(string id) {
            var item = Find(id);
            if (item == null) {
                try { ManagedImageProjectFile(id); return "image"; }
                catch (InvalidDataException) { return ""; }
                catch (IOException) { return ""; }
                catch (UnauthorizedAccessException) { return ""; }
                catch (FormatException) { return ""; }
                catch (AgentConflictException) { return ""; }
            }
            if (item.kind == "video" && item.editDraft != null && ModuleContext.Text(item.editDraft, "kind") == "video") return "video";
            if (SpreadsheetTools.IsFormat(item.ext)) return "spreadsheet";
            if (item.ext == "PPTX") return "presentation";
            if (item.ownedDocument && new[] { "MD", "TXT", "DOCX" }.Contains(item.ext)) return "document";
            return "";
        }
    }

    public partial class AgentService {
        static readonly string[] ArtifactSourceReads = { "read_items", "read_document", "read_presentation", "read_spreadsheet", "read_image" };

        static string ProjectArtifactWriteId(AgentCall call) {
            if (call.status != "done" || call.result == null) return null;
            var id = AgentTaskState.ArtifactId(call) ?? AgentTaskState.EditTargetId(call);
            if (id != null) return id;
            if (call.tool == AgentImageProjectTools.Edit) id = ModuleContext.Text(call.result, "imageProjectId");
            if (AgentVideoProjectTools.SavesDraft(call.tool)) id = ModuleContext.Text(call.result, "videoProjectId");
            if (call.tool == AgentVideoProjectTools.Export) id = ModuleContext.Text(call.result, "id");
            return AgentJournal.ValidId(id) ? id : null;
        }

        sealed class ArtifactRecord {
            internal string time;
            internal bool revised;
            internal Dictionary<string,string> sources;
        }

        internal object ProjectArtifactHistory(string projectId, CancellationToken token, HashSet<string> allowed = null, bool restricted = false) {
            var project = normalLibrary.FindSpaceRecord(projectId);
            if (project?.kind != "project") throw new InvalidDataException("创作项目不存在。");
            var ids = new HashSet<string>(project.artifacts ?? new List<string>(), StringComparer.Ordinal);
            var sessions = new HashSet<string>(project.sessions ?? new List<string>(), StringComparer.Ordinal);
            var legacyMedia = new HashSet<string>(ids.Where(id => {
                var kind = normalLibrary.ProjectRevisionKind(id);
                return kind == "image" || kind == "video";
            }), StringComparer.Ordinal);
            var records = new Dictionary<string, ArtifactRecord>();
            foreach (var row in TaskJournal.List().Where(row => sessions.Contains(row.sessionId) || legacyMedia.Count > 0)) {
                token.ThrowIfCancellationRequested();
                AgentTaskOptions options;
                try { options = TaskJournal.CreationOptions(row.id); }
                catch (Exception error) { RuntimeLog.Write("project-artifact-journal", error); continue; }
                if (options == null) continue;
                bool local = options.projectId == projectId && sessions.Contains(row.sessionId);
                // Older media editors could start a task directly. Its receipts are relevant once the
                // same saved engineering draft is explicitly attached to this project.
                bool legacy = String.IsNullOrEmpty(options.projectId) &&
                    (legacyMedia.Contains(options.imageProjectId) || legacyMedia.Contains(options.videoProjectId));
                if (!local && !legacy) continue;
                List<AgentEvent> events;
                AgentTaskState task;
                try {
                    events = TaskJournal.Events(row.id);
                    task = AgentTaskState.Replay(row.id, events);
                } catch (Exception error) { RuntimeLog.Write("project-artifact-journal", error); continue; }
                var completed = new Dictionary<string,AgentEvent>();
                foreach (var entry in events.Where(e => e.kind == "tool.completed" || e.kind == "tool.reused"))
                    completed[AgentTaskState.Get<string>(entry.data,"callId")] = entry;
                var reads = task.calls.Where(call => !call.hostGenerated && call.status == "done" && (ArtifactSourceReads.Contains(call.tool) ||
                    call.tool == AgentImageProjectTools.Read || call.tool == AgentVideoProjectTools.Read) && completed.ContainsKey(call.id))
                    .OrderBy(call => completed[call.id].sequence).ToArray();
                foreach (var call in task.calls) {
                    string id = ProjectArtifactWriteId(call);
                    if (id == null || !ids.Contains(id) || !local && !legacyMedia.Contains(id) || !completed.ContainsKey(call.id)
                        || normalLibrary.OperationStatus(call.id) == "undone") continue;
                    string time = completed[call.id].created;
                    ArtifactRecord previous;
                    if (records.TryGetValue(id, out previous) && String.CompareOrdinal(previous.time,time) > 0) continue;
                    var sources = new Dictionary<string,string>();
                    foreach (var read in reads.TakeWhile(read => completed[read.id].sequence < call.sequence))
                        foreach (var stamp in read.sources) if (stamp.Key != id) sources[stamp.Key] = stamp.Value;
                    foreach (var stamp in call.sources) if (stamp.Key != id) sources[stamp.Key] = stamp.Value;
                    records[id] = new ArtifactRecord { time = time, sources = sources, revised = !String.IsNullOrEmpty(options.revisionArtifactId) };
                }
            }
            var current = normalLibrary.AgentSourceStamps(records.Values.SelectMany(record => record.sources.Keys));
            return records.Select(pair => new {
                id = pair.Key, pair.Value.revised,
                sources = pair.Value.sources.Where(stamp => allowed == null || allowed.Contains(stamp.Key) ||
                    !restricted && normalLibrary.Find(stamp.Key) == null).Select(stamp => {
                    var item = normalLibrary.Find(stamp.Key);
                    bool available = item != null && File.Exists(item.path);
                    string version;
                    current.TryGetValue(stamp.Key,out version);
                    return new { id = stamp.Key, name = item?.name, available,
                        status = !available ? "missing" : String.IsNullOrEmpty(version) ? "unknown" : version == stamp.Value ? "current" : "changed" };
                }).ToArray()
            }).ToArray();
        }

        void PrepareProjectRevision(AgentTaskOptions options, SpaceRecord project) {
            string id = options.revisionArtifactId;
            if (String.IsNullOrEmpty(id)) return;
            if (!AgentJournal.ValidId(id) || project?.artifacts?.Contains(id) != true || options.scope?.mode != "selected")
                throw new InvalidDataException("请从项目详情选择要修订的成果。");
            var kind = normalLibrary.ProjectRevisionKind(id);
            if (kind == "" || kind != "image" && !options.allowed.Contains(id))
                throw new InvalidDataException("请从项目详情选择要修订的成果。");
            options.imageProjectId = kind == "image" ? id : "";
            options.videoProjectId = kind == "video" ? id : "";
            options.videoSubtitleGeneration = false;
            options.videoTranslationLanguage = options.videoExportFormat = "";
            options.allowDelegation = options.allowSandbox = options.useMemory = false;
        }

        static void ValidateProjectRevisionTarget(AgentTaskOptions options, string tool, Dictionary<string,object> args) {
            if (!String.IsNullOrEmpty(options.revisionArtifactId) &&
                (AgentTaskState.IsEditTargetTool(tool) || SpreadsheetTools.IsWrite(tool)) &&
                ModuleContext.Text(args,"id") != options.revisionArtifactId)
                throw new AgentFailure("policy","这次修订只能修改所选成果。");
        }
    }
}
