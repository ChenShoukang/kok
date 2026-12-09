using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace kok {
    public sealed class SpreadsheetAnchor {
        public string sheet, range;
    }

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

    internal static class SpreadsheetArtifactXml {
        const string ManifestName = "customXml/kok-artifact.xml";
        const string DocumentPart = "word/document.xml";
        const string PresentationPart = "ppt/presentation.xml";
        const string TextExtension = "{468f21db-86fb-4fc6-b6bd-34d7d4b6ac93}";
        internal const int Limit = 32 * 1024 * 1024;
        internal const string KeepLinks = "此文件引用了表格数据。请在 Office 中编辑并保留绑定标记，或从源表格刷新。";
        static readonly XNamespace A = AgentPresentationXml.A, P = AgentPresentationXml.P, K = AgentPresentationXml.K;
        static readonly XNamespace W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        static readonly XNamespace M = "urn:kok:artifact-manifest:v1";
        static readonly Regex Token = new Regex(@"\{\{sheet:([a-f0-9]{32})!([^{}\r\n]{1,31})!([A-Z]{1,3}[1-9]\d{0,6})\}\}",
            RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);
        static readonly Regex TemplateToken = new Regex(@"\{\{sheet:([^{}\r\n]{1,31})!([A-Z]{1,3}[1-9]\d{0,6})\}\}",
            RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);
        internal static bool ContainsTokens(string text) { return text != null && text.IndexOf("{{sheet:", StringComparison.OrdinalIgnoreCase) >= 0; }
        internal static AgentConflictException Changed() { return new AgentConflictException("关联内容已修改，请重新检查绑定和当前值。"); }

        static string MainPart(bool document) { return document ? DocumentPart : PresentationPart; }

        internal static void CheckPackage(ZipArchive zip) {
            if (zip.Entries.Count > 6000 || zip.Entries.Sum(entry => entry.Length) > 128L * 1024 * 1024)
                throw new InvalidDataException("Office package exceeds the local binding limit.");
        }

        static Tuple<string, XElement> ManifestPart(ZipArchive zip, bool document) {
            if (zip.GetEntry(ManifestName) != null) {
                var manifest = AgentPresentationXml.Read(zip, ManifestName);
                if (manifest.Name == M + "artifactManifest") return Tuple.Create(ManifestName, manifest);
            }
            string main = MainPart(document);
            // Office can rename custom XML parts on save. Find the manifest by its namespace.
            var links = AgentPresentationXml.Relationships(zip, main).Elements(K + "Relationship")
                .Where(link => (string)link.Attribute("Type") == AgentPresentationXml.R.NamespaceName + "/customXml"
                    && (string)link.Attribute("TargetMode") != "External").Take(32);
            foreach (var link in links) {
                try {
                    string part = AgentPresentationXml.Resolve(main, link);
                    var entry = zip.GetEntry(part);
                    if (!part.StartsWith("customXml/", StringComparison.Ordinal) || entry == null || entry.Length > 2 * 1024 * 1024) continue;
                    var xml = AgentPresentationXml.Read(zip, part);
                    if (xml.Name == M + "artifactManifest") return Tuple.Create(part, xml);
                } catch (InvalidDataException) { }
                catch (XmlException) { }
            }
            return null;
        }

        internal static SpreadsheetArtifactManifest ReadManifest(ZipArchive zip, bool document) {
            var part = ManifestPart(zip, document);
            if (part == null) return null;
            SpreadsheetArtifactManifest manifest;
            try { manifest = Library.Json.Deserialize<SpreadsheetArtifactManifest>(part.Item2.Value); }
            catch (ArgumentException error) { throw new InvalidDataException("Invalid spreadsheet binding manifest.", error); }
            catch (InvalidOperationException error) { throw new InvalidDataException("Invalid spreadsheet binding manifest.", error); }
            if (manifest == null || manifest.version != 1 || manifest.kind != (document ? "document" : "presentation")
                || !AgentJournal.ValidId(manifest.artifactId) || manifest.dependencies == null || manifest.dependencies.Count < 1
                || manifest.dependencies.Count > 64 || manifest.dependencies.Any(d => d == null || !AgentJournal.ValidId(d.id)
                    || !AgentJournal.ValidId(d.sourceItemId) || d.anchor == null || String.IsNullOrWhiteSpace(d.anchor.sheet)
                    || String.IsNullOrWhiteSpace(d.anchor.range) || (d.chart == null && d.text == null))
                || manifest.dependencies.Select(d => d.id).Distinct().Count() != manifest.dependencies.Count) {
                throw new InvalidDataException("Invalid spreadsheet binding manifest.");
            }
            manifest.projectFile = part.Item1;
            return manifest;
        }

        internal static SpreadsheetArtifactManifest ReadManifest(string file, bool document) {
            using (var stream = File.OpenRead(file)) {
                if (stream.Length > Limit) return null;
                using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
                    try { return ReadManifest(zip, document); }
                    catch (XmlException error) { throw new InvalidDataException("Invalid spreadsheet binding manifest.", error); }
                }
            }
        }

        internal static bool IsLinked(ZipArchive zip, bool document) { return ManifestPart(zip, document) != null; }

        internal static bool IsLinked(string file, bool document) {
            using (var stream = File.OpenRead(file))
            using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) return IsLinked(zip, document);
        }

        internal static byte[] ExportLinked(string file, bool document) {
            using (var stream = File.OpenRead(file)) {
                if (stream.Length > Limit) throw new InvalidDataException("Office 文件超过 32 MB，请使用系统应用。");
                using (var zip = new ZipArchive(stream, ZipArchiveMode.Read, true)) {
                    if (!IsLinked(zip, document)) throw Changed();
                }
                stream.Position = 0;
                using (var output = new MemoryStream((int)stream.Length)) {
                    stream.CopyTo(output);
                    return output.ToArray();
                }
            }
        }

        static void WriteManifest(ZipArchive zip, SpreadsheetArtifactManifest manifest) {
            string part = manifest.projectFile;
            bool exists = zip.GetEntry(part) != null;
            AgentPresentationXml.Write(zip, part, new XElement(M + "artifactManifest", Library.Json.Serialize(manifest)));
            if (exists) return;
            string main = MainPart(manifest.kind == "document");
            var links = AgentPresentationXml.Relationships(zip, main);
            string id = "kokSpreadsheetManifest";
            while (links.Elements().Any(link => (string)link.Attribute("Id") == id)) id += "x";
            links.Add(new XElement(K + "Relationship", new XAttribute("Id", id),
                new XAttribute("Type", AgentPresentationXml.R.NamespaceName + "/customXml"), new XAttribute("Target", "/" + part)));
            AgentPresentationXml.Write(zip, AgentPresentationXml.RelPath(main), links);
            AgentPresentationXml.Override(zip, part, "application/xml");
        }

        internal static string[] TextParts(ZipArchive zip, bool document) {
            return document ? new[] { DocumentPart } : zip.Entries.Select(entry => entry.FullName)
                .Where(part => Regex.IsMatch(part, @"^ppt/(slides/slide|notesSlides/notesSlide)[^/]+\.xml$"))
                .OrderBy(part => part, StringComparer.Ordinal).ToArray();
        }

        sealed class TextSlot {
            public XElement run;
            public string[] segments;
            public SpreadsheetDependency[] bindings;
        }

        const string TemplateMarkerHelp = "请在同一段文字中完整粘贴标记，例如 {{sheet:Sheet1!B4}}。";

        static void JoinTemplateMarkers(XElement xml, XNamespace ns) {
            foreach (var parent in xml.Descendants(ns + "r").Select(run => run.Parent).Distinct().ToArray()) {
                var group = new List<XElement>();
                foreach (var run in parent.Elements().ToArray()) {
                    var value = run.Name == ns + "r" ? run.Element(ns + "t") : null;
                    if (value != null && run.Elements().All(child => child == value || child.Name == ns + "rPr")) group.Add(run);
                    else if (run.Name == ns + "pPr" || run.Name == W + "proofErr") continue;
                    else {
                        JoinTemplateMarkers(group, ns);
                        group.Clear();
                    }
                }
                JoinTemplateMarkers(group, ns);
            }
        }

        static void JoinTemplateMarkers(List<XElement> runs, XNamespace ns) {
            if (runs.Count < 2) return;
            string text = String.Concat(runs.Select(run => run.Element(ns + "t").Value));
            if (!ContainsTokens(text)) return;
            if (ContainsTokens(TemplateToken.Replace(text, ""))) throw new FormatException(TemplateMarkerHelp);
            var matches = TemplateToken.Matches(text);
            int offset = 0, next = 0;
            foreach (var run in runs) {
                int end = offset + run.Element(ns + "t").Value.Length;
                int cursor = offset;
                var pieces = new List<XElement>();
                while (next < matches.Count && matches[next].Index < end) {
                    var marker = matches[next];
                    if (cursor < marker.Index) pieces.Add(TextRun(run, ns, text.Substring(cursor, marker.Index - cursor)));
                    if (marker.Index >= offset) pieces.Add(TextRun(run, ns, marker.Value));
                    cursor = marker.Index + marker.Length;
                    if (cursor > end) break;
                    next++;
                }
                if (cursor != offset) {
                    if (cursor < end) pieces.Add(TextRun(run, ns, text.Substring(cursor, end - cursor)));
                    run.ReplaceWith(pieces);
                }
                offset = end;
            }
        }

        static List<TextSlot> FindTokens(XElement xml, bool document, string templateSourceId) {
            var ns = document ? W : A;
            var pattern = templateSourceId == null ? Token : TemplateToken;
            if (templateSourceId != null) JoinTemplateMarkers(xml, ns);
            var result = new List<TextSlot>();
            foreach (var node in xml.Descendants(ns + "t").Where(node => ContainsTokens(node.Value))) {
                var text = node.Value;
                var matches = pattern.Matches(text).Cast<Match>().ToArray();
                if (matches.Length == 0 || ContainsTokens(pattern.Replace(text, "")) || node.Parent.Name != ns + "r"
                    || node.Parent.Elements().Any(element => element.Name != ns + "rPr" && element != node)) {
                    if (templateSourceId != null) throw new FormatException(TemplateMarkerHelp);
                    throw new FormatException("Use an intact spreadsheet reference such as {{sheet:itemId!Sheet1!B4}}.");
                }
                var segments = new string[matches.Length + 1];
                var bindings = new SpreadsheetDependency[matches.Length];
                int offset = 0;
                for (int i = 0; i < matches.Length; i++) {
                    var match = matches[i];
                    segments[i] = text.Substring(offset, match.Index - offset);
                    offset = match.Index + match.Length;
                    int sheet = templateSourceId == null ? 2 : 1;
                    bindings[i] = new SpreadsheetDependency {
                        id = Guid.NewGuid().ToString("N"), sourceItemId = templateSourceId ?? match.Groups[1].Value.ToLowerInvariant(),
                        anchor = new SpreadsheetAnchor { sheet = match.Groups[sheet].Value, range = match.Groups[sheet + 1].Value.ToUpperInvariant() }
                    };
                }
                segments[matches.Length] = text.Substring(offset);
                result.Add(new TextSlot { run = node.Parent, segments = segments, bindings = bindings });
            }
            return result;
        }

        static XElement TextRun(XElement template, XNamespace ns, string text) {
            var run = new XElement(template);
            var value = run.Element(ns + "t");
            value.Value = text;
            value.SetAttributeValue(XNamespace.Xml + "space", "preserve");
            return run;
        }

        static XElement LinkedRun(XElement template, bool document, SpreadsheetDependency binding) {
            var run = TextRun(template, document ? W : A, binding.text);
            if (document) {
                return new XElement(W + "sdt",
                    new XElement(W + "sdtPr", new XElement(W + "tag", new XAttribute(W + "val", binding.id)), new XElement(W + "text")),
                    new XElement(W + "sdtContent", run));
            }
            var props = run.Element(A + "rPr");
            if (props == null) { props = new XElement(A + "rPr"); run.AddFirst(props); }
            var extensions = props.Element(A + "extLst");
            if (extensions == null) { extensions = new XElement(A + "extLst"); props.Add(extensions); }
            extensions.Add(new XElement(A + "ext", new XAttribute("uri", TextExtension), new XElement(M + "cell", new XAttribute("id", binding.id))));
            return run;
        }

        internal static byte[] Compile(byte[] original, bool document, Dictionary<int, SpreadsheetDependency> charts,
            Action<List<SpreadsheetDependency>> resolve, Func<SpreadsheetChartData, byte[]> nativeChart,
            out SpreadsheetArtifactManifest manifest, string templateSourceId = null) {
            using (var buffer = new MemoryStream()) {
                buffer.Write(original, 0, original.Length);
                using (var zip = new ZipArchive(buffer, ZipArchiveMode.Update, true)) {
                    CheckPackage(zip);
                    if (templateSourceId != null && (zip.GetEntry(ManifestName) != null || ManifestPart(zip, document) != null))
                        throw new FormatException("此模板已有表格绑定，请从项目的交付流程更新。");
                    var pages = TextParts(zip, document).ToDictionary(part => part, part => AgentPresentationXml.Read(zip, part));
                    var slots = pages.ToDictionary(pair => pair.Key, pair => FindTokens(pair.Value, document, templateSourceId));
                    var dependencies = slots.Values.SelectMany(list => list).SelectMany(slot => slot.bindings).Concat(charts.Values).ToList();
                    manifest = null;
                    if (dependencies.Count == 0) return original;
                    if (dependencies.Count > 64) throw new FormatException("A document or presentation can contain up to 64 spreadsheet bindings.");
                    resolve(dependencies);
                    var dirty = new HashSet<string>();
                    foreach (var pair in slots.Where(pair => pair.Value.Count > 0)) {
                        foreach (var slot in pair.Value) {
                            var replacement = new List<XElement>();
                            for (int i = 0; i < slot.segments.Length; i++) {
                                if (slot.segments[i].Length > 0) replacement.Add(TextRun(slot.run, document ? W : A, slot.segments[i]));
                                if (i < slot.bindings.Length) replacement.Add(LinkedRun(slot.run, document, slot.bindings[i]));
                            }
                            slot.run.ReplaceWith(replacement);
                        }
                        dirty.Add(pair.Key);
                    }
                    foreach (var chart in charts) {
                        string part = "ppt/slides/slide" + chart.Key + ".xml";
                        chart.Value.workbookHash = SpreadsheetChartXml.Add(zip, pages[part], part, chart.Value.id, nativeChart(chart.Value.chart));
                        dirty.Add(part);
                    }
                    foreach (string part in dirty) AgentPresentationXml.Write(zip, part, pages[part]);
                    manifest = new SpreadsheetArtifactManifest {
                        artifactId = Guid.NewGuid().ToString("N"), projectFile = ManifestName,
                        kind = document ? "document" : "presentation", dependencies = dependencies
                    };
                    WriteManifest(zip, manifest);
                }
                return buffer.ToArray();
            }
        }

        static XElement[] BoundValues(IEnumerable<XElement> pages, bool document, string id) {
            if (document) return pages.SelectMany(page => page.Descendants(W + "sdt"))
                .Where(node => (string)node.Element(W + "sdtPr")?.Element(W + "tag")?.Attribute(W + "val") == id)
                .SelectMany(node => node.Element(W + "sdtContent")?.Descendants(W + "t") ?? Enumerable.Empty<XElement>()).ToArray();
            return pages.SelectMany(page => page.Descendants(A + "r"))
                .Where(node => node.Element(A + "rPr")?.Descendants(M + "cell").Any(cell => (string)cell.Attribute("id") == id) == true)
                .Select(node => node.Element(A + "t")).Where(node => node != null).ToArray();
        }

        internal static byte[] Refresh(byte[] original, bool document, string sourceId, IReadOnlyDictionary<string, SpreadsheetDependency> resolved,
            Func<SpreadsheetChartData, byte[]> nativeChart, bool fork = false) {
            using (var buffer = new MemoryStream()) {
                buffer.Write(original, 0, original.Length);
                using (var zip = new ZipArchive(buffer, ZipArchiveMode.Update, true)) {
                    CheckPackage(zip);
                    var manifest = ReadManifest(zip, document);
                    if (manifest == null) throw Changed();
                    var pages = TextParts(zip, document).ToDictionary(part => part, part => AgentPresentationXml.Read(zip, part));
                    var dirty = new HashSet<XElement>();
                    foreach (var dependency in manifest.dependencies.Where(row => row.sourceItemId == sourceId)) {
                        SpreadsheetDependency current;
                        if (!resolved.TryGetValue(dependency.id, out current)) throw Changed();
                        if (dependency.chart == null) {
                            var targets = BoundValues(pages.Values, document, dependency.id);
                            if (targets.Length != 1 || targets[0].Value != dependency.text) throw Changed();
                            if (targets[0].Value != current.text) {
                                targets[0].Value = current.text;
                                dirty.Add(targets[0].Ancestors().Last());
                            }
                            dependency.text = current.text;
                        } else {
                            var frames = pages.SelectMany(pair => pair.Value.Descendants(P + "graphicFrame")
                                .Where(frame => frame.Descendants(P + "cNvPr").Any(node => (string)node.Attribute("name") == SpreadsheetChartXml.Name(dependency.id)))
                                .Select(frame => SpreadsheetChartXml.ChartPart(zip, frame, pair.Key))).ToArray();
                            if (frames.Length != 1 || frames[0] == null) throw Changed();
                            bool changed = Library.Json.Serialize(dependency.chart) != Library.Json.Serialize(current.chart);
                            dependency.workbookHash = SpreadsheetChartXml.Refresh(zip, frames[0], dependency.workbookHash,
                                dependency.chart, current.chart, changed && nativeChart != null ? nativeChart(current.chart) : null);
                            dependency.chart = current.chart;
                        }
                        dependency.sourceItemId = current.sourceItemId;
                        dependency.sourceHash = current.sourceHash;
                        dependency.anchor = current.anchor;
                        dependency.lastSyncedAt = current.lastSyncedAt;
                    }
                    if (nativeChart == null) return null;
                    if (fork) manifest.artifactId = Guid.NewGuid().ToString("N");
                    foreach (var page in pages.Where(page => dirty.Contains(page.Value))) AgentPresentationXml.Write(zip, page.Key, page.Value);
                    WriteManifest(zip, manifest);
                }
                return buffer.ToArray();
            }
        }
    }
}
