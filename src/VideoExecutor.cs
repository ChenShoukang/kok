using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace kok {
    // The host supplies resolved paths, owns the child process tree and commits finished outputs.
    internal static class VideoExecutor {
        internal static T Value<T>(string operation, object input) {
            using (var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(20))) {
                try { return Run<T>(operation, input, deadline.Token).GetAwaiter().GetResult(); }
                catch (OperationCanceledException) { throw new TimeoutException("本地视频处理超时。"); }
            }
        }
        internal static async Task<T> Run<T>(string operation, object input, CancellationToken token,
            Action<SpeechProgress> progress = null, Func<Task<string>> upload = null) {
            token.ThrowIfCancellationRequested();
            var start = LocalExecutors.StartInfo("video.cjs", "视频");
            foreach (string key in start.EnvironmentVariables.Keys.Cast<string>().Where(k => k.StartsWith("KOK_", StringComparison.OrdinalIgnoreCase)).ToArray())
                start.EnvironmentVariables.Remove(key);
            var caller = SynchronizationContext.Current;
            using (var group = new DownloadProcessGroup())
            using (var process = Process.Start(start)) {
                group.Attach(process);
                Action stop = () => { group.Stop(); try { if (!process.HasExited) process.Kill(); } catch (InvalidOperationException) {} };
                using (token.Register(stop))
                using (var stdin = new StreamWriter(process.StandardInput.BaseStream, new UTF8Encoding(false)) { AutoFlush = true }) {
                    var errors = process.StandardError.ReadToEndAsync();
                    try {
                        await stdin.WriteLineAsync(Library.Json.Serialize(new { operation, input })).ConfigureAwait(false);
                        string line;
                        while ((line = await process.StandardOutput.ReadLineAsync().ConfigureAwait(false)) != null) {
                            token.ThrowIfCancellationRequested();
                            if (line.Length > 48 * 1024 * 1024) throw new InvalidDataException("视频执行器返回的数据过大。");
                            var reply = Library.Json.Deserialize<Dictionary<string, object>>(line);
                            switch (ModuleContext.Text(reply, "type")) {
                                case "progress":
                                    if (progress != null) {
                                        var p = AgentTaskState.Get<SpeechProgress>(reply, "data");
                                        if (caller == null) progress(p); else caller.Post(_ => progress(p), null);
                                    }
                                    break;
                                case "upload":
                                    if (upload == null) throw new InvalidDataException("语音服务未配置。");
                                    string text = await upload().ConfigureAwait(false);
                                    await stdin.WriteLineAsync(Library.Json.Serialize(new { text })).ConfigureAwait(false);
                                    break;
                                case "error": throw new InvalidDataException(ModuleContext.Text(reply, "error"));
                                case "result":
                                    stdin.Close();
                                    if (!process.WaitForExit(5000) || process.ExitCode != 0) throw new InvalidDataException("视频执行器异常退出。");
                                    return AgentTaskState.Get<T>(reply, "value");
                                default: throw new InvalidDataException("视频执行器未返回有效结果。");
                            }
                        }
                        token.ThrowIfCancellationRequested();
                        throw new InvalidDataException("视频执行器未返回有效结果。");
                    } catch (IOException) when (token.IsCancellationRequested) { throw new OperationCanceledException(token); }
                    finally { stop(); process.WaitForExit(); await errors.ConfigureAwait(false); }
                }
            }
        }
        internal static async Task<T> InWorkDirectory<T>(string parent, Func<string, Task<T>> run) {
            string directory = Path.Combine(parent, ".kok-video-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(directory);
            try { return await run(directory).ConfigureAwait(false); }
            finally {
                foreach (string file in Directory.EnumerateFiles(directory)) File.Delete(file);
                Directory.Delete(directory);
            }
        }
    }
}
