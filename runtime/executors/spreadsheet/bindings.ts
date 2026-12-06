import { chartTypes, type ChartData, type ChartType } from './chart.ts';
import { readWorkbookSelections } from './workbook.ts';

export type BindingSelection = { sheet: string; range: string; chartType?: ChartType };
type Matrix = Awaited<ReturnType<typeof readWorkbookSelections>>['matrices'][number];
type Cell = Matrix[number][number];

function value(cell: Cell) {
  if (cell.error || cell.value === null && cell.formula) {
    throw new Error('Calculate the source formula at ' + cell.address + ' before linking.');
  }
  return cell.value;
}

function text(cell: Cell): string {
  return String(value(cell) ?? '').replace(/\p{Cc}/gu, ' ');
}

function number(cell: Cell): number {
  const raw = value(cell);
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim())) {
    const result = Number(raw);
    if (Number.isFinite(result)) return result;
  }
  throw new Error('The chart needs a number at ' + cell.address + '.');
}

function chart(matrix: Matrix, type: ChartType): ChartData {
  const [header, ...rows] = matrix;
  if (!chartTypes.includes(type) || rows.length < 1 || rows.length > 30 || header.length < 2 || header.length > 5) {
    throw new Error('Select a header row and 1–30 categories, with labels in the first column and 1–4 numeric series.');
  }
  if (type === 'pie' && header.length !== 2) throw new Error('Select exactly one numeric series for a pie chart.');
  const labels = rows.map(row => text(row[0]).trim());
  const series = header.slice(1).map((cell, index) => ({
    name: text(cell).trim(),
    values: rows.map(row => number(row[index + 1]))
  }));
  if (labels.some(label => !label || label.length > 80) || series.some(row => !row.name || row.name.length > 80)) {
    throw new Error('Chart category labels and series headers must contain 1–80 characters.');
  }
  if (type === 'pie' && (series[0].values.some(value => value < 0) || !series[0].values.some(value => value > 0))) {
    throw new Error('Pie chart values must be nonnegative with at least one positive value.');
  }
  return { type, labels, series };
}

export async function resolveBindings(file: string, selections: BindingSelection[], strictAnchors = false) {
  if (!Array.isArray(selections) || selections.length < 1 || selections.length > 100) {
    throw new Error('Select 1–100 spreadsheet references.');
  }
  const { signature, matrices } = await readWorkbookSelections(file, selections, strictAnchors);
  const values = selections.map(({ sheet, range, chartType }, index) => {
    const matrix = matrices[index];
    try {
      if (chartType) return { chart: chart(matrix, chartType) };
      if (matrix.length !== 1 || matrix[0].length !== 1) throw new Error('A text binding must select one cell.');
      return { text: text(matrix[0][0]) };
    } catch (error) {
      if (!strictAnchors || !(error instanceof Error)) throw error;
      throw new Error(`${sheet}!${range} · ${error.message}`);
    }
  });
  return { signature, values };
}
