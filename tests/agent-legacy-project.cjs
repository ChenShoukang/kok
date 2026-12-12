'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { BridgeClient } = require('../shell/bridge-client.cjs');
const { chromium } = require('./browser.cjs');
const { payload } = require('./agent-fixture.cjs');

const id = () => randomUUID().replaceAll('-', '');
const projectName = '旧版活动项目';
const originalPrompt = '查看活动安排，准备一个改期建议供我确认。';
const first = '日期：周六', nextFirst = '日期：周日';
const second = '签到：纸质', nextSecond = '签到：电子';
const original = '# 活动安排\n\n' + first + '\n' + second;
const read = itemId => ({ tool: 'read_document', args: { id: itemId, max_chars: 2000 } });
const replace = (itemId, before, after) => ({ tool: 'replace_document_text', args: { id: itemId, old_text: before, new_text: after } });
const fixturePath = profile => path.join(profile, 'legacy-project-seed.json');

async function withModel(reply, run) {
  let requests = 0;
  const server = http.createServer(async (request, response) => {
    try {
      let body = '';
      for await (const chunk of request) body += chunk;
      const input = JSON.parse(body);
      const output = reply(input, requests++);
      response.writeHead(200, { 'content-type': output.type });
      response.end(output.text);
    } catch (error) {
      response.writeHead(500);
      response.end(error.message);
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { return await run(`http://127.0.0.1:${server.address().port}/v1`, () => requests); }
  finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

async function seed(profile, executable) {
  const bridge = new BridgeClient({ executable, dataDir: profile, extraArgs: ['--debug', '--test-silent'] });
  const projectId = id(), sessionId = id();
  let item;
  await withModel((request, step) => {
    assert(!request.tools, 'The fixture must run through the retired JSON model loop.');
    const action = step === 0 ? read(item.id) : replace(item.id, first, nextFirst);
    return { type: 'application/json', text: payload(request, { reply: '旧版建议', actions: [action], done: false }) };
  }, async endpoint => {
    await bridge.start();
    try {
      await bridge.call('saveAiConfig', { endpoint, model: 'legacy-project-fixture', clearKey: true, automatic: false });
      item = await bridge.call('createDocument', { name: '活动安排', format: 'md', text: original });
      const operation = await bridge.call('workspaceSave', { kind: 'space', id: projectId, value: {
        id: projectId, kind: 'project', name: projectName, status: 'active', members: [item.id], artifacts: [item.id]
      } });
      await bridge.call('operationApply', { id: operation.id });
      const task = await bridge.call('agentTaskStart', {
        runtime: 'native', protocol: 'json', sessionId, projectId, goal: originalPrompt, requestLimit: 6,
        approvalPolicy: 'each', scope: { mode: 'selected', ids: [item.id] }
      });
      let snapshot, pending;
      for (let attempt = 0; attempt < 100; attempt++) {
        snapshot = await bridge.call('agentTaskRead', { taskId: task.id });
        pending = snapshot.messages.find(message => message.tool === 'replace_document_text' && message.status === 'pending');
        if (pending || !snapshot.running) break;
        await delay(75);
      }
      assert(pending, snapshot.error || 'The old host should leave a proposal waiting for approval.');
      assert.equal(snapshot.options.runtime, 'native');
      assert.equal(await fs.readFile(item.path, 'utf8'), original);
      await bridge.call('agentTaskStop', { taskId: task.id });
      for (let attempt = 0; snapshot.running && attempt < 100; attempt++) {
        await delay(50);
        snapshot = await bridge.call('agentTaskRead', { taskId: task.id });
      }
      assert.equal(snapshot.status, 'stopped');
      const projected = await bridge.call('agentSessionProject', { sessionId });
      assert(projected.messages.some(message => message.role === 'user' && message.content === originalPrompt));
      await fs.writeFile(fixturePath(profile), JSON.stringify({
        projectId, sessionId, itemId: item.id, itemPath: item.path, oldTaskId: task.id, oldCallId: pending.id
      }));
    } finally { await bridge.shutdown(); }
  });
}

async function verify(profile, stage) {
  const { projectId, sessionId, itemId, itemPath, oldTaskId, oldCallId } =
    JSON.parse(await fs.readFile(fixturePath(profile), 'utf8'));
  const recordPath = path.join(profile, 'paused-task.json');
  const pausedRun = stage === 'resume' ? JSON.parse(await fs.readFile(recordPath, 'utf8')) : null;
  if (stage !== 'pause' && stage !== 'resume') throw new Error('Run the legacy project suite through test-electron.ps1.');
  const actions = pausedRun ? [] : [read(itemId), replace(itemId, first, nextFirst), read(itemId), replace(itemId, second, nextSecond)];
  await withModel((request, step) => {
    assert(request.tools?.length, 'The new host should use the TypeScript tool protocol.');
    const call = actions[step];
    const delta = call ? { role: 'assistant', tool_calls: [{ index: 0, id: id(), type: 'function',
      function: { name: call.tool, arguments: JSON.stringify(call.args) } }] } : { role: 'assistant', content: '活动安排已更新。' };
    const chunk = { id: id(), object: 'chat.completion.chunk', model: 'legacy-project-fixture',
      choices: [{ index: 0, delta, finish_reason: call ? 'tool_calls' : 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 30 } };
    return { type: 'text/event-stream', text: 'data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n' };
  }, async (endpoint, requests) => {
    const browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
    const page = browser.contexts()[0].pages().find(view => view.url().startsWith('https://app.kok.local'));
    try {
      page.setDefaultTimeout(15000);
      await page.waitForFunction(() => globalThis.AgentUi?.state.loaded && AgentUi.available());
      const host = await page.evaluate(() => native('bridge.ping'));
      await page.evaluate(async endpoint => {
        await native('saveAiConfig', { endpoint, model: 'legacy-project-fixture', clearKey: true, automatic: false });
        navigate('works');
      }, endpoint);
      await page.locator('[data-project-open="' + projectId + '"]').click();
      await page.locator('[data-project-session="' + sessionId + '"]').click();
      await page.waitForFunction(({ sessionId, projectId, originalPrompt }) =>
        AgentUi.state.sessionId === sessionId && AgentUi.state.project?.id === projectId &&
        AgentUi.state.messages.some(message => message.role === 'user' && message.text === originalPrompt),
      { sessionId, projectId, originalPrompt });

      const intermediate = original.replace(first, nextFirst);
      const readTask = taskId => page.evaluate(taskId => native('agentTaskRead', { taskId: taskId || AgentUi.state.watch }), taskId);
      const approve = callId => page.locator('[data-agent-run="' + callId + '"]').click();
      if (!pausedRun) {
        const archived = await readTask(oldTaskId);
        assert.equal(archived.options.runtime, 'native');
        assert.equal(archived.resumable, false);
        assert.equal(await page.locator('[data-agent-run="' + oldCallId + '"]').count(), 0);
        assert.equal(requests(), 0);
        assert.equal(await fs.readFile(itemPath, 'utf8'), original);

        await page.evaluate(itemId => AgentUi.attachItems([itemId]), itemId);
        await page.locator('#agent-input').fill('继续这个项目，按顺序修改日期和签到方式，两项各自确认。');
        await page.locator('.agent-send').click();
        const pending = async before => {
          const handle = await page.waitForFunction(before => AgentUi.state.messages.find(message =>
            message.tool === 'replace_document_text' && message.status === 'pending' && message.args.old_text === before), before);
          return handle.jsonValue();
        };
        const firstCall = await pending(first);
        assert.notEqual(firstCall.id, oldCallId);
        assert.equal(await fs.readFile(itemPath, 'utf8'), original);
        await approve(firstCall.id);
        const secondCall = await pending(second);
        await page.waitForFunction(() => AgentUi.state.recovery?.status === 'waiting' && AgentUi.state.recovery.phase === '等待确认');
        assert.equal(await fs.readFile(itemPath, 'utf8'), intermediate);
        const taskId = secondCall.taskId;
        await page.locator('[data-agent-stop]').click();
        await page.waitForFunction(taskId => AgentUi.state.recovery?.id === taskId &&
          AgentUi.state.recovery.status === 'stopped' && !AgentUi.state.recovery.running && !AgentUi.state.job, taskId);
        await page.evaluate(() => AgentUi.save());
        const paused = await readTask(taskId);
        assert.equal(paused.resumable, true);
        assert.equal(paused.calls.find(call => call.id === secondCall.id)?.status, 'pending');
        assert.equal(await fs.readFile(itemPath, 'utf8'), intermediate);
        await fs.writeFile(recordPath, JSON.stringify({
          taskId, pid: host.pid, firstCallId: firstCall.id, secondCallId: secondCall.id, requests: requests()
        }, null, 2));
        console.log('Paused the old project after the first approved write and before the second.');
        return;
      }

      assert(Number.isInteger(host.pid) && host.pid !== pausedRun.pid, 'Restart must create a new Windows host process.');
      const { taskId, firstCallId, secondCallId } = pausedRun;
      await page.waitForFunction(taskId => AgentUi.state.recovery?.id === taskId &&
        AgentUi.state.recovery.status === 'stopped' && !AgentUi.state.job, taskId);
      const paused = await readTask(taskId);
      assert.equal(paused.resumable, true);
      assert.equal(paused.calls.find(call => call.id === firstCallId)?.status, 'done');
      assert.equal(await page.locator('[data-agent-run="' + secondCallId + '"]').count(), 0);
      assert.equal(await fs.readFile(itemPath, 'utf8'), intermediate);

      await page.locator('[data-agent-continue-task="' + taskId + '"]').click();
      await page.waitForFunction(({ taskId, secondCallId }) => AgentUi.state.job?.id === taskId &&
        AgentUi.state.messages.some(message => message.id === secondCallId && message.status === 'pending'), { taskId, secondCallId });
      assert.equal(requests(), 0, 'Reopening and resuming a waiting approval must not call the model.');
      await assert.rejects(page.evaluate(({ taskId, secondCallId }) => native('agentTaskDecide', {
        taskId, callId: secondCallId, approve: true, batch: true
      }), { taskId, secondCallId }), /项目中的修改需要逐项确认/);
      assert.equal(await fs.readFile(itemPath, 'utf8'), intermediate);
      const diff = page.locator('[data-agent-card="' + secondCallId + '"] .agent-diff');
      await diff.locator('summary').click();
      assert((await diff.innerText()).includes(second));
      await page.screenshot({ path: path.join(profile, 'legacy-project-confirmation.png'), animations: 'disabled' });
      await approve(secondCallId);
      await page.waitForFunction(taskId => AgentUi.state.recovery?.id === taskId && !AgentUi.state.job &&
        !AgentUi.state.recovery.running, taskId);
      const completed = await readTask(taskId);
      assert.equal(completed.status, 'completed', completed.error);
      assert.equal(completed.id, taskId);
      assert.equal(completed.options.runtime, 'research');
      assert.equal(completed.protocol, 'tools');
      assert.equal(completed.options.approvalPolicy, 'each');
      assert.equal(completed.projectId, projectId);
      assert.equal(completed.sessionId, sessionId);
      assert.equal(await fs.readFile(itemPath, 'utf8'), intermediate.replace(second, nextSecond));
      const journal = await page.evaluate(async taskId => {
        const index = await native('agentTaskEvents', { taskId });
        return Promise.all(index.filter(event => ['task.waiting', 'task.stopped', 'task.completed', 'tool.started'].includes(event.kind))
          .map(event => native('agentTaskEvents', { taskId, eventId: event.id })));
      }, taskId);
      for (const callId of [firstCallId, secondCallId]) {
        const writes = journal.filter(event => event.kind === 'tool.started' && event.data.callId === callId);
        assert.equal(writes.length, 1);
        assert.equal(writes[0].data.approval, 'individual');
      }
      assert(journal.some(event => event.kind === 'task.stopped' && event.execution?.status === 'stopped'));
      assert(journal.filter(event => event.kind === 'task.waiting' && event.execution?.status === 'waiting').length >= 2);
      assert(journal.some(event => event.kind === 'task.completed' && event.execution?.status === 'completed'));
      await fs.writeFile(path.join(profile, 'legacy-project-validation.json'), JSON.stringify({
        passed: true, oldRuntime: 'native', newRuntime: completed.options.runtime, projectId, sessionId, oldTaskId, taskId,
        reopenedInNewProcess: true, resumedSameTask: true, separateWriteApprovals: 2, oldProposalNotReplayed: true,
        completedWriteNotReplayed: true, batchApprovalRejected: true, typescriptLifecyclePersisted: true
      }, null, 2));
      console.log('PASS: reopened the old project after a restart, resumed the same task, and waited for a separate second approval.');
    } catch (error) {
      await page.screenshot({ path: path.join(profile, 'legacy-project-' + stage + '-failure.png') }).catch(() => {});
      throw error;
    } finally { await browser.close(); }
  });
}

module.exports = { withModel };
if (require.main === module) {
  const [mode, directory, helper] = process.argv.slice(2);
  (mode === '--seed' ? seed(directory, helper) : verify(process.env.KOK_TEST_PROFILE, process.env.KOK_TEST_LEGACY_STAGE))
    .catch(error => { console.error(error); process.exitCode = 1; });
}
