using System;
using System.Linq;
using System.Collections.Generic;
using System.Threading.Tasks;

namespace kok {
    internal static class PresentationToolDefinitions {
        sealed class ValidateReply {
            public bool ok = false;
            public string error = "";
        }

        internal static AgentToolSpec[] Tools() {
            return new[] {
                AgentArtifactReview.PresentationTool(),
                PresentationRenderer.Tool(),
                ActionSchemas.Tool("create_presentation", write: true, capabilityId: "presentations.newPresentation", validate: Validate),
                ActionSchemas.Tool("read_presentation", capabilityId: "presentations.readPresentation", validate: Validate,
                    read: (lib, state, call, token) => { token.ThrowIfCancellationRequested(); return Task.FromResult(lib.ReadAgentPresentation(call)); }),
                ActionSchemas.Tool("copy_presentation", write: true, capabilityId: "presentations.newPresentation", validate: Validate,
                    execute: (lib, state, call, token) => lib.CopyAgentPresentation(state, call, token)),
                ActionSchemas.Tool("edit_presentation", write: true, capabilityId: "presentations.savePresentation", validate: Validate)
            };
        }

        internal static void Validate(AgentAction action, Func<string, bool> exists) {
            var spec = Tools().First(t => t.Name == action.tool);
            try {
                CapabilitySchema.Check(CapabilitySchema.Obj(spec.Properties, spec.Required),
                    Library.Json.Deserialize<Dictionary<string, object>>(Library.Json.Serialize(action.args)));
            } catch {
                throw new FormatException("Invalid presentation tool arguments");
            }
            var existingIds = new Dictionary<string, bool>(StringComparer.Ordinal);
            if (action.args != null && action.args.ContainsKey("id")) {
                string id = Convert.ToString(action.args["id"]) ?? "";
                existingIds[id] = AgentJournal.ValidId(id) && exists(id);
            }
            if (action.tool == "create_presentation" && action.args != null && action.args.ContainsKey("slides")) {
                var rows = AgentTaskState.Get<List<Dictionary<string, object>>>(action.args, "slides") ?? new List<Dictionary<string, object>>();
                foreach (var row in rows) {
                    var linked = AgentTaskState.Get<Dictionary<string, object>>(row, "sheet_chart");
                    if (linked != null) {
                        string sid = ModuleContext.Text(linked, "id");
                        existingIds[sid] = AgentJournal.ValidId(sid) && exists(sid);
                    }
                }
            }
            var reply = AgentResearchKernel.RunLocal<ValidateReply>(
                "validate_presentation_tool",
                new { tool = action.tool, args = action.args, existingIds },
                4000000
            );
            if (!reply.ok) throw new FormatException(String.IsNullOrEmpty(reply.error) ? "Invalid presentation tool arguments" : reply.error);
        }
    }
}
