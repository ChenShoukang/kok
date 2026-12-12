import { createInterface } from 'node:readline';
import { parentPort } from 'node:worker_threads';
import { calculate } from './calculate.ts';
import { resolveBindings, type BindingSelection } from './bindings.ts';
import { nativeChart, type ChartData } from './chart.ts';
import { capturedWorkbook, changeWorkbook, readWorkbook, SpreadsheetConflict, spreadsheetFormat } from './workbook.ts';

type Input = Parameters<typeof readWorkbook>[1] & {
  file?: string;
  output?: string;
  edits?: unknown;
  format?: unknown;
  signature?: string;
  expression?: unknown;
  selections?: BindingSelection[];
  strictAnchors?: boolean;
  chart?: ChartData;
  rows?: unknown;
  selection?: { sheet: string; row: number; column: number };
};

async function execute(message: { operation: string; input: Input }) {
  try {
    const { input, operation } = message;
    let value: unknown;
    if (operation === 'calculate') {
      value = { text: calculate(input.expression), calculated: true };
    } else if (operation === 'bindings' && input.file && input.selections) {
      value = await resolveBindings(input.file, input.selections, input.strictAnchors === true);
    } else if (operation === 'nativeChart' && input.chart) {
      value = { base64: await nativeChart(input.chart) };
    } else if (operation === 'captureTable') {
      value = { base64: await capturedWorkbook(input.rows) };
    } else if (operation === 'captureExcelSelection' && input.selection) {
      value = { base64: await capturedWorkbook(input.rows, input.selection) };
    } else if (operation === 'read' && input.file) {
      value = await readWorkbook(input.file, input);
    } else if (operation === 'create' || operation === 'edit' || operation === 'recalculate') {
      if (operation !== 'create' && (!input.file || !/^sha256:[0-9a-f]{64}$/.test(input.signature ?? ''))) {
        throw new Error('Read the source spreadsheet before requesting a change.');
      }
      value = await changeWorkbook(operation, input.file, { ...input, edits: input.edits ?? [],
        format: operation === 'create' ? spreadsheetFormat(input.format ?? 'xlsx') : undefined });
    } else {
      throw new Error('Unknown spreadsheet action.');
    }
    return { ok: true, value };
  } catch (error) {
    const message = error instanceof Error && 'code' in error ? 'The spreadsheet file could not be opened or saved.'
      : error instanceof Error ? error.message : String(error);
    return { ok: false, error: message.slice(0, 400), kind: error instanceof SpreadsheetConflict ? 'conflict' : 'validation' };
  }
}

if (parentPort) {
  const port = parentPort;
  port.once('message', async message => port.postMessage(await execute(message)));
} else if (require.main === module) {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.once('line', async line => {
    lines.close();
    let result;
    try {
      if (line.length > 1_500_000) throw new Error();
      result = await execute(JSON.parse(line.replace(/^\uFEFF/, '')));
    } catch {
      result = { ok: false, error: 'Invalid spreadsheet request.' };
    }
    process.stdout.write(JSON.stringify(result) + '\n');
  });
}

export { execute };
