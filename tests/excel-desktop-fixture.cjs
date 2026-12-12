'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createInterface } = require('node:readline');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');

async function withExcelFixture(folder, verify) {
  const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'excel-desktop-fixture.ps1'), '-Directory', folder], { windowsHide: true });
  const reader = createInterface({ input: child.stdout });
  const lines = reader[Symbol.asyncIterator]();
  let stderr = '';
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-3000); });
  child.stdin.on('error', () => {});
  const exited = new Promise(resolve => {
    child.once('exit', resolve);
    child.once('error', error => { stderr = error.message; resolve(); });
  });
  async function reply(command) {
    if (command) child.stdin.write(command + '\n');
    let timer;
    try {
      const line = await Promise.race([lines.next(), new Promise(resolve => { timer = setTimeout(() => resolve({ done: true }), 15000); })]);
      if (line.done) throw new Error('The Excel fixture did not reply. ' + stderr);
      return JSON.parse(line.value);
    } finally {
      clearTimeout(timer);
    }
  }
  try {
    await verify(await reply(), reply);
  } finally {
    child.stdin.end('quit\n');
    let timer;
    await Promise.race([exited, new Promise(resolve => { timer = setTimeout(resolve, 8000); })]);
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill();
    reader.close();
  }
}

async function verifyExcelDesktopEdition(page, folder, { projectId, sourceId }) {
  await withExcelFixture(folder, async (fixture, command) => {
    const sourceBytes = await fs.readFile(fixture.file);
    await page.evaluate(async () => {
      if ($('#small-dialog').open) await closeSmall();
      navigate('works');
    });
    await page.locator(`[data-project-card="${projectId}"] [data-project-open]`).press('Enter');
    await page.locator('[data-project-report-new]').press('Enter');
    const form = page.locator('[data-project-report-form]');
    await form.locator('[name=label]').fill('Excel 选区第 2 周');
    const panel = form.locator('[data-excel-intake]');
    await panel.locator('summary').press('Enter');
    await panel.locator('[data-excel-find]').press('Enter');
    const windows = panel.locator('[data-excel-window]');
    await windows.locator(`option[value="${fixture.window}"]`).waitFor({ state: 'attached' });
    assert.notEqual(fixture.window, fixture.other);
    await windows.locator(`option[value="${fixture.other}"]`).waitFor({ state: 'attached' });
    await windows.selectOption(fixture.window);
    const preview = panel.locator('[data-excel-preview]');
    const save = panel.locator('[data-excel-save]');

    assert.equal((await command('hide')).hidden, true);
    await preview.press('Enter');
    await panel.locator('[role=status]').filter({ hasText: '隐藏行列' }).waitFor();
    assert(await save.isDisabled());
    assert.equal((await command('show')).hidden, false);
    await preview.press('Enter');
    await panel.getByText(/Budget!A2:F5/).waitFor();
    const grid = panel.locator('[data-excel-grid]');
    await grid.getByText('91', { exact: true }).waitFor();
    assert.doesNotMatch(await grid.innerText(), /Outside the selection|Other workbook/);
    const change = await command('edit');
    assert.equal(change.value, 94);
    assert.equal(change.saved, false);
    await save.press('Enter');
    await panel.locator('[role=status]').filter({ hasText: 'Excel 选区已有变化' }).waitFor();
    assert.equal(await page.evaluate(() => state.items.filter(item => item.sourceInfo?.kind === 'excel').length), 0);

    await preview.press('Enter');
    await grid.getByText('94', { exact: true }).waitFor();
    await page.screenshot({ path: path.join(folder, 'excel-selection-preview.png') });
    await save.press('Enter');
    await panel.locator('[role=status]').filter({ hasText: '已保存并选为本期表格' }).waitFor();
    const selected = await form.locator('[name=nextSourceId]').inputValue();
    const item = await page.evaluate(id => byId(id), selected);
    assert.equal(item.sourceInfo.kind, 'excel');
    assert.equal(item.sourceInfo.workbook, fixture.workbook);
    assert.equal(item.sourceInfo.range, 'A2:F5');
    assert.equal(item.sourceInfo.sheet, 'Budget');
    assert.equal(item.collection, 'Inbox');
    assert.equal(await form.locator('[name=label]').inputValue(), 'Excel 选区第 2 周');
    assert(!Number.isNaN(Date.parse(item.sourceInfo.captured)));
    await form.locator('[data-project-capture-origin]').getByText(/Budget!A2:F5/).waitFor();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(item.path);
    const sheet = workbook.getWorksheet('Budget');
    assert.equal(sheet.getCell('A1').value, null);
    assert.equal(sheet.getCell('B4').value, 94);
    assert.equal(sheet.getCell('B4').formula, undefined);
    assert.equal(sheet.getCell('C3').value, '0012');
    assert.equal(sheet.getCell('D3').value, '=2+2');
    assert.equal(sheet.getCell('E3').value instanceof Date, true);
    assert.deepEqual(sheet.getCell('F3').value, { error: '#DIV/0!' });

    await form.locator('[data-project-report-rebind] summary').press('Enter');
    for (const field of await form.locator('[data-rebind-sheet]').all()) await field.fill('Budget');
    for (const field of await form.locator('[data-rebind-range]').all()) {
      if (await field.inputValue() === 'A1:B3') await field.fill('A2:B4');
    }
    await form.locator('[type=submit]').press('Enter');
    const review = page.locator('[data-project-report-review]');
    await review.getByText(/Budget!A2:F5/).waitFor();
    assert.match(await review.innerText(), /Budget!B4[\s\S]*94/);
    await review.locator('[data-project-report-apply]').press('Enter');
    const history = page.locator('[data-project-report-history]');
    await history.locator('[data-project-period]').getByText('Excel 选区第 2 周', { exact: true }).waitFor();
    const report = await page.evaluate(id => native('projectSpreadsheetState', { projectId: id }), projectId);
    assert.equal(report.periods[0].source.id, selected);
    const files = await page.evaluate(ids => ids.map(byId), report.periods[0].files.map(file => file.id));
    assert.equal(files.length, 2);
    for (const file of files) {
      const zip = await JSZip.loadAsync(await fs.readFile(file.path));
      const part = file.ext === 'DOCX' ? 'word/document.xml' : 'ppt/slides/slide1.xml';
      assert.match(await zip.file(part).async('string'), /94/);
    }
    await history.locator('[data-project-report-undo]').press('Enter');
    await history.locator('[data-project-period]').waitFor({ state: 'hidden' });
    assert.equal((await page.evaluate(id => native('projectSpreadsheetState', { projectId: id }), projectId)).sources[0].file.id, sourceId);
    assert.deepEqual(await fs.readFile(fixture.file), sourceBytes);
    assert.equal((await command('state')).saved, false);
  });
  console.log('PASS: real Excel workbook windows, bounded preview, stale and hidden selection rejection, typed export, delivery and undo.');
}

module.exports = { verifyExcelDesktopEdition };
