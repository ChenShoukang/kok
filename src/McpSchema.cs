using System;
using System.Collections.Generic;

namespace kok {
    // Thin bridge to runtime/research/src/business/mcp-schema.ts.
    public static class McpSchema {
        sealed class SupportedReply { public bool supported = false; }
        sealed class CheckReply { public bool ok = false; public string error = ""; }

        public static bool Supported(Dictionary<string, object> schema) {
            if (schema == null) return false;
            try { return AgentResearchKernel.RunLocal<SupportedReply>("mcp_schema_supported", new { schema }, 64000).supported; }
            catch { return false; }
        }

        public static void Check(Dictionary<string, object> schema, Dictionary<string, object> args) {
            var reply = AgentResearchKernel.RunLocal<CheckReply>("mcp_schema_check", new { schema, args }, 64000);
            if (!reply.ok) throw new AgentFailure("mcp_schema", String.IsNullOrEmpty(reply.error) ? "MCP 工具参数不符合已批准的结构。" : reply.error);
        }
    }
}
