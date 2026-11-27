using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace kok {
    internal static class AgentImageProjectTools {
        internal const string Read = "read_image_project", Edit = "edit_image_project", Module = "image-projects";
        internal const string Changed = "图片工程已变化，请重新读取并确认修改。";
        internal static string Target(AgentTaskOptions options) { return options?.imageProjectId ?? ""; }
        internal static bool IsTool(string name) { return name == Read || name == Edit; }
        internal static bool Available(string folder) { return File.Exists(Path.Combine(folder, "runtime", "research", "image.cjs")); }

        static object Number(string type, int min, int max, string description) {
            return AgentRules.Props("type", type, "minimum", min, "maximum", max, "description", description);
        }

        static AgentToolSpec Tool(string name, string title, string description, Dictionary<string, object> properties, params string[] required) {
            var schema = CapabilitySchema.Obj(properties, required);
            return new AgentToolSpec { Name = name, Title = title, Description = description, Signature = name + "{" + String.Join(",", properties.Keys) + "}",
                Requires = Need.NormalLibrary, Write = name == Edit, Properties = properties, Required = required, Validate = (a, exists) => {
                    try { CapabilitySchema.Check(schema, a.args); }
                    catch (InvalidDataException error) { throw new FormatException(error.Message, error); }
                } };
        }

        internal static AgentToolSpec[] Tools() {
            var read = Tool(Read, "读取图片工程", "Read the saved image project attached to this task, including numbered output sizes and captions.", AgentRules.Props());
            read.Read = (library, state, call, token) => Task.Run(() => library.ReadAgentImageProject(state.options), token);
            var caption = CapabilitySchema.Obj(AgentRules.Props("text", AgentRules.Str("New caption text. Omit to retain the current text.", 140),
                "x", Number("number", 0, 95, "Horizontal position from the left edge as a percent"),
                "y", Number("number", 0, 95, "Vertical position from the top edge as a percent"),
                "size", Number("number", 2, 20, "Font size as a percent of the shorter edge"),
                "color", AgentRules.Str("Caption color as #RRGGBB", 7)));
            var edit = Tool(Edit, "修改海报标题", "Propose one caption change in the current image project. Read it first to identify the exact 1-based output size. Specify only requested caption properties. A smaller y moves the title up. The host shows actual before/after previews and saves only the selected output after individual approval.",
                AgentRules.Props("output", Number("integer", 1, 3, "One-based output size number from read_image_project"), "caption", caption), "output", "caption");
            edit.Execute = (library, state, call, token) => library.ApplyAgentImageProject(state, call, token);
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
            public string signature;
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
            var manifest = Json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(bytes).TrimStart('\uFEFF'));
            var sources = AgentTaskState.Get<List<ImageSourceRow>>(manifest, "sources");
            var recipe = AgentTaskState.Get<Dictionary<string, object>>(manifest, "recipe");
            if (bytes.Length > 64 * 1024 || ModuleContext.Text(manifest, "id") != file.id || AgentTaskState.Get<int>(manifest, "version") != 1
                || sources == null || sources.Count < 1 || sources.Count > 12 || recipe == null || sources.Any(row => row == null
                    || !AgentJournal.ValidId(row.id) || !Regex.IsMatch(row.signature ?? "", @"\Asha256:[a-f0-9]{64}\z"))) {
                throw new InvalidDataException("图片工程文件无效。");
            }
            foreach (var source in sources) {
                var item = options.allowed.Contains(source.id) ? Find(source.id) : null;
                if (item == null || item.kind != "photo" || !new[] { "JPG", "JPEG", "PNG", "WEBP" }.Contains(item.ext))
                    throw new FormatException("图片工程的素材必须在当前任务选区内。");
                if (verifySources && (!File.Exists(item.path) || new FileInfo(item.path).Length > 32L * 1024 * 1024
                    || DocumentHash(item.path) != source.signature)) throw new AgentConflictException("工程的来源图片已变化，请重新保存工程。");
            }
            return new SavedImageProject { file = file, bytes = bytes, signature = BytesHash(bytes), manifest = manifest, recipe = recipe, sources = sources };
        }

        internal void CheckImageProjectScope(AgentTaskOptions options) { lock (gate) ScopedImageProject(options, false); }

        internal Dictionary<string, object> ReadAgentImageProject(AgentTaskOptions options) {
            lock (gate) {
                var project = ScopedImageProject(options, false);
                return new Dictionary<string, object> {
                    { "text", Json.Serialize(new { name = ModuleContext.Text(project.recipe, "name"), sources = project.sources.Select(s => s.name), recipe = project.recipe,
                        note = "Output positions are percentages, measured from the top and left edges. Output numbering starts at 1." }) },
                    { "imageProjectId", project.file.id }, { "projectVersion", project.signature }
                };
            }
        }

        static Dictionary<string, object> CaptionPlan(SavedImageProject project, AgentCall call, CancellationToken token) {
            return LocalExecutors.Run("image.cjs", "图片", "caption_edit", new {
                recipe = project.recipe, output = call.args["output"], changes = call.args["caption"]
            }, token);
        }

        static string CaptionSummary(SavedImageProject project, int index, Dictionary<string, object> output) {
            var caption = AgentTaskState.Get<Dictionary<string, object>>(output, "caption");
            string dimensions = ModuleContext.Text(project.recipe, "name") + " · 尺寸 " + index + " · "
                + ModuleContext.Text(output, "width") + " × " + ModuleContext.Text(output, "height") + " px";
            if (caption == null) return dimensions + "\n无标题";
            return dimensions + "\n标题 " + ModuleContext.Text(caption, "text") + "\n距左边 " + ModuleContext.Text(caption, "x")
                + "% · 距顶部 " + ModuleContext.Text(caption, "y") + "% · 字号 " + ModuleContext.Text(caption, "size")
                + "% · 颜色 " + ModuleContext.Text(caption, "color");
        }

        internal void PrepareAgentImageProject(AgentTaskOptions options, AgentCall call) {
            try {
                var project = ScopedImageProject(options, call.tool == AgentImageProjectTools.Edit);
                call.sources = AgentSourceStamps(project.sources.Select(row => row.id));
                if (call.tool != AgentImageProjectTools.Edit) return;
                var proposal = CaptionPlan(project, call, CancellationToken.None);
                int index = AgentTaskState.Get<int>(proposal, "output");
                call.projectSignature = project.signature;
                call.beforeText = CaptionSummary(project, index, AgentTaskState.Get<Dictionary<string, object>>(proposal, "before"));
                call.afterText = CaptionSummary(project, index, AgentTaskState.Get<Dictionary<string, object>>(proposal, "after"));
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
