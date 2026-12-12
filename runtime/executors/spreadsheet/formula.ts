import path from 'node:path';
import { readFileSync } from 'node:fs';
import { initSync, Model } from '@ironcalc/wasm';
import type { Cell, CellErrorValue, Worksheet, Workbook } from 'exceljs';

const excelErrors = new Set(['#N/A', '#REF!', '#NAME?', '#DIV/0!', '#NULL!', '#VALUE!', '#NUM!']);
const maxFormulaCells = 10_000;
const maxInputCells = 150_000;
let initialized = false;

export function cellInput(value: Cell['value']): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'object') return String(value);
  if ('richText' in value) return value.richText.map(run => run.text).join('');
  if ('text' in value) return value.text;
  if ('error' in value) return value.error;
  return '';
}

// The formula adapter works on a transient model. ExcelJS retains file styles and OOXML cell types.
export function recalculate(workbook: Workbook) {
  const formulas: { cell: Cell; sheet: Worksheet; index: number; row: number; col: number; formula: string }[] = [];
  let populated = 0;
  workbook.worksheets.forEach((sheet, index) => sheet.eachRow((row, rowNumber) => row.eachCell((cell, col) => {
    populated++;
    if (cell.formula) formulas.push({ cell, sheet, index, row: rowNumber, col, formula: cell.formula });
  })));
  if (!formulas.length) return { formulas: 0, errorCount: 0, diagnostics: [] };
  if (populated > maxInputCells || formulas.length > maxFormulaCells) {
    throw new Error('Workbook exceeds the local recalculation limit.');
  }
  if (workbook.properties.date1904) throw new Error('Recalculation of 1904-calendar workbooks is unavailable.');
  if (!initialized) {
    initSync({ module: readFileSync(path.join(__dirname, 'spreadsheet-engine.wasm')) });
    initialized = true;
  }

  const model = new Model('kok', 'en', 'UTC', 'en');
  const diagnostics: { sheet: string; cell: string; error: string }[] = [];
  let errorCount = 0;
  try {
    model.pauseEvaluation();
    // Build all sheets before assigning cross-sheet formulas.
    for (let i = 1; i < workbook.worksheets.length; i++) model.newSheet();
    const occupied = new Set([...workbook.worksheets.map(sheet => sheet.name.toLowerCase()),
      ...model.getWorksheetsProperties().map(sheet => sheet.name.toLowerCase())]);
    workbook.worksheets.forEach((_, index) => {
      let placeholder = '_kok_sheet_' + (index + 1);
      while (occupied.has(placeholder.toLowerCase())) placeholder += '_';
      model.renameSheet(index, placeholder);
    });
    workbook.worksheets.forEach((sheet, index) => model.renameSheet(index, sheet.name));

    for (const { name, ranges } of workbook.definedNames.model) {
      if (ranges.length === 1) model.newDefinedName(name, undefined, '=' + ranges[0]);
    }
    workbook.worksheets.forEach((sheet, index) => sheet.eachRow((row, rowNumber) => row.eachCell((cell, col) => {
      if (cell.isMerged && cell.master !== cell) return;
      const value = cell.value;
      if (value == null) return;
      const input = cell.formula ? '=' + cell.formula
        : value instanceof Date ? String(value.getTime() / 86_400_000 + 25569)
        : typeof value === 'number' || typeof value === 'boolean' ? String(value)
        : typeof value === 'object' && 'error' in value ? '=' + value.error
        : "'" + cellInput(value);
      model.setUserInput(index, rowNumber, col, input);
    })));
    model.resumeEvaluation();
    model.evaluate();

    for (const { cell, sheet, index, row, col, formula } of formulas) {
      // General formatting shows fewer digits. Cache Excel's 15 significant digits.
      model.updateRangeStyle({ sheet: index, row, column: col, width: 1, height: 1 }, 'num_fmt', '0.00000000000000E+0');
      const text = model.getFormattedCellValue(index, row, col);
      const type = model.getCellType(index, row, col);
      let result: string | number | boolean | CellErrorValue = text;
      // IronCalc cell type bits for numbers, booleans and errors.
      if (type === 1) result = Number(text);
      if (type === 4) result = text === 'TRUE';
      if (type === 16 || (typeof result === 'number' && !Number.isFinite(result))) {
        const error = type === 16 ? text : '#NUM!';
        errorCount++;
        if (diagnostics.length < 30) diagnostics.push({ sheet: sheet.name, cell: cell.address, error });
        result = { error: excelErrors.has(error) ? error as CellErrorValue['error'] : '#VALUE!' };
      }
      cell.value = { formula, result };
    }
    return { formulas: formulas.length, errorCount, diagnostics };
  } finally {
    model.free();
  }
}
