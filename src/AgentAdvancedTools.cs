using System;
using System.Linq;
using System.Collections.Generic;

namespace kok {
    internal static class AgentAdvancedTools {
        internal static readonly string[] Names = { "recall_result", "search_memory", "remember_memory", "delegate_task", "delegate_parallel", "run_code" };

        static AgentToolSpec Tool(string name, bool write) {
            return ActionSchemas.Tool(name, write: write, validate: (a, exists) => {
                try {
                    ActionSchemas.SchemaValidator(name)(a, exists);
                    if (a.args.ContainsKey("ids")) {
                        var ids = AgentTaskState.Get<List<string>>(a.args, "ids");
                        if (ids == null || ids.Count == 0 || ids.Any(id => !exists(id))) throw new FormatException("unknown or out-of-scope file ID");
                    }
                } catch (Exception e) { throw new FormatException("Invalid " + name + " arguments: " + e.Message); }
            });
        }

        internal static AgentToolSpec[] Tools() {
            return new[] {
                Tool("recall_result", false),
                Tool("search_memory", false),
                Tool("remember_memory", true),
                Tool("delegate_task", true),
                Tool("run_code", true),
                ActionSchemas.Tool("delegate_parallel", write: true, capabilityId: "agent.delegate_parallel", validate: (action, exists) => {
                    var goals = action.args.ContainsKey("goals") ? AgentTaskState.Get<List<string>>(action.args, "goals") : null;
                    if (goals == null || goals.Count < 2 || goals.Count > 3 || goals.Any(g => String.IsNullOrWhiteSpace(g) || g.Length > 600))
                        throw new FormatException("goals requires 2-3 non-empty subtasks");
                    var ids = AgentTaskState.Get<List<string>>(action.args, "ids");
                    if (ids == null || ids.Count < 1 || ids.Count > 8 || ids.Any(id => !exists(id)))
                        throw new FormatException("ids must identify 1-8 sources in scope");
                    if (action.args.ContainsKey("requests")) {
                        int n;
                        try { n = Convert.ToInt32(action.args["requests"]); } catch { throw new FormatException("requests must be an integer"); }
                        if (n < 1 || n > 4) throw new FormatException("requests must be 1-4");
                    }
                })
            };
        }
    }
}
