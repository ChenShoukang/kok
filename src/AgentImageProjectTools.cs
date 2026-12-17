using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace kok {
    internal static class AgentImageProjectTools {
        internal const string Read = "read_image_project", Edit = "edit_image_project", Module = "image-projects";
        internal const string Changed = "图片工程已变化，请重新读取并确认修改。";
        internal static string Target(AgentTaskOptions options) { return options?.imageProjectId ?? ""; }
        internal static bool IsTool(string name) { return name == Read || name == Edit; }
        internal static bool Available(string folder) { return File.Exists(Path.Combine(folder, "runtime", "research", "image.cjs")); }

        internal static AgentToolSpec[] Tools() {
            var read = ActionSchemas.Tool(Read, validate: ActionSchemas.SchemaValidator(Read),
                read: (library, state, call, token) => Task.Run(() => library.ReadAgentImageProject(state.options), token));
            var edit = ActionSchemas.Tool(Edit, write: true, validate: ActionSchemas.SchemaValidator(Edit),
                execute: (library, state, call, token) => library.ApplyAgentImageProject(state, call, token));
            return new[] { read, edit };
        }
    }

    public partial class Library {
        sealed class ImageSourceRow {
            public string id { get; set; }
            public string name { get; set; }
            public string signature { get; set; }
        }
        sealed class SavedImageProject {
            public Entry file;
            public byte[] bytes;
            public string signature, readText;
            public Dictionary<string, object> manifest, recipe;
            public List<ImageSourceRow> sources;
        }

        internal Entry ManagedImageProjectFile(string id) {
            if (!AgentJournal.ValidId(id)) throw new FormatException("请选择已保存的图片工程。");
            string folder = Path.Combine(DataDir, "image-projects"), file = Path.Combine(folder, id + ".kokimage");
            if (!File.Exists(file)) throw new AgentConflictException("图片工程已移动或删除。");
            if ((File.GetAttributes(folder) & FileAttributes.ReparsePoint) != 0 || (File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException("图片工程文件不能是链接。");
            if (new FileInfo(file).Length > 64 * 1024) throw new InvalidDataException("图片工程文件过大。");
            return new Entry { id = id, path = file };
        }

        SavedImageProject ScopedImageProject(AgentTaskOptions options, bool verifySources) {
            if (options.scope?.mode != "selected") throw new FormatException("请从图片工程打开 Agent 并选择工程素材。");
            var file = ManagedImageProjectFile(AgentImageProjectTools.Target(options));
            byte[] bytes = File.ReadAllBytes(file.path);
            if (bytes.Length > 64 * 1024) throw new InvalidDataException("图片工程文件无效。");
            var parsed = LocalExecutors.Run("image.cjs", "图片", "validate_project", new { id = file.id, text = Encoding.UTF8.GetString(bytes) }, CancellationToken.None);
            var sources = AgentTaskState.Get<List<ImageSourceRow>>(parsed, "sources");
            foreach (var source in sources) {
                var item = options.allowed.Contains(source.id) ? Find(source.id) : null;
                if (item == null || item.kind != "photo" || !new[] { "JPG", "JPEG", "PNG", "WEBP" }.Contains(item.ext))
                    throw new FormatException("图片工程的素材必须在当前任务选区内。");
                if (verifySources && (!File.Exists(item.path) || new FileInfo(item.path).Length > 32L * 1024 * 1024
                    || DocumentHash(item.path) != source.signature)) throw new AgentConflictException("工程的来源图片已变化，请重新保存工程。");
            }
            return new SavedImageProject {
                file = file, bytes = bytes, signature = BytesHash(bytes), readText = ModuleContext.Text(parsed, "readText"),
                manifest = AgentTaskState.Get<Dictionary<string, object>>(parsed, "manifest"),
                recipe = AgentTaskState.Get<Dictionary<string, object>>(parsed, "recipe"), sources = sources
            };
        }

        internal void CheckImageProjectScope(AgentTaskOptions options) { lock (gate) ScopedImageProject(options, false); }

        internal Dictionary<string, object> ReadAgentImageProject(AgentTaskOptions options) {
            lock (gate) {
                var project = ScopedImageProject(options, false);
                return new Dictionary<string, object> {
                    { "text", project.readText }, { "imageProjectId", project.file.id }, { "projectVersion", project.signature }
                };
            }
        }

        static Dictionary<string, object> CaptionPlan(SavedImageProject project, AgentCall call, CancellationToken token) {
            return LocalExecutors.Run("image.cjs", "图片", "caption_edit", new {
                recipe = project.recipe, output = call.args["output"], changes = call.args["caption"]
            }, token);
        }

        internal void PrepareAgentImageProject(AgentTaskOptions options, AgentCall call) {
            try {
                var project = ScopedImageProject(options, call.tool == AgentImageProjectTools.Edit);
                call.sources = AgentSourceStamps(project.sources.Select(row => row.id));
                if (call.tool != AgentImageProjectTools.Edit) return;
                var proposal = CaptionPlan(project, call, CancellationToken.None);
                call.projectSignature = project.signature;
                call.beforeText = ModuleContext.Text(proposal, "beforeText");
                call.afterText = ModuleContext.Text(proposal, "afterText");
            } catch (InvalidDataException error) {
                throw new FormatException(error.Message, error);
            }
        }

        internal bool ImageProjectCurrent(Dictionary<string, object> result) {
            if (result == null) return false;
            string id = ModuleContext.Text(result, "imageProjectId"), expected = ModuleContext.Text(result, "projectVersion");
            try { return expected != "" && DocumentHash(ManagedImageProjectFile(id).path) == expected; }
            catch { return false; }
        }

        internal Dictionary<string, object> ImageProjectOperationReceipt(Operation op) {
            FileVersion version;
            if (op.state != "applied" || !TryReadFileVersion(op.fileVersion, out version)) return null;
            return new Dictionary<string, object> {
                { "text", "Saved the approved caption change and verified the project revision. Other output sizes were preserved." },
                { "imageProjectId", version.itemId }, { "projectVersion", version.afterHash }, { "readBackVerified", true }
            };
        }

        internal AgentToolReceipt ApplyAgentImageProject(AgentTaskState state, AgentCall call, CancellationToken token) {
            lock (gate) {
                if (FindOperation(call.id) != null) throw new AgentConflictException(AgentImageProjectTools.Changed);
                var project = ScopedImageProject(state.options, true);
                if (project.signature != call.projectSignature) throw new AgentConflictException(AgentImageProjectTools.Changed);
                var plan = CaptionPlan(project, call, token);
                var outputs = AgentTaskState.Get<List<Dictionary<string, object>>>(project.recipe, "outputs");
                var output = outputs[AgentTaskState.Get<int>(plan, "output") - 1];
                var after = AgentTaskState.Get<Dictionary<string, object>>(plan, "after");
                if (after.ContainsKey("caption")) output["caption"] = after["caption"]; else output.Remove("caption");
                project.recipe["outputs"] = outputs;
                project.manifest["recipe"] = project.recipe;
                byte[] bytes = Encoding.UTF8.GetBytes(Json.Serialize(project.manifest));
                var version = new FileVersion { itemId = project.file.id, before = Convert.ToBase64String(project.bytes), afterHash = BytesHash(bytes) };
                var op = new Operation { id = call.id, module = AgentImageProjectTools.Module, source = "agent:" + state.id,
                    title = "修改海报标题", created = DateTime.UtcNow.ToString("o"), state = "applied", fileVersion = call.id };
                CheckOpCapacity(op);
                token.ThrowIfCancellationRequested();
                SaveFileVersion(op.id, version);
                try {
                    using (var restore = new FileRestore(project.file, bytes, project.signature)) {
                        if (DocumentHash(project.file.path) != version.afterHash) throw new IOException("无法核对写入的图片工程。");
                        OperationRows.Add(op);
                        Save(false, Array.Empty<string>(), new[] { op.id });
                        restore.Commit();
                    }
                } catch {
                    OperationRows.Remove(op);
                    if (File.Exists(project.file.path) && DocumentHash(project.file.path) == project.signature) File.Delete(VersionPath(op.id));
                    throw;
                }
                return new AgentToolReceipt { result = ImageProjectOperationReceipt(op) };
            }
        }
    }
}
