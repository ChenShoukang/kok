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

        sealed class HistoryRecord { public string id = ""; public bool revised = false; public Dictionary<string, string> sources = null; }
        sealed class HistoryReply { public List<HistoryRecord> records = null; public List<string> allSourceIds = null; }

        internal object ProjectArtifactHistory(string projectId, CancellationToken token, HashSet<string> allowed = null, bool restricted = false) {
            var project = normalLibrary.FindSpaceRecord(projectId);
            if (project?.kind != "project") throw new InvalidDataException("创作项目不存在。");
            var ids = (project.artifacts ?? new List<string>()).ToArray();
            var sessions = new HashSet<string>(project.sessions ?? new List<string>(), StringComparer.Ordinal);
            var legacyMedia = ids.Where(id => { var kind = normalLibrary.ProjectRevisionKind(id); return kind == "image" || kind == "video"; }).ToArray();
            var taskInputs = new List<object>();
            foreach (var row in TaskJournal.List().Where(row => sessions.Contains(row.sessionId) || legacyMedia.Length > 0)) {
                token.ThrowIfCancellationRequested();
                AgentTaskOptions options;
                try { options = TaskJournal.CreationOptions(row.id); }
                catch (Exception error) { RuntimeLog.Write("project-artifact-journal", error); continue; }
                if (options == null) continue;
                bool local = options.projectId == projectId && sessions.Contains(row.sessionId);
                bool legacy = String.IsNullOrEmpty(options.projectId) && (legacyMedia.Contains(options.imageProjectId) || legacyMedia.Contains(options.videoProjectId));
                if (!local && !legacy && !(sessions.Contains(row.sessionId) && String.IsNullOrEmpty(options.projectId))) continue;
                List<AgentEvent> events; AgentTaskState task;
                try {
                    events = TaskJournal.Events(row.id); task = AgentTaskState.Replay(row.id, events); options = task.options;
                    if (!legacy && options.projectId != projectId) continue;
                    local = options.projectId == projectId && sessions.Contains(row.sessionId);
                } catch (Exception error) { RuntimeLog.Write("project-artifact-journal", error); continue; }
                var completed = new Dictionary<string, AgentEvent>();
                foreach (var entry in events.Where(e => e.kind == "tool.completed" || e.kind == "tool.reused"))
                    completed[AgentTaskState.Get<string>(entry.data, "callId")] = entry;
                var reads = task.calls.Where(call => !call.hostGenerated && call.status == "done" && (ArtifactSourceReads.Contains(call.tool) ||
                    call.tool == AgentImageProjectTools.Read || call.tool == AgentVideoProjectTools.Read) && completed.ContainsKey(call.id))
                    .Select(call => new { sequence = completed[call.id].sequence, call.sources }).ToArray();
                var writes = task.calls.Where(call => completed.ContainsKey(call.id) && normalLibrary.OperationStatus(call.id) != "undone")
                    .Select(call => new { id = ProjectArtifactWriteId(call), call.sequence, time = completed[call.id].created, call.sources })
                    .Where(w => w.id != null).ToArray();
                taskInputs.Add(new { local, revised = !String.IsNullOrEmpty(options.revisionArtifactId), hasRevisionSpreadsheet = !String.IsNullOrEmpty(options.revisionSpreadsheetId), reads, writes });
            }
            var reply = AgentResearchKernel.RunLocal<HistoryReply>("project_artifact_history", new { artifactIds = ids, legacyMediaIds = legacyMedia, tasks = taskInputs });
            var current = normalLibrary.AgentSourceStamps(reply.allSourceIds ?? new List<string>());
            return (reply.records ?? new List<HistoryRecord>()).Select(rec => new {
                rec.id, rec.revised,
                sources = (rec.sources ?? new Dictionary<string, string>()).Where(stamp => allowed == null || allowed.Contains(stamp.Key) ||
                    !restricted && normalLibrary.Find(stamp.Key) == null).Select(stamp => {
                    var item = normalLibrary.Find(stamp.Key); bool available = item != null && File.Exists(item.path);
                    string version; current.TryGetValue(stamp.Key, out version);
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

        void CaptureRevisionSources(AgentTaskState task, AgentCall call) {
            if (String.IsNullOrEmpty(task.options.revisionSpreadsheetId) || !AgentRules.WriteTools.Contains(call.tool)) return;
            foreach (var id in task.options.revisionSources[ModuleContext.Text(call.args,"id")]) {
                var read = task.calls.LastOrDefault(c => c.steering > 0 && c.status == "done" &&
                    ArtifactSourceReads.Contains(c.tool) && c.sources.ContainsKey(id));
                if (read == null || !EvidenceCurrentFor(read,task))
                    throw new AgentFailure("source","请先重新读取本次修改依据的资料：" + id);
                call.sources[id] = read.sources[id];
            }
        }

        bool RevisionSourcesCurrent(AgentTaskState task, AgentCall call) {
            var ids = task.options.revisionSources[ModuleContext.Text(call.args,"id")];
            var stamps = normalLibrary.AgentSourceStamps(ids);
            return ids.All(id => stamps.ContainsKey(id) && call.sources.ContainsKey(id) && stamps[id] == call.sources[id]);
        }

        void CheckRevisionPair(AgentTaskOptions options) {
            var project = normalLibrary.FindSpaceRecord(options.projectId);
            bool Managed(string id, string format) {
                var item = normalLibrary.Find(id);
                return project?.kind == "project" && project.artifacts?.Contains(id) == true &&
                    options.allowed.Contains(id) && item?.ownedDocument == true && item.ext == format && File.Exists(item.path);
            }
            if (!Managed(options.revisionArtifactId, "DOCX") || !Managed(options.revisionSpreadsheetId, "XLSX"))
                throw new InvalidDataException("资料已变化，请重新预览。");
        }

        AgentTaskOptions PrepareInspectedRevision(AgentTaskState task, Dictionary<string,object> selection, string text) {
            var original = task.options;
            var stale = new InvalidDataException("资料已变化，请重新预览。");
            if (selection == null || task.status != "completed" || original.intent != "assist" ||
                original.approvalPolicy == "read_only" || !original.allowedToolsAuto || original.scope.mode != "all" ||
                original.businessVersion < 1 || !ResearchRuntime(task) || original.workspaceVersion != 0 ||
                !String.IsNullOrEmpty(original.parentTaskId) || !String.IsNullOrEmpty(original.revisionArtifactId) ||
                task.calls.Any(c => AgentRules.WriteTools.Contains(c.tool)) || task.steerVersion != 0 ||
                text.Length == 0 || text.Length > 400 || task.requests >= original.requestLimit) throw stale;
            var inspection = task.calls.SingleOrDefault(c => c.id == ModuleContext.Text(selection,"inspectionId")
                && c.tool == "inspect_project" && c.status == "done");
            if (inspection?.result == null) throw stale;
            var previous = AgentTaskState.Get<Dictionary<string,object>>(inspection.result,"project");
            var fresh = AgentTaskState.Get<Dictionary<string,object>>(ReadProjectLookup(task,inspection,CancellationToken.None),"project");
            string docId = ModuleContext.Text(selection,"documentId"), sheetId = ModuleContext.Text(selection,"spreadsheetId");
            var validated = AgentResearchKernel.RunLocal<Dictionary<string,object>>("project_revision_validate", new {
                documentId = docId, spreadsheetId = sheetId, previous, fresh, inScopeIds = task.TaskScope
            });
            if (!AgentTaskState.Get<bool>(validated,"ok")) throw stale;
            var next = Library.Json.Deserialize<AgentTaskOptions>(Library.Json.Serialize(original));
            next.projectId = ModuleContext.Text(validated,"projectId");
            next.revisionArtifactId = docId;
            next.revisionSpreadsheetId = sheetId;
            CheckRevisionPair(next);
            next.revisionSources = AgentTaskState.Get<Dictionary<string,string[]>>(validated,"revisionSources");
            var ids = AgentTaskState.Get<List<string>>(validated,"ids");
            next.scope = new AgentScope{mode="selected",ids=ids};
            next.allowed = normalLibrary.ResolveAgentScope(next.scope);
            if (ids.Any(id=>!next.allowed.Contains(id))) throw stale;
            next.projectBrief = "DOCX: " + next.revisionArtifactId + "\nXLSX: " + next.revisionSpreadsheetId;
            next.history.Clear();
            next.approvalPolicy = "each";
            next.allowSandbox = next.allowDelegation = next.useMemory = false;
            next.businessEnvironment = AgentBusinessCore.EnvironmentFor(next,normalLibrary);
            next.allowedTools = AgentBusinessCore.Plan(next,new[]{text}).tools;
            if (!next.allowedTools.Contains("replace_document_text") || !next.allowedTools.Contains("edit_spreadsheet")) throw stale;
            return next;
        }

        static void ValidateProjectRevisionTarget(AgentTaskOptions options, string tool, Dictionary<string,object> args) {
            if (!String.IsNullOrEmpty(options.revisionArtifactId) &&
                (AgentTaskState.IsEditTargetTool(tool) || SpreadsheetTools.IsWrite(tool)) &&
                ModuleContext.Text(args,"id") != (tool == "edit_spreadsheet" && !String.IsNullOrEmpty(options.revisionSpreadsheetId)
                    ? options.revisionSpreadsheetId : options.revisionArtifactId))
                throw new AgentFailure("policy","这次修订只能修改所选成果。");
        }
    }
}
