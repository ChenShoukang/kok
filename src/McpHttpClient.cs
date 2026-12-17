using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;

namespace kok {
    // Thin process bridge for remote Streamable HTTP MCP transport (runtime/executors/mcp/http-client.ts).
    public sealed class McpHttpClient : IMcpClient {
        sealed class WorkerReply {
            public bool ok = false;
            public string errorType = "", kind = "", message = "", protocol = "";
            public int code = -32603;
            public bool catalogChanged = false;
            public Dictionary<string, object> data = null, result = null;
        }

        readonly Uri endpoint;
        string token;
        readonly Func<Task<string>> refresh;
        readonly object gate = new object();
        readonly SemaphoreSlim rpcGate = new SemaphoreSlim(1, 1);
        Process worker;
        int serial;
        bool closed;
        public string Protocol { get; private set; }
        public bool Connected { get { lock (gate) return !closed; } }
        public bool CatalogChanged { get; set; }

        public McpHttpClient(Uri endpoint, string token = "", Func<Task<string>> refresh = null) {
            this.endpoint = ValidateEndpoint(endpoint == null ? "" : endpoint.AbsoluteUri);
            this.token = token ?? "";
            this.refresh = refresh;
            if (this.token.Length > 4096 || this.token.Any(Char.IsControl)) throw new AgentFailure("mcp_config", "MCP 访问令牌格式无效。");
        }

        public static Uri ValidateEndpoint(string value) {
            Uri uri;
            if (String.IsNullOrWhiteSpace(value) || value.Length > 2000 || !Uri.TryCreate(value.Trim(), UriKind.Absolute, out uri) || !String.IsNullOrEmpty(uri.UserInfo) || !String.IsNullOrEmpty(uri.Query) || !String.IsNullOrEmpty(uri.Fragment) || !(uri.Scheme == "https" || (uri.Scheme == "http" && uri.IsLoopback)) || uri.AbsolutePath.Length > 500) throw new AgentFailure("mcp_config", "远程 MCP 需要 HTTPS 地址；本机服务可使用 http://localhost 或 127.0.0.1。");
            return uri;
        }

        async Task<WorkerReply> SendCommand(object payload, CancellationToken ct) {
            ct.ThrowIfCancellationRequested();
            await rpcGate.WaitAsync(ct);
            try {
                Process proc = EnsureWorker();
                using (ct.Register(() => KillWorker(proc))) {
                    string line = Library.Json.Serialize(payload) + "\n";
                    byte[] bytes = new UTF8Encoding(false).GetBytes(line);
                    await proc.StandardInput.BaseStream.WriteAsync(bytes, 0, bytes.Length, ct);
                    await proc.StandardInput.BaseStream.FlushAsync(ct);
                    string raw = await proc.StandardOutput.ReadLineAsync();
                    ct.ThrowIfCancellationRequested();
                    if (String.IsNullOrEmpty(raw)) throw new AgentFailure("mcp_connect", "无法连接远程 MCP 服务。");
                    var reply = Library.Json.Deserialize<WorkerReply>(raw);
                    if (reply == null) throw new InvalidDataException();
                    if (!String.IsNullOrEmpty(reply.protocol)) Protocol = reply.protocol;
                    if (reply.catalogChanged) CatalogChanged = true;
                    if (reply.ok) return reply;
                    if (reply.errorType == "rpc") throw new McpRpcException(reply.code, reply.data);
                    if (reply.errorType == "timeout") throw new TimeoutException(reply.message);
                    if (reply.errorType == "invalid_data") throw new InvalidDataException(reply.message);
                    throw new AgentFailure(String.IsNullOrEmpty(reply.kind) ? "mcp_connect" : reply.kind, String.IsNullOrEmpty(reply.message) ? "远程 MCP 执行失败。" : reply.message);
                }
            } finally { rpcGate.Release(); }
        }

        Process EnsureWorker() {
            lock (gate) {
                if (closed) throw new AgentFailure("mcp_connect", "远程 MCP 连接已关闭。");
                if (worker != null && !worker.HasExited) return worker;
                ProcessStartInfo start;
                try { start = LocalExecutors.StartInfo("mcp-http.cjs", "MCP", 0); }
                catch (InvalidDataException) { throw new AgentFailure("mcp_connect", "远程 MCP 运行时不可用。"); }
                var proc = Process.Start(start);
                byte[] init = new UTF8Encoding(false).GetBytes(Library.Json.Serialize(new { id = "0", cmd = "configure", endpoint = endpoint.AbsoluteUri, token, clientVersion = AppVersion.Current }) + "\n");
                proc.StandardInput.BaseStream.Write(init, 0, init.Length);
                proc.StandardInput.BaseStream.Flush();
                proc.StandardOutput.ReadLine();
                return worker = proc;
            }
        }

        static void KillWorker(Process proc) { if (proc == null) return; try { if (!proc.HasExited) proc.Kill(); } catch { } }

        public async Task Initialize(CancellationToken ct) {
            for (int attempt = 0; attempt < 2; attempt++) {
                try { await SendCommand(new { id = Interlocked.Increment(ref serial).ToString(), cmd = "initialize" }, ct); return; }
                catch (AgentFailure error) {
                    if (error.kind != "mcp_auth" || attempt > 0 || refresh == null) throw;
                    ct.ThrowIfCancellationRequested();
                    this.token = await refresh();
                    if (String.IsNullOrEmpty(this.token)) throw;
                    await SendCommand(new { id = Interlocked.Increment(ref serial).ToString(), cmd = "set_token", token = this.token }, ct);
                }
            }
        }

        public async Task<Dictionary<string, object>> Request(string method, Dictionary<string, object> args, CancellationToken ct, int timeoutMs = 15000, bool metadata = true, bool closeOnTimeout = true) {
            for (int attempt = 0; attempt < 2; attempt++) {
                try {
                    var reply = await SendCommand(new { id = Interlocked.Increment(ref serial).ToString(), cmd = "request", method, args = args ?? new Dictionary<string, object>(), timeoutMs, metadata, closeOnTimeout }, ct);
                    return reply.result ?? new Dictionary<string, object>();
                } catch (AgentFailure error) {
                    if (error.kind != "mcp_auth" || attempt > 0 || refresh == null) throw;
                    ct.ThrowIfCancellationRequested();
                    this.token = await refresh();
                    if (String.IsNullOrEmpty(this.token)) throw;
                    await SendCommand(new { id = Interlocked.Increment(ref serial).ToString(), cmd = "set_token", token = this.token }, ct);
                }
            }
            throw new AgentFailure("mcp_auth", "远程 MCP 拒绝了访问令牌。");
        }

        public void Dispose() {
            Process proc;
            lock (gate) { if (closed) return; closed = true; proc = worker; worker = null; }
            KillWorker(proc);
            try { if (proc != null) proc.Dispose(); } catch { }
        }
    }
}
