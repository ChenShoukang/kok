using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace kok {
    public static class SpreadsheetTools {
        internal const string SourceChanged = "源表格已变化，请重新读取后确认。";
        internal static readonly string[] Names = { "read_spreadsheet", "create_spreadsheet", "edit_spreadsheet", "recalculate_sheet" };
        internal static bool IsWrite(string tool) { return tool == "create_spreadsheet" || tool == "edit_spreadsheet" || tool == "recalculate_sheet"; }
        internal static bool IsFormat(string ext) { return ext == "XLSX" || ext == "CSV"; }
        internal static bool IsIntent(string text) {
            return Regex.IsMatch(text ?? "", @"工作簿|工作表|电子表格|单元格|表格|(?<![A-Za-z])(?:XLSX|CSV|Excel|spreadsheet|workbook|worksheet)(?![A-Za-z])", RegexOptions.IgnoreCase);
        }

        internal static bool Available(string appDirectory) {
            return File.Exists(Path.Combine(appDirectory, "runtime", "research", "spreadsheet.cjs"));
        }

        internal static Dictionary<string, object> Run(string operation, object input, CancellationToken token) {
            return LocalExecutors.Run("spreadsheet.cjs", "表格", operation, input, token, SourceChanged);
        }

        public static string Calculate(string expression) {
            return ModuleContext.Text(Run("calculate", new { expression }, CancellationToken.None), "text");
        }

        static AgentToolSpec Tool(string name, string title, string signature, string description,
            Dictionary<string, object> properties, params string[] required) {
            var schema = CapabilitySchema.Obj(properties, required);
            return new AgentToolSpec {
                Name = name, Title = title, Signature = signature, Description = description,
                Requires = Need.NormalLibrary, Write = IsWrite(name), Properties = properties, Required = required,
                Validate = (action, exists) => {
                    try { CapabilitySchema.Check(schema, action.args); }
                    catch (InvalidDataException error) { throw new FormatException(error.Message, error); }
                    if (action.args.ContainsKey("id") && !exists(ModuleContext.Text(action.args, "id"))) throw new FormatException("Spreadsheet ID is outside the task scope.");
                }
            };
        }

        internal static AgentToolSpec[] Tools() {
            var signature = AgentRules.Str("Current SHA-256 signature returned by read_spreadsheet", 71);
            var sheet = AgentRules.Str("Worksheet name reported by read_spreadsheet", 31);
            var value = new Dictionary<string, object> { { "anyOf", new[] {
                new { type = "number" }, new { type = "boolean" }, new { type = "string" }, new { type = "null" }
            } }, { "nullable", true }, { "description", "Literal cell value. Use null to clear the cell." } };
            var edits = AgentRules.Arr("Cell changes. Each row has an A1 cell address and either value or formula.", 100,
                CapabilitySchema.Obj(AgentRules.Props("cell", AgentRules.Str("A1 address", 10), "value", value,
                    "formula", AgentRules.Str("Local Excel formula beginning with =", 8192)), new[] { "cell" }));
            var read = Tool("read_spreadsheet", "读取表格", "read_spreadsheet{id,sheet?,range?}",
                "Read an XLSX/CSV worksheet selection of up to 400 cells, including formulas, cached values and exact addresses. Returns the worksheet names and current source signature. Range defaults to A1:H12.",
                AgentRules.Props("id", AgentRules.Id, "sheet", sheet, "range", AgentRules.Str("A1 range, for example A1:D12", 22)), "id");
            read.Read = (library, state, call, token) => Task.Run(() => library.ReadSpreadsheet(call.args, token), token);
            var create = Tool("create_spreadsheet", "新建表格", "create_spreadsheet{name,format,sheet?,edits}",
                "Propose creation of an editable spreadsheet in the library. XLSX accepts formulas. CSV has one sheet named Sheet1 and accepts literal values. Enter the initial cells as edits. Requires individual approval.",
                AgentRules.Props("name", AgentRules.Str("Spreadsheet file name", 100), "format", AgentRules.Str("Workbook format", 4, new[] { "xlsx", "csv" }),
                    "sheet", sheet, "edits", edits), "name", "format", "edits");
            var edit = Tool("edit_spreadsheet", "修改表格单元格", "edit_spreadsheet{id,signature,sheet,edits}",
                "Propose exact cell changes using a current signature and worksheet from read_spreadsheet. Recalculates XLSX formulas. Imported sources produce a managed copy. Requires individual approval.",
                AgentRules.Props("id", AgentRules.Id, "signature", signature, "sheet", sheet, "edits", edits), "id", "signature", "sheet", "edits");
            var recalculate = Tool("recalculate_sheet", "重算工作簿", "recalculate_sheet{id,signature}",
                "Propose refreshing cached formula results for the XLSX workbook, including cross-sheet dependencies. Read it first for the current signature. Requires individual approval.",
                AgentRules.Props("id", AgentRules.Id, "signature", signature), "id", "signature");
            foreach (var tool in new[] { create, edit, recalculate }) {
                tool.ExecuteWithContext = (context, state, call, token) => Task.Run(() => context.Library.ApplySpreadsheet(state, call, token), token);
            }
            var calculate = Tool("calculate", "计算数值", "calculate{expression}",
                "Calculate local decimal arithmetic using numbers, + - * / and parentheses. Read-only and automatic. Use this for totals, differences and percentages instead of mental arithmetic.",
                AgentRules.Props("expression", AgentRules.Str("Bounded numeric expression", 256)), "expression");
            calculate.Read = (library, state, call, token) => Task.Run(() => Run("calculate", call.args, token), token);
            return new[] { read, create, edit, recalculate, calculate };
        }
    }

    public partial class Library {
        const int SpreadsheetLimit = 12 * 1024 * 1024;

        Entry SpreadsheetSource(string id) {
            var item = Find(id);
            if (item == null || !SpreadsheetTools.IsFormat(item.ext) || !File.Exists(item.path)) {
                throw new FormatException("Choose an available XLSX or CSV library item.");
            }
            if (new FileInfo(item.path).Length > SpreadsheetLimit) throw new FormatException("Spreadsheet exceeds 12 MiB.");
            return item;
        }

        internal Dictionary<string, object> ReadSpreadsheet(Dictionary<string, object> args, CancellationToken token) {
            string id = ModuleContext.Text(args, "id"), file, name;
            lock (gate) {
                var item = SpreadsheetSource(id);
                file = item.path;
                name = item.name;
            }
            var input = new Dictionary<string, object>(args) { { "file", file } };
            if (!input.ContainsKey("range")) input["range"] = "A1:H12";
            var result = SpreadsheetTools.Run("read", input, token);
            var rows = AgentTaskState.Get<List<Dictionary<string, object>>>(result, "rows");
            var cells = rows.SelectMany(row => AgentTaskState.Get<List<Dictionary<string, object>>>(row, "cells"))
                .Where(cell => cell["value"] != null || cell["formula"] != null || cell["error"] != null).Select(cell => new {
                    cell = ModuleContext.Text(cell, "address"),
                    value = cell["value"], formula = cell["formula"], error = cell["error"]
                });
            string sheet = ModuleContext.Text(result, "sheet");
            string text = Json.Serialize(new {
                id, name, sheet, range = input["range"], signature = result["signature"], sheets = result["sheets"], cells
            });
            return new Dictionary<string, object> {
                { "id", id }, { "name", name }, { "sheet", sheet }, { "signature", result["signature"] }, { "text", text },
                { "references", new[] { new ChatReference { id = id, fileId = id, label = name + " · " + sheet + "!" + input["range"] } } }
            };
        }

        static string SpreadsheetName(string value, string format) {
            string name = (value ?? "").Trim();
            if (name.EndsWith("." + format, StringComparison.OrdinalIgnoreCase)) name = name.Substring(0, name.Length - format.Length - 1);
            if (name.Length < 1 || name.Length > 100 || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0
                || name.EndsWith(".") || name.EndsWith(" ") || Regex.IsMatch(name, @"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", RegexOptions.IgnoreCase)) {
                throw new FormatException("Enter a valid spreadsheet name of up to 100 characters.");
            }
            return name;
        }

        static string SpreadsheetAction(string tool) {
            return tool == "create_spreadsheet" ? "create" : tool == "edit_spreadsheet" ? "edit" : "recalculate";
        }

        internal void PrepareSpreadsheet(AgentCall call) {
            var input = new Dictionary<string, object>(call.args);
            string action = SpreadsheetAction(call.tool);
            if (action == "create") SpreadsheetName(ModuleContext.Text(input, "name"), ModuleContext.Text(input, "format"));
            else {
                var source = SpreadsheetSource(ModuleContext.Text(input, "id"));
                input["file"] = source.path;
                call.documentSignature = ModuleContext.Text(input, "signature");
            }
            Dictionary<string, object> preview;
            try { preview = SpreadsheetTools.Run(action, input, CancellationToken.None); }
            catch (Exception error) when (error is InvalidDataException || error is AgentConflictException) {
                throw new FormatException(error.Message, error);
            }
            string sheet = ModuleContext.Text(preview, "sheet");
            call.beforeText = SpreadsheetDiff(preview, "before", sheet);
            call.afterText = SpreadsheetDiff(preview, "after", sheet);
        }

        static string SpreadsheetDiff(Dictionary<string, object> preview, string key, string sheet) {
            return String.Join("\n", AgentTaskState.Get<List<Dictionary<string, object>>>(preview, key).Select(cell => {
                string formula = ModuleContext.Text(cell, "formula");
                string value = formula.Length > 0 ? formula : Json.Serialize(cell["value"]);
                if (value.Length > 512) value = value.Substring(0, 512) + "…";
                return sheet + "!" + ModuleContext.Text(cell, "address") + " = " + value;
            }));
        }

        internal AgentToolReceipt ApplySpreadsheet(AgentTaskState state, AgentCall call, CancellationToken token) {
            RequireAiMode();
            string action = SpreadsheetAction(call.tool);
            string id = ModuleContext.Text(call.args, "id"), file = null, format, name, stage;
            var input = new Dictionary<string, object>(call.args);
            lock (gate) {
                var previous = FindOperation(call.id);
                if (previous != null) {
                    if (previous.module != "spreadsheet" || previous.state != "applied") throw new AgentConflictException("表格操作已变化，请重新确认。");
                    return SpreadsheetOperationReceipt(previous);
                }
                if (action == "create") {
                    format = ModuleContext.Text(input, "format");
                    name = SpreadsheetName(ModuleContext.Text(input, "name"), format);
                } else {
                    if (!state.InScope(id)) throw new FormatException("Spreadsheet ID is outside the task scope.");
                    var source = SpreadsheetSource(id);
                    file = source.path;
                    format = source.ext.ToLowerInvariant();
                    name = source.name.Length > 92 ? source.name.Substring(0, 92) : source.name;
                    input["file"] = file;
                    input["signature"] = call.documentSignature;
                }
                CheckDocumentDirectory();
                stage = Path.Combine(DocumentDirectory, ".kok-sheet-" + Guid.NewGuid().ToString("N") + "." + format);
            }
            input["output"] = stage;
            try {
                var result = SpreadsheetTools.Run(action, input, token);
                token.ThrowIfCancellationRequested();
                lock (gate) {
                    RequireAiMode();
                    CheckDocumentDirectory();
                    if (DocumentHash(stage) != ModuleContext.Text(result, "signature")) throw new AgentConflictException("表格副本在保存前已变化。");
                    var source = file == null ? null : SpreadsheetSource(id);
                    if (source != null && (source.path != file || DocumentHash(file) != call.documentSignature)) throw new AgentConflictException(SpreadsheetTools.SourceChanged);
                    string operationSource = "agent:" + state.id;
                    bool created = source == null || !source.ownedDocument;
                    var saved = created ? InsertSpreadsheet(stage, source == null ? name : SpreadsheetName(name + " (kok)", format), format, call.id, operationSource)
                        : SaveSpreadsheet(source.id, stage, call.documentSignature, call.id, operationSource);
                    return SpreadsheetReceipt(saved, FindOperation(call.id), result);
                }
            } finally {
                if (File.Exists(stage)) File.Delete(stage);
            }
        }

        AgentToolReceipt SpreadsheetOperationReceipt(Operation operation) {
            string id = operation.createdItemId ?? operation.patches.Single().id;
            var saved = SpreadsheetSource(id);
            if (AgentCreatedStamp(id) != (operation.createdStamp ?? operation.documentAfterStamp)) throw new AgentConflictException("表格内容已变化，请重新读取。");
            return SpreadsheetReceipt(saved, operation, null);
        }

        AgentToolReceipt SpreadsheetReceipt(Entry saved, Operation operation, Dictionary<string, object> result) {
            result = result ?? new Dictionary<string, object>();
            bool created = operation.createdItemId != null;
            result["id"] = saved.id;
            result["name"] = saved.name;
            result["created"] = created;
            result["readBackVerified"] = true;
            result["signature"] = DocumentHash(saved.path);
            if (!created) result["documentBeforeStamp"] = operation.documentBeforeStamp;
            result["text"] = Json.Serialize(new {
                id = saved.id, saved.name, signature = result["signature"], created,
                formulas = result.ContainsKey("formulas") ? result["formulas"] : null,
                errors = result.ContainsKey("errorCount") ? result["errorCount"] : null,
                diagnostics = result.ContainsKey("diagnostics") ? result["diagnostics"] : null,
                cells = result.ContainsKey("verified") ? result["verified"] : null
            });
            return new AgentToolReceipt { result = result, stamp = operation.createdStamp ?? operation.documentAfterStamp };
        }

        Entry InsertSpreadsheet(string stage, string name, string format, string operationId, string source) {
            string file = null;
            for (int n = 1; n <= 10000; n++) {
                string candidate = Path.Combine(DocumentDirectory, name + (n == 1 ? "" : " (" + n + ")") + "." + format);
                try { File.Move(stage, candidate); file = candidate; break; }
                catch (IOException) { if (!File.Exists(candidate)) throw; }
            }
            if (file == null) throw new IOException("同名表格过多，请更换名称。");
            var info = new FileInfo(file);
            var item = new Entry {
                id = Guid.NewGuid().ToString("N"), name = Path.GetFileNameWithoutExtension(file), path = file,
                agentOperationId = operationId, ext = format.ToUpperInvariant(), kind = "document", ownedDocument = true,
                size = info.Length, added = DateTime.UtcNow.ToString("o"), modified = info.LastWriteTimeUtc.ToString("o")
            };
            Operation operation = null;
            Db.items.Add(item);
            try {
                operation = TrackCreatedOperation(item, operationId, source, "spreadsheet");
                Save(false, new[] { item.id }, new[] { operation.id });
                return item;
            } catch {
                if (operation != null) OperationRows.Remove(operation);
                Db.items.Remove(item);
                File.Delete(file);
                throw;
            }
        }

        Entry SaveSpreadsheet(string id, string stage, string expected, string operationId, string source) {
            var item = ManagedOwnedFile(id, "XLSX", "CSV");
            var before = File.ReadAllBytes(item.path);
            if (BytesHash(before) != expected) throw new AgentConflictException(SpreadsheetTools.SourceChanged);
            var after = File.ReadAllBytes(stage);
            var operation = new Operation {
                id = operationId, module = "spreadsheet", source = source, title = item.name,
                state = "applied", created = DateTime.UtcNow.ToString("o"), documentBeforeStamp = AgentCreatedStamp(id)
            };
            var draft = new Dictionary<string, object> { { "editDraft", item.editDraft } };
            operation.patches.Add(new AgentChange { id = id, before = draft, after = draft });
            CheckOpCapacity(operation);
            bool versionSaved = false;
            try {
                string afterHash = BytesHash(after);
                if (afterHash != expected) {
                    SaveFileVersion(operationId, new FileVersion { itemId = id, before = Convert.ToBase64String(before), afterHash = afterHash });
                    versionSaved = true;
                    operation.fileVersion = operationId;
                }
                using (var restore = versionSaved ? new FileRestore(item, after) : null) {
                    operation.documentAfterStamp = AgentCreatedStamp(id);
                    OperationRows.Add(operation);
                    Save(false, new[] { id }, new[] { operationId });
                    if (restore != null) restore.Commit();
                    return item;
                }
            } catch {
                OperationRows.Remove(operation);
                if (versionSaved) File.Delete(VersionPath(operationId));
                throw;
            }
        }
    }
}
