using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Automation;

namespace kok {
    internal static class ExcelDesktop {
        internal const string Unavailable = "找不到可读的 Excel 工作簿窗口。请在 Excel 打开工作簿并退出编辑或弹窗状态。";
        const string InvalidSelection = "请在 Excel 选择一块连续的数据区域。";
        const string HiddenSelection = "所选区域包含隐藏行列。请取消隐藏或选择另一块区域。";
        const uint NativeObjectModel = 0xFFFFFFF0;
        const uint AbortIfHung = 0x0002;
        const int VisibleCells = 12;
        delegate bool WindowCallback(IntPtr window, IntPtr state);

        [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback, IntPtr state);
        [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr window, WindowCallback callback, IntPtr state);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
        [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, UIntPtr wParam,
            IntPtr lParam, uint flags, uint timeout, out UIntPtr result);
        [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr window, uint objectId, ref Guid iid, out IntPtr value);

        static string WindowClass(IntPtr window) {
            var name = new StringBuilder(64);
            GetClassName(window, name, name.Capacity);
            return name.ToString();
        }

        static string WorkbookWindowTitle(IntPtr window) {
            if (!IsWindowVisible(window) || WindowClass(window) != "XLMAIN") return null;
            GetWindowThreadProcessId(window, out uint processId);
            try {
                using (var process = Process.GetProcessById((int)processId)) {
                    if (!String.Equals(process.ProcessName, "EXCEL", StringComparison.OrdinalIgnoreCase)) return null;
                }
                // Check that Excel responds before asking the UI Automation provider for its title.
                if (SendMessageTimeout(window, 0, UIntPtr.Zero, IntPtr.Zero, AbortIfHung, 600, out _) == IntPtr.Zero) return null;
                var element = AutomationElement.FromHandle(window).Current;
                return element.ProcessId == processId ? element.Name : null;
            } catch (ArgumentException) { return null; }
            catch (ElementNotAvailableException) { return null; }
            catch (InvalidOperationException) { return null; }
            catch (COMException) { return null; }
        }

        internal static object Windows(CancellationToken token) {
            var windows = new List<object>();
            EnumWindows((window, _) => {
                if (token.IsCancellationRequested || windows.Count >= 50) return false;
                string caption = WorkbookWindowTitle(window);
                if (!String.IsNullOrWhiteSpace(caption)) {
                    windows.Add(new { id = window.ToInt64().ToString(CultureInfo.InvariantCulture), caption });
                }
                return true;
            }, IntPtr.Zero);
            token.ThrowIfCancellationRequested();
            return windows;
        }

        // Office exposes its per-workbook Window object from the EXCEL7 document pane.
        static object WorkbookWindow(IntPtr root) {
            GetWindowThreadProcessId(root, out uint processId);
            object window = null;
            EnumChildWindows(root, (child, _) => {
                if (WindowClass(child) != "EXCEL7") return true;
                GetWindowThreadProcessId(child, out uint childProcess);
                if (childProcess != processId) return true;
                var iid = new Guid("00020400-0000-0000-C000-000000000046");
                if (AccessibleObjectFromWindow(child, NativeObjectModel, ref iid, out IntPtr value) == 0 && value != IntPtr.Zero) {
                    try { window = Marshal.GetObjectForIUnknown(value); }
                    finally { Marshal.Release(value); }
                }
                return window == null;
            }, IntPtr.Zero);
            return window ?? throw new InvalidDataException(Unavailable);
        }

        internal sealed class Selection {
            internal string workbook, sheet, range, signature;
            internal int row, column;
            internal object[][] cells;

            internal object Preview() {
                return new { workbook, sheet, range, row, column, signature, rowCount = cells.Length, columnCount = cells[0].Length,
                    rows = cells.Take(8).ToArray() };
            }
        }

        static string ColumnName(int column) {
            string label = "";
            for (; column > 0; column = (column - 1) / 26) label = (char)('A' + (column - 1) % 26) + label;
            return label;
        }

        static object CellAt(object values, int row, int column) {
            var matrix = values as Array;
            return matrix == null ? values : matrix.GetValue(row + matrix.GetLowerBound(0), column + matrix.GetLowerBound(1));
        }

        static readonly Dictionary<int, string> Errors = new Dictionary<int, string> {
            { 2000, "#NULL!" }, { 2007, "#DIV/0!" }, { 2015, "#VALUE!" }, { 2023, "#REF!" }, { 2029, "#NAME?" },
            { 2036, "#NUM!" }, { 2042, "#N/A" }, { 2043, "#GETTING_DATA" }
        };

        static object CellValue(object value, object formattedType) {
            if (value == null || value is string || value is bool || value is double && !(formattedType is DateTime)) return value;
            if (formattedType is DateTime date) return new { date = date.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture) };
            int code = value is ErrorWrapper error ? error.ErrorCode : value is int integer ? integer : 0;
            if ((uint)code >> 16 == 0x800A) return new { error = Errors.TryGetValue(code & 0xFFFF, out string label) ? label : "#ERROR!" };
            throw new InvalidDataException("所选区域含无法读取的数据类型。");
        }

        internal static Selection Read(string id, CancellationToken token) {
            token.ThrowIfCancellationRequested();
            if (!Int64.TryParse(id, NumberStyles.None, CultureInfo.InvariantCulture, out long raw) || raw <= 0 ||
                String.IsNullOrWhiteSpace(WorkbookWindowTitle(new IntPtr(raw)))) throw new InvalidDataException(Unavailable);
            var objects = new List<object>();
            object ReadMember(object target, string name, BindingFlags operation, params object[] arguments) {
                var value = target.GetType().InvokeMember(name, operation, null, target, arguments);
                if (value != null && Marshal.IsComObject(value)) objects.Add(value);
                return value;
            }
            object Get(object target, string property, params object[] args) => ReadMember(target, property, BindingFlags.GetProperty, args);
            try {
                object window = WorkbookWindow(new IntPtr(raw));
                objects.Add(window);
                object range = Get(window, "Selection");
                if (range == null || Convert.ToInt32(Get(Get(range, "Areas"), "Count")) != 1)
                    throw new InvalidDataException(InvalidSelection);
                int height = Convert.ToInt32(Get(Get(range, "Rows"), "Count")), width = Convert.ToInt32(Get(Get(range, "Columns"), "Count"));
                if (height < 1 || height > 500 || width < 1 || width > 64)
                    throw new InvalidDataException("请选择不超过 500 行、64 列的 Excel 区域。");
                if (height * width == 1) {
                    if (!Equals(Get(Get(range, "EntireRow"), "Hidden"), false) || !Equals(Get(Get(range, "EntireColumn"), "Hidden"), false))
                        throw new InvalidDataException(HiddenSelection);
                } else {
                    // Excel reports Hidden=false for mixed multi-row ranges. Count its visible cells explicitly.
                    object visible;
                    try { visible = ReadMember(range, "SpecialCells", BindingFlags.InvokeMethod, VisibleCells, Type.Missing); }
                    catch (TargetInvocationException error) when (error.InnerException is COMException excel && (uint)excel.ErrorCode == 0x800A03EC) {
                        throw new InvalidDataException(HiddenSelection);
                    }
                    if (visible == null || Convert.ToInt64(Get(visible, "CountLarge")) != height * width)
                        throw new InvalidDataException(HiddenSelection);
                }
                int row = Convert.ToInt32(Get(range, "Row")), column = Convert.ToInt32(Get(range, "Column"));
                object worksheet = Get(range, "Worksheet");
                object workbook = Get(worksheet, "Parent");
                string name = Convert.ToString(Get(workbook, "Name")), sheet = Convert.ToString(Get(worksheet, "Name"));
                string first = ColumnName(column) + row, last = ColumnName(column + width - 1) + (row + height - 1);
                string address = first == last ? first : first + ":" + last;
                object rawValues = Get(range, "Value2"), typedValues = Get(range, "Value", Type.Missing);
                int textLength = 0;
                bool hasValue = false;
                var cells = new object[height][];
                for (int r = 0; r < height; r++) {
                    token.ThrowIfCancellationRequested();
                    cells[r] = new object[width];
                    for (int c = 0; c < width; c++) {
                        object value = CellValue(CellAt(rawValues, r, c), CellAt(typedValues, r, c));
                        cells[r][c] = value;
                        if (value != null && !Equals(value, "")) hasValue = true;
                        if (value is string text) {
                            textLength += text.Length;
                            if (text.Length > 2000 || textLength > 180000) throw new InvalidDataException("所选区域超出文字长度上限。");
                        }
                    }
                }
                if (!hasValue) throw new InvalidDataException("所选区域没有可保存的值。");
                return new Selection {
                    workbook = name, sheet = sheet, range = address, row = row, column = column, cells = cells,
                    signature = Library.StudyHash(new { kind = "excel", window = id, name, sheet, address, cells })
                };
            } catch (MissingMemberException) { throw new InvalidDataException(InvalidSelection); }
            catch (TargetInvocationException) { throw new InvalidDataException(Unavailable); }
            catch (COMException) { throw new InvalidDataException(Unavailable); }
            finally {
                for (int i = objects.Count - 1; i >= 0; i--) Marshal.ReleaseComObject(objects[i]);
            }
        }
    }

    internal static class ExcelDesktopActions {
        internal static ActionSpec[] Actions() {
            var window = CapabilitySchema.Obj(CapabilitySchema.Fields("window", CapabilitySchema.Str(20)), new[] { "window" });
            var confirmed = CapabilitySchema.Obj(CapabilitySchema.Fields("window", CapabilitySchema.Str(20),
                "signature", CapabilitySchema.Str(64)), new[] { "window", "signature" });
            return new[] {
                ModuleDefinitions.Action("excelDesktopWindows", Need.NormalLibrary, false,
                    (c, a) => Task.Run(() => ExcelDesktop.Windows(c.Token), c.Token), CapabilitySchema.Obj()),
                ModuleDefinitions.Action("excelDesktopPreview", Need.NormalLibrary, false, (c, a) => Task.Run(() =>
                    ExcelDesktop.Read(ModuleContext.Text(a, "window"), c.Token).Preview(), c.Token), window),
                ModuleDefinitions.Action("excelDesktopImport", Need.NormalLibrary, true, async (c, a) => {
                    var selection = await Task.Run(() => ExcelDesktop.Read(ModuleContext.Text(a, "window"), c.Token), c.Token);
                    if (selection.signature != ModuleContext.Text(a, "signature"))
                        throw new AgentConflictException("Excel 选区已有变化，请重新预览后确认。");
                    c.Policy.Ensure(Need.NormalLibrary, "workspace");
                    using (c.BeginWrite()) {
                        var item = await Task.Run(() => c.Library.SaveExcelSelection(selection, c.Token), c.Token);
                        c.Notify("libraryChanged", null);
                        return item;
                    }
                }, confirmed)
            };
        }
    }
}
