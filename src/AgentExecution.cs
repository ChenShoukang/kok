using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;

namespace kok {
    // Opt-in execution environment: relative file tools and approved commands inside one user-chosen
    // workspace folder. Nothing runs unless the user enables it and a valid root directory is configured.
    internal static class AgentExecution {
        internal const string RootSetting = "agentWorkspaceRoot";
        internal const string EnabledSetting = "agentExecution";
        internal const string SandboxSetting = "agentSandbox";
        internal const int MaxReadBytes = 262144;
        internal const int MaxWriteChars = 200000;
        internal const int MaxOutputChars = 32000;
        internal const int MaxListEntries = 200;
        internal const int MaxTimeoutSeconds = 120;

        internal static bool Enabled(Library library) { return library.AgentExecutionEnabled; }
        internal static bool SandboxEnabled(Library library) { return library.AgentSandboxEnabled; }
        internal static string Root(Library library) { return library.AgentExecutionRoot; }
        internal static bool Configured(Library library) { var root = Root(library); return Enabled(library) && root.Length > 0 && Directory.Exists(root); }
        internal static object Config(Library library) { var root = Root(library); return new { enabled = Enabled(library), root = root, exists = root.Length > 0 && Directory.Exists(root), configured = Configured(library), sandbox = SandboxEnabled(library), sandboxSupported = OsSandbox.Supported, sandboxStatus = OsSandbox.Status }; }
        internal static void Save(Library library, bool enabled, string root, bool sandbox = false) {
            root = (root ?? "").Trim();
            if (root.Length > 0) {
                if (root.Length > 1000 || root.Any(Char.IsControl)) throw new InvalidDataException("工作目录路径无效。");
                if (!Path.IsPathRooted(root) || !Directory.Exists(root)) throw new InvalidDataException("工作目录必须是已存在的绝对路径。");
            }
            if(enabled!=Enabled(library)||root!=Root(library)||sandbox!=SandboxEnabled(library)){AgentCommandJobs.Stop(library);ShellAgentTools.Stop(library);}
            library.SaveAgentExecution(enabled, root, sandbox);
        }

        internal static AgentToolSpec[] Tools() {
            return new[] {
                ReadTool("list_folder", (library, state, call, token) => Task.FromResult(ListFolder(library, call.args.ContainsKey("path") ? Convert.ToString(call.args["path"]) : ""))),
                ReadTool("read_text_file", (library, state, call, token) => Task.FromResult(ReadFile(library, call.args.ContainsKey("path") ? Convert.ToString(call.args["path"]) : ""))),
                ActionSchemas.Tool("write_text_file", write: true, capabilityId: "agent.write_text_file",
                    validate: ActionSchemas.RuleValidator("write_text_file"),
                    executeWithContext: (context, state, call, token) => Task.FromResult(new AgentToolReceipt { result = WriteFile(context, call) })),
                ActionSchemas.Tool("run_command", write: true, capabilityId: "agent.run_command",
                    validate: ActionSchemas.RuleValidator("run_command"),
                    executeWithContext: (context, state, call, token) => Task.Run(() => new AgentToolReceipt { result = RunCommand(context, call, token) }, token))
            };
        }

        static AgentToolSpec ReadTool(string name, Func<Library, AgentTaskState, AgentCall, CancellationToken, Task<Dictionary<string, object>>> read) {
            return ActionSchemas.Tool(name, capabilityId: "agent." + name,
                validate: (action, exists) => { ValidateRelative(action.args != null && action.args.ContainsKey("path") ? Convert.ToString(action.args["path"]) : "", true); },
                read: read);
        }

        internal static void ValidateRelative(string path, bool allowEmpty) {
            path = (path ?? "").Trim();
            if(allowEmpty&&path==".")return;
            if (path.Length == 0) { if (allowEmpty) return; throw new FormatException("path is required"); }
            if (path.Length > 500 || path.Any(Char.IsControl) || Path.IsPathRooted(path)) throw new FormatException("path must be relative to the workspace root");
            var parts = path.Replace('\\', '/').Split('/');
            if (parts.Any(part => part == ".." || part == "." || part.Length == 0 || part.IndexOf(':') >= 0 || part.TrimEnd(' ','.')!=part || System.Text.RegularExpressions.Regex.IsMatch(part,@"^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)",System.Text.RegularExpressions.RegexOptions.IgnoreCase))) throw new FormatException("path must not contain traversal, drive letters or Windows device aliases");
        }

        internal static string Resolve(Library library, string relative, bool allowEmpty) {
            if (!Configured(library)) throw new InvalidDataException("执行环境未启用：请先在 Agent 的“能力与权限”中选择工作目录并开启执行。");
            string root = Path.GetFullPath(Root(library)).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            ValidateRelative(relative, allowEmpty);
            string full = Path.GetFullPath(Path.Combine(root, (relative ?? "").Replace('/', Path.DirectorySeparatorChar)));
            if (!full.Equals(root.TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase) && !full.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("路径超出工作目录。");
            string boundary=root.TrimEnd(Path.DirectorySeparatorChar);
            for(string cursor=full;cursor!=null&&cursor.Length>boundary.Length&&!String.Equals(cursor.TrimEnd(Path.DirectorySeparatorChar),boundary,StringComparison.OrdinalIgnoreCase);cursor=Path.GetDirectoryName(cursor))if((File.Exists(cursor)||Directory.Exists(cursor))&&(File.GetAttributes(cursor)&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException("工作区路径不允许符号链接或目录联接。");
            return full;
        }

        static Dictionary<string,object> ListFolder(Library library, string relative) {
            return LocalExecutors.Run("workspace.cjs", "工作区", "list_folder", new {
                root = Configured(library) ? Root(library) : "",
                args = new { path = relative ?? "" }
            }, CancellationToken.None);
        }

        static Dictionary<string,object> ReadFile(Library library, string relative) {
            var result = LocalExecutors.Run("workspace.cjs", "工作区", "read_text_file", new {
                root = Configured(library) ? Root(library) : "",
                args = new { path = relative ?? "" }
            }, CancellationToken.None);
            result["assets"] = new[] { WorkspaceAsset(library, relative, "source") };
            return result;
        }

        static Dictionary<string,object> WriteFile(ModuleContext context, AgentCall call) {
            context.Policy.Ensure(Need.NormalLibrary, "agent");
            var library = context.Library;
            string relative = Convert.ToString(call.args["path"]).Trim();
            var result = LocalExecutors.Run("workspace.cjs", "工作区", "write_text_file", new {
                root = Configured(library) ? Root(library) : "",
                args = call.args
            }, CancellationToken.None);
            result["assets"] = new[] { WorkspaceAsset(library, relative, "artifact") };
            return result;
        }

        internal static AgentAssetRef WorkspaceAsset(Library library,string relative,string role){
            string full=Resolve(library,relative,false),root=Path.GetFullPath(Root(library)).TrimEnd(Path.DirectorySeparatorChar);
            for(string cursor=full;!String.Equals(cursor,root,StringComparison.OrdinalIgnoreCase)&&cursor.Length>root.Length;cursor=Path.GetDirectoryName(cursor))if((File.Exists(cursor)||Directory.Exists(cursor))&&(File.GetAttributes(cursor)&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException("工作区资产不通过符号链接读取。");
            var info=new FileInfo(full);return new AgentAssetRef{id="workspace:"+Library.StudyHash(new{root,path=Path.GetFullPath(full)}),role=role,kind="file",format=Path.GetExtension(full).TrimStart('.').ToUpperInvariant(),version=info.Exists?Library.StudyHash(new{bytes=info.Length,modified=info.LastWriteTimeUtc.Ticks}):"",available=info.Exists,path=relative.Replace('\\','/')};
        }

        internal static Dictionary<string,object> RunCommand(ModuleContext context, AgentCall call, CancellationToken token, int maximumTimeout=MaxTimeoutSeconds, string expectedRoot=null) {
            context.Policy.Ensure(Need.NormalLibrary, "agent");
            var library = context.Library;
            if(expectedRoot!=null&&!String.Equals(expectedRoot,Root(library),StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("后台作业的工作区已变化，未启动命令。");
            string command = Convert.ToString(call.args["command"]).Trim();
            bool bundled = command == "kok-node";
            if (bundled) command = AgentBusinessCore.NodePath;
            var args = call.args.ContainsKey("args") && call.args["args"] != null ? AgentTaskState.Get<List<string>>(call.args, "args") : new List<string>();
            string cwdRelative = call.args.ContainsKey("cwd") && call.args["cwd"] != null ? Convert.ToString(call.args["cwd"]) : "";
            int timeout = call.args.ContainsKey("timeoutSeconds") && call.args["timeoutSeconds"] != null ? Convert.ToInt32(call.args["timeoutSeconds"]) : 30;
            if (timeout < 1 || timeout > maximumTimeout) throw new InvalidDataException("命令超时设置无效。");
            string cwd = Resolve(library, cwdRelative, true);
            if (!Directory.Exists(cwd)) throw new InvalidDataException("工作目录不存在。");
            bool sandbox = SandboxEnabled(library);
            var checkedInputs=AgentWorkspaceTools.Inputs(library,call.args);
            string output, errorText; int exit; string engine;
            if (sandbox) {
                if (!OsSandbox.Supported) throw new InvalidDataException("AppContainer 沙箱不可用：" + OsSandbox.Status);
                OsSandbox.GrantWorkspace(Root(library));
                string executable = ResolveExecutable(command);
                if (executable == null) throw new InvalidDataException("沙箱模式需要可解析的 .exe 可执行文件；请提供完整路径。");
                string spec = null;
                try {
                    // Grant ALL APPLICATION PACKAGES (S-1-15-2-1) directly on the immutable Electron host files
                    // so AppContainer executes kok.exe in-place with zero temporary copy and without breaking
                    // Electron's install_dir_access.cc startup check.
                    if (bundled && Path.GetFileName(executable).Equals("kok.exe", StringComparison.OrdinalIgnoreCase)) {
                        string hostDir = Path.GetDirectoryName(executable);
                        foreach (var file in OsSandbox.NodeFiles) {
                            OsSandbox.GrantRuntimeFile(Path.Combine(hostDir, file), readOnly: file != "kok.exe");
                        }
                    } else try { OsSandbox.GrantFile(executable); } catch (UnauthorizedAccessException) { } catch (InvalidDataException) { }
                    spec = OsSandbox.WriteSpec(executable, args, cwd);
                    var helper = OsSandbox.HelperStart(spec);
                    if (bundled) LocalExecutors.ConfigureNode(helper, command);
                    RunProcess(helper, timeout, token, out output, out errorText, out exit);
                } finally {
                    if (spec != null) { try { File.Delete(spec); } catch { } }
                }
                engine = "appcontainer";
            } else {
                var start = new ProcessStartInfo { FileName = command, WorkingDirectory = cwd, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
                if (args != null && args.Count > 0) start.Arguments = String.Join(" ", args.Select(QuoteArgument));
                if (bundled) LocalExecutors.ConfigureNode(start, command);
                RunProcess(start, timeout, token, out output, out errorText, out exit);
                engine = "none";
            }
            string text = "Exit code " + exit + "\nSTDOUT:\n" + output + (errorText.Length > 0 ? "\nSTDERR:\n" + errorText : "");
            if (text.Length > MaxOutputChars * 2) text = text.Substring(0, MaxOutputChars * 2) + "\n[Output truncated]";
            text += "\nSandbox: " + (sandbox ? "AppContainer (no network, no user-file access, writes only inside the workspace)" : "disabled - the command runs with your full user permissions");
            return new Dictionary<string,object> { { "text", AgentWorkspaceTools.Redact(text) }, { "exitCode", exit }, { "stdout", AgentWorkspaceTools.Redact(output) }, { "stderr", AgentWorkspaceTools.Redact(errorText) }, { "sandbox", sandbox }, { "engine", engine }, {"checkedInputs",checkedInputs}, {"inputsCurrent",AgentWorkspaceTools.InputsCurrent(library,checkedInputs)} };
        }

        internal static string ResolveExecutable(string command) {
            if (String.IsNullOrWhiteSpace(command)) return null;
            if (Path.IsPathRooted(command)) return ExecutableFile(command) ? Path.GetFullPath(command) : null;
            string[] names = Path.GetExtension(command).Length == 0 ? new[] { command + ".exe", command } : new[] { command };
            foreach (var directory in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';')) {
                string trimmed = directory.Trim();
                if (trimmed.Length == 0) continue;
                foreach (string name in names) {
                    try { string candidate = Path.Combine(trimmed, name); if (ExecutableFile(candidate)) return Path.GetFullPath(candidate); } catch { }
                }
            }
            return null;
        }

        static bool ExecutableFile(string path){if(!File.Exists(path)||!Path.GetExtension(path).Equals(".exe",StringComparison.OrdinalIgnoreCase))return false;try{using(var stream=File.OpenRead(path))return stream.ReadByte()==77&&stream.ReadByte()==90;}catch(IOException){return false;}catch(UnauthorizedAccessException){return false;}}

        internal static void RunProcess(ProcessStartInfo start, int timeout, CancellationToken token, out string output, out string errorText, out int exit) {
            using (var group = new DownloadProcessGroup())
            using (var process = new Process { StartInfo = start }) {
                // Non-interactive jobs must never inherit the bridge's command stream.
                start.RedirectStandardInput = true;
                try { process.Start(); } catch (Exception error) { throw new InvalidDataException("无法启动命令：" + error.Message); }
                group.Attach(process);
                process.StandardInput.Close();
                var stdout = ReadLimitedAsync(process.StandardOutput, MaxOutputChars);
                var stderr = ReadLimitedAsync(process.StandardError, MaxOutputChars);
                var timer = Stopwatch.StartNew();
                while (!process.WaitForExit(100)) {
                    token.ThrowIfCancellationRequested();
                    if (timer.Elapsed.TotalSeconds >= timeout) { try { group.Stop(); } catch { } throw new InvalidDataException("命令在 " + timeout + " 秒内未完成，已终止。"); }
                }
                token.ThrowIfCancellationRequested();
                output = stdout.GetAwaiter().GetResult(); errorText = stderr.GetAwaiter().GetResult(); exit = process.ExitCode;
            }
        }

        static async Task<string> ReadLimitedAsync(StreamReader reader, int limit) {
            var builder = new StringBuilder(); var buffer = new char[4096]; int read;
            while ((read = await reader.ReadAsync(buffer, 0, buffer.Length).ConfigureAwait(false)) > 0) { if (builder.Length < limit) builder.Append(buffer, 0, Math.Min(read, limit - builder.Length)); }
            return builder.ToString();
        }

        internal static string QuoteArgument(string value) {
            if (value == null) return "\"\"";
            if (value.Length > 0 && value.All(c => !Char.IsWhiteSpace(c) && c != '"')) return value;
            return DownloadTools.QuoteArgument(value);
        }

        // M2-3 codemode: batch executor for read-only nested tools requested by the isolated QuickJS run.
        // Requests arrive pre-validated/capped by AgentSandbox; each runs through the task's existing scoped
        // read path and never becomes a task receipt. Per-item failures become isError text the code can catch.
        internal static Func<string,Dictionary<string,object>[],CancellationToken,Task<List<Dictionary<string,object>>>> SandboxToolBatch(AgentService agent) {
            return async (taskId, requests, token) => {
                var results = new List<Dictionary<string,object>>();
                foreach (var request in requests ?? new Dictionary<string,object>[0]) {
                    int index; try { index = Convert.ToInt32(request.ContainsKey("index") ? request["index"] : 0); } catch { index = 0; }
                    string name = Convert.ToString(request.ContainsKey("name") ? request["name"] : "") ?? "";
                    var args = request.ContainsKey("args") ? request["args"] as Dictionary<string,object> : null;
                    string text; bool isError = false;
                    try {
                        var call = new AgentCall { id = Guid.NewGuid().ToString("N"), tool = name, args = args ?? new Dictionary<string,object>(), status = "queued" };
                        var result = await agent.SandboxReadTool(taskId, call, token);
                        text = Library.Json.Serialize(result);
                    } catch (OperationCanceledException) { throw; }
                    catch (Exception error) {
                        text = AgentFailure.Classify(error).Message; if (String.IsNullOrWhiteSpace(text)) text = "工具调用失败。"; isError = true;
                    }
                    if (text == null) text = "";
                    if (text.Length > AgentSandbox.MaxToolResultChars) text = text.Substring(0, AgentSandbox.MaxToolResultChars - 32) + "\n[sandbox tool result truncated]";
                    results.Add(new Dictionary<string,object> { { "index", index }, { "text", text }, { "isError", isError } });
                }
                return results;
            };
        }

        internal static string Guidance {
            get { return "When the execution environment is enabled, list_folder/read_text_file read files inside the user's chosen workspace; write_text_file/run_command are approval-gated proposals with bounded output and runtime. Never assume files outside that workspace exist. "; }
        }
    }
}

namespace kok {
    public partial class Library {
        public bool AgentExecutionEnabled {
            get { lock (gate) { object value; if (Db.settings == null || !Db.settings.TryGetValue("agentExecution", out value) || value == null) return false; try { return Convert.ToBoolean(value); } catch { return false; } } }
        }
        public string AgentExecutionRoot {
            get { lock (gate) { object value; string root = Db.settings != null && Db.settings.TryGetValue("agentWorkspaceRoot", out value) ? Convert.ToString(value) : ""; return root == null ? "" : root.Trim(); } }
        }
        public bool AgentSandboxEnabled {
            get { lock (gate) { object value; if (Db.settings == null || !Db.settings.TryGetValue("agentSandbox", out value) || value == null) return false; try { return Convert.ToBoolean(value); } catch { return false; } } }
        }
        public void SaveAgentExecution(bool enabled, string root, bool sandbox = false) {
            lock (gate) {
                if (Db.settings == null) Db.settings = new Dictionary<string, object>();
                Db.settings["agentExecution"] = enabled;
                Db.settings["agentWorkspaceRoot"] = root ?? "";
                Db.settings["agentSandbox"] = sandbox;
                Save(false);
            }
        }
    }
}
