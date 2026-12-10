import { createHash } from 'node:crypto';
import { open, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Cell, Workbook, Worksheet } from 'exceljs';
import ExcelWorkbook from 'exceljs/lib/doc/workbook.js';
import { FormulaType } from 'exceljs/lib/doc/enums.js';
import { cellInput, recalculate } from './formula.ts';

type Format = 'xlsx' | 'csv';
type Value = string | number | boolean | null;
type Position = { row: number; column: number };
type Edit = Position & { address: string; value: Value; formula?: string };
type Source = { workbook: Workbook; format: Format; signature: string };

export class SpreadsheetConflict extends Error {}

const maxBytes = 12 * 1024 * 1024;
const maxRows = 1_048_576;
const maxColumns = 16_384;
const maxEdits = 100;
const viewRows = 40;
const viewColumns = 12;

function hash(bytes: Buffer) {
  return 'sha256:' + createHash('sha256').update(bytes).digest('hex');
}

export function columnLabel(column: number): string {
  let label = '';
  while (column > 0) {
    column--;
    label = String.fromCharCode(65 + column % 26) + label;
    column = Math.floor(column / 26);
  }
  return label;
}

function coordinates(address: unknown): Position {
  const match = typeof address === 'string' && /^([A-Z]{1,3})([1-9]\d{0,6})$/i.exec(address);
  if (!match) throw new Error('Use an A1 cell address.');
  const column = [...match[1].toUpperCase()].reduce((n, char) => 26 * n + char.charCodeAt(0) - 64, 0);
  const row = Number(match[2]);
  if (row > maxRows || column > maxColumns) throw new Error('Cell address exceeds the XLSX grid.');
  return { row, column };
}

function position(value: unknown, max: number): number {
  if (value === undefined) return 1;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    throw new Error('Invalid spreadsheet page.');
  }
  return value;
}

export function spreadsheetFormat(value: unknown): Format {
  if (value !== 'xlsx' && value !== 'csv') throw new Error('Choose XLSX or CSV.');
  return value;
}

function decodeCsv(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

async function load(file: string, expected?: string): Promise<Source> {
  const format = spreadsheetFormat(path.extname(file).slice(1).toLowerCase());
  const handle = await open(file, 'r');
  let bytes: Buffer<ArrayBuffer>;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('Spreadsheet preview supports files up to 12 MiB.');
    bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new SpreadsheetConflict('Spreadsheet changed while it was being read.');
    bytes = bytes.subarray(0, offset);
  } finally {
    await handle.close();
  }
  const signature = hash(bytes);
  if (expected !== undefined && expected !== signature) throw new SpreadsheetConflict('Spreadsheet changed. Read it again and request a new approval.');
  const workbook = new ExcelWorkbook();
  if (format === 'xlsx') {
    await workbook.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  } else {
    const csv = decodeCsv(bytes);
    await workbook.csv.read(Readable.from([csv]), { sheetName: 'Sheet1', map: value => value });
  }
  if (!workbook.worksheets.length) throw new Error('The workbook contains no worksheets.');
  return { workbook, format, signature };
}

function worksheet(workbook: Workbook, name?: string, missing = 'Worksheet not found.'): Worksheet {
  const sheet = name === undefined ? workbook.worksheets.find(sheet => sheet.state === 'visible') ?? workbook.worksheets[0]
    : typeof name === 'string' ? workbook.getWorksheet(name) : undefined;
  if (!sheet) throw new Error(missing);
  return sheet;
}

function cellData(cell: Cell | undefined, row: number, column: number) {
  const formula = cell?.formula;
  const raw = formula ? cell.result : cell?.value;
  const error = raw && typeof raw === 'object' && 'error' in raw ? raw.error : null;
  let value: Value = typeof raw === 'number' || typeof raw === 'boolean' ? raw : raw == null ? null : cellInput(raw).slice(0, 512);
  if (error) value = null;
  return { address: columnLabel(column) + row, value, formula: formula ? ('=' + formula).slice(0, 1024) : null, error };
}

function rangeBounds(range: string) {
  const [first, last = first, ...extra] = range.split(':');
  const start = coordinates(first);
  const end = coordinates(last);
  const cells = (end.row - start.row + 1) * (end.column - start.column + 1);
  if (extra.length || end.row < start.row || end.column < start.column || cells > 400) {
    throw new Error('Select an ordered range of up to 400 cells, for example A1:D12.');
  }
  return { start, end };
}

function readCells(sheet: Worksheet, row: number, startColumn: number, lastColumn: number) {
  const source = sheet.findRow(row);
  return Array.from({ length: lastColumn - startColumn + 1 }, (_, index) => {
    const column = startColumn + index;
    return cellData(source?.findCell(column), row, column);
  });
}

export async function readWorkbookSelections(file: string, selections: { sheet: string; range: string }[], strictAnchors = false) {
  const { workbook, signature } = await load(file);
  const matrices = selections.map(({ sheet: name, range }) => {
    const sheet = worksheet(workbook, name, strictAnchors ? `Worksheet not found for ${name}!${range}.` : undefined);
    const { start, end } = rangeBounds(range);
    if (strictAnchors && (end.row > sheet.rowCount || end.column > sheet.columnCount)) {
      throw new Error(`The range ${name}!${range} falls outside the populated sheet.`);
    }
    return Array.from({ length: end.row - start.row + 1 }, (_, index) => readCells(sheet, start.row + index, start.column, end.column));
  });
  return { signature, matrices };
}

export async function readWorkbook(file: string, options: { sheet?: string; range?: string; row?: number; column?: number; query?: string }) {
  const { workbook, format, signature } = await load(file);
  const sheet = worksheet(workbook, options.sheet);
  const sheets = workbook.worksheets.map(ws => ({ name: ws.name, rows: ws.rowCount, columns: ws.columnCount, state: ws.state }));
  const query = options.query?.trim().toLowerCase() ?? '';
  if (query.length > 100) throw new Error('Search allows up to 100 characters.');
  let totalRows = sheet.rowCount;
  let start: Position;
  let end: Position;
  let rowNumbers: number[];
  if (options.range !== undefined) {
    ({ start, end } = rangeBounds(options.range));
    rowNumbers = Array.from({ length: end.row - start.row + 1 }, (_, i) => start.row + i);
  } else {
    start = { row: position(options.row, maxRows), column: position(options.column, maxColumns) };
    end = { row: start.row + viewRows - 1, column: Math.min(maxColumns, start.column + viewColumns - 1, Math.max(start.column, sheet.columnCount)) };
    rowNumbers = [];
    if (query) {
      totalRows = 0;
      sheet.eachRow((row, number) => {
        let matches = false;
        row.eachCell(cell => {
          if (!matches) matches = cellInput(cell.formula ? cell.result ?? null : cell.value).toLowerCase().includes(query)
            || (cell.formula ?? '').toLowerCase().includes(query);
        });
        if (matches && ++totalRows >= start.row && totalRows <= end.row) rowNumbers.push(number);
      });
    } else {
      for (let row = start.row; row <= Math.min(end.row, totalRows); row++) rowNumbers.push(row);
    }
  }
  const columns = Array.from({ length: end.column - start.column + 1 }, (_, i) => columnLabel(start.column + i));
  const rows = rowNumbers.map(number => ({
    number,
    cells: readCells(sheet, number, start.column, end.column)
  }));
  return { format, signature, sheets, sheet: sheet.name, rows, columns, row: start.row, column: start.column,
    previousRow: start.row > 1 ? Math.max(1, start.row - viewRows) : null,
    previousColumn: start.column > 1 ? Math.max(1, start.column - viewColumns) : null,
    nextRow: end.row < totalRows ? end.row + 1 : null, nextColumn: end.column < sheet.columnCount ? end.column + 1 : null,
    totalRows, totalColumns: sheet.columnCount };
}

function normalizedEdits(edits: unknown, format: Format): Edit[] {
  if (!Array.isArray(edits) || edits.length > maxEdits) throw new Error('Submit up to 100 cell changes.');
  const seen = new Set<string>();
  return edits.map(entry => {
    if (!entry || typeof entry !== 'object') throw new Error('Each change needs an A1 cell and a value or formula.');
    const position = coordinates(entry.cell);
    const address = columnLabel(position.column) + position.row;
    if (seen.has(address)) throw new Error('A cell appears more than once.');
    seen.add(address);
    if (format === 'csv' && (position.row > 100_000 || position.column > 256)) throw new Error('CSV edits support rows 1–100,000 and up to 256 columns.');
    const hasValue = Object.hasOwn(entry, 'value');
    const hasFormula = Object.hasOwn(entry, 'formula');
    if (hasValue === hasFormula) throw new Error('Provide either a value or a formula for each cell.');
    if (hasFormula) {
      if (format !== 'xlsx' || typeof entry.formula !== 'string' || !/^=.+$/s.test(entry.formula) || entry.formula.length > 8192) {
        throw new Error('Formulas require XLSX and must begin with =.');
      }
      return { ...position, address, value: null, formula: entry.formula.slice(1) };
    }
    const value = entry.value;
    if (value !== null && typeof value !== 'boolean' && !(typeof value === 'number' && Number.isFinite(value))
      && !(typeof value === 'string' && value.length <= 8192)) {
      throw new Error('Use a string, number, boolean or null for the cell value.');
    }
    return { ...position, address, value };
  });
}

type WriteOptions = { sheet?: string; edits: unknown; format?: Format; signature?: string; output?: string };

function capturedCell(text: string, header: boolean): string | number | null {
  if (!text) return null;
  const plain = text.replace(/,/g, '');
  const decimal = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
  const grouped = /^-?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/;
  if (header || (!decimal.test(text) && !grouped.test(text)) || plain.replace(/[^\d]/g, '').length > 15) return text;
  const value = Number(plain);
  return Number.isFinite(value) ? value : text;
}

const excelErrors = ['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A'] as const;

function desktopCell(input: unknown): Cell['value'] {
  if (input === null || typeof input === 'string' || typeof input === 'boolean' ||
      typeof input === 'number' && Number.isFinite(input)) return input;
  if (input && typeof input === 'object') {
    if ('date' in input && typeof input.date === 'string') {
      const date = new Date(input.date);
      if (Number.isFinite(date.getTime())) return date;
    }
    if ('error' in input && typeof input.error === 'string') {
      const error = excelErrors.find(value => value === input.error);
      return error ? { error } : input.error;
    }
  }
  throw new Error('The Excel selection contains an unsupported cell value.');
}

export async function capturedWorkbook(input: unknown, selection?: { sheet: string; row: number; column: number }) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 500) throw new Error('Choose a table with 1–500 rows.');
  const width: number = Array.isArray(input[0]) ? input[0].length : 0;
  if (!width || width > 64) throw new Error('Choose a table with 1–64 columns.');
  const firstRow = position(selection?.row, maxRows);
  const firstColumn = position(selection?.column, maxColumns);
  if (firstRow + input.length - 1 > maxRows || firstColumn + width - 1 > maxColumns)
    throw new Error('The Excel selection exceeds the XLSX grid.');
  if (selection && (typeof selection.sheet !== 'string' || selection.sheet.length < 1 || selection.sheet.length > 31))
    throw new Error('The Excel selection is missing a worksheet name.');
  const workbook = new ExcelWorkbook();
  const sheet = workbook.addWorksheet(selection?.sheet ?? 'Sheet1');
  let count = 0;
  for (const [index, row] of input.entries()) {
    if (!Array.isArray(row) || row.length !== width) throw new Error('The table rows must have the same width.');
    const values = row.map((cell: unknown) => {
      const length = typeof cell === 'string' ? cell.length : 0;
      if (length > 2000) throw new Error('A table cell exceeds the text limit.');
      count += length;
      if (count > 180000) throw new Error('The table exceeds the text limit.');
      if (selection) return desktopCell(cell);
      if (typeof cell !== 'string') throw new Error('A web table cell must contain text.');
      return capturedCell(cell, index === 0);
    });
    if (!selection) {
      sheet.addRow(values);
      continue;
    }
    for (const [offset, value] of values.entries()) {
      if (value === null) continue;
      const cell = sheet.getCell(firstRow + index, firstColumn + offset);
      cell.value = value;
      if (value instanceof Date) cell.numFmt = 'yyyy-mm-dd hh:mm:ss';
    }
  }
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  if (buffer.length > 1024 * 1024) throw new Error('The captured spreadsheet exceeds 1 MiB.');
  return buffer.toString('base64');
}

export async function changeWorkbook(operation: 'create' | 'edit' | 'recalculate', file: string | undefined, options: WriteOptions) {
  const source = file === undefined ? undefined : await load(file, options.signature);
  const format = source?.format ?? spreadsheetFormat(options.format ?? 'xlsx');
  const workbook = source?.workbook ?? new ExcelWorkbook();
  if (operation === 'recalculate' && format !== 'xlsx') throw new Error('CSV has no workbook formulas.');
  const name = options.sheet ?? 'Sheet1';
  if (!source && (typeof name !== 'string' || !name.trim() || name.length > 31 || /[:\\/?*[\]]/.test(name)
    || name.startsWith("'") || name.endsWith("'") || (format === 'csv' && name !== 'Sheet1'))) {
    throw new Error('Choose a valid worksheet name.');
  }
  const sheet = source ? worksheet(workbook, options.sheet) : workbook.addWorksheet(name);
  const edits = normalizedEdits(options.edits, format);
  if (operation === 'edit' && !edits.length) throw new Error('Provide at least one cell change.');
  if (operation === 'recalculate' && edits.length) throw new Error('Recalculation takes no cell changes.');

  const before = edits.map(({ row, column }) => {
    const cell = sheet.findRow(row)?.findCell(column);
    if (cell?.isMerged && cell.master !== cell) throw new Error('Edit the top-left cell of a merged range.');
    return cellData(cell, row, column);
  });
  const after = edits.map(({ address, value, formula }) => ({ address, value, formula: formula === undefined ? null : '=' + formula }));
  if (!options.output) return { sheet: sheet.name, before, after, signature: source?.signature };
  if (path.extname(options.output).toLowerCase() !== '.' + format) throw new Error('Output must match the spreadsheet format.');

  if (format === 'xlsx') {
    // Detach shared formulas before editing a master so other cells retain their original references.
    const shared: { cell: Cell; formula: string; result: Cell['result'] }[] = [];
    workbook.eachSheet(ws => ws.eachRow(row => row.eachCell(cell => {
      const model = cell.model as { shareType?: string };
      if (model.shareType === 'array') throw new Error('This workbook contains array formulas.');
      if (cell.formulaType === FormulaType.Shared) shared.push({ cell, formula: cell.formula, result: cell.result });
    })));
    for (const { cell, formula, result } of shared) cell.value = { formula, result };
  }
  for (const { row, column, value, formula } of edits) {
    const cell = sheet.getCell(row, column);
    cell.value = formula === undefined ? value : { formula };
  }
  const calculation = recalculate(workbook);
  const buffer = Buffer.from(format === 'xlsx' ? await workbook.xlsx.writeBuffer()
    : await workbook.csv.writeBuffer({ sheetName: sheet.name, formatterOptions: { writeBOM: true } }));
  if (buffer.length > maxBytes) throw new Error('Spreadsheet output exceeds 12 MiB.');
  await writeFile(options.output, buffer, { flag: 'wx' });
  const saved = (await load(options.output)).workbook;
  const savedSheet = worksheet(saved, sheet.name);
  const verified = edits.map(({ row, column, formula, value }) => {
    const savedCell = savedSheet.findRow(row)?.findCell(column);
    const actual = savedCell?.value ?? null;
    const matches = formula !== undefined ? savedCell?.formula === formula
      : format === 'csv' ? String(actual ?? '') === String(value ?? '') : actual === value;
    if (!matches) throw new Error('Saved spreadsheet cells did not match the approved changes.');
    return cellData(savedCell, row, column);
  });
  return { sheet: sheet.name, signature: hash(buffer), verified, ...calculation };
}
