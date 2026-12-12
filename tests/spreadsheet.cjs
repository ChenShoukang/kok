'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const ExcelJS = require('exceljs');
const { chromium } = require('./browser.cjs');

async function main() {
  assert(process.env.KOK_TEST_PROFILE, 'Run this suite with tools/test-electron.ps1.');
  const folder = path.resolve(process.env.KOK_TEST_PROFILE);
  const file = path.join(folder, '预算.xlsx');
  const csv = path.join(folder, '物料.csv');
  const book = new ExcelJS.Workbook();
  const inputs = book.addWorksheet('预算');
  inputs.addRows([['名称', '单价'], ['纸张', 10], ['其他', 2]]);
  book.addWorksheet('汇总').getCell('A1').value = { formula: "SUM('预算'!B2:B3)", result: 12 };
  await book.xlsx.writeFile(file);
  await fs.writeFile(csv, '编号,物料\n0007,蓝色文件夹\n');
  const sourceBytes = await fs.readFile(file);
  const errors = [];
  const fixtureErrors = [];
  let sourceId;
  let copyId;
  let turn = 0;
  let stale = false;
  let lastTaskId;
  let browser;
  let page;

  const model = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      try {
        const body = JSON.parse(raw);
        const receipts = body.messages.filter(message => message.role === 'tool')
          .map(message => JSON.parse(message.content)).filter(record => record?.result);
        const last = receipts.at(-1)?.result;
        let call;
        if (turn === 0) call = { name: 'read_spreadsheet', args: { id: sourceId, sheet: '预算', range: 'A1:B3' } };
        if (turn === 1) call = { name: 'edit_spreadsheet', args: { id: sourceId, signature: last.signature, sheet: '预算', edits: [{ cell: 'B2', value: 35 }] } };
        if (!stale && turn === 2) {
          assert.equal(last.created, true);
          copyId = last.id;
          call = { name: 'edit_spreadsheet', args: { id: copyId, signature: last.signature, sheet: '预算', edits: [{ cell: 'B2', value: 40 }] } };
        }
        if (!stale && turn === 3) call = { name: 'recalculate_sheet', args: { id: copyId, signature: last.signature } };
        if (!stale && turn === 4) {
          call = { name: 'create_spreadsheet', args: { name: '报价清单', format: 'csv', edits: [{ cell: 'A1', value: '报价' }, { cell: 'A2', value: 40 }] } };
        }
        if (call) assert(body.tools.some(tool => tool.function.name === call.name), call.name + ' must be available through automatic tool selection');
        turn++;
        const delta = call ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.args) } }] }
          : { role: 'assistant', content: stale ? '源表已改变，需要重新读取。' : '表格更新并回读完成。' };
        const chunk = { id: randomUUID(), object: 'chat.completion.chunk', model: 'spreadsheet-fixture',
          choices: [{ index: 0, delta, finish_reason: call ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 40 } };
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n');
      } catch (error) {
        fixtureErrors.push(error.stack);
        res.writeHead(500);
        res.end('fixture failed');
      }
    });
  });
  await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
  try {
    browser = await chromium.connectOverCDP('http://127.0.0.1:9225');
    page = browser.contexts()[0].pages().find(page => page.url().startsWith('https://app.kok.local'));
    page.setDefaultTimeout(20000);
    page.on('pageerror', error => errors.push(error.message));
    const session = await page.context().newCDPSession(page);
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await session.send('Input.dispatchDragEvent', { type, x: 500, y: 300,
        data: { items: [], files: [file, csv], dragOperationsMask: 1 } });
    }
    await page.waitForFunction(() => state.items.some(item => item.ext === 'XLSX') && state.items.some(item => item.ext === 'CSV'));
    const items = await page.evaluate(() => state.items);
    sourceId = items.find(item => item.ext === 'XLSX').id;
    await page.evaluate(id => openItem(id, { play: false }), sourceId);
    await page.locator('[data-sheet="汇总"]').click();
    await page.waitForFunction(() => document.querySelector('.spreadsheet-grid table')?.getAttribute('aria-label') === '汇总');
    await page.locator('[data-cell="A1"]').click();
    assert.match(await page.locator('.spreadsheet-details').innerText(), /12.*=SUM\('预算'!B2:B3\)/s);
    await page.screenshot({ path: path.join(folder, 'workbook-preview.png') });
    await page.evaluate(id => openItem(id), items.find(item => item.ext === 'CSV').id);
    await page.locator('.spreadsheet-search input').fill('蓝色');
    await page.locator('.spreadsheet-search button').click();
    await page.waitForFunction(() => document.querySelector('.spreadsheet-grid tbody')?.rows.length === 1);
    assert.equal(await page.locator('[data-cell="A2"]').innerText(), '0007');
    await page.evaluate(async endpoint => {
      await closeViewer();
      await native('saveAiConfig', { endpoint, model: 'spreadsheet-fixture', clearKey: true, automatic: false });
      navigate('agent');
    }, 'http://127.0.0.1:' + model.address().port + '/v1');

    async function start(goal) {
      await page.evaluate(async id => {
        await AgentUi.newSession();
        Object.assign(AgentUi.state, { skill: '', intent: 'assist', protocol: 'auto', scope: 'selected', context: [id], requestLimit: 12 });
        AgentUi.render();
      }, sourceId);
      await page.locator('#agent-input').fill(goal);
      await page.locator('.agent-send').click();
      await page.waitForFunction(() => !!AgentUi.state.watch);
      lastTaskId = await page.evaluate(() => AgentUi.state.watch);
    }
    const snapshot = () => page.evaluate(taskId => native('agentTaskRead', { taskId }), lastTaskId);
    async function approval() {
      await page.waitForSelector('[data-agent-run]');
      const task = await snapshot();
      return task.messages.find(message => message.status === 'pending');
    }
    async function approve(pending) {
      await page.locator('[data-agent-run="' + pending.id + '"]').click();
      await page.waitForFunction(callId => AgentUi.state.messages
        .some(message => message.id === callId && ['done', 'failed'].includes(message.status)), pending.id);
      return (await snapshot()).messages.find(message => message.id === pending.id);
    }

    await start('把所选 XLSX 的预算工作表 B2 改为 35，再把副本的 B2 改为 40，重算公式，最后创建报价清单 CSV。');
    const first = await approval();
    assert.equal(first.tool, 'edit_spreadsheet');
    assert.match(first.beforeText, /预算!B2 = 10/);
    assert.match(first.afterText, /预算!B2 = 35/);
    assert.deepEqual(await fs.readFile(file), sourceBytes);
    assert.equal((await page.evaluate(() => state.items.filter(item => item.ext === 'XLSX'))).length, 1);
    await assert.rejects(page.evaluate(({ taskId, callId }) => native('agentTaskDecide', { taskId, callId, approve: true, batch: true }),
      { taskId: lastTaskId, callId: first.id }), /单独确认/);
    assert.equal((await approve(first)).result.readBackVerified, true);

    const second = await approval();
    assert.equal(second.tool, 'edit_spreadsheet');
    assert.equal(second.args.id, copyId);
    assert.match(second.beforeText, /预算!B2 = 35/);
    assert.equal((await approve(second)).result.created, false);
    const recalculate = await approval();
    assert.equal(recalculate.tool, 'recalculate_sheet');
    assert.equal((await approve(recalculate)).result.formulas, 1);
    const create = await approval();
    assert.equal(create.tool, 'create_spreadsheet');
    const created = await approve(create);
    assert.equal(created.result.created, true);
    await page.waitForFunction(() => !AgentUi.state.job);
    const done = await snapshot();
    assert.equal(done.status, 'completed', done.error);
    assert.equal(done.options.businessVersion, 1);
    assert.deepEqual(await fs.readFile(file), sourceBytes);
    const at = async () => page.evaluate(id => native('spreadsheetRead', { id, sheet: '汇总' }), copyId);
    assert.equal((await at()).rows[0].cells[0].value, 42);
    for (const message of [create, recalculate, second]) {
      await page.evaluate(({ taskId, callId }) => native('agentTaskUndo', { taskId, callId }),
        { taskId: lastTaskId, callId: message.id });
    }
    assert.equal((await at()).rows[0].cells[0].value, 37);
    await page.evaluate(async () => refresh());
    assert.equal(await page.evaluate(id => Boolean(byId(id)), created.result.id), false);

    stale = true;
    turn = 0;
    await start('把所选 XLSX 工作表的 B2 改为 35。');
    const pending = await approval();
    inputs.getCell('B2').value = 25;
    await book.xlsx.writeFile(file);
    const stopped = await approve(pending);
    assert.equal(stopped.status, 'failed');
    assert.equal(stopped.errorKind, 'conflict');
    assert.match(stopped.error, /changed|变化/);
    await page.waitForFunction(() => !AgentUi.state.job);
    await page.evaluate(async () => refresh());
    assert.equal((await page.evaluate(() => state.items.filter(item => item.ext === 'XLSX'))).length, 2);
    assert.deepEqual(errors, []);
    assert.deepEqual(fixtureErrors, []);
    console.log('Spreadsheet Electron suite passed: import, preview, filtering, individually approved writes, formula updates, rollback and stale-source protection.');
  } catch (error) {
    if (page) await page.screenshot({ path: path.join(folder, 'spreadsheet-failure.png') }).catch(() => {});
    const task = lastTaskId && await page?.evaluate(taskId => native('agentTaskRead', { taskId }), lastTaskId).catch(() => null);
    await fs.writeFile(path.join(folder, 'spreadsheet-failure.json'), JSON.stringify({ errors, fixtureErrors, turn, task }, null, 2));
    throw error;
  } finally {
    if (browser) await browser.close();
    model.closeAllConnections();
    await new Promise(resolve => model.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
