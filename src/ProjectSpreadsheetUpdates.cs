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

    public sealed class ProjectReportRebind {
        public string id, sheet, range;
    }

    public sealed class ProjectReportSkill {
        public string name, sourceRule, series, labelStyle, prefix;
    }

    internal static class ProjectReportActions {
        internal static ActionSpec[] Actions() {
            return new[] {
                ModuleDefinitions.Action("projectSpreadsheetState", Need.NormalLibrary, false, async (context, args) =>
                    await Task.Run(() => context.Library.ReadProjectSpreadsheetState(ModuleContext.Text(args, "projectId")), context.Token),
                    ActionSchemas.For("projectSpreadsheetState")),
                ModuleDefinitions.Action("projectReportSkillSave", Need.NormalLibrary, true, async (context, args) => {
                    using (context.BeginWrite()) {
                        await Task.Run(() => context.Library.SaveProjectReportSkill(ModuleContext.Text(args, "projectId"),
                            ModuleContext.Text(args, "revision"), AgentTaskState.Get<ProjectReportSkill>(args, "skill")), context.Token);
                        context.Notify("libraryChanged", null);
                        return true;
                    }
                }, ActionSchemas.For("projectReportSkillSave")),
                ModuleDefinitions.Action("projectSpreadsheetPreview", Need.NormalLibrary, false, async (context, args) =>
                    await Task.Run(() => context.Library.PreviewProjectSpreadsheet(args, context.Token), context.Token),
                    ActionSchemas.For("projectSpreadsheetPreview")),
                ModuleDefinitions.Action("projectSpreadsheetDeliver", Need.NormalLibrary, true, async (context, args) => {
                    using (context.BeginWrite()) {
                        var operation = await Task.Run(() => context.Library.DeliverProjectSpreadsheet(args, context.Token), context.Token);
                        context.Notify("op.applied", new { id = operation.id, module = operation.module, source = operation.source });
                        context.Notify("libraryChanged", null);
                        return new { operationId = operation.id };
                    }
                }, ActionSchemas.For("projectSpreadsheetDeliver"))
            }.Concat(ProjectSpreadsheetTemplateActions.Actions()).Concat(ExcelDesktopActions.Actions()).ToArray();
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
                    binding.id, binding.sourceItemId, itemName = link.item.name, itemExt = link.item.ext, binding.anchor.sheet, binding.anchor.range, chart = binding.chart?.type
                })).ToArray();
                var periods = ReportPeriods(project).ToArray();
                var refIds = links.Select(l => l.sourceItemId).Concat(periods.Select(p => p.sourceId))
                    .Concat(periods.SelectMany(p => p.files).SelectMany(f => new[] { f.id, f.previousId }))
                    .Where(x => !String.IsNullOrEmpty(x)).Distinct().ToArray();
                var refs = refIds.ToDictionary(refId => refId, ReportReference);
                return AgentResearchKernel.RunLocal<Dictionary<string, object>>("project_spreadsheet_state", new {
                    skill = project.weeklyReportSkill, skillRevision = StudyHash(project.weeklyReportSkill), links, periods, refs
                });
            }
        }

        internal void SaveProjectReportSkill(string id, string revision, ProjectReportSkill skill) {
            var check = AgentResearchKernel.RunLocal<Dictionary<string, object>>("project_report_skill_validate", new { skill });
            if (!AgentTaskState.Get<bool>(check, "ok")) throw new InvalidDataException(ModuleContext.Text(check, "error"));
            lock (gate) {
                var project = ReportProject(id);
                var previous = project.weeklyReportSkill;
                if (revision != StudyHash(previous)) throw SpreadsheetArtifactXml.Changed();
                project.weeklyReportSkill = skill;
                try { Save(false, Array.Empty<string>(), Array.Empty<string>(), workspaceChanges: true); }
                catch { project.weeklyReportSkill = previous; throw; }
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
            if (args.ContainsKey("skillRevision") && ModuleContext.Text(args, "skillRevision") != StudyHash(project.weeklyReportSkill))
                throw SpreadsheetArtifactXml.Changed();
            string sourceId = ModuleContext.Text(args, "sourceId");
            var checkedRebinds = AgentResearchKernel.RunLocal<Dictionary<string, object>>("project_report_rebinds", new {
                label = ModuleContext.Text(args, "label"), rebind = args.ContainsKey("rebind") ? args["rebind"] : null
            });
            if (!AgentTaskState.Get<bool>(checkedRebinds, "ok")) {
                string msg = ModuleContext.Text(checkedRebinds, "error");
                if (ModuleContext.Text(checkedRebinds, "errorType") == "format") throw new FormatException(msg);
                throw new InvalidDataException(msg);
            }
            string label = ModuleContext.Text(checkedRebinds, "label");
            var source = SpreadsheetSource(ModuleContext.Text(args, "nextSourceId"));
            var links = ProjectLinkedArtifacts(project, true).Where(link => link.manifest.dependencies.Any(row => row.sourceItemId == sourceId)).ToArray();
            if (links.Length == 0) throw new InvalidDataException("当前项目没有引用这份表格的 Word 或 PowerPoint 文件。");
            var overrides = AgentTaskState.Get<Dictionary<string, SpreadsheetAnchor>>(checkedRebinds, "overrides") ?? new Dictionary<string, SpreadsheetAnchor>();
            var plan = PlanSpreadsheetRefresh(sourceId, source.id, DocumentHash(source.path), links, token, true, overrides);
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
            return ModuleContext.Text(AgentResearchKernel.RunLocal<Dictionary<string, object>>("project_report_filename", new { baseName, label }), "name");
        }

        Entry StageProjectReportFile(Operation operation, List<string> files, Entry template, string name, byte[] bytes) {
            string stage = Path.Combine(DocumentDirectory, Guid.NewGuid().ToString("N") + ".tmp");
            files.Add(stage);
            File.WriteAllBytes(stage, bytes);
            var next = PlaceManagedFile(stage, name, template.ext.ToLowerInvariant(), operation.id, "document", true);
            files.Add(next.path);
            next.collection = template.collection;
            operation.resources.Add(new ResourcePatch { kind = "item", id = next.id, after = Json.Serialize(next),
                createdStamp = CreatedDocumentStamp(next) });
            return next;
        }

        void DiscardProjectReportFiles(Operation operation, IEnumerable<string> files) {
            OperationRows.Remove(operation);
            foreach (string file in files) {
                try { File.Delete(file); }
                catch (IOException error) { RuntimeLog.Write("project-report-cleanup", error); }
                catch (UnauthorizedAccessException error) { RuntimeLog.Write("project-report-cleanup", error); }
            }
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
                        string baseName;
                        if (!currentNames.TryGetValue(item.id, out baseName)) baseName = item.name;
                        var next = StageProjectReportFile(operation, files, item, ReportFileName(baseName, plan.label), updated);
                        period.files.Add(new ProjectReportFile { id = next.id, previousId = item.id, baseName = baseName });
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
                    DiscardProjectReportFiles(operation, files);
                    throw;
                }
            }
        }
    }
}
