using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;

namespace kok {
    internal static class LocalExecutors {
        internal static ProcessStartInfo StartInfo(string entry, string label) {
            string node = AgentBusinessCore.NodePath;
            string executor = Path.Combine(Path.GetDirectoryName(node), entry);
            if (!File.Exists(node) || !File.Exists(executor)) throw new InvalidDataException(label + "运行组件缺失，请完整解压 kok。");
            var start = new ProcessStartInfo(node, "--max-old-space-size=256 " + AgentExecution.QuoteArgument(executor)) {
                WorkingDirectory = Path.GetDirectoryName(executor), UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = new UTF8Encoding(false), StandardErrorEncoding = new UTF8Encoding(false)
            };
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables.Remove("NODE_PATH");
            return start;
        }
        internal static Dictionary<string, object> Run(string entry, string label, string operation, object input,
            CancellationToken token, string conflict = null, int timeoutMilliseconds = 20000) {
            token.ThrowIfCancellationRequested();
            var start = StartInfo(entry, label);
            using (var process = Process.Start(start)) {
                Action stop = () => { try { if (!process.HasExited) process.Kill(); } catch (InvalidOperationException) { } };
                using (token.Register(stop)) {
                    var output = process.StandardOutput.ReadToEndAsync();
                    var errors = process.StandardError.ReadToEndAsync();
                    try {
                        using (var stdin = new StreamWriter(process.StandardInput.BaseStream, new UTF8Encoding(false))) {
                            stdin.WriteLine(Library.Json.Serialize(new { operation, input }));
                        }
                        if (!process.WaitForExit(timeoutMilliseconds)) throw new TimeoutException("本地" + label + "处理超时。");
                        token.ThrowIfCancellationRequested();
                        string result = output.GetAwaiter().GetResult();
                        if (process.ExitCode != 0 || result.Length > 2000000) throw new InvalidDataException(label + "执行器未返回有效结果。");
                        var response = Library.Json.Deserialize<Dictionary<string, object>>(result.TrimStart('\uFEFF'));
                        if (!AgentTaskState.Get<bool>(response, "ok")) {
                            if (conflict != null && ModuleContext.Text(response, "kind") == "conflict") throw new AgentConflictException(conflict);
                            throw new InvalidDataException(ModuleContext.Text(response, "error"));
                        }
                        return AgentTaskState.Get<Dictionary<string, object>>(response, "value");
                    } catch (IOException) when (token.IsCancellationRequested) {
                        token.ThrowIfCancellationRequested();
                        throw;
                    } finally {
                        stop();
                        if (process.HasExited) errors.GetAwaiter().GetResult();
                    }
                }
            }
        }
    }
}
