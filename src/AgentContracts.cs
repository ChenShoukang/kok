using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;

namespace kok {
    public sealed class AgentTaskSpec {
        public int version = 1, revision, userRevision, requirementsVersion;
        public string goal = "", projectId = "";
        public bool? verifyCode;
        public string purpose = "", audience = "";
        public List<string> excludedDeliverables = new List<string>();
        public string[] capabilities = new string[0];
        public AgentSpecScope scope = new AgentSpecScope();
        public List<AgentSpecDeliverable> deliverables = new List<AgentSpecDeliverable>();
        public bool fullRead, targetedEdit;
        public AgentSpecLimits limits = new AgentSpecLimits();
    }
    public sealed class AgentSpecScope { public string mode = "all", collection = ""; public string[] ids = new string[0]; }
    public sealed class AgentSpecLimits { public int requests, contextTokens; }
    public sealed class AgentSpecDeliverable { public string kind = "", format = "", unit = "none"; public int count = 1, pages, minLength, maxLength; public List<string> sections = new List<string>(); }
    public sealed class AgentAssetRef { public string id = "", role = "source", kind = "", format = "", version = "", originCallId = "", projectId = "", path = ""; public bool available; }
    public sealed class AgentCapabilityInfo { public string id = "", title = "", status = "planned", reason = ""; public string[] tools = new string[0]; }

    // Versioned projections of the existing authoritative task requirements and native receipts.
    internal static class AgentContracts {
        internal static AgentTaskSpec Task(AgentTaskState task) {
            var o = task.options;
            var current = AgentDeliveryRules.Derive(o, task.adjustments);
            var scopeIds = o.scope != null && o.scope.mode == "selected"
                ? task.TaskScope.ToArray()
                : task.calls.Where(c => c.status == "done" && c.sources != null).SelectMany(c => c.sources.Keys).Concat(task.createdArtifactIds).Distinct().Take(200).ToArray();
            return AgentResearchKernel.RunLocal<AgentTaskSpec>("build_task_spec", new {
                delivery = current,
                goal = o.goal ?? "",
                adjustments = task.adjustments ?? new List<string>(),
                projectId = o.projectId ?? "",
                specRevision = task.SpecRevision,
                userRevision = task.adjustments.Count,
                requirementsVersion = o.requirementsVersion,
                verifyCode = o.businessVersion >= 1 ? AgentBusinessCore.Plan(o, task.adjustments).contract.CodeVerification : null,
                hasImageTarget = AgentImageProjectTools.Target(o) != "",
                hasVideoTarget = AgentVideoProjectTools.Target(o) != "",
                workspaceVersion = o.workspaceVersion,
                continuationDomain = o.continuationDomain ?? "",
                scopeMode = o.scope == null ? "all" : o.scope.mode,
                scopeCollection = o.scope == null ? "" : o.scope.collection ?? "",
                scopeIds,
                requestLimit = o.requestLimit,
                contextTokens = o.contextTokens
            }, 1000000);
        }

        internal static List<AgentAssetRef> Assets(AgentTaskState task, Library library) {
            var artifacts = new HashSet<string>(task.createdArtifactIds.Concat(task.calls.Where(c => c.status == "done").Select(AgentTaskState.ArtifactId).Where(id => id != null)));
            var selected = task.options.scope != null && task.options.scope.mode == "selected" ? task.options.scope.ids ?? new List<string>() : new List<string>();
            var ids = selected.Concat(task.calls.Where(c => c.status == "done" && c.sources != null).SelectMany(c => c.sources.Keys)).Concat(artifacts).Where(task.InScope).Distinct().ToList();
            var stamps = library.AgentSourceStamps(ids);
            var rows = new List<AgentAssetRef>();
            foreach (string id in ids) {
                var entry = library.Find(id);
                string stamp;
                stamps.TryGetValue(id, out stamp);
                var creator = task.calls.LastOrDefault(c => c.status == "done" && AgentTaskState.ArtifactId(c) == id);
                rows.Add(new AgentAssetRef { id = id, role = artifacts.Contains(id) ? "artifact" : "source", kind = entry == null ? "" : entry.kind ?? "", format = entry == null ? "" : entry.ext ?? "", version = stamp ?? "", available = entry != null && File.Exists(entry.path), originCallId = creator == null ? "" : creator.id, projectId = task.options.projectId ?? "" });
            }
            foreach (var call in task.calls.Where(c => c.status == "done" && c.result != null && (AgentWorkspaceTools.Names.Contains(c.tool) || c.tool == "read_text_file" || c.tool == "write_text_file" || AgentCommandJobTools.Names.Contains(c.tool)))) {
                var result = call.result;
                if (result.ContainsKey("result") && result["result"] != null) result = AgentTaskState.Get<Dictionary<string, object>>(result, "result");
                foreach (var saved in AgentTaskState.Get<List<AgentAssetRef>>(result, "assets") ?? new List<AgentAssetRef>()) {
                    if (!saved.id.StartsWith("workspace:", StringComparison.Ordinal) || String.IsNullOrEmpty(saved.path)) continue;
                    var asset = saved;
                    try { var current = AgentExecution.WorkspaceAsset(library, saved.path, saved.role); if (current.id == saved.id) asset = current; else asset.available = false; } catch { asset.available = false; }
                    asset.originCallId = String.IsNullOrEmpty(saved.originCallId) ? call.id : saved.originCallId;
                    asset.projectId = task.options.projectId ?? "";
                    var previous = rows.FirstOrDefault(r => r.id == asset.id);
                    if (previous != null && previous.role == "artifact" && asset.role == "source") { asset.role = "artifact"; asset.originCallId = previous.originCallId; }
                    rows.RemoveAll(r => r.id == asset.id);
                    rows.Add(asset);
                }
            }
            return rows;
        }

        internal static List<AgentCapabilityInfo> Capabilities(Library library, string appDirectory) {
            return AgentResearchKernel.RunLocal<List<AgentCapabilityInfo>>("build_capabilities", new {
                enabledTools = AgentRules.Tools.Where(t => ModuleRegistry.Builtins.ToolEnabled(t.Name, library)).Select(t => t.Name).ToArray(),
                executionConfigured = AgentExecution.Configured(library),
                imageProjectAvailable = AgentImageProjectTools.Available(appDirectory),
                spreadsheetAvailable = SpreadsheetTools.Available(appDirectory),
                imageTools = new[] { "read_image", AgentImageProjectTools.Read, AgentImageProjectTools.Edit },
                videoTools = new[] { "index_video_frames", "generate_subtitles", AgentVideoProjectTools.Read, AgentVideoProjectTools.Edit, AgentVideoProjectTools.Transcribe, AgentVideoProjectTools.Translate, AgentVideoProjectTools.Apply, AgentVideoProjectTools.Export },
                spreadsheetTools = SpreadsheetTools.Names,
                shellTools = ShellAgentTools.Names()
            }, 1000000);
        }
    }
}
