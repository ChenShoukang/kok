'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('./browser.cjs');

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return 'http://127.0.0.1:' + server.address().port;
}

function fixture(outside) {
  return [
    '<!doctype html><title>Verification form</title><main>',
    '<label>Name <input id="name" placeholder="Name"></label>',
    '<input type="password" value="PASSWORD_VALUE_CANARY"><input type="file">',
    '<label>Style <select id="style" aria-label="Style"><option value="brief">Brief</option><option value="formal">Formal</option></select></label>',
    '<button id="greet" type="button">Greet</button><button id="mark" type="button">Mark</button>',
    '<p id="result">Ready</p><p id="storage"></p><p id="cookie"></p>',
    '<img alt="" src="' + outside + '/image"><iframe title="Header fixture" src="' + outside + '/frame"></iframe>',
    '<script>',
    'document.querySelector("#storage").textContent = localStorage.getItem("verification") || "New session";',
    'document.addEventListener("click", event => {',
    '  if (event.target.id === "greet") {',
    '    fetch("/greet", { method: "POST" }).then(() => fetch("/cookie-state")).then(response => response.text()).then(cookie => {',
    '      localStorage.setItem("verification", "Saved in first task");',
    '      document.querySelector("#storage").textContent = localStorage.getItem("verification");',
    '      document.querySelector("#cookie").textContent = cookie;',
    '      setTimeout(() => document.querySelector("#result").textContent = "Hello " +',
    '        document.querySelector("#name").value + " (" + document.querySelector("#style").value + ")", 60);',
    '    });',
    '  }',
    '  if (event.target.id === "mark") {',
    '    fetch("/mark", { method: "POST" }).then(() => document.querySelector("#result").textContent = "Marked locally");',
    '  }',
    '});',
    '</script></main>'
  ].join('\n');
}

function observation(receipts) {
  const state = receipts.findLast(row => row.result?.sessionId && row.result?.pageVersion)?.result;
  assert(state, 'The preceding browser tool must return a current observation.');
  return state;
}

function action(label, operation, extra = {}) {
  return receipts => {
    const state = observation(receipts);
    const element = state.controls.find(control => control.label === label);
    assert(element, 'The browser must observe the ' + label + ' control.');
    return { name: 'browser_action', args: { sessionId: state.sessionId, pageVersion: state.pageVersion,
      elementId: element.elementId, action: operation, ...extra } };
  };
}

(async () => {
  assert(process.env.KOK_TEST_CDP_ENDPOINT, 'Run tools/test-electron.ps1 -Suites agent-browser.');
  const profile = process.env.KOK_TEST_PROFILE;
  const workspace = path.join(profile, 'workspace');
  await fs.mkdir(workspace, { recursive: true });
  let blockedHits = 0;
  const outside = http.createServer((_request, response) => { blockedHits++; response.end('Outside origin'); });
  const html = fixture(await listen(outside));
  const visits = [], actions = [];
  const website = http.createServer((request, response) => {
    if (request.url === '/verify') {
      visits.push(request.headers.cookie || '');
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
    } else if (request.url === '/cookie-state') {
      response.end(request.headers.cookie === 'verified=1' ? 'Fixture cookie recorded' : 'Fixture cookie missing');
    } else if (request.method === 'POST' && ['/greet', '/mark'].includes(request.url)) {
      actions.push(request.url);
      response.writeHead(200, { 'set-cookie': 'verified=1; HttpOnly; Path=/; SameSite=Strict' }).end('ok');
    } else response.writeHead(404).end();
  });
  const origin = await listen(website), url = origin + '/verify';
  const requests = [];
  let script, step = 0, modelError;
  const model = http.createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      requests.push(body);
      const receipts = body.messages.filter(message => message.role === 'tool').map(message => {
        try { return JSON.parse(message.content); } catch { return {}; }
      });
      const instruction = script[step++];
      assert(instruction !== undefined, 'The model requested an unexpected extra turn.');
      const call = typeof instruction === 'function' ? instruction(receipts) : instruction;
      const delta = call ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
        function: { name: call.name, arguments: JSON.stringify(call.args) } }] } : { role: 'assistant', content: '已读取本地网页的实际状态。' };
      const event = { id: randomUUID(), object: 'chat.completion.chunk', model: 'browser-fixture',
        choices: [{ index: 0, delta, finish_reason: call ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 30 } };
      response.writeHead(200, { 'content-type': 'text/event-stream' }).end('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n\n');
    } catch (error) {
      modelError = error;
      response.writeHead(500).end('fixture error');
    }
  });
  const endpoint = await listen(model) + '/v1';
  const open = { name: 'open_browser', args: { url } };
  const read = (expected, timeoutSeconds = 3) => receipts => ({ name: 'read_browser',
    args: { sessionId: observation(receipts).sessionId, waitForText: expected, timeoutSeconds } });

  let browser, page;
  const seen = new Set();
  try {
    browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
    page = browser.contexts()[0].pages().find(candidate => candidate.url().startsWith('https://app.kok.local'));
    await page.waitForFunction(() => !$('#startup'));
    await page.evaluate(async ({ endpoint, workspace }) => {
      await native('saveAiConfig', { endpoint, model: 'browser-fixture', clearKey: true, automatic: false });
      await native('agentWorkspaceSave', { enabled: true, root: workspace, sandbox: false });
      await refresh();
      navigate('agent');
    }, { endpoint, workspace });
    assert((await page.evaluate(() => native('bridge.ping'))).pid > 0);
    await assert.rejects(() => page.evaluate(() => native('bridge.agentToolReply', { ticket: 'outside-bridge' })), /library window/);

    async function start(goal, steps) {
      script = steps;
      step = 0;
      await page.evaluate(async () => {
        await AgentUi.newSession();
        Object.assign(AgentUi.state, { skill: '', intent: 'assist', protocol: 'auto', scope: 'all', approvalPolicy: 'task', requestLimit: 10 });
        AgentUi.render();
      });
      await page.locator('#agent-input').fill(goal);
      await page.locator('.agent-send').press('Enter');
    }

    async function approval(tool) {
      const input = { tool, seen: [...seen] };
      const handle = await page.waitForFunction(({ tool, seen }) => {
        const message = AgentUi.state.messages.find(row => row.tool === tool && row.status === 'pending' && !seen.includes(row.id));
        return message && { id: message.id, args: message.args };
      }, input);
      const message = await handle.jsonValue();
      await handle.dispose();
      seen.add(message.id);
      return { message, approve: () => page.locator('[data-agent-run="' + message.id + '"]').press('Enter') };
    }

    async function guest() {
      for (let attempt = 0; attempt < 100; attempt++) {
        const found = browser.contexts().flatMap(context => context.pages()).find(candidate => candidate.url() === url);
        if (found) return found;
        await delay(50);
      }
      throw new Error('The verification page did not open as an Electron target.');
    }

    async function finished(status, checkSteps = true) {
      await page.waitForFunction(() => AgentUi.state.watch && !AgentUi.state.job);
      if (modelError) throw modelError;
      const task = await page.evaluate(() => native('agentTaskRead', { taskId: AgentUi.state.watch }));
      assert.equal(task.status, status, task.error || JSON.stringify(task.calls));
      if (checkSteps) assert.equal(step, script.length);
      return task;
    }

    await start('在本地验证浏览器填写 Ada，选择正式称呼，点击 Greet 并核对实际问候。', [
      open, action('Name', 'fill', { text: 'Ada' }), action('Style', 'select', { text: 'formal' }),
      action('Greet', 'click', { waitForText: 'Hello Ada (formal)' }), read('Hello Ada (formal)'), null
    ]);
    const opening = await approval('open_browser');
    assert.deepEqual(visits, []);
    assert(!browser.contexts().flatMap(context => context.pages()).some(candidate => candidate.url() === url));
    for (const option of ['batch', 'grant']) {
      await assert.rejects(() => page.evaluate(({ callId, option }) => native('agentTaskDecide', {
        taskId: AgentUi.state.watch, callId, approve: true, [option]: true
      }), { callId: opening.message.id, option }), /逐项确认|不能授予本任务许可/);
    }
    assert.deepEqual(visits, []);
    await opening.approve();
    const filling = await approval('browser_action');
    assert.deepEqual([filling.message.args.origin, filling.message.args.targetLabel, filling.message.args.text], [origin, 'input · Name', 'Ada']);
    const firstWindow = await guest();
    assert.deepEqual(await firstWindow.evaluate(() => [typeof require, typeof process, typeof window.kokWebview]),
      ['undefined', 'undefined', 'undefined']);
    assert.equal(await firstWindow.locator('#name').inputValue(), '');
    await filling.approve();
    const selecting = await approval('browser_action');
    assert.equal(await firstWindow.locator('#name').inputValue(), 'Ada');
    assert.equal(await firstWindow.locator('#style').inputValue(), 'brief');
    await selecting.approve();
    const clicking = await approval('browser_action');
    assert.equal(await firstWindow.locator('#style').inputValue(), 'formal');
    assert.deepEqual(actions, []);
    await clicking.approve();
    const first = await finished('completed');
    const original = first.messages.find(message => message.tool === 'open_browser').result;
    const browserActions = first.messages.filter(message => message.tool === 'browser_action');
    assert.deepEqual(browserActions.slice(0, 2).map(message => message.result.valueVerified), [true, true]);
    assert.equal(browserActions[2].result.conditionVerified, true);
    const readBack = first.messages.find(message => message.tool === 'read_browser').result;
    assert(readBack.pageVersion > browserActions[2].result.pageVersion && readBack.conditionVerified);
    assert.match(readBack.text, /Hello Ada \(formal\)/);
    assert.match(readBack.text, /Saved in first task/);
    assert.match(readBack.text, /Fixture cookie recorded/);
    assert.deepEqual(original.controls.map(control => control.label), ['Name', 'Style', 'Greet', 'Mark']);
    await firstWindow.waitForEvent('close', { timeout: 5000 }).catch(error => { if (!firstWindow.isClosed()) throw error; });
    assert.deepEqual(actions, ['/greet']);

    await start('重新打开本地验证浏览器，检查会话隔离、审批时的控件状态和页面读回。', [
      open, { name: 'read_browser', args: { sessionId: original.sessionId } }, action('Greet', 'click'),
      read('New session'), action('Mark', 'click', { waitForText: 'Unexpected result marker' }), action('Mark', 'click'),
      { name: 'open_browser', args: { url: url.replace('127.0.0.1', 'localhost') } }, null
    ]);
    await (await approval('open_browser')).approve();
    const staleProposal = await approval('browser_action');
    const secondWindow = await guest();
    assert.equal(await secondWindow.locator('#storage').textContent(), 'New session');
    assert.notEqual(staleProposal.message.args.sessionId, original.sessionId);
    assert.deepEqual(visits, ['', '']);
    await secondWindow.locator('#greet').evaluate(button => button.replaceWith(button.cloneNode(true)));
    await staleProposal.approve();
    const marker = await approval('browser_action');
    assert.deepEqual(actions, ['/greet']);
    await marker.approve();
    const closing = await approval('browser_action');
    await secondWindow.close();
    await closing.approve();
    const second = await finished('partial');
    const failures = second.messages.filter(message => message.status === 'failed');
    assert(failures.some(message => message.tool === 'read_browser' && /会话不存在或不属于当前任务/.test(message.error)));
    assert(failures.some(message => message.id === staleProposal.message.id && /观察已过期/.test(message.error)));
    const applied = failures.find(message => message.id === marker.message.id).result;
    assert(applied.actionApplied && !applied.conditionVerified && applied.text.includes('Marked locally'));
    assert(failures.some(message => message.id === closing.message.id && /会话不存在或不属于当前任务/.test(message.error)));
    assert(failures.some(message => message.tool === 'open_browser' && /明确的本机 HTTP 地址/.test(message.error)));
    assert.deepEqual(actions, ['/greet', '/mark']);

    await start('打开本地验证浏览器并等待确认文字。', [open, read('A result that will not appear', 15)]);
    await (await approval('open_browser')).approve();
    const stoppedWindow = await guest();
    await page.waitForFunction(() => AgentUi.state.messages.some(message => message.tool === 'read_browser' && message.status === 'running'));
    const taskId = await page.evaluate(() => AgentUi.state.watch);
    await page.locator('[data-agent-stop]').press('Enter');
    await stoppedWindow.waitForEvent('close', {timeout:5000}).catch(error => { if (!stoppedWindow.isClosed()) throw error; });
    await page.waitForFunction(async id => (await native('agentTaskRead', { taskId: id })).status === 'stopped', taskId);

    assert.equal(blockedHits, 0);
    assert.doesNotMatch(JSON.stringify(requests), /PASSWORD_VALUE_CANARY/);

    await fs.writeFile(path.join(profile, 'browser-validation.json'), JSON.stringify({
      passed: true, engine: 'Electron', approvals: seen.size, actionReadback: readBack.text, requestCount: requests.length,
      individualApproval: true, sameOriginStorageIsolated: true, otherTaskSessionRejected: true, crossOriginRequests: blockedHits,
      staleControlRejected: true, missedConditionKeptReadback: true, terminalAndManualClose: true, stopClosedInFlightRead: true
    }, null, 2));
    console.log('PASS: Electron browser session and storage isolation, individual approvals, real fill/select/click read-back, stale control and closed session rejection.');
  } catch (error) {
    if (page) await page.screenshot({ path: path.join(profile, 'browser-failure.png') }).catch(() => {});
    throw modelError || error;
  } finally {
    if (browser) await browser.close();
    await Promise.all([model, website, outside].map(server => {
      server.closeAllConnections();
      return new Promise(resolve => server.close(resolve));
    }));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
