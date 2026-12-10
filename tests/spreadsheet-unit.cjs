'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const { execute } = require('../dist/kok/runtime/research/spreadsheet.cjs');

async function run(operation, input) {
  const response = await execute({ operation, input });
  assert.equal(response.ok, true, response.error);
  return response.value;
}

async function workspace() {
  const output = path.resolve(__dirname, '../test-output');
  await fs.mkdir(output, { recursive: true });
  return fs.mkdtemp(path.join(output, 'spreadsheet-unit-'));
}

test('Excel captures retain the worksheet, absolute addresses and calculated cell types', async () => {
  const input = { selection: { sheet: 'Budget', row: 3, column: 2 },
    rows: [[91, '0012', '=2+2', { date: '2026-12-10T00:00:00.000Z' }, { error: '#DIV/0!' }], [null, true, null, null, null]] };
  const result = await run('captureExcelSelection', input);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(result.base64, 'base64'));
  const sheet = workbook.getWorksheet('Budget');
  assert.equal(sheet.getCell('A1').value, null);
  assert.equal(sheet.getCell('B3').value, 91);
  assert.equal(sheet.getCell('C3').value, '0012');
  assert.equal(sheet.getCell('D3').value, '=2+2');
  assert.equal(sheet.getCell('E3').value.toISOString(), '2026-12-10T00:00:00.000Z');
  assert.deepEqual(sheet.getCell('F3').value, { error: '#DIV/0!' });
  assert.equal(sheet.getCell('C4').value, true);
  const outside = await execute({ operation: 'captureExcelSelection', input: { ...input,
    selection: { ...input.selection, column: 16384 } } });
  assert.equal(outside.ok, false);
  assert.match(outside.error, /XLSX grid/);
});

test('chart selections produce native OOXML and an editable embedded workbook', async () => {
  const dir = await workspace();
  const file = path.join(dir, '图表.csv');
  await fs.writeFile(file, '项目,预算\n纸张,25\n笔,30\n');
  for (const [type, tag] of [['column', 'bar'], ['line', 'line'], ['pie', 'pie']]) {
    const result = await run('bindings', { file, selections: [
      { sheet: 'Sheet1', range: 'B2' }, { sheet: 'Sheet1', range: 'A1:B3', chartType: type }
    ] });
    assert.equal(result.values[0].text, '25');
    const chart = result.values[1].chart;
    assert.deepEqual(chart.labels, ['纸张', '笔']);
    assert.deepEqual(chart.series[0].values, [25, 30]);
    const built = await run('nativeChart', { chart });
    const pptx = await JSZip.loadAsync(Buffer.from(built.base64, 'base64'));
    const entries = Object.keys(pptx.files);
    const chartPart = entries.find(name => /^ppt\/charts\/chart\d+\.xml$/.test(name));
    const workbookPart = entries.find(name => /^ppt\/embeddings\/Microsoft_Excel_Worksheet\d+\.xlsx$/.test(name));
    assert(chartPart && workbookPart);
    assert.match(await pptx.file(chartPart).async('string'), new RegExp('<c:' + tag + 'Chart>'));
    const embedded = new ExcelJS.Workbook();
    await embedded.xlsx.load(await pptx.file(workbookPart).async('nodebuffer'));
    assert.equal(embedded.getWorksheet('Sheet1').getCell('B2').value, 25);
  }
});

test('XLSX selections, cross-sheet recalculation, formula errors and style preservation', async () => {
  const dir = await workspace();
  const file = path.join(dir, 'source.xlsx');
  const output = path.join(dir, 'updated.xlsx');
  const workbook = new ExcelJS.Workbook();
  const prices = workbook.addWorksheet('价格');
  prices.addRows([['SKU', '单价'], ['0007', 25], ['0020', 0]]);
  prices.getCell('B2').numFmt = '0.00';
  prices.getCell('B2').font = { bold: true };
  const summary = workbook.addWorksheet('Sheet1');
  summary.getCell('A1').value = { formula: "SUM('价格'!B2:B3)", result: 25 };
  summary.getCell('B1').value = { formula: "XLOOKUP(\"0007\",'价格'!A2:A3,'价格'!B2:B3)", result: 25 };
  summary.getCell('C1').value = { formula: '1/0', result: { error: '#DIV/0!' } };
  summary.getCell('D1').value = { formula: 'A1=0', result: false };
  summary.getCell('E1').value = { formula: 'A1-A1', result: 0 };
  summary.getCell('F1').value = { formula: 'IF(A1=40,"更新","原值")', result: '原值' };
  summary.getCell('G1').value = { formula: '1E100', result: 1e100 };
  await workbook.xlsx.writeFile(file);
  const original = await fs.readFile(file);

  const source = await run('read', { file, sheet: '价格', range: 'A2:B2' });
  assert.deepEqual(source.rows[0].cells.map(cell => cell.value), ['0007', 25]);
  const args = { file, signature: source.signature, sheet: '价格', edits: [{ cell: 'B2', value: 40 }] };
  const preview = await run('edit', args);
  assert.equal(preview.before[0].value, 25);
  assert.equal(preview.after[0].value, 40);
  const change = await run('edit', { ...args, output });
  assert.equal(change.formulas, 7);
  assert.equal(change.errorCount, 1);
  assert.deepEqual(change.diagnostics, [{ sheet: 'Sheet1', cell: 'C1', error: '#DIV/0!' }]);
  assert.deepEqual(await fs.readFile(file), original);

  const calculated = await run('read', { file: output, sheet: 'Sheet1', range: 'A1:G1' });
  assert.deepEqual(calculated.sheets.map(sheet => sheet.name), ['价格', 'Sheet1']);
  assert.deepEqual(calculated.rows[0].cells.map(cell => cell.value), [40, 40, null, false, 0, '更新', 1e100]);
  assert.equal(calculated.rows[0].cells[2].error, '#DIV/0!');
  const saved = new ExcelJS.Workbook();
  await saved.xlsx.readFile(output);
  assert.equal(saved.getWorksheet('价格').getCell('B2').numFmt, '0.00');
  assert.equal(saved.getWorksheet('价格').getCell('B2').font.bold, true);
});

test('bounded reads, stale signatures, editable CSV, and exact arithmetic', async () => {
  const dir = await workspace();
  const file = path.join(dir, '数据.csv');
  const updated = path.join(dir, '副本.csv');
  await fs.writeFile(file, '\uFEFF代号,备注\r\n0007,"甲,乙"\r\n0008,预算\r\n');
  const found = await run('read', { file, query: '预算' });
  assert.deepEqual(found.rows.map(row => row.number), [3]);
  assert.equal((await run('read', { file, range: 'A2:B2' })).rows[0].cells[1].value, '甲,乙');
  assert.match((await execute({ operation: 'read', input: { file, range: 'A1:Z1000' } })).error, /400 cells/);
  const legacy = path.join(dir, '旧版.csv');
  await fs.writeFile(legacy, Buffer.from('\uFEFF预算,120\r\n', 'utf16le'));
  assert.equal((await run('read', { file: legacy, range: 'A1' })).rows[0].cells[0].value, '预算');
  await fs.writeFile(legacy, Buffer.from([0xb1, 0xb8, 0xd7, 0xa2, 0x0a]));
  assert.equal((await run('read', { file: legacy, range: 'A1' })).rows[0].cells[0].value, '备注');

  await run('edit', { file, output: updated, signature: found.signature, sheet: 'Sheet1', edits: [{ cell: 'B2', value: '丙\n丁' }] });
  assert.equal((await run('read', { file: updated, range: 'B2' })).rows[0].cells[0].value, '丙\n丁');
  await fs.appendFile(file, '0009,变动\r\n');
  const stale = await execute({ operation: 'edit', input: { file, signature: found.signature, edits: [{ cell: 'B2', value: 12 }] } });
  assert.equal(stale.ok, false);
  assert.equal(stale.kind, 'conflict');
  assert.match(stale.error, /changed/);

  const created = path.join(dir, 'new.xlsx');
  const receipt = await run('create', { format: 'xlsx', output: created, edits: [{ cell: 'A1', formula: '=1+1' }] });
  assert.equal(receipt.verified[0].value, 2);
  const recalculated = await run('recalculate', { file: created, signature: receipt.signature, output: path.join(dir, 'recalculated.xlsx') });
  assert.equal(recalculated.formulas, 1);
  assert.equal((await run('calculate', { expression: '-(1.25 - 1) * 4 + 0.1 + 0.2' })).text, '-0.7');
  assert.equal((await execute({ operation: 'calculate', input: { expression: '2/0' } })).ok, false);
});
