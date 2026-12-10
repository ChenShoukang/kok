using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Windows.Forms;

namespace kok {
    // Headless JSONL stdio bridge for the Electron shell (strangler-fig migration).
    // Hosts MainWindow's library, modules, jobs and AgentService on an STA WinForms loop
    // without loading WebView2, forwarding every ModuleRegistry action over stdin/stdout.
    public static class ShellBridge {
        public static int Run(string[] args) {
            try { Console.InputEncoding = new UTF8Encoding(false); } catch { }
            try { Console.OutputEncoding = new UTF8Encoding(false); } catch { }
            LiveEvaluationBudget.Initialize(args);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try {
                ShellAgentTools.Configure(Environment.GetEnvironmentVariable("KOK_SHELL_AGENT_TOOLS"));
                using (var host = new MainWindow(args, bridgeMode: true)) {
                    host.RunBridgeLoop();
                }
                return 0;
            } catch (Exception ex) {
                RuntimeLog.Write("bridge-fatal", ex);
                try {
                    Console.Out.WriteLine(Library.Json.Serialize(new { eventName = "bridgeError", data = new { error = ex.Message } }));
                    Console.Out.Flush();
                } catch { }
                return 1;
            }
        }
    }

    public partial class MainWindow {
        readonly bool bridgeMode;
        readonly object bridgeOutGate = new object();
        TextWriter bridgeOut;
        ShellAgentTools shellTools;
        bool bridgeStopped;

        void BridgeWrite(object value) {
            if (bridgeOut == null || bridgeStopped) return;
            string line;
            try { line = Library.Json.Serialize(value); }
            catch (Exception error) { RuntimeLog.Write("bridge-serialize-error", error); return; }
            lock (bridgeOutGate) {
                if (bridgeStopped) return;
                try { bridgeOut.WriteLine(line); bridgeOut.Flush(); }
                catch (Exception error) { RuntimeLog.Write("bridge-write-error", error); }
            }
        }

        internal void RunBridgeLoop() {
            bridgeOut = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
            shellTools = ShellAgentTools.Attach(normalLibrary, command => BridgeWrite(new { eventName = "bridge.agentTool", data = command }));
            var bridgeIn = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            // Force HWND creation on this STA thread without showing any visible window so BeginInvoke works.
            var handle = this.Handle;
            if (handle == IntPtr.Zero) throw new InvalidOperationException("Failed to initialize bridge message loop.");
            BridgeWrite(new { eventName = "bridgeReady", data = new { version = AppVersion.Current, pid = System.Diagnostics.Process.GetCurrentProcess().Id, dataDir = library.DataDir } });

            var reader = new Thread(() => {
                try {
                    string line;
                    while ((line = bridgeIn.ReadLine()) != null) {
                        if (line.Length == 0) continue;
                        string trimmed = line.TrimStart('\uFEFF');
                        if (trimmed.Length == 0) continue;
                        if (IsDisposed || bridgeStopped) break;
                        try { BeginInvoke((Action)(() => HandleBridgeLine(trimmed))); }
                        catch { break; }
                    }
                } catch (Exception ex) {
                    RuntimeLog.Write("bridge-stdin-error", ex);
                } finally {
                    try { if (!IsDisposed) BeginInvoke((Action)ShutdownBridge); } catch { }
                }
            }) { IsBackground = true, Name = "kok-bridge-stdin" };
            reader.Start();

            Application.Run();
        }

        void ShutdownBridge() {
            if (bridgeStopped) return;
            bridgeStopped = true;
            closingPending = true;
            try { CancelAgentRun(); } catch { }
            ShellAgentTools.Stop(normalLibrary);
            try { folderTimer.Stop(); } catch { }
            try { if (folderCancellation != null) folderCancellation.Cancel(); } catch { }
            try { if (organizationCancellation != null) organizationCancellation.Cancel(); } catch { }
            try { if (fileChatCancellation != null) fileChatCancellation.Cancel(); } catch { }
            try { if (modelListCancellation != null) modelListCancellation.Cancel(); } catch { }
            try { foreach (var job in translationJobs.Values.ToArray()) job.Cancel(); } catch { }
            try { CancelSpeechJobs(); } catch { }
            try { CancelCreativeJobs(); } catch { }
            try { if (musicLookupCancellation != null) musicLookupCancellation.Cancel(); } catch { }
            try { normalLibrary.StopConnections(); } catch { }
            try { Application.ExitThread(); } catch { }
        }

        object ResolveBridgeMedia(Dictionary<string, object> a) {
            string type = StringArg(a, "type");
            string id = StringArg(a, "id");
            if (type == "video-preview") {
                string previewPath = VideoPreviewPath(id);
                if (previewPath == null || !File.Exists(previewPath)) return new { status = 404 };
                return new { status = 200, path = previewPath, mime = "video/mp4", size = new FileInfo(previewPath).Length, kind = "video" };
            }
            if (type == "font") {
                var font = library.Db.fonts.FirstOrDefault(f => f.id == id);
                if (font == null || !File.Exists(font.path)) return new { status = 404 };
                return new { status = 200, path = font.path, mime = "font/ttf", size = new FileInfo(font.path).Length, kind = "font" };
            }
            Entry item = library.Find(id);
            if (item == null) return new { status = type == "thumb" ? 204 : 404 };
            string path = type == "thumb" ? library.ThumbnailPath(item) : type == "file" ? item.path : null;
            if (path == null || !File.Exists(path)) return new { status = type == "thumb" ? 204 : 404 };
            string mime = type == "thumb" ? "image/jpeg" : Mime(item.ext);
            return new { status = 200, path = path, mime = mime, size = new FileInfo(path).Length, kind = item.kind ?? "", ext = item.ext ?? "" };
        }

        async void HandleBridgeLine(string line) {
            string requestId = "", action = "";
            try {
                var message = Library.Json.Deserialize<Dictionary<string, object>>(line);
                if (message == null) throw new InvalidDataException("Invalid bridge payload.");
                requestId = StringArg(message, "requestId");
                action = StringArg(message, "action");
                var a = message.ContainsKey("args") ? message["args"] as Dictionary<string, object> : null;
                if (a == null) a = new Dictionary<string, object>();

                if (action == "bridge.ping") {
                    BridgeWrite(new { requestId = requestId, result = new { ok = true, version = AppVersion.Current, pid = System.Diagnostics.Process.GetCurrentProcess().Id, dataDir = library.DataDir, bridge = "csharp-stdio" } });
                    return;
                }
                if (action == "bridge.resolveMedia") {
                    BridgeWrite(new { requestId = requestId, result = ResolveBridgeMedia(a) });
                    return;
                }
                if (action == "bridge.agentToolReply") {
                    BridgeWrite(new { requestId = requestId, result = shellTools.Reply(a) });
                    return;
                }
                if (action == "bridge.saveSession") {
                    string agentText = a.ContainsKey("agent") && a["agent"] != null ? Convert.ToString(a["agent"]) : null;
                    if (agentText != null) library.SaveAgentSessions(agentText);
                    var items = a.ContainsKey("items") ? a["items"] as System.Collections.IEnumerable : null;
                    if (items != null) {
                        foreach (var raw in items) {
                            var edit = raw as Dictionary<string, object>;
                            if (edit == null) continue;
                            string id = StringArg(edit, "id");
                            var entry = library.Find(id);
                            var patch = edit.ContainsKey("patch") ? edit["patch"] as Dictionary<string, object> : null;
                            if (entry != null && patch != null) {
                                SaveVideoDraftSnapshot(library, entry, edit, patch);
                                if (entry.ownedDocument && new[] { "MD", "DOCX", "TXT" }.Contains(entry.ext) && patch.ContainsKey("editDraft")) {
                                    var draft = Library.Json.Deserialize<Dictionary<string, object>>(Library.Json.Serialize(patch["editDraft"]));
                                    library.SaveDocumentSession(id, draft);
                                    patch.Remove("editDraft");
                                }
                                if (patch.Count > 0) library.Update(id, patch);
                            }
                        }
                    }
                    BridgeWrite(new { requestId = requestId, result = true });
                    return;
                }
                if (action == "bridge.shutdown") {
                    BridgeWrite(new { requestId = requestId, result = true });
                    ShutdownBridge();
                    return;
                }

                if (new[] { "aiConfig", "saveAiConfig", "aiModels", "translate", "organizeFiles", "chatWithFile", "applyOrganization", "runStudyTask", "generateVideoOutline", "runVisualEdit" }.Contains(action)) {
                    library.RequireAiMode();
                }
                var context = CreateModuleContext(this);
                context.Ports = Ports(this, null, null);
                context.Legacy = (name, args) => ExecuteLegacy(name, args, this, null, null);
                object result = await ModuleRegistry.Builtins.Dispatch(context, action, a);
                BridgeWrite(new { requestId = requestId, result = result });
                if (action == "settings" || action == "setAppMode") Notify("previewPreferencesChanged", new { policyChanged = action == "setAppMode" });
            } catch (Exception ex) {
                RuntimeLog.Write("bridge-error", action + " " + ex.GetType().FullName + " HRESULT=" + ex.HResult.ToString("X8"));
                BridgeWrite(new { requestId = requestId, error = ex.Message });
            }
        }
    }
}
