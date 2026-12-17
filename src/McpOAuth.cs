using System;
using System.IO;
using System.Text;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Security.Cryptography;

namespace kok {
    public sealed class McpOAuthToken {
        public string access_token = "", refresh_token = "", token_type = "Bearer", scope = "", resource = "", client_id = "", client_secret = "", issuer = "", authorization_endpoint = "", token_endpoint = "", registration_endpoint = "";
        public long expires_at;
    }

    public sealed class McpDeviceFlow {
        public string UserCode { get; internal set; }
        public string VerificationUri { get; internal set; }
        public string VerificationUriComplete { get; internal set; }
        public int ExpiresIn { get; internal set; }
        public Task<McpOAuthToken> Completion { get; internal set; }
    }

    public sealed class McpOAuthFlow : IDisposable {
        internal Process process;
        internal Task<McpOAuthToken> completion;
        public string AuthorizeUrl { get; internal set; }
        public string RedirectUri { get; internal set; }
        public string State { get; internal set; }
        public Task<McpOAuthToken> Completion { get { return completion; } }
        public void Dispose() {
            var proc = Interlocked.Exchange(ref process, null);
            if (proc == null) return;
            try { if (!proc.HasExited) proc.Kill(); } catch { }
            try { proc.Dispose(); } catch { }
        }
    }

    // Thin DPAPI wrapper + Node executor bridge for OAuth 2.1 authorization-code + PKCE,
    // device-code and refresh flows (implemented in runtime/executors/mcp/oauth.ts).
    internal static class McpOAuth {
        const string Key = "kok.mcp.oauth.v1";

        sealed class StartReply {
            public bool ok = false;
            public string kind = "", error = "";
            public string authorizeUrl = "", redirectUri = "", state = "";
            public string userCode = "", verificationUri = "", verificationUriComplete = "";
            public int expiresIn = 0;
            public McpOAuthToken token = null;
        }

        internal static string Protect(McpOAuthToken token) {
            if (token == null || String.IsNullOrEmpty(token.access_token)) throw new AgentFailure("mcp_auth", "OAuth 令牌无效，请重新登录。");
            string json = Library.Json.Serialize(token);
            return Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(json), Encoding.UTF8.GetBytes(Key), DataProtectionScope.CurrentUser));
        }

        internal static McpOAuthToken Read(McpServerConfig server) {
            if (server == null || String.IsNullOrEmpty(server.protectedOAuth)) return null;
            try {
                string json = Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(server.protectedOAuth), Encoding.UTF8.GetBytes(Key), DataProtectionScope.CurrentUser));
                var token = Library.Json.Deserialize<McpOAuthToken>(json);
                if (token == null || String.IsNullOrEmpty(token.access_token) || token.access_token.Length > 8192) throw new InvalidDataException();
                return token;
            } catch { throw new AgentFailure("mcp_auth", "OAuth 登录记录无法解密，请重新登录。"); }
        }

        internal static string AccessToken(McpServerConfig server) {
            var token = Read(server);
            if (token == null) throw new AgentFailure("mcp_auth", "请先在 MCP 设置中完成 OAuth 登录。");
            return token.access_token;
        }

        internal static bool ExpiredSoon(McpOAuthToken token) { return token != null && token.expires_at > 0 && token.expires_at <= DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 60; }
        internal static bool CanRefresh(McpServerConfig server) { try { var token = Read(server); return token != null && !String.IsNullOrEmpty(token.refresh_token) && !String.IsNullOrEmpty(token.token_endpoint); } catch { return false; } }
        internal static string Challenge(string verifier) { return Convert.ToBase64String(SHA256.Create().ComputeHash(Encoding.ASCII.GetBytes(verifier))).TrimEnd('=').Replace('+', '-').Replace('/', '_'); }

        static Process StartWorker(object payload) {
            ProcessStartInfo start;
            try { start = LocalExecutors.StartInfo("mcp-oauth.cjs", "OAuth", 0); }
            catch (InvalidDataException) { throw new AgentFailure("mcp_oauth", "OAuth 运行时不可用。"); }
            var process = Process.Start(start);
            byte[] input = new UTF8Encoding(false).GetBytes(Library.Json.Serialize(payload) + "\n");
            process.StandardInput.BaseStream.Write(input, 0, input.Length);
            process.StandardInput.BaseStream.Flush();
            process.StandardInput.Close();
            return process;
        }

        static async Task<StartReply> ReadReply(Process process, CancellationToken lifetime) {
            using (lifetime.Register(() => { try { if (!process.HasExited) process.Kill(); } catch { } })) {
                string line = await process.StandardOutput.ReadLineAsync();
                lifetime.ThrowIfCancellationRequested();
                if (String.IsNullOrEmpty(line)) throw new AgentFailure("mcp_oauth", "OAuth 执行失败。");
                var reply = Library.Json.Deserialize<StartReply>(line);
                if (reply == null) throw new AgentFailure("mcp_oauth", "OAuth 响应无效。");
                if (!reply.ok) throw new AgentFailure(String.IsNullOrEmpty(reply.kind) ? "mcp_oauth" : reply.kind, String.IsNullOrEmpty(reply.error) ? "OAuth 执行失败。" : reply.error);
                return reply;
            }
        }

        static async Task<McpOAuthToken> ReadTokenAndDispose(Process process, Action dispose, CancellationToken lifetime) {
            try {
                var reply = await ReadReply(process, lifetime);
                if (reply.token == null || String.IsNullOrEmpty(reply.token.access_token)) throw new AgentFailure("mcp_oauth", "OAuth 授权服务器没有返回访问令牌。");
                return reply.token;
            } finally { dispose(); }
        }

        internal static async Task<McpOAuthFlow> Begin(McpServerConfig server, Action<string> openBrowser, CancellationToken lifetime) {
            if (server == null || server.auth != "oauth" || (server.transport ?? "stdio") != "http") throw new AgentFailure("mcp_oauth", "OAuth 只适用于远程 HTTP MCP 服务。");
            var resource = McpHttpClient.ValidateEndpoint(server.url);
            var process = StartWorker(new { mode = "auth_code", serverUrl = resource.AbsoluteUri });
            var flow = new McpOAuthFlow { process = process };
            try {
                var first = await ReadReply(process, lifetime);
                flow.AuthorizeUrl = first.authorizeUrl;
                flow.RedirectUri = first.redirectUri;
                flow.State = first.state;
                flow.completion = ReadTokenAndDispose(process, () => flow.Dispose(), lifetime);
                if (openBrowser != null) { try { openBrowser(flow.AuthorizeUrl); } catch { } }
                return flow;
            } catch { flow.Dispose(); throw; }
        }

        internal static async Task<McpDeviceFlow> BeginDevice(McpServerConfig server, Action<McpDeviceFlow> onCode, CancellationToken lifetime) {
            if (server == null || server.auth != "oauth" || server.oauthFlow != "device_code" || (server.transport ?? "stdio") != "http") throw new AgentFailure("mcp_oauth", "设备码登录只适用于启用 OAuth 的远程 HTTP MCP 服务。");
            var resource = McpHttpClient.ValidateEndpoint(server.url);
            var process = StartWorker(new { mode = "device_code", serverUrl = resource.AbsoluteUri });
            Action cleanup = () => { try { if (!process.HasExited) process.Kill(); } catch { } try { process.Dispose(); } catch { } };
            try {
                var first = await ReadReply(process, lifetime);
                var flow = new McpDeviceFlow {
                    UserCode = first.userCode,
                    VerificationUri = first.verificationUri,
                    VerificationUriComplete = first.verificationUriComplete,
                    ExpiresIn = first.expiresIn,
                    Completion = ReadTokenAndDispose(process, cleanup, lifetime)
                };
                if (onCode != null) { try { onCode(flow); } catch { } }
                return flow;
            } catch { cleanup(); throw; }
        }

        internal static async Task<McpOAuthToken> Refresh(McpServerConfig server) {
            var token = Read(server);
            if (token == null || String.IsNullOrEmpty(token.refresh_token)) throw new AgentFailure("mcp_auth", "OAuth 登录已过期，请重新登录。");
            var process = StartWorker(new { mode = "refresh", token });
            Action cleanup = () => { try { if (!process.HasExited) process.Kill(); } catch { } try { process.Dispose(); } catch { } };
            return await ReadTokenAndDispose(process, cleanup, CancellationToken.None);
        }
    }
}
