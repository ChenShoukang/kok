using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;

namespace kok {
    public sealed class SpreadsheetChartSeries { public string name; public double[] values; }
    public sealed class SpreadsheetChartData { public string type; public string[] labels; public SpreadsheetChartSeries[] series; }
    public sealed class SpreadsheetAnchor { public string sheet, range; }
    public sealed class SpreadsheetDependency {
        public string id, sourceItemId, sourceHash, lastSyncedAt, text, workbookHash;
        public SpreadsheetAnchor anchor;
        public SpreadsheetChartData chart;
        internal string chartType;
    }
    public sealed class SpreadsheetArtifactManifest {
        public int version = 1;
        public string artifactId, kind, projectFile;
        public List<SpreadsheetDependency> dependencies = new List<SpreadsheetDependency>();
    }

    // Thin bridge to runtime/executors/ooxml/executor.ts (ooxml.cjs).
    internal static class SpreadsheetArtifactXml {
        internal const int Limit = 32 * 1024 * 1024;
        internal const string KeepLinks = "此文件引用了表格数据。请在 Office 中编辑并保留绑定标记，或从源表格刷新。";
        const string ChangedMessage = "关联内容已修改，请重新检查绑定和当前值。";

        internal static bool ContainsTokens(string text) { return text != null && text.IndexOf("{{sheet:", StringComparison.OrdinalIgnoreCase) >= 0; }
        internal static AgentConflictException Changed() { return new AgentConflictException(ChangedMessage); }

        static Dictionary<string, object> Run(string op, object input) {
            return LocalExecutors.Run("ooxml.cjs", "表格关联", op, input, CancellationToken.None, ChangedMessage, 30000, 48000000);
        }

        internal static SpreadsheetArtifactManifest ReadManifest(string file, bool document) {
            if (!File.Exists(file) || new FileInfo(file).Length > Limit) return null;
            var reply = Run("read_manifest", new { file, document });
            return AgentTaskState.Get<SpreadsheetArtifactManifest>(reply, "manifest");
        }

        internal static bool IsLinked(string file, bool document) { return ReadManifest(file, document) != null; }

        internal static byte[] ExportLinked(string file, bool document) {
            if (new FileInfo(file).Length > Limit) throw new InvalidDataException("Office 文件超过 32 MB，请使用系统应用。");
            if (!IsLinked(file, document)) throw Changed();
            return File.ReadAllBytes(file);
        }

        internal static byte[] Compile(byte[] original, bool document, Dictionary<int, SpreadsheetDependency> charts,
            Action<List<SpreadsheetDependency>> resolve, Func<SpreadsheetChartData, byte[]> nativeChart,
            out SpreadsheetArtifactManifest manifest, string templateSourceId = null) {
            string base64 = Convert.ToBase64String(original);
            var extracted = Run("extract_tokens", new { document, templateSourceId, base64 });
            var textDeps = AgentTaskState.Get<List<SpreadsheetDependency>>(extracted, "dependencies") ?? new List<SpreadsheetDependency>();
            var dependencies = textDeps.Concat(charts.Values).ToList();
            manifest = null;
            if (dependencies.Count == 0) return original;
            if (dependencies.Count > 64) throw new FormatException("A document or presentation can contain up to 64 spreadsheet bindings.");
            resolve(dependencies);
            var chartPayloads = charts.Select(pair => new {
                slideIndex = pair.Key, dependency = pair.Value,
                nativeChartBase64 = Convert.ToBase64String(nativeChart(pair.Value.chart))
            }).ToArray();
            var compiled = Run("compile_artifact", new {
                document, templateSourceId, base64,
                pages = extracted.ContainsKey("pages") ? extracted["pages"] : null,
                textDependencies = textDeps, charts = chartPayloads
            });
            manifest = AgentTaskState.Get<SpreadsheetArtifactManifest>(compiled, "manifest");
            return Convert.FromBase64String(ModuleContext.Text(compiled, "base64"));
        }

        internal static byte[] Refresh(byte[] original, bool document, string sourceId, IReadOnlyDictionary<string, SpreadsheetDependency> resolved,
            Func<SpreadsheetChartData, byte[]> nativeChart, bool fork = false) {
            var chartBase64ById = new Dictionary<string, string>();
            if (nativeChart != null) {
                foreach (var pair in resolved) {
                    if (pair.Value?.chart != null) chartBase64ById[pair.Key] = Convert.ToBase64String(nativeChart(pair.Value.chart));
                }
            }
            var reply = Run("refresh_artifact", new {
                document, sourceId, fork, dryRun = nativeChart == null,
                base64 = Convert.ToBase64String(original), resolved, chartBase64ById
            });
            return nativeChart == null ? null : Convert.FromBase64String(ModuleContext.Text(reply, "base64"));
        }
    }
}
