'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const { chromium } = require('./browser.cjs');
const { execute } = require('../dist/kok/runtime/research/spreadsheet.cjs');

async function chartParts(bytes, expectedType) {
  const packageFile = await JSZip.loadAsync(bytes);
  const chartPart = Object.keys(packageFile.files).find(name => /^ppt\/charts\/kok-.*\.xml$/.test(name));
  const linkedWorkbook = Object.keys(packageFile.files).find(name => /^ppt\/embeddings\/kok-.*\.xlsx$/.test(name));
  assert(chartPart && linkedWorkbook);
  const chartXml = await packageFile.file(chartPart).async('string');
  assert.match(chartXml, new RegExp('<c:' + expectedType + 'Chart>'));
  assert.match(chartXml, /<c:externalData r:id=/);
  const slideXml = await packageFile.file('ppt/slides/slide1.xml').async('string');
  assert.match(slideXml, /<c:chart r:id=/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await packageFile.file(linkedWorkbook).async('nodebuffer'));
  return { packageFile, chartXml, slideXml, workbook: workbook.getWorksheet('Sheet1') };
}

async function main() {
  assert(process.env.KOK_TEST_PROFILE, 'Run tools/test-electron.ps1 -Suites spreadsheet-links.');
  const folder = path.resolve(process.env.KOK_TEST_PROFILE);
  const source = path.join(folder, '预算.xlsx');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('预算');
  sheet.addRows([['项目', '金额'], ['纸张', 10], ['笔', 20]]);
  sheet.getCell('B4').value = { formula: 'SUM(B2:B3)', result: 30 };
  await workbook.xlsx.writeFile(source);
  let sourceId;
  let turn = 0;
  let browser;
  let page;
  const errors = [];
  const fixtureErrors = [];
  const model = http.createServer((request, response) => {
    let raw = '';
    request.on('data', chunk => { raw += chunk; });
    request.on('end', () => {
      try {
        const body = JSON.parse(raw);
        const link = '{{sheet:' + sourceId + '!预算!B4}}';
        const actions = [
          ['read_spreadsheet', { id: sourceId, sheet: '预算', range: 'A1:B4' }],
          ['create_document', { name: '预算报告', format: 'docx', text: '# 预算\n\n合计为 ' + link + ' 元。\n\n备注保留。' }],
          ['create_presentation', { title: '预算演示', slides: [{ title: '支出概览', subtitle: '合计 ' + link + ' 元',
            notes: '保留的演讲备注', sheet_chart: { id: sourceId, sheet: '预算', range: 'A1:B3', type: 'column' } }] }]
        ];
        const action = actions[turn++];
        if (action) assert(body.tools.some(tool => tool.function.name === action[0]));
        const delta = action ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
          function: { name: action[0], arguments: JSON.stringify(action[1]) } }] }
          : { role: 'assistant', content: '预算报告和一页演示已生成，图表与合计引用预算工作表。' };
        const chunk = { id: randomUUID(), object: 'chat.completion.chunk', model: 'links-fixture',
          choices: [{ index: 0, delta, finish_reason: action ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 40 } };
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n');
      } catch (error) {
        fixtureErrors.push(error.stack);
        response.writeHead(500);
        response.end('fixture failed');
      }
    });
  });
  await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
  try {
    browser = await chromium.connectOverCDP('http://127.0.0.1:9225');
    page = browser.contexts()[0].pages().find(view => view.url().startsWith('https://app.kok.local'));
    page.setDefaultTimeout(30000);
    page.on('pageerror', error => errors.push(error.message));
    const cdp = await page.context().newCDPSession(page);
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await cdp.send('Input.dispatchDragEvent', { type, x: 500, y: 300, data: { items: [], files: [source], dragOperationsMask: 1 } });
    }
    await page.waitForFunction(() => state.items.some(item => item.ext === 'XLSX'));
    sourceId = await page.evaluate(() => state.items.find(item => item.ext === 'XLSX').id);
    await page.evaluate(async ({ endpoint, id }) => {
      await native('saveAiConfig', { endpoint, model: 'links-fixture', clearKey: true, automatic: false });
      navigate('agent');
      await AgentUi.newSession();
      Object.assign(AgentUi.state, { skill: '', intent: 'assist', protocol: 'auto', scope: 'selected', context: [id], requestLimit: 10 });
      AgentUi.render();
    }, { endpoint: 'http://127.0.0.1:' + model.address().port + '/v1', id: sourceId });
    await page.locator('#agent-input').fill('创建 DOCX 预算报告，并制作 1 页 PPT。引用工作表选区 A1:B4，生成可编辑柱状图并引用 B4 的合计。');
    await page.locator('.agent-send').click();
    for (const tool of ['create_document', 'create_presentation']) {
      await page.waitForFunction(name => AgentUi.state.messages.some(message => message.tool === name && message.status === 'pending'), tool);
      const call = await page.evaluate(name => AgentUi.state.messages.find(message => message.tool === name && message.status === 'pending'), tool);
      assert.match(call.afterText, /预算!B4\n30/);
      await page.locator('[data-agent-run="' + call.id + '"]').click();
    }
    await page.waitForFunction(() => !AgentUi.state.job);
    const finished = await page.evaluate(() => native('agentTaskRead', { taskId: AgentUi.state.watch }));
    assert.equal(finished.status, 'completed', finished.error);
    await page.evaluate(async id => { await refresh(); await openItem(id, { play: false }); }, sourceId);
    await page.locator('[data-sheet-chart]').click();
    assert(await page.locator('[data-sheet-undo]').isHidden());
    await page.locator('[data-create-sheet-chart] [name=range]').fill('A1:B3');
    await page.locator('[data-create-sheet-chart] [name=title]').fill('预算占比');
    await page.locator('[data-create-sheet-chart] [name=type]').selectOption('pie');
    await page.locator('[data-create-sheet-chart] [type=submit]').click();
    await page.locator('#ppt-slide kok-spreadsheet-chart canvas').waitFor();
    assert(await page.locator('[data-ppt-action=save]').isHidden());
    await page.screenshot({ path: path.join(folder, 'native-chart-preview.png') });

    const artifacts = await page.evaluate(() => state.items.filter(item => ['DOCX', 'PPTX'].includes(item.ext)));
    assert.equal(artifacts.length, 3);
    const doc = artifacts.find(item => item.ext === 'DOCX');
    const deck = artifacts.find(item => item.name === '预算演示');
    const pie = artifacts.find(item => item.name === '预算占比');
    const before = await Promise.all(artifacts.map(item => fs.readFile(item.path)));
    const original = item => before[artifacts.indexOf(item)];
    const deckBefore = await chartParts(original(deck), 'bar');
    await chartParts(original(pie), 'pie');
    assert.equal(deckBefore.workbook.getCell('B2').value, 10);
    const docBefore = await JSZip.loadAsync(original(doc));
    assert.match(await docBefore.file('word/document.xml').async('string'), /<w:sdt>/);
    assert.equal((await page.evaluate(id => native('documentSource', { id }), doc.id)).linked, true);

    const current = await execute({ operation: 'read', input: { file: source, sheet: '预算', range: 'B2' } });
    assert.equal(current.ok, true, current.error);
    const updated = path.join(folder, '已重算.xlsx');
    const computed = await execute({ operation: 'edit', input: { file: source, signature: current.value.signature,
      output: updated, sheet: '预算', edits: [{ cell: 'B2', value: 35 }] } });
    assert.equal(computed.ok, true, computed.error);
    await fs.copyFile(updated, source);

    await page.evaluate(id => openItem(id, { play: false }), sourceId);
    await page.locator('[data-sheet-refresh]:enabled').click();
    const reviewed = page.locator('[data-sheet-refresh-review]');
    await reviewed.waitFor();
    assert.equal(await reviewed.locator('[data-sheet-change]').count(), 4);
    assert.match(await reviewed.innerText(), /55/);
    assert.deepEqual(await Promise.all(artifacts.map(item => fs.readFile(item.path))), before);
    await page.screenshot({ path: path.join(folder, 'linked-refresh-preview.png') });

    const preview = await page.evaluate(id => native('spreadsheetRefreshPreview', { id }), sourceId);
    const lateEdit = await JSZip.loadAsync(original(deck));
    const notes = await lateEdit.file('ppt/notesSlides/notesSlide1.xml').async('string');
    lateEdit.file('ppt/notesSlides/notesSlide1.xml', notes.replace('保留的演讲备注', '外部追加的演讲备注'));
    const manuallyEdited = await lateEdit.generateAsync({ type: 'nodebuffer' });
    await fs.writeFile(deck.path, manuallyEdited);
    await assert.rejects(page.evaluate(args => native('spreadsheetRefreshApply', args), { id: sourceId, signature: preview.signature }), /关联内容已修改/);
    assert.deepEqual(await fs.readFile(doc.path), original(doc));
    await page.evaluate(() => closeSmall());
    await page.locator('[data-sheet-refresh]').click();
    await page.locator('[data-sheet-refresh-apply]').click();
    await page.locator('[data-sheet-undo]').waitFor();

    const docAfter = await page.evaluate(id => native('documentSource', { id }), doc.id);
    assert.match(docAfter.text, /合计为\s*55\s*元/);
    const deckAfter = await chartParts(await fs.readFile(deck.path), 'bar');
    assert.match(deckAfter.slideXml, />55</);
    assert.equal(deckAfter.workbook.getCell('B2').value, 35);
    assert.match(await deckAfter.packageFile.file('ppt/notesSlides/notesSlide1.xml').async('string'), /外部追加的演讲备注/);
    const pieAfter = await chartParts(await fs.readFile(pie.path), 'pie');
    assert.equal(pieAfter.workbook.getCell('B2').value, 35);
    for (const artifact of artifacts) {
      const history = await page.evaluate(id => native('documentVersions', { id }), artifact.id);
      assert(history.versions.some(row => row.available && !row.current));
    }

    await page.locator('[data-sheet-undo]').click();
    await page.locator('[data-sheet-undo]').waitFor({ state: 'hidden' });
    assert.deepEqual(await fs.readFile(deck.path), manuallyEdited);
    assert.deepEqual(await fs.readFile(doc.path), original(doc));
    assert.deepEqual(await fs.readFile(pie.path), original(pie));
    assert.deepEqual(errors, []);
    assert.deepEqual(fixtureErrors, []);
    console.log('Linked spreadsheet Electron suite passed: native charts, embedded workbook, DOCX/PPTX text bindings, stale review, conflict and whole-batch undo.');
  } catch (error) {
    if (page) {
      await page.screenshot({ path: path.join(folder, 'links-failure.png') }).catch(() => {});
      const task = await page.evaluate(() => AgentUi.state.watch && native('agentTaskRead', { taskId: AgentUi.state.watch })).catch(() => null);
      await fs.writeFile(path.join(folder, 'links-failure.json'), JSON.stringify({ task, errors, fixtureErrors, turn }, null, 2));
    }
    throw error;
  } finally {
    if (browser) await browser.close();
    model.closeAllConnections();
    await new Promise(resolve => model.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
