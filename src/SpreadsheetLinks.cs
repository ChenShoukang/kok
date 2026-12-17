using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace kok {
    internal static class SpreadsheetLinkActions {
        internal static object ChartSchema() { return ActionSchemas.ChartSchema(); }

        internal static ActionSpec[] Actions() {
            return new[] {
                ModuleDefinitions.Action("spreadsheetLinks", Need.NormalLibrary, false, async (context, args) =>
                    await Task.Run(() => context.Library.ListSpreadsheetLinks(ModuleContext.Text(args, "id"))), ActionSchemas.For("spreadsheetLinks")),
                ModuleDefinitions.Action("spreadsheetRefreshPreview", Need.NormalLibrary, false, async (context, args) =>
                    await Task.Run(() => context.Library.PreviewSpreadsheetLinks(ModuleContext.Text(args, "id"), context.Token)), ActionSchemas.For("spreadsheetRefreshPreview")),
                ModuleDefinitions.Action("spreadsheetRefreshApply", Need.NormalLibrary, true, async (context, args) => {
                    using (context.BeginWrite()) {
                        var operation = await Task.Run(() => context.Library.RefreshSpreadsheetLinks(ModuleContext.Text(args, "id"),
                            ModuleContext.Text(args, "signature"), context.Token));
                        context.Notify("op.applied", new { id = operation.id, module = operation.module, source = operation.source });
                        context.Notify("libraryChanged", null);
                        return operation;
                    }
                }, ActionSchemas.For("spreadsheetRefreshApply")),
                ModuleDefinitions.Action("spreadsheetCreateChart", Need.NormalLibrary, true, async (context, args) => {
                    using (context.BeginWrite()) {
                        var deck = await Task.Run(() => context.Library.CreateSpreadsheetChart(args, context.Token));
                        context.Notify("libraryChanged", null);
                        return deck;
                    }
                }, ActionSchemas.For("spreadsheetCreateChart"))
            };
        }
    }

    public partial class Library {
        sealed class BindingValue {
            public string text = null;
            public SpreadsheetChartData chart = null;
        }
        sealed class LinkedArtifact {
            public Entry item;
            public SpreadsheetArtifactManifest manifest;
            public string hash;
        }
        sealed class LinkedCreation {
            public byte[] bytes;
            public SpreadsheetArtifactManifest manifest;
        }
        sealed class LinkChange {
            public string artifactId = "", name = "", sheet = "", range = "", before = "", after = "", kind = "";
            public string nextSheet = "", nextRange = "";
            public bool changed = false;
        }
        sealed class LinkedUpdate {
            public Entry item;
            public byte[] before;
            public string hash;
        }
        sealed class LinkRefresh {
            public string signature, sourceHash;
            public List<LinkedUpdate> targets = new List<LinkedUpdate>();
            public List<LinkChange> changes = new List<LinkChange>();
            public Dictionary<string, SpreadsheetDependency> resolved;
        }

        static string BindingSignature(IEnumerable<SpreadsheetDependency> bindings) {
            return StudyHash(bindings.Select(row => new { row.sourceItemId, row.sourceHash, row.anchor, row.text, row.chart }).ToArray());
        }

        void RequireCurrentBindings(IEnumerable<SpreadsheetDependency> bindings) {
            foreach (var group in bindings.GroupBy(row => row.sourceItemId)) {
                if (DocumentHash(SpreadsheetSource(group.Key).path) != group.First().sourceHash)
                    throw new AgentConflictException(SpreadsheetTools.SourceChanged);
            }
        }

        void ResolveSpreadsheetBindings(List<SpreadsheetDependency> bindings, Func<string, bool> allowed, CancellationToken token,
            bool strictAnchors = false) {
            var groups = bindings.GroupBy(binding => binding.sourceItemId).ToArray();
            if (groups.Length > 8) throw new FormatException("Link up to eight source workbooks at a time.");
            foreach (var group in groups) {
                token.ThrowIfCancellationRequested();
                if (!AgentJournal.ValidId(group.Key) || !allowed(group.Key)) throw new FormatException("Spreadsheet binding source is outside the current task scope.");
                var source = SpreadsheetSource(group.Key);
                var rows = group.ToArray();
                var result = SpreadsheetTools.Run("bindings", new {
                    file = source.path, strictAnchors, selections = rows.Select(row => new { row.anchor.sheet, row.anchor.range, chartType = row.chartType })
                }, token);
                string hash = ModuleContext.Text(result, "signature");
                var values = AgentTaskState.Get<BindingValue[]>(result, "values");
                if (values == null || values.Length != rows.Length) throw new InvalidDataException("Spreadsheet binding response is incomplete.");
                string synced = DateTime.UtcNow.ToString("o");
                for (int i = 0; i < rows.Length; i++) {
                    rows[i].sourceHash = hash;
                    rows[i].lastSyncedAt = synced;
                    rows[i].text = values[i].text;
                    rows[i].chart = values[i].chart;
                }
            }
        }

        static byte[] NativeChartBytes(SpreadsheetChartData chart, CancellationToken token) {
            var result = SpreadsheetTools.Run("nativeChart", new { chart }, token);
            return Convert.FromBase64String(ModuleContext.Text(result, "base64"));
        }

        static Dictionary<int, SpreadsheetDependency> SlideCharts(Dictionary<string, object> args) {
            var reply = AgentResearchKernel.RunLocal<Dictionary<string, object>>("spreadsheet_slide_charts", new { slides = args.ContainsKey("slides") ? args["slides"] : null });
            if (!AgentTaskState.Get<bool>(reply, "ok")) throw new FormatException(ModuleContext.Text(reply, "error"));
            var result = new Dictionary<int, SpreadsheetDependency>();
            foreach (var row in AgentTaskState.Get<List<Dictionary<string, object>>>(reply, "charts") ?? new List<Dictionary<string, object>>()) {
                result.Add(AgentTaskState.Get<int>(row, "slideIndex"), new SpreadsheetDependency {
                    id = Guid.NewGuid().ToString("N"), sourceItemId = ModuleContext.Text(row, "sourceItemId"),
                    chartType = ModuleContext.Text(row, "chartType"),
                    anchor = new SpreadsheetAnchor { sheet = ModuleContext.Text(row, "sheet"), range = ModuleContext.Text(row, "range") }
                });
            }
            return result;
        }

        LinkedCreation BuildLinkedCreation(string tool, Dictionary<string, object> args, Func<string, bool> allowed, CancellationToken token) {
            bool document = tool == "create_document";
            var charts = document ? new Dictionary<int, SpreadsheetDependency>() : SlideCharts(args);
            if (!SpreadsheetArtifactXml.ContainsTokens(document ? ModuleContext.Text(args, "text") : Json.Serialize(args["slides"])) && charts.Count == 0) return null;
            if (document && ModuleContext.Text(args, "format") != "docx") throw new FormatException("Live spreadsheet references require DOCX or PPTX.");
            byte[] template = document ? TextDocumentExport.Export(ModuleContext.Text(args, "text"), ModuleContext.Text(args, "name"), "docx")
                : AgentSlides.Build(args);
            SpreadsheetArtifactManifest manifest;
            var bytes = SpreadsheetArtifactXml.Compile(template, document, charts, dependencies => ResolveSpreadsheetBindings(dependencies, allowed, token),
                data => NativeChartBytes(data, token), out manifest);
            if (manifest == null) throw new FormatException("Place spreadsheet references in document or slide text.");
            return new LinkedCreation { bytes = bytes, manifest = manifest };
        }

        internal void PrepareLinkedCreation(AgentTaskState state, AgentCall call) {
            try {
                var output = BuildLinkedCreation(call.tool, call.args, state.InScope, CancellationToken.None);
                if (output == null) return;
                call.bindingSignature = BindingSignature(output.manifest.dependencies);
                var rows = output.manifest.dependencies.Select(row => new { sourceName = SpreadsheetSource(row.sourceItemId).name, row.anchor.sheet, row.anchor.range, row.text, row.chart }).ToArray();
                call.afterText = ModuleContext.Text(AgentResearchKernel.RunLocal<Dictionary<string, object>>("spreadsheet_link_after_text", new { rows }), "text");
                foreach (var stamp in AgentSourceStamps(output.manifest.dependencies.Select(row => row.sourceItemId))) call.sources[stamp.Key] = stamp.Value;
            } catch (InvalidDataException error) {
                throw new FormatException(error.Message, error);
            }
        }

        internal Entry CreateLinkedAgentArtifact(AgentTaskState state, AgentCall call, CancellationToken token) {
            lock (gate) {
                var output = BuildLinkedCreation(call.tool, call.args, state.InScope, token);
                if (output == null || call.bindingSignature != BindingSignature(output.manifest.dependencies))
                    throw new AgentConflictException(SpreadsheetTools.SourceChanged);
                RequireCurrentBindings(output.manifest.dependencies);
                token.ThrowIfCancellationRequested();
                var args = call.args;
                string source = "agent:" + state.id;
                return call.tool == "create_document"
                    ? CreateDocument(ModuleContext.Text(args, "name"), "docx", ModuleContext.Text(args, "collection"),
                        ModuleContext.Text(args, "text"), call.id, source, output.bytes)
                    : CreatePresentation(ModuleContext.Text(args, "title"), "", output.bytes, call.id, source);
            }
        }

        internal byte[] PreviewLinkedPresentation(Dictionary<string, object> args) {
            var output = BuildLinkedCreation("create_presentation", args, id => Find(id) != null, CancellationToken.None);
            return output == null ? AgentSlides.Build(args) : output.bytes;
        }

        internal Entry CreateSpreadsheetChart(Dictionary<string, object> args, CancellationToken token) {
            var chart = new Dictionary<string, object>(args);
            chart.Remove("signature");
            chart.Remove("title");
            string title = ModuleContext.Text(args, "title");
            var deck = new Dictionary<string, object> { { "title", title }, { "slides", new[] {
                new Dictionary<string, object> { { "title", title }, { "sheet_chart", chart } }
            } } };
            lock (gate) {
                var output = BuildLinkedCreation("create_presentation", deck, id => id == ModuleContext.Text(args, "id"), token);
                var dependency = output.manifest.dependencies.Single();
                if (dependency.sourceHash != ModuleContext.Text(args, "signature")) throw new AgentConflictException(SpreadsheetTools.SourceChanged);
                RequireCurrentBindings(output.manifest.dependencies);
                token.ThrowIfCancellationRequested();
                return CreatePresentation(title, "", output.bytes, Guid.NewGuid().ToString("N"), "user");
            }
        }

        IEnumerable<LinkedArtifact> ReadLinkedArtifacts(IEnumerable<Entry> items, bool pin = false) {
            foreach (var item in items.Where(item => item != null && item.ownedDocument && (item.ext == "DOCX" || item.ext == "PPTX"))) {
                SpreadsheetArtifactManifest manifest;
                string hash = null;
                try {
                    if (pin && new FileInfo(item.path).Length <= SpreadsheetArtifactXml.Limit) hash = DocumentHash(item.path);
                    manifest = SpreadsheetArtifactXml.ReadManifest(item.path, item.ext == "DOCX");
                }
                catch (IOException) { continue; }
                catch (InvalidDataException) { continue; }
                if (manifest != null) yield return new LinkedArtifact { item = item, manifest = manifest, hash = hash };
            }
        }

        List<LinkedArtifact> LinkedArtifacts(string sourceId) {
            var archived = new HashSet<string>(Db.workspace.spaces.SelectMany(ArchivedReportArtifacts));
            return ReadLinkedArtifacts(Db.items.Where(item => !archived.Contains(item.id)))
                .Where(link => link.manifest.dependencies.Any(row => row.sourceItemId == sourceId))
                .OrderBy(link => link.item.id, StringComparer.Ordinal).ToList();
        }

        internal object ListSpreadsheetLinks(string id) {
            lock (gate) {
                string hash = DocumentHash(SpreadsheetSource(id).path);
                return LinkedArtifacts(id).Select(link => new {
                    id = link.item.id, name = link.item.name, format = link.item.ext,
                    stale = link.manifest.dependencies.Any(row => row.sourceItemId == id && row.sourceHash != hash)
                }).ToArray();
            }
        }

        LinkRefresh PlanSpreadsheetRefresh(string id, string nextSourceId, string sourceHash, LinkedArtifact[] links,
            CancellationToken token, bool strictAnchors = false, IReadOnlyDictionary<string, SpreadsheetAnchor> overrides = null) {
            var plan = new LinkRefresh { sourceHash = sourceHash };
            if (links.Length == 0) return plan;
            var rows = links.SelectMany(link => link.manifest.dependencies).Where(row => row.sourceItemId == id).ToArray();
            if (overrides != null && overrides.Keys.Except(rows.Select(row => row.id)).Any()) throw SpreadsheetArtifactXml.Changed();
            if (rows.Length > 100 || links.Sum(link => new FileInfo(link.item.path).Length) > 64L * 1024 * 1024)
                throw new InvalidDataException("Linked artifacts exceed the refresh limit.");
            var resolved = rows.GroupBy(row => row.id).Select(group => {
                var row = group.First();
                if (group.Any(copy => copy.anchor.sheet != row.anchor.sheet || copy.anchor.range != row.anchor.range || copy.chart?.type != row.chart?.type))
                    throw SpreadsheetArtifactXml.Changed();
                var anchor = overrides != null && overrides.TryGetValue(row.id, out var replacement) ? replacement : row.anchor;
                return new SpreadsheetDependency { id = row.id, anchor = anchor, sourceItemId = nextSourceId, chartType = row.chart?.type };
            }).ToList();
            ResolveSpreadsheetBindings(resolved, candidate => candidate == nextSourceId, token, strictAnchors);
            if (resolved[0].sourceHash != sourceHash) throw new AgentConflictException(SpreadsheetTools.SourceChanged);
            plan.resolved = resolved.ToDictionary(row => row.id);

            foreach (var link in links) {
                token.ThrowIfCancellationRequested();
                var item = ManagedOwnedFile(link.item.id, "DOCX", "PPTX");
                if (DraftValue(item.editDraft, "kind") == "presentation" || DraftValue(item.editDraft, "recovery") == "True")
                    throw new AgentConflictException("关联文件有未写入的草稿，请处理草稿后再刷新。");
                byte[] before = File.ReadAllBytes(item.path);
                string hash = BytesHash(before);
                if (strictAnchors && link.hash != hash) throw SpreadsheetArtifactXml.Changed();
                SpreadsheetArtifactXml.Refresh(before, item.ext == "DOCX", id, plan.resolved, null);
                plan.targets.Add(new LinkedUpdate { item = item, before = before, hash = hash });
                var diffReply = AgentResearchKernel.RunLocal<Dictionary<string, object>>("spreadsheet_link_changes", new {
                    artifactId = item.id, artifactName = item.name,
                    oldDependencies = link.manifest.dependencies.Where(row => row.sourceItemId == id).ToArray(),
                    resolvedById = plan.resolved
                });
                plan.changes.AddRange(AgentTaskState.Get<List<LinkChange>>(diffReply, "changes") ?? new List<LinkChange>());
            }
            plan.signature = StudyHash(new { id, nextSourceId, sourceHash, targets = plan.targets.Select(target => new { target.item.id, target.hash }),
                values = BindingSignature(resolved) });
            return plan;
        }

        LinkRefresh PlanSpreadsheetRefresh(string id, CancellationToken token) {
            string sourceHash = DocumentHash(SpreadsheetSource(id).path);
            var links = LinkedArtifacts(id).Where(link => link.manifest.dependencies.Any(row => row.sourceItemId == id && row.sourceHash != sourceHash)).ToArray();
            return PlanSpreadsheetRefresh(id, id, sourceHash, links, token);
        }

        void RequireCurrentRefresh(LinkRefresh plan, string sourceId) {
            if (DocumentHash(SpreadsheetSource(sourceId).path) != plan.sourceHash) throw new AgentConflictException(SpreadsheetTools.SourceChanged);
            if (plan.targets.Any(target => !File.Exists(target.item.path) || DocumentHash(target.item.path) != target.hash))
                throw SpreadsheetArtifactXml.Changed();
        }

        internal object PreviewSpreadsheetLinks(string id, CancellationToken token) {
            lock (gate) {
                var plan = PlanSpreadsheetRefresh(id, token);
                return new { plan.signature, plan.changes, artifacts = plan.targets.Count };
            }
        }

        internal Operation RefreshSpreadsheetLinks(string id, string signature, CancellationToken token) {
            lock (gate) {
                var plan = PlanSpreadsheetRefresh(id, token);
                if (plan.signature == null || signature != plan.signature) throw SpreadsheetArtifactXml.Changed();
                var updates = plan.targets.Select(target => Tuple.Create(target.item, SpreadsheetArtifactXml.Refresh(target.before,
                    target.item.ext == "DOCX", id, plan.resolved, chart => NativeChartBytes(chart, token)), target.hash)).ToArray();
                token.ThrowIfCancellationRequested();
                RequireCurrentRefresh(plan, id);

                var op = new Operation { id = Guid.NewGuid().ToString("N"), module = "spreadsheet", source = "user",
                    title = "刷新表格关联", state = "applied", created = DateTime.UtcNow.ToString("o"), fileVersions = new Dictionary<string, string>() };
                foreach (var target in plan.targets) op.patches.Add(new AgentChange { id = target.item.id,
                    before = new Dictionary<string, object> { { "editDraft", target.item.editDraft } },
                    after = new Dictionary<string, object> { { "editDraft", new Dictionary<string, object>() } } });
                CheckOpCapacity(op);
                try {
                    for (int i = 0; i < updates.Length; i++) {
                        var target = plan.targets[i];
                        string version = Guid.NewGuid().ToString("N");
                        SaveFileVersion(version, new FileVersion { itemId = target.item.id, before = Convert.ToBase64String(target.before),
                            afterHash = BytesHash(updates[i].Item2) });
                        op.fileVersions.Add(target.item.id, version);
                    }
                    token.ThrowIfCancellationRequested();
                    if (DocumentHash(SpreadsheetSource(id).path) != plan.sourceHash) throw new AgentConflictException(SpreadsheetTools.SourceChanged);
                    using (var restore = new FileRestoreSet(updates)) {
                        foreach (var target in plan.targets) target.item.editDraft = new Dictionary<string, object>();
                        OperationRows.Add(op);
                        Save(false, op.patches.Select(patch => patch.id), new[] { op.id });
                        restore.Commit();
                    }
                    return op;
                } catch {
                    OperationRows.Remove(op);
                    foreach (var patch in op.patches) OpAssign(Find(patch.id), "editDraft", patch.before["editDraft"]);
                    // Version snapshots stay available if Windows prevented a rollback.
                    if (plan.targets.All(target => File.Exists(target.item.path) && DocumentHash(target.item.path) == target.hash)) {
                        foreach (string version in op.fileVersions.Values) File.Delete(VersionPath(version));
                    }
                    throw;
                }
            }
        }
    }
}
