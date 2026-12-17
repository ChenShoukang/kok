using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;

namespace kok {
    internal static class ActionSchemas {
        internal sealed class ToolMeta {
            public string title = "", signature = "", description = "";
            public Dictionary<string, object> properties = null;
            public string[] required = null;
        }

        sealed class CatalogReply {
            public Dictionary<string, Dictionary<string, object>> actions = null;
            public Dictionary<string, ToolMeta> tools = null;
            public Dictionary<string, object> chartSchema = null;
        }

        static readonly object Gate = new object();
        static CatalogReply cached;

        static object Normalize(object value) {
            var dict = value as Dictionary<string, object>;
            if (dict != null) {
                var keys = dict.Keys.ToArray();
                foreach (var k in keys) dict[k] = Normalize(dict[k]);
                return dict;
            }
            var list = value as System.Collections.IList;
            if (list != null && !(value is string) && list.Count > 0) {
                var items = list.Cast<object>().ToArray();
                if (items.All(x => x is int)) return items.Cast<int>().ToArray();
                if (items.All(x => x is string)) return items.Cast<string>().ToArray();
                for (int i = 0; i < items.Length; i++) items[i] = Normalize(items[i]);
                return items;
            }
            return value;
        }

        static CatalogReply Catalog() {
            lock (Gate) {
                if (cached != null) return cached;
                var loaded = AgentResearchKernel.RunLocal<CatalogReply>("schema_catalog", new { }, 4000000);
                if (loaded.actions != null) foreach (var s in loaded.actions.Values) Normalize(s);
                if (loaded.tools != null) foreach (var t in loaded.tools.Values) if (t.properties != null) Normalize(t.properties);
                if (loaded.chartSchema != null) Normalize(loaded.chartSchema);
                return cached = loaded;
            }
        }

        public static Dictionary<string, object> For(string name) {
            if (name != null && name.StartsWith("command", StringComparison.Ordinal)) return CapabilitySchema.Obj();
            Dictionary<string, object> schema;
            var actions = Catalog().actions;
            if (name != null && actions != null && actions.TryGetValue(name, out schema)) return schema;
            return CapabilitySchema.Obj(additional: true);
        }

        internal static Dictionary<string, object> ChartSchema() { return Catalog().chartSchema; }

        internal static AgentToolSpec Tool(
            string name,
            Need requires = Need.NormalLibrary,
            bool write = false,
            string capabilityId = null,
            Action<AgentAction, Func<string, bool>> validate = null,
            Func<Library, AgentTaskState, AgentCall, CancellationToken, Task<Dictionary<string, object>>> read = null,
            Func<Library, AgentTaskState, AgentCall, CancellationToken, AgentToolReceipt> execute = null,
            Func<ModuleContext, AgentTaskState, AgentCall, CancellationToken, Task<AgentToolReceipt>> executeWithContext = null) {
            var meta = Catalog().tools[name];
            return new AgentToolSpec {
                Name = name,
                Title = String.IsNullOrEmpty(meta.title) ? null : meta.title,
                Signature = meta.signature,
                Description = meta.description,
                Requires = requires,
                Write = write,
                CapabilityId = capabilityId,
                Properties = meta.properties ?? new Dictionary<string, object>(),
                Required = meta.required ?? new string[0],
                Validate = validate,
                Read = read,
                Execute = execute,
                ExecuteWithContext = executeWithContext
            };
        }

        internal static Action<AgentAction, Func<string, bool>> SchemaValidator(string name, Action<AgentAction, Func<string, bool>> extra = null) {
            var meta = Catalog().tools[name];
            var schema = CapabilitySchema.Obj(meta.properties ?? new Dictionary<string, object>(), meta.required ?? new string[0]);
            return (action, exists) => {
                try { CapabilitySchema.Check(schema, action.args); }
                catch (InvalidDataException error) { throw new FormatException(error.Message, error); }
                if (extra != null) extra(action, exists);
            };
        }

        internal static Action<AgentAction, Func<string, bool>> RuleValidator(string name) {
            return (action, exists) => {
                string id = action?.args != null && action.args.ContainsKey("id") ? Convert.ToString(action.args["id"])?.Trim() ?? "" : "";
                var r = AgentBusinessCore.Invoke<Dictionary<string, object>>("validate_tool_args", new {
                    tool = name, args = action?.args ?? new Dictionary<string, object>(), idExists = id.Length > 0 && exists != null && exists(id)
                });
                if (!AgentTaskState.Get<bool>(r, "ok")) {
                    string msg = ModuleContext.Text(r, "error");
                    if (ModuleContext.Text(r, "kind") == "data") throw new InvalidDataException(msg);
                    throw new FormatException(msg);
                }
            };
        }
    }
}
