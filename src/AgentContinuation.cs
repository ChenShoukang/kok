using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;

namespace kok {
    internal static class AgentContinuation {
        sealed class ContextReply {
            public bool requested = false;
            public string actions = "";
            public string guidance = "";
        }

        internal static bool Requested(string goal) {
            return AgentResearchKernel.RunLocal<ContextReply>("continuation_context", new { mode = "requested", goal = goal ?? "" }, 200000).requested;
        }

        internal static string Actions(AgentTaskOptions options, IEnumerable<string> adjustments = null) {
            string current = AgentTaskIntent.Actions(AgentTaskIntent.Combined(options.goal ?? "", adjustments));
            if (options.continuationDomain != "coding") return current;
            var requirement = AgentTaskIntent.Current(options, adjustments);
            return AgentResearchKernel.RunLocal<ContextReply>("continuation_context", new {
                mode = "actions",
                goal = options.goal ?? "",
                adjustments = (adjustments ?? Enumerable.Empty<string>()).ToArray(),
                continuationDomain = options.continuationDomain ?? "",
                requiresDocument = requirement.RequiresDocument,
                requiresPresentation = requirement.RequiresPresentation,
                needsLibrary = AgentWorkspaceTools.NeedsLibrary(current)
            }, 500000).actions ?? current;
        }

        internal static string Guidance(AgentTaskOptions options) {
            if (String.IsNullOrEmpty(options.continuationTaskId)) return "";
            return AgentResearchKernel.RunLocal<ContextReply>("continuation_context", new {
                mode = "guidance",
                continuationTaskId = options.continuationTaskId,
                continuationGoal = options.continuationGoal ?? "",
                continuationDomain = options.continuationDomain ?? "",
                continuationFiles = options.continuationFiles ?? new List<string>()
            }, 500000).guidance ?? "";
        }
    }

    public partial class AgentService {
        // Resolve only journal tasks actually present on the selected native conversation branch.
        // Caller-provided history, continuation ids and model output cannot supply an anchor.
        internal void PrepareContinuation(AgentTaskOptions options) {
            options.continuationTaskId = ""; options.continuationGoal = ""; options.continuationDomain = "";
            options.continuationWorkspaceId = ""; options.continuationFiles = new List<string>();
            if (!AgentContinuation.Requested(options.goal) || !SessionStore.Exists(options.sessionId)) return;
            SyncSession(options.sessionId);
            var branch = SessionStore.BranchEntries(options.sessionId, options.sessionLeafId);
            var branchIds = new HashSet<string>(branch.Select(entry => entry.id), StringComparer.Ordinal);
            var linked = branch.AsEnumerable().Reverse().Where(entry => entry.data != null)
                .Select(entry => SessionText(entry.data, "taskId")).Where(AgentJournal.ValidId).Distinct().ToList();
            var legacy = TaskJournal.List().Where(row => String.IsNullOrEmpty(row.parentTaskId) && SessionTerminal.Contains(row.status))
                .OrderByDescending(row => row.sessionId == options.sessionId).ThenByDescending(row => row.updated, StringComparer.Ordinal)
                .Take(32).Select(row => row.id);
            AgentTaskState prior = null;
            foreach (string id in linked.Concat(legacy).Distinct()) {
                AgentTaskState candidate;
                try { candidate = LoadTask(id); } catch (IOException) { continue; }
                if (candidate.options == null || !String.IsNullOrEmpty(candidate.options.parentTaskId) ||
                    !SessionTerminal.Contains(candidate.status) || !candidate.events.Any(entry => branchIds.Contains(entry.id))) continue;
                prior = candidate; break;
            }
            if (prior == null) return;
            var allowed = new HashSet<string>(options.allowed ?? new List<string>(), StringComparer.Ordinal);
            var selected = AgentResearchKernel.RunLocal<Dictionary<string, object>>("continuation_context", new {
                mode = "select",
                priorWorkspaceVersion = prior.options.workspaceVersion,
                executionConfigured = AgentExecution.Configured(normalLibrary),
                hasSelectedScope = options.scope.mode == "selected" && options.scope.ids != null && options.scope.ids.Count > 0,
                requiresDocument = options.delivery.requiresDocumentArtifact,
                requiresPresentation = options.delivery.requiresPresentationArtifact,
                workspaceId = AgentExecution.Configured(normalLibrary) ? AgentWorkspaceTools.RootId(normalLibrary) : "",
                priorCalls = prior.calls.Where(c => c.result != null).Select(c => new { c.status, workspaceId = ModuleContext.Text(c.result, "workspaceId"), path = ModuleContext.Text(c.result, "path") }).ToArray(),
                priorArtifacts = AgentContracts.Assets(prior, normalLibrary).Where(a => a.role == "artifact" && a.available && allowed.Contains(a.id) && !a.id.StartsWith("workspace:")).Select(a => new { a.id, a.format }).ToArray(),
                priorGoal = prior.options.goal ?? ""
            });
            string domain = ModuleContext.Text(selected, "domain");
            if (domain == "") return;
            options.continuationTaskId = prior.id;
            options.continuationGoal = ModuleContext.Text(selected, "goal");
            options.continuationDomain = domain;
            options.continuationWorkspaceId = ModuleContext.Text(selected, "workspaceId");
            options.continuationFiles = AgentTaskState.Get<List<string>>(selected, "files") ?? new List<string>();
            if (String.IsNullOrEmpty(options.workflow) && AgentWorkflows.Names.Contains(prior.options.workflow)) {
                options.workflow = prior.options.workflow; options.workflowGuidance = AgentWorkflows.Load(appDir, options.workflow);
            }
        }
    }
}
