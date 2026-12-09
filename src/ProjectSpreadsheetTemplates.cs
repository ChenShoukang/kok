using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace kok {
    internal static class ProjectSpreadsheetTemplateActions {
        internal static ActionSpec[] Actions() {
            var fields = CapabilitySchema.Fields("projectId", AgentRules.Id, "templateId", AgentRules.Id, "sourceId", AgentRules.Id);
            var required = fields.Keys.ToArray();
            var preview = CapabilitySchema.Obj(new Dictionary<string, object>(fields), required);
            fields.Add("signature", CapabilitySchema.Str(80));
            return new[] {
                ModuleDefinitions.Action("projectTemplatePreview", Need.NormalLibrary, false, async (context, args) =>
                    await Task.Run(() => context.Library.PreviewProjectTemplate(args, context.Token), context.Token), preview),
                ModuleDefinitions.Action("projectTemplateApply", Need.NormalLibrary, true, async (context, args) => {
                    using (context.BeginWrite()) {
                        var operation = await Task.Run(() => context.Library.ApplyProjectTemplate(args, context.Token), context.Token);
                        context.Notify("op.applied", new { id = operation.id, module = operation.module, source = operation.source });
                        context.Notify("libraryChanged", null);
                        return new { operationId = operation.id };
                    }
                }, CapabilitySchema.Obj(fields, required.Concat(new[] { "signature" }).ToArray()))
            };
        }
    }

    public partial class Library {
        sealed class ProjectTemplatePlan {
            public Entry template, source;
            public string projectBefore, hash, signature;
            public byte[] bytes;
            public SpreadsheetArtifactManifest manifest;
        }

        ProjectTemplatePlan PlanProjectTemplate(Dictionary<string, object> args, CancellationToken token) {
            var project = ReportProject(ModuleContext.Text(args, "projectId"));
            var template = Find(ModuleContext.Text(args, "templateId"));
            if (template == null || (template.ext != "DOCX" && template.ext != "PPTX") || !File.Exists(template.path))
                throw new InvalidDataException("请选择资料库中的 Word 或 PowerPoint 文件。");
            if (new FileInfo(template.path).Length > SpreadsheetArtifactXml.Limit)
                throw new InvalidDataException("Office package exceeds the local binding limit.");
            var source = SpreadsheetSource(ModuleContext.Text(args, "sourceId"));
            token.ThrowIfCancellationRequested();
            byte[] original = File.ReadAllBytes(template.path);
            if (original.Length > SpreadsheetArtifactXml.Limit) throw new InvalidDataException("Office package exceeds the local binding limit.");
            string projectBefore = Json.Serialize(project);
            string hash = BytesHash(original);
            var bytes = SpreadsheetArtifactXml.Compile(original, template.ext == "DOCX", new Dictionary<int, SpreadsheetDependency>(),
                bindings => ResolveSpreadsheetBindings(bindings, id => id == source.id, token, true), null, out var manifest, source.id);
            if (manifest == null) throw new FormatException("请在 Word 正文或 PowerPoint 幻灯片中放入 {{sheet:Sheet1!B4}} 形式的标记。");
            return new ProjectTemplatePlan { template = template, source = source, projectBefore = projectBefore,
                hash = hash, bytes = bytes, manifest = manifest,
                signature = StudyHash(new { projectId = project.id, project.members, project.artifacts, template.id, template.name, hash,
                    bindings = BindingSignature(manifest.dependencies) }) };
        }

        internal object PreviewProjectTemplate(Dictionary<string, object> args, CancellationToken token) {
            lock (gate) {
                var plan = PlanProjectTemplate(args, token);
                return new { plan.signature, template = ReportReference(plan.template.id), source = ReportReference(plan.source.id),
                    changes = plan.manifest.dependencies.Select(row => new { artifactId = plan.template.id, name = plan.template.name,
                        row.anchor.sheet, row.anchor.range, before = "{{sheet:" + row.anchor.sheet + "!" + row.anchor.range + "}}",
                        after = row.text, changed = true }).ToArray() };
            }
        }

        internal Operation ApplyProjectTemplate(Dictionary<string, object> args, CancellationToken token) {
            lock (gate) {
                var plan = PlanProjectTemplate(args, token);
                if (plan.signature != ModuleContext.Text(args, "signature")) throw SpreadsheetArtifactXml.Changed();
                var project = Json.Deserialize<SpaceRecord>(plan.projectBefore);
                var operation = new Operation { id = Guid.NewGuid().ToString("N"), module = "workspace", source = "user",
                    title = "沿用 Word 或 PowerPoint 模板", created = DateTime.UtcNow.ToString("o") };
                var files = new List<string>();
                CheckDocumentDirectory();
                try {
                    var copy = StageProjectReportFile(operation, files, plan.template, ReportFileName(plan.template.name, "联动副本"), plan.bytes);
                    project.artifacts.Add(copy.id);
                    if (!project.members.Contains(plan.source.id)) project.members.Add(plan.source.id);
                    project.updated = operation.created;
                    operation.resources.Add(new ResourcePatch { kind = "space", id = project.id, before = plan.projectBefore, after = Json.Serialize(project) });
                    CheckOpCapacity(operation);
                    token.ThrowIfCancellationRequested();
                    RequireCurrentBindings(plan.manifest.dependencies);
                    if (DocumentHash(plan.template.path) != plan.hash) throw SpreadsheetArtifactXml.Changed();
                    OperationRows.Add(operation);
                    return ApplyResources(operation, false);
                } catch {
                    DiscardProjectReportFiles(operation, files);
                    throw;
                }
            }
        }
    }
}
