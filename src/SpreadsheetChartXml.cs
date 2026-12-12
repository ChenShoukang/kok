using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Xml.Linq;

namespace kok {
    public sealed class SpreadsheetChartSeries {
        public string name;
        public double[] values;
    }

    public sealed class SpreadsheetChartData {
        public string type;
        public string[] labels;
        public SpreadsheetChartSeries[] series;
    }

    internal static class SpreadsheetChartXml {
        internal static readonly XNamespace Chart = "http://schemas.openxmlformats.org/drawingml/2006/chart";
        static readonly XNamespace P = AgentPresentationXml.P, R = AgentPresentationXml.R, K = AgentPresentationXml.K;
        const string TemplateSlide = "ppt/slides/slide1.xml";

        internal static string Name(string bindingId) { return "kok-linked-chart-" + bindingId; }

        static byte[] ReadBytes(ZipArchive zip, string part) {
            var entry = zip.GetEntry(part);
            if (entry == null || entry.Length > 2 * 1024 * 1024) throw new InvalidDataException("Chart workbook is unavailable.");
            using (var stream = entry.Open())
            using (var buffer = new MemoryStream()) { stream.CopyTo(buffer); return buffer.ToArray(); }
        }

        static void WriteBytes(ZipArchive zip, string part, byte[] bytes) {
            var entry = zip.GetEntry(part);
            if (entry != null) entry.Delete();
            using (var stream = zip.CreateEntry(part, CompressionLevel.Optimal).Open()) stream.Write(bytes, 0, bytes.Length);
        }

        internal static string Add(ZipArchive zip, XElement slide, string slidePart, string bindingId, byte[] nativeChart) {
            string part = "ppt/charts/kok-" + bindingId + ".xml";
            string workbook = "ppt/embeddings/kok-" + bindingId + ".xlsx";
            byte[] worksheet;
            using (var input = new ZipArchive(new MemoryStream(nativeChart), ZipArchiveMode.Read)) {
                var frame = AgentPresentationXml.Read(input, TemplateSlide).Descendants(P + "graphicFrame").Single();
                string originalChart = ChartPart(input, frame, TemplateSlide);
                var xml = AgentPresentationXml.Read(input, originalChart);
                string dataId = (string)xml.Element(Chart + "externalData").Attribute(R + "id");
                worksheet = ReadBytes(input, RelatedPart(input, originalChart, dataId, "package"));
                var tree = slide.Descendants(P + "spTree").Single();
                int nextId = tree.Descendants(P + "cNvPr").Select(node => (int?)node.Attribute("id") ?? 0).DefaultIfEmpty().Max() + 1;
                var identity = frame.Descendants(P + "cNvPr").Single();
                identity.SetAttributeValue("id", nextId);
                identity.SetAttributeValue("name", Name(bindingId));
                string rel = "kokChart" + bindingId;
                frame.Descendants(Chart + "chart").Single().SetAttributeValue(R + "id", rel);
                tree.Add(frame);
                var links = AgentPresentationXml.Relationships(zip, slidePart);
                links.Add(Link(rel, "chart", "/" + part));
                AgentPresentationXml.Write(zip, AgentPresentationXml.RelPath(slidePart), links);

                AgentPresentationXml.Write(zip, part, xml);
                AgentPresentationXml.Write(zip, AgentPresentationXml.RelPath(part), new XElement(K + "Relationships", Link(dataId, "package", "/" + workbook)));
            }
            WriteBytes(zip, workbook, worksheet);
            AgentPresentationXml.Override(zip, part, "application/vnd.openxmlformats-officedocument.drawingml.chart+xml");
            AgentPresentationXml.Override(zip, workbook, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
            return Library.BytesHash(worksheet);
        }

        static XElement Link(string id, string type, string target) {
            return new XElement(K + "Relationship", new XAttribute("Id", id), new XAttribute("Type", R.NamespaceName + "/" + type), new XAttribute("Target", target));
        }

        static string RelatedPart(ZipArchive zip, string part, string id, string type) {
            return AgentPresentationXml.Resolve(part, AgentPresentationXml.Relationships(zip, part).Elements(K + "Relationship")
                .SingleOrDefault(link => (string)link.Attribute("Id") == id && (string)link.Attribute("Type") == R.NamespaceName + "/" + type));
        }

        internal static string ChartPart(ZipArchive zip, XElement frame, string slidePart) {
            var chart = frame.Descendants(Chart + "chart").SingleOrDefault();
            return chart == null ? null : RelatedPart(zip, slidePart, (string)chart.Attribute(R + "id"), "chart");
        }

        internal static SpreadsheetChartData ReadData(XElement xml) {
            var plotArea = xml.Descendants(Chart + "plotArea").SingleOrDefault();
            if (plotArea == null) return null;
            var plots = plotArea.Elements().Where(node => node.Name.Namespace == Chart && node.Name.LocalName.EndsWith("Chart", StringComparison.Ordinal)).ToArray();
            if (plots.Length != 1) return null;
            var plot = plots[0];
            string type = plot.Name.LocalName == "barChart" && (string)plot.Element(Chart + "barDir")?.Attribute("val") == "col" ? "column"
                : plot.Name.LocalName == "lineChart" ? "line" : plot.Name.LocalName == "pieChart" ? "pie" : null;
            if (type == null) return null;
            var series = new List<SpreadsheetChartSeries>();
            string[] labels = null;
            foreach (var row in plot.Elements(Chart + "ser")) {
                var categories = Points(row.Element(Chart + "cat")).Select(node => node.Value).ToArray();
                var values = Points(row.Element(Chart + "val"));
                string name = Points(row.Element(Chart + "tx")).Select(node => node.Value).SingleOrDefault() ?? "";
                if (categories.Length < 1 || categories.Length > 30 || categories.Length != values.Length
                    || series.Count >= 4 || (labels != null && !labels.SequenceEqual(categories))) return null;
                var numbers = new double[values.Length];
                for (int i = 0; i < values.Length; i++) {
                    if (!Double.TryParse(values[i].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out numbers[i])
                        || Double.IsInfinity(numbers[i]) || Double.IsNaN(numbers[i])) return null;
                }
                labels = categories;
                series.Add(new SpreadsheetChartSeries { name = name, values = numbers });
            }
            if (type == "pie" && (series.Count != 1 || series[0].values.Any(value => value < 0) || !series[0].values.Any(value => value > 0))) return null;
            return series.Count == 0 ? null : new SpreadsheetChartData { type = type, labels = labels, series = series.ToArray() };
        }

        static XElement[] Points(XElement data) {
            if (data == null) return new XElement[0];
            return data.Descendants(Chart + "pt").OrderBy(point => (int?)point.Attribute("idx") ?? -1)
                .Select(point => point.Element(Chart + "v")).Where(node => node != null).ToArray();
        }

        internal static string Refresh(ZipArchive zip, string part, string workbookHash, SpreadsheetChartData before,
            SpreadsheetChartData after, byte[] nativeChart) {
            var xml = AgentPresentationXml.Read(zip, part);
            if (Library.Json.Serialize(ReadData(xml)) != Library.Json.Serialize(before)) throw SpreadsheetArtifactXml.Changed();
            var data = xml.Element(Chart + "externalData");
            if (data == null) throw SpreadsheetArtifactXml.Changed();
            string workbook = RelatedPart(zip, part, (string)data.Attribute(R + "id"), "package");
            if (Library.BytesHash(ReadBytes(zip, workbook)) != workbookHash) throw SpreadsheetArtifactXml.Changed();
            if (nativeChart == null) return workbookHash;

            var rows = xml.Descendants(Chart + "ser").ToArray();
            for (int i = 0; i < rows.Length; i++) {
                Points(rows[i].Element(Chart + "tx")).Single().Value = after.series[i].name;
                var categories = Points(rows[i].Element(Chart + "cat"));
                var values = Points(rows[i].Element(Chart + "val"));
                for (int n = 0; n < values.Length; n++) {
                    categories[n].Value = after.labels[n];
                    values[n].Value = after.series[i].values[n].ToString("R", CultureInfo.InvariantCulture);
                }
            }
            byte[] worksheet;
            using (var input = new ZipArchive(new MemoryStream(nativeChart), ZipArchiveMode.Read)) {
                var frame = AgentPresentationXml.Read(input, TemplateSlide).Descendants(P + "graphicFrame").Single();
                string chart = ChartPart(input, frame, TemplateSlide);
                var original = AgentPresentationXml.Read(input, chart);
                string relationship = (string)original.Element(Chart + "externalData").Attribute(R + "id");
                worksheet = ReadBytes(input, RelatedPart(input, chart, relationship, "package"));
            }
            AgentPresentationXml.Write(zip, part, xml);
            WriteBytes(zip, workbook, worksheet);
            return Library.BytesHash(worksheet);
        }
    }
}
