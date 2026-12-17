using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;

namespace kok {
    // The host gates every proposal. The local executor owns URL admission, transport and parsing.
    internal static class AgentWeb {
        internal static AgentToolSpec[] Tools() {
            return new[] {
                ActionSchemas.Tool("fetch_url", write: true, requires: Need.Network | Need.Ai | Need.NormalLibrary, capabilityId: "agent.fetch_url",
                    validate: ActionSchemas.RuleValidator("fetch_url"), executeWithContext: (c, state, call, token) => Fetch(c, call, token)),
                ActionSchemas.Tool("web_search", write: true, requires: Need.Network | Need.Ai | Need.NormalLibrary, capabilityId: "agent.web_search",
                    validate: ActionSchemas.RuleValidator("web_search"), executeWithContext: (c, state, call, token) => Search(c, state, call, token))
            };
        }

        internal static void PrepareSearch(AgentTaskState state, AgentCall call) {
            string endpoint = state.options.searchEndpoint ?? "";
            if (Uri.TryCreate(endpoint.Replace("{query}", "kok"), UriKind.Absolute, out Uri uri))
                call.args["origin"] = uri.GetComponents(UriComponents.SchemeAndServer, UriFormat.UriEscaped);
            else call.args.Remove("origin");
        }

        static Task<AgentToolReceipt> Fetch(ModuleContext context, AgentCall call, CancellationToken token) {
            return Run(context, "page", new {
                url = ModuleContext.Text(call.args, "url"),
                allowLoopback = Environment.GetEnvironmentVariable("KOK_TEST_ALLOW_LOOPBACK_WEB") == "1"
            }, token);
        }

        static Task<AgentToolReceipt> Search(ModuleContext context, AgentTaskState state, AgentCall call, CancellationToken token) {
            string endpoint = state.options.searchEndpoint;
            if (String.IsNullOrWhiteSpace(endpoint)) throw new InvalidDataException("请先在 AI 设置的“联网与视觉”中填写搜索服务地址。");
            if (!String.Equals(endpoint, context.Ai.SearchEndpoint, StringComparison.Ordinal))
                throw new InvalidDataException("搜索服务地址已更改。请新建任务后再搜索。");
            string query = ModuleContext.Text(call.args, "query").Trim();
            int limit = call.args.ContainsKey("limit") && call.args["limit"] != null ? Convert.ToInt32(call.args["limit"]) : 5;
            return Run(context, "search", new { endpoint, query, limit }, token);
        }

        static async Task<AgentToolReceipt> Run(ModuleContext context, string operation, object input, CancellationToken token) {
            context.Policy.Ensure(Need.Network | Need.Ai | Need.NormalLibrary, "agent");
            var result = await Task.Run(() => LocalExecutors.Run("web.cjs", "网页", operation, input, token,
                timeoutMilliseconds: 25000), token);
            return new AgentToolReceipt { result = result };
        }
    }
}
