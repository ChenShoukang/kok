using System;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Xml;
using System.Xml.Linq;
using System.Threading;
using System.Collections.Generic;

namespace kok {
    // Thin bridge to ooxml.cjs plus minimal Read/Write helpers used by test fixtures.
    internal static class AgentPresentationXml {
        internal static readonly XNamespace A = "http://schemas.openxmlformats.org/drawingml/2006/main";

        internal static XElement Read(ZipArchive zip, string part) {
            var entry = zip.GetEntry(part);
            if (entry == null) throw new InvalidDataException("PPTX 文件结构无效。");
            using (var input = entry.Open())
            using (var reader = XmlReader.Create(input, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = 2 * 1024 * 1024 }))
                return XElement.Load(reader);
        }

        internal static void Write(ZipArchive zip, string part, XElement xml) {
            var old = zip.GetEntry(part);
            if (old != null) old.Delete();
            using (var output = zip.CreateEntry(part, CompressionLevel.Optimal).Open())
            using (var writer = new StreamWriter(output, new UTF8Encoding(false)))
                writer.Write("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" + xml.ToString(SaveOptions.DisableFormatting));
        }

        internal static byte[] Edit(byte[] original, Dictionary<string, object> args) {
            var reply = LocalExecutors.Run("ooxml.cjs", "演示文稿", "edit_presentation",
                new { base64 = Convert.ToBase64String(original), args }, CancellationToken.None, maxResultLength: 48000000);
            return Convert.FromBase64String(ModuleContext.Text(reply, "base64"));
        }
    }
}
