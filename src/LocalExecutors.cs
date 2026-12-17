using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;

namespace kok {
    internal static class LocalExecutors {
        // Only the packaged resources/kok layout may use its adjacent Electron executable.
        internal static string Host(string directory) {
            string root = Path.GetFullPath(directory).TrimEnd(Path.DirectorySeparatorChar);
            if (root.EndsWith(@"\resources\kok\runtime\research", StringComparison.OrdinalIgnoreCase))
                return Path.GetFullPath(Path.Combine(root, @"..\..\..\..\kok.exe"));
            return Path.Combine(root, "node.exe");
        }
        internal static void ConfigureNode(ProcessStartInfo start, string host) {
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables.Remove("NODE_PATH");
            if (Path.GetFileName(host).Equals("kok.exe", StringComparison.OrdinalIgnoreCase))
                start.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
        }
        internal static ProcessStartInfo StartInfo(string entry, string label, int heap = 256, string directory = null) {
            directory = directory ?? AgentBusinessCore.RuntimeDirectory;
            string node = Host(directory), executor = Path.Combine(directory, entry);
            if (!File.Exists(node) || !File.Exists(executor)) throw new InvalidDataException(label + "运行组件缺失，请完整解压 kok。");
            string flags = heap > 0 ? "--max-old-space-size=" + heap + " " : "";
            var start = new ProcessStartInfo(node, flags + AgentExecution.QuoteArgument(executor)) {
                WorkingDirectory = directory, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = new UTF8Encoding(false), StandardErrorEncoding = new UTF8Encoding(false)
            };
            ConfigureNode(start, node);
            return start;
        }
        internal static Dictionary<string, object> Run(string entry, string label, string operation, object input,
            CancellationToken token, string conflict = null, int timeoutMilliseconds = 20000, int maxResultLength = 2000000) {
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
                        if (process.ExitCode != 0 || result.Length > maxResultLength) throw new InvalidDataException(label + "执行器未返回有效结果。");
                        var response = Library.Json.Deserialize<Dictionary<string, object>>(result.TrimStart('\uFEFF'));
                        if (!AgentTaskState.Get<bool>(response, "ok")) {
                            string kind = ModuleContext.Text(response, "kind");
                            if (conflict != null && kind == "conflict") throw new AgentConflictException(conflict);
                            if (kind == "not_found") throw new FileNotFoundException(ModuleContext.Text(response, "error"));
                            if (kind == "format") throw new FormatException(ModuleContext.Text(response, "error"));
                            if (kind == "invalid_operation") throw new InvalidOperationException(ModuleContext.Text(response, "error"));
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
