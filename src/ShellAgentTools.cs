using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace kok {
    // The packaged shell supplies these contracts when it starts the private stdio bridge.
    // The host owns tool permissions, individual approvals and durable receipts.
    internal sealed class ShellAgentTools {
        sealed class Declaration {
            public string name { get; set; }
            public string title { get; set; }
            public string description { get; set; }
            public string signature { get; set; }
            public bool write { get; set; }
            public Dictionary<string, object> properties { get; set; }
            public string[] required { get; set; }
            public string[] previewFields { get; set; }
            public string[] resultFields { get; set; }
        }

        static Dictionary<string, Declaration> declarations = new Dictionary<string, Declaration>();
        static Regex intent;
        static ShellAgentTools connected;
        internal static void Configure(string contract) {
            if (String.IsNullOrWhiteSpace(contract)) return;
            if (contract.Length > 32768) throw new InvalidDataException("Invalid shell tool contract.");
            var input = Library.Json.Deserialize<Dictionary<string, object>>(contract);
            var tools = AgentTaskState.Get<List<Declaration>>(input, "tools");
            if (tools == null || tools.Count > 16 || tools.Any(t => t == null || t.properties == null || t.required == null ||
                !Regex.IsMatch(t.name ?? "", @"\A[a-z][a-z0-9_]{1,59}\z"))) throw new InvalidDataException("Invalid shell tool contract.");
            declarations = tools.ToDictionary(t => t.name);
            intent = new Regex(ModuleContext.Text(input, "intent"), RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        }

        internal static bool Contains(string name) { return declarations.ContainsKey(name); }
        internal static bool Matches(string goal) { return intent != null && intent.IsMatch(goal); }
        internal static string[] Names(bool writes = true) { return declarations.Values.Where(t => writes || !t.write).Select(t => t.name).ToArray(); }
        internal static string[] ResultFields(string tool) { return declarations.TryGetValue(tool, out var spec) ? spec.resultFields ?? new string[0] : new string[0]; }

        internal static IEnumerable<AgentToolSpec> Tools() {
            return declarations.Values.Select(spec => new AgentToolSpec {
                Name=spec.name, Title=spec.title, Description=spec.description, Signature=spec.signature, Write=spec.write,
                Requires=Need.NormalLibrary|Need.Network, Mode="serial", Properties=spec.properties, Required=spec.required,
                Validate=(action,_)=>{
                    try { CapabilitySchema.Check(CapabilitySchema.Obj(spec.properties, spec.required), action.args); }
                    catch (InvalidDataException error) { throw new FormatException(error.Message); }
                },
                Read=(library,task,call,token)=>For(library).Run(task.id,call,"execute",token),
                ExecuteWithContext=async(context,task,call,token)=>new AgentToolReceipt{result=await For(context.Library).Run(task.id,call,"execute",token)}
            });
        }

        internal static async Task Prepare(Library library, AgentTaskState task, AgentCall call, CancellationToken token) {
            if (!declarations.TryGetValue(call.tool, out var spec) || !spec.write) return;
            try {
                var fields = await For(library).Run(task.id,call,"prepare",token);
                foreach (string name in spec.previewFields ?? new string[0]) if (fields.TryGetValue(name, out var value)) call.args[name] = value;
            } catch (InvalidDataException error) { throw new FormatException(error.Message); }
        }

        sealed class Pending {
            internal string taskId;
            internal readonly TaskCompletionSource<Dictionary<string,object>> completion =
                new TaskCompletionSource<Dictionary<string,object>>(TaskCreationOptions.RunContinuationsAsynchronously);
        }

        readonly object gate = new object();
        readonly Library library;
        readonly Action<object> send;
        readonly Dictionary<string,Pending> pending = new Dictionary<string,Pending>();
        readonly HashSet<string> active = new HashSet<string>();
        ShellAgentTools(Library library, Action<object> send) { this.library=library; this.send=send; }
        internal static ShellAgentTools Attach(Library library, Action<object> send) { return connected=new ShellAgentTools(library,send); }
        static ShellAgentTools For(Library library) {
            if (connected==null || connected.library!=library || !AgentExecution.Configured(library))
                throw new InvalidDataException("请在 Electron 中启用工作区后使用桌面工具。");
            return connected;
        }

        async Task<Dictionary<string,object>> Run(string taskId, AgentCall call, string operation, CancellationToken token) {
            string ticket=Guid.NewGuid().ToString("N");
            var waiting=new Pending{taskId=taskId};
            var args=call.args.Where(pair=>declarations[call.tool].properties.ContainsKey(pair.Key)).ToDictionary(pair=>pair.Key,pair=>pair.Value);
            using (var deadline=CancellationTokenSource.CreateLinkedTokenSource(token))
            using (deadline.Token.Register(()=>waiting.completion.TrySetCanceled())) {
                deadline.CancelAfter(TimeSpan.FromSeconds(24));
                try {
                    lock (gate) {
                        token.ThrowIfCancellationRequested();
                        active.Add(taskId);
                        pending.Add(ticket,waiting);
                        send(new { ticket,taskId,operation,tool=call.tool,args });
                    }
                    return await waiting.completion.Task;
                } catch (OperationCanceledException) {
                    Stop(library,taskId);
                    token.ThrowIfCancellationRequested();
                    throw new InvalidDataException("桌面工具响应超时，已结束当前操作。");
                } finally { lock (gate) pending.Remove(ticket); }
            }
        }

        internal bool Reply(Dictionary<string,object> message) {
            lock (gate) {
                string ticket=ModuleContext.Text(message,"ticket");
                if (!pending.TryGetValue(ticket,out var waiting) || waiting.taskId!=ModuleContext.Text(message,"taskId")) return false;
                pending.Remove(ticket);
                var result=AgentTaskState.Get<Dictionary<string,object>>(message,"result");
                string error=ModuleContext.Text(message,"error");
                if (error.Length>0) return waiting.completion.TrySetException(result==null?new InvalidDataException(error):(Exception)new AgentToolFailure("verification",error,result));
                return waiting.completion.TrySetResult(result??new Dictionary<string,object>());
            }
        }

        internal static void Stop(Library library, string taskId = null) {
            var port=connected;
            if (port==null || port.library!=library) return;
            lock (port.gate) {
                if (taskId==null ? port.active.Count==0 : !port.active.Remove(taskId)) return;
                if (taskId==null) port.active.Clear();
                foreach (var row in port.pending.Where(row=>taskId==null || row.Value.taskId==taskId).ToArray()) {
                    port.pending.Remove(row.Key);
                    row.Value.completion.TrySetException(new InvalidDataException("当前任务的桌面工具已关闭。"));
                }
                port.send(new { operation="stop",taskId });
            }
        }
    }
}
