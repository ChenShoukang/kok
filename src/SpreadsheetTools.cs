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

        static AgentToolSpec Tool(string name) {
            return ActionSchemas.Tool(name, write: IsWrite(name), validate: ActionSchemas.SchemaValidator(name, (action, exists) => {
                if (action.args.ContainsKey("id") && !exists(ModuleContext.Text(action.args, "id"))) throw new FormatException("Spreadsheet ID is outside the task scope.");
            }));
        }

        internal static AgentToolSpec[] Tools() {
            var read = Tool("read_spreadsheet");
            read.Read = (library, state, call, token) => Task.Run(() => library.ReadSpreadsheet(call.args, token), token);
            var create = Tool("create_spreadsheet");
            var edit = Tool("edit_spreadsheet");
            var recalculate = Tool("recalculate_sheet");
            foreach (var tool in new[] { create, edit, recalculate }) {
                tool.ExecuteWithContext = (context, state, call, token) => Task.Run(() => context.Library.ApplySpreadsheet(state, call, token), token);
            }
            var calculate = Tool("calculate");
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
            var formatted = AgentResearchKernel.RunLocal<Dictionary<string, object>>("spreadsheet_format_read", new { id, name, range = input["range"], result });
            return new Dictionary<string, object> {
                { "id", id }, { "name", name }, { "sheet", formatted["sheet"] }, { "signature", result["signature"] }, { "text", formatted["text"] },
                { "references", new[] { new ChatReference { id = id, fileId = id, label = ModuleContext.Text(formatted, "label") } } }
            };
        }

        static string SpreadsheetName(string value, string format) {
            var reply = AgentResearchKernel.RunLocal<Dictionary<string, object>>("spreadsheet_validate_name", new { value, format });
            if (!AgentTaskState.Get<bool>(reply, "ok")) throw new FormatException(ModuleContext.Text(reply, "error"));
            return ModuleContext.Text(reply, "name");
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
            var diff = AgentResearchKernel.RunLocal<Dictionary<string, object>>("spreadsheet_format_diff", new {
                sheet = ModuleContext.Text(preview, "sheet"), before = preview["before"], after = preview["after"]
            });
            call.beforeText = ModuleContext.Text(diff, "beforeText");
            call.afterText = ModuleContext.Text(diff, "afterText");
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
                    var saved = created ? InsertAgentFile(stage, source == null ? name : SpreadsheetName(name + " (kok)", format), format, call.id, operationSource, "spreadsheet", "document", true)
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
