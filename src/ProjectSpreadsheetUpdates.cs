using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace kok {
    public sealed class ProjectReportPeriod {
        public string operationId, label, sourceId;
        public List<ProjectReportFile> files = new List<ProjectReportFile>();
    }

    public sealed class ProjectReportFile {
        public string id, previousId, baseName;
    }

    internal static class ProjectReportActions {
        internal static ActionSpec[] Actions() {
            var fields = CapabilitySchema.Fields("projectId", AgentRules.Id, "sourceId", AgentRules.Id,
                "nextSourceId", AgentRules.Id, "label", CapabilitySchema.Str(48));
            var required = fields.Keys.ToArray();
            var preview = CapabilitySchema.Obj(new Dictionary<string, object>(fields), required);
            fields.Add("signature", CapabilitySchema.Str(80));
            return new[] {
                ModuleDefinitions.Action("projectSpreadsheetState", Need.NormalLibrary, false, async (context, args) =>
                    await Task.Run(() => context.Library.ReadProjectSpreadsheetState(ModuleContext.Text(args, "projectId")), context.Token),
                    CapabilitySchema.Obj(CapabilitySchema.Fields("projectId", AgentRules.Id), new[] { "projectId" })),
                ModuleDefinitions.Action("projectSpreadsheetPreview", Need.NormalLibrary, false, async (context, args) =>
                    await Task.Run(() => context.Library.PreviewProjectSpreadsheet(args, context.Token), context.Token), preview),
                ModuleDefinitions.Action("projectSpreadsheetDeliver", Need.NormalLibrary, true, async (context, args) => {
                    using (context.BeginWrite()) {
                        var operation = await Task.Run(() => context.Library.DeliverProjectSpreadsheet(args, context.Token), context.Token);
                        context.Notify("op.applied", new { id = operation.id, module = operation.module, source = operation.source });
                        context.Notify("libraryChanged", null);
                        return new { operationId = operation.id };
                    }
                }, CapabilitySchema.Obj(fields, required.Concat(new[] { "signature" }).ToArray()))
            };
        }
    }

    public partial class Library {
        static IEnumerable<ProjectReportPeriod> ReportPeriods(SpaceRecord project) {
            return project?.reportPeriods ?? Enumerable.Empty<ProjectReportPeriod>();
        }

        static IEnumerable<string> ArchivedReportArtifacts(SpaceRecord project) {
            return ReportPeriods(project).SelectMany(period => period.files).Select(file => file.previousId);
        }

        SpaceRecord ReportProject(string id) {
            EnsureNormalContent();
            var project = FindSpaceRecord(id);
            if (project == null || project.kind != "project") throw new InvalidDataException("找不到创作项目。");
            return project;
        }

        IEnumerable<LinkedArtifact> ProjectLinkedArtifacts(SpaceRecord project, bool pin = false) {
            return ReadLinkedArtifacts((project.artifacts ?? new List<string>()).Select(Find), pin);
        }

        object ReportReference(string id) {
            var item = Find(id);
            return new { id, name = item?.name ?? "", format = item?.ext ?? "", available = item != null && File.Exists(item.path) };
        }

        internal object ReadProjectSpreadsheetState(string id) {
            lock (gate) {
                var project = ReportProject(id);
                var links = ProjectLinkedArtifacts(project).SelectMany(link => link.manifest.dependencies.Select(binding => new {
                    link.item, binding.sourceItemId, binding.anchor.sheet, binding.anchor.range, chart = binding.chart?.type
                })).ToArray();
                var periods = ReportPeriods(project).ToArray();
                var delivered = new HashSet<string>(periods.SelectMany(period => period.files).Select(file => file.id));
                return new {
                    sources = links.GroupBy(link => link.sourceItemId).Select(group => new {
                        file = ReportReference(group.Key),
                        bindings = group.Select(row => new { name = row.item.name, row.item.ext, row.sheet, row.range, row.chart }).ToArray()
                    }).ToArray(),
                    periods = periods.Take(12).Select(period => new {
                        period.operationId, period.label, source = ReportReference(period.sourceId),
                        files = period.files.Select(file => ReportReference(file.id)).ToArray()
                    }).ToArray(),
                    originals = ArchivedReportArtifacts(project).Distinct().Where(file => !delivered.Contains(file)).Select(ReportReference).ToArray()
                };
            }
        }

        sealed class ProjectReportPlan {
            public SpaceRecord project;
            public Entry source;
            public LinkRefresh refresh;
            public string sourceId, label, signature;
        }

        ProjectReportPlan PlanProjectSpreadsheet(Dictionary<string, object> args, CancellationToken token) {
            var project = ReportProject(ModuleContext.Text(args, "projectId"));
            string sourceId = ModuleContext.Text(args, "sourceId");
            string label = ModuleContext.Text(args, "label").Trim();
            if (label.Length == 0 || label.Any(Char.IsControl)) throw new InvalidDataException("请填写本期名称。");
            var source = SpreadsheetSource(ModuleContext.Text(args, "nextSourceId"));
            var links = ProjectLinkedArtifacts(project, true).Where(link => link.manifest.dependencies.Any(row => row.sourceItemId == sourceId)).ToArray();
            if (links.Length == 0) throw new InvalidDataException("当前项目没有引用这份表格的 Word 或 PowerPoint 文件。");
            var plan = PlanSpreadsheetRefresh(sourceId, source.id, DocumentHash(source.path), links, token, true);
            return new ProjectReportPlan {
                project = project, source = source, refresh = plan, sourceId = sourceId, label = label,
                signature = StudyHash(new { project, label, plan.signature })
            };
        }

        internal object PreviewProjectSpreadsheet(Dictionary<string, object> args, CancellationToken token) {
            lock (gate) {
                var plan = PlanProjectSpreadsheet(args, token);
                return new { plan.signature, plan.refresh.changes, plan.label,
                    source = ReportReference(plan.sourceId), nextSource = ReportReference(plan.source.id) };
            }
        }

        static string ReportFileName(string baseName, string label) {
            var invalid = Path.GetInvalidFileNameChars();
            string suffix = " · " + new String(label.Select(ch => invalid.Contains(ch) ? '-' : ch).ToArray()).TrimEnd(' ', '.');
            int length = Math.Min(baseName.Length, 100 - suffix.Length);
            if (length > 0 && Char.IsHighSurrogate(baseName[length - 1])) length--;
            return baseName.Substring(0, length).TrimEnd() + suffix;
        }

        internal Operation DeliverProjectSpreadsheet(Dictionary<string, object> args, CancellationToken token) {
            lock (gate) {
                var plan = PlanProjectSpreadsheet(args, token);
                if (plan.signature != ModuleContext.Text(args, "signature")) throw SpreadsheetArtifactXml.Changed();
                string previous = Json.Serialize(plan.project);
                var project = Json.Deserialize<SpaceRecord>(previous);
                var currentNames = ReportPeriods(project).SelectMany(period => period.files).ToDictionary(file => file.id, file => file.baseName);
                var operation = new Operation { id = Guid.NewGuid().ToString("N"), module = "workspace", source = "user",
                    title = "交付本期表格关联成果", created = DateTime.UtcNow.ToString("o") };
                var period = new ProjectReportPeriod { operationId = operation.id, label = plan.label, sourceId = plan.source.id };
                var files = new List<string>();
                CheckDocumentDirectory();
                try {
                    foreach (var target in plan.refresh.targets) {
                        token.ThrowIfCancellationRequested();
                        var item = target.item;
                        byte[] updated = SpreadsheetArtifactXml.Refresh(target.before, item.ext == "DOCX", plan.sourceId,
                            plan.refresh.resolved, chart => NativeChartBytes(chart, token), true);
                        string stage = Path.Combine(DocumentDirectory, Guid.NewGuid().ToString("N") + ".tmp");
                        files.Add(stage);
                        File.WriteAllBytes(stage, updated);
                        string baseName;
                        if (!currentNames.TryGetValue(item.id, out baseName)) baseName = item.name;
                        var next = PlaceManagedFile(stage, ReportFileName(baseName, plan.label), item.ext.ToLowerInvariant(), operation.id, "document", true);
                        files.Add(next.path);
                        next.collection = item.collection;
                        period.files.Add(new ProjectReportFile { id = next.id, previousId = item.id, baseName = baseName });
                        operation.resources.Add(new ResourcePatch { kind = "item", id = next.id, after = Json.Serialize(next),
                            createdStamp = CreatedDocumentStamp(next) });
                    }
                    var updatedIds = period.files.ToDictionary(file => file.previousId, file => file.id);
                    project.artifacts = project.artifacts.Select(id => updatedIds.ContainsKey(id) ? updatedIds[id] : id).ToList();
                    project.members = project.members.Select(id => id == plan.sourceId ? plan.source.id : id).Concat(new[] { plan.source.id }).Distinct().ToList();
                    (project.reportPeriods ?? (project.reportPeriods = new List<ProjectReportPeriod>())).Insert(0, period);
                    project.updated = operation.created;
                    operation.resources.Add(new ResourcePatch { kind = "space", id = project.id, before = previous, after = Json.Serialize(project) });
                    CheckOpCapacity(operation);
                    token.ThrowIfCancellationRequested();
                    RequireCurrentRefresh(plan.refresh, plan.source.id);
                    OperationRows.Add(operation);
                    return ApplyResources(operation, false);
                } catch {
                    OperationRows.Remove(operation);
                    foreach (string file in files) {
                        try { File.Delete(file); }
                        catch (IOException error) { RuntimeLog.Write("project-report-cleanup", error); }
                        catch (UnauthorizedAccessException error) { RuntimeLog.Write("project-report-cleanup", error); }
                    }
                    throw;
                }
            }
        }
    }
}
