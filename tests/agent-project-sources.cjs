'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('./browser.cjs');

(async () => {
  const profile = process.env.KOK_TEST_PROFILE;
  assert(profile, 'Run tools/test-electron.ps1 -Suites agent-project-sources.');
  const projectId = randomUUID().replaceAll('-', '');
  const name = '活动准备说明';
  const text = '# 活动准备说明\n\n场地周六开放，请提前准备签到表。';
  const sourceName = '活动执行手册';
  const unrelated = '活动后的回访安排';
  let sourceId, laterId, browser, page, requests = 0;
  const server = http.createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      const step = requests++;
      const actions = [
        { name: 'read_document', args: { id: sourceId, max_chars: 2000 } },
        { name: 'create_document', args: { name, format: 'md', text } },
        { name: 'read_document', args: { id: laterId, max_chars: 2000 } }
      ];
      const call = actions[step];
      const delta = call
        ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.args) } }] }
        : { role: 'assistant', content: '活动准备说明已保存。' };
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end('data: ' + JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', model: 'project-sources-fixture',
        choices: [{ index: 0, delta, finish_reason: call ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: 30 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
    page = browser.contexts()[0].pages().find(view => view.url().startsWith('https://app.kok.local'));
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForFunction(() => globalThis.AgentUi?.state.loaded && AgentUi.available());
    [sourceId, laterId] = await page.evaluate(async ({ endpoint, sourceName, unrelated, projectId }) => {
      await native('saveAiConfig', { endpoint, model: 'project-sources-fixture', clearKey: true, automatic: false });
      const source = await native('createDocument', { name: sourceName, format: 'md', text: '场地周六开放，请准备签到表。' });
      const later = await native('createDocument', { name: unrelated, format: 'md', text: '活动结束后一周内收集回访意见。' });
      await refresh();
      window.sourceProjectSave = native('workspaceSave', { kind: 'space', id: projectId, value: {
        id: projectId, kind: 'project', name: '社区活动策划', status: 'active', members: [source.id, later.id]
      } });
      return [source.id, later.id];
    }, { endpoint: 'http://127.0.0.1:' + server.address().port + '/v1', sourceName, unrelated, projectId });
    await page.locator('#operation-apply').click();
    await page.evaluate(() => window.sourceProjectSave);
    assert(await page.evaluate(id => AgentUi.openProject(id), projectId));
    await page.locator('#agent-input').fill('参考项目现有资料，写一份独立的活动准备说明并保存为 Markdown。');
    await page.locator('.agent-send').click();
    const pending = await page.waitForFunction(() => AgentUi.state.messages.find(message => message.tool === 'create_document' && message.status === 'pending'));
    const callId = (await pending.jsonValue()).id;
    await page.locator('button[data-agent-run="' + callId + '"]').click();
    await page.waitForFunction(() => !AgentUi.state.job);
    const task = await page.evaluate(() => native('agentTaskRead', { taskId: AgentUi.state.watch }));
    assert.equal(task.status, 'completed', task.error);
    const write = task.messages.find(message => message.id === callId);
    const artifactId = write.result.id;
    assert(task.messages.slice(task.messages.indexOf(write) + 1).some(message =>
      message.tool === 'read_document' && message.status === 'done' && message.args.id === laterId));
    const artifactPath = await page.evaluate(id => byId(id).path, artifactId);
    const before = await fs.readFile(artifactPath);

    await page.locator('[data-agent-open-project]').first().click();
    const inspect = page.locator('[data-project-artifact-sources="' + artifactId + '"]');
    await inspect.click();
    const panel = page.locator('[data-project-artifact-source-list]');
    const row = panel.locator('li');
    await panel.getByText(sourceName, { exact: true }).waitFor();
    assert.equal(await row.count(), 1);
    assert.equal(await row.getAttribute('data-artifact-source-status'), 'current');
    assert.equal(await panel.getByText(unrelated, { exact: true }).count(), 0);
    await page.locator('[data-artifact-sources-back]').click();
    await inspect.waitFor();

    await page.evaluate(async id => {
      const source = await native('documentSource', { id });
      const text = '场地改为周日开放，请改用电子签到。';
      await native('saveDocument', { id, text, signature: source.signature,
        recipe: { kind: 'text', format: 'md', text, columns: 1, fontSize: 17 } });
    }, sourceId);
    await inspect.click();
    await panel.getByText('读取后有变更', { exact: true }).waitFor();
    assert.equal(await row.count(), 1);
    assert.equal(await row.getAttribute('data-artifact-source-status'), 'changed');
    await page.screenshot({ path: path.join(profile, 'project-artifact-sources.png'), animations: 'disabled' });

    const beforeDraft = requests;
    await page.locator('[data-artifact-sources-revise]').click();
    const draft = page.locator('#agent-input');
    await page.waitForFunction(() => AgentUi.state.scope === 'selected' && AgentUi.state.context.length === 2);
    assert((await draft.inputValue()).includes(name));
    assert(await page.locator('.agent-send').isEnabled());
    assert.deepEqual(await page.evaluate(() => [AgentUi.state.project.id, ...AgentUi.state.context]), [projectId, artifactId, sourceId]);
    assert.equal(requests, beforeDraft);
    assert.deepEqual(await fs.readFile(artifactPath), before);
    assert.deepEqual(errors, []);
    await fs.writeFile(path.join(profile, 'project-artifact-sources-validation.json'), JSON.stringify({
      passed: true, projectId, artifactId, sourceId, statusBefore: 'current', statusAfter: 'changed', postCreationReadExcluded: true,
      draftIncludesArtifactAndSource: true, submittedRequestsFromDraft: 0, taskId: task.id
    }, null, 2));
    console.log('PASS: traced a project artifact to its pre-creation read, identified the changed source, and prepared an unsubmitted revision draft.');
  } catch (error) {
    if (page) await page.screenshot({ path: path.join(profile, 'project-artifact-sources-failure.png') }).catch(() => {});
    throw error;
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
