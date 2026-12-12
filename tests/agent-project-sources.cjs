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
  const beforeLine = '场地周六开放，请提前准备签到表。';
  const afterLine = '场地改为周日开放，请改用电子签到。';
  const text = '# 活动准备说明\n\n' + beforeLine;
  const dependentName = '活动通知';
  const dependentBeforeLine = '请于周六到场并在纸质签到表上签到。';
  const dependentAfterLine = '请于周日到场并完成电子签到。';
  const dependentText = '# 活动通知\n\n' + dependentBeforeLine;
  const sourceName = '活动执行手册';
  const unrelated = '活动后的回访安排';
  const otherName = '活动回访问卷';
  const originalPrompt = '参考项目现有资料，写一份独立的活动准备说明并保存为 Markdown。';
  let sourceId, laterId, artifactId, dependentId, browser, page, requests = 0, phase = 'prepare', step = 0;
  const begin = next => { phase = next; step = 0; };
  const read = id => ({ name: 'read_document', args: { id, max_chars: 2000 } });
  const server = http.createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      requests++;
      const actions = {
        prepare: [read(sourceId), { name: 'create_document', args: { name, format: 'md', text } }, read(laterId)],
        dependent: [read(artifactId), { name: 'create_document', args: { name: dependentName, format: 'md', text: dependentText } }],
        followup: [read(laterId), { name: 'create_document', args: { name: otherName, format: 'md', text: '# 活动回访问卷\n\n一周内收集回访意见。' } }],
        revise: [read(sourceId), read(artifactId), { name: 'replace_document_text', args: { id: artifactId, old_text: beforeLine, new_text: afterLine } }],
        reviseDependent: [read(artifactId), read(dependentId), { name: 'replace_document_text', args: {
          id: dependentId, old_text: dependentBeforeLine, new_text: dependentAfterLine
        } }]
      };
      const call = actions[phase][step++];
      const delta = call
        ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.args) } }] }
        : { role: 'assistant', content: '这次修改已完成。' };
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
    const send = page.locator('.agent-send');
    const input = page.locator('#agent-input');
    const readTask = () => page.evaluate(() => native('agentTaskRead', { taskId: AgentUi.state.watch }));
    const idle = () => page.waitForFunction(() => !AgentUi.state.job);
    const pendingCall = async tool => {
      const handle = await page.waitForFunction(tool => AgentUi.state.messages.find(message => message.tool === tool && message.status === 'pending'), tool);
      return handle.jsonValue();
    };
    const approve = id => page.locator('button[data-agent-run="' + id + '"]').click();
    const createArtifact = async (next, prompt) => {
      begin(next);
      assert(await page.evaluate(id => AgentUi.openProject(id), projectId));
      await input.fill(prompt);
      await send.click();
      const call = await pendingCall('create_document');
      await approve(call.id);
      await idle();
      const task = await readTask();
      assert.equal(task.status, 'completed', task.error);
      return { task, write: task.messages.find(message => message.id === call.id) };
    };
    const { task, write } = await createArtifact('prepare', originalPrompt);
    artifactId = write.result.id;
    assert(task.messages.slice(task.messages.indexOf(write) + 1).some(message =>
      message.tool === 'read_document' && message.status === 'done' && message.args.id === laterId));
    const { write: dependentWrite } = await createArtifact('dependent', '读取活动准备说明，据此写一份活动通知并保存为 Markdown。');
    dependentId = dependentWrite.result.id;
    const { write: otherWrite } = await createArtifact('followup', '按照回访安排，写一份活动回访问卷并保存为 Markdown。');
    const otherId = otherWrite.result.id;
    const [artifactPath, dependentPath, otherPath] = await page.evaluate(ids => ids.map(id => byId(id).path), [artifactId, dependentId, otherId]);
    const [before, dependentBefore, otherBefore] = await Promise.all([artifactPath, dependentPath, otherPath].map(file => fs.readFile(file)));

    const openProject = () => page.locator('[data-agent-open-project]').first().click();
    await openProject();
    const impacts = page.locator('[data-project-artifact-impacts]');
    const affected = impacts.locator('[data-project-affected-artifact]');
    const affectedIds = () => affected.evaluateAll(rows => rows.map(row => row.dataset.projectAffectedArtifact));
    const upstream = impacts.locator('[data-project-affected-artifact="' + artifactId + '"]');
    const downstream = impacts.locator('[data-project-affected-artifact="' + dependentId + '"]');
    const reviseButton = item => item.locator('[data-project-impact-revise]');
    const chain = name + ' → ' + dependentName;
    const allChecked = impacts.getByText('已核对的成果资料版本一致。', { exact: true });
    await allChecked.waitFor();
    assert.equal(await affected.count(), 0);
    const inspect = page.locator('[data-project-artifact-sources="' + artifactId + '"]');
    await inspect.click();
    const panel = page.locator('[data-project-artifact-source-list]');
    const row = panel.locator('[data-artifact-source-status]');
    const back = page.locator('[data-artifact-sources-back]');
    await panel.getByText(sourceName, { exact: true }).waitFor();
    assert.equal(await row.count(), 1);
    assert.equal(await row.getAttribute('data-artifact-source-status'), 'current');
    assert.equal(await panel.getByText(unrelated, { exact: true }).count(), 0);
    await back.click();
    await inspect.waitFor();

    await page.evaluate(async ({ id, text }) => {
      const source = await native('documentSource', { id });
      await native('saveDocument', { id, text, signature: source.signature,
        recipe: { kind: 'text', format: 'md', text, columns: 1, fontSize: 17 } });
    }, { id: sourceId, text: afterLine });
    const via = downstream.locator('[data-project-impact-via="' + artifactId + '"]');
    await via.getByText(chain, { exact: true }).waitFor();
    assert.deepEqual(await affectedIds(), [artifactId, dependentId]);
    assert.equal(await upstream.getByText(sourceName, { exact: true }).count(), 1);
    assert.equal(await upstream.getByText('读取后有变更', { exact: true }).count(), 1);
    assert.equal(await via.getByText('间接受影响', { exact: true }).count(), 1);
    assert.deepEqual(await fs.readFile(artifactPath), before);
    await page.locator('[data-project-artifact-sources="' + otherId + '"]').waitFor();
    await impacts.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(profile, 'project-artifact-impacts.png'), animations: 'disabled' });

    await downstream.locator('[data-project-impact-sources]').click();
    await panel.getByText(chain, { exact: true }).waitFor();
    assert.equal(await row.count(), 1);
    assert.equal(await row.getAttribute('data-artifact-source-status'), 'current');

    const prepareDraft = async (button, target, source, title) => {
      const beforeDraft = requests;
      await button.click();
      await page.waitForFunction(target => AgentUi.state.scope === 'selected' &&
        AgentUi.state.context[0] === target && AgentUi.state.context.length === 2, target);
      const prompt = await input.inputValue();
      assert(prompt.includes(title));
      assert(await send.isEnabled());
      assert.equal(await page.evaluate(() => AgentUi.state.approvalPolicy), 'each');
      assert.deepEqual(await page.evaluate(() => [AgentUi.state.project.id, ...AgentUi.state.context]), [projectId, target, source]);
      assert.equal(requests, beforeDraft);
      return prompt;
    };
    await page.evaluate(() => { AgentUi.state.approvalPolicy = 'read_only'; });
    const indirectDraft = await prepareDraft(page.locator('[data-artifact-sources-revise]'), dependentId, artifactId, dependentName);
    assert(indirectDraft.includes('上游成果「' + name + '」'));
    assert.deepEqual(await fs.readFile(dependentPath), dependentBefore);
    await openProject();

    const previewRevision = async (next, target, previousLine, nextLine) => {
      begin(next);
      await send.click();
      const edit = await pendingCall('replace_document_text');
      assert.equal(edit.args.id, target);
      const diff = page.locator('[data-agent-card="' + edit.id + '"] .agent-diff');
      await diff.locator('.agent-diff-unified').waitFor();
      const preview = await diff.innerText();
      assert(preview.includes(previousLine));
      assert(preview.includes(nextLine));
      return edit;
    };
    const applyRevision = async edit => {
      await approve(edit.id);
      await idle();
      const revision = await readTask();
      assert.equal(revision.status, 'completed', revision.error);
      assert.equal(revision.messages.find(message => message.id === edit.id).status, 'done');
      return revision.id;
    };

    await prepareDraft(reviseButton(upstream), artifactId, sourceId, name);
    const firstEdit = await previewRevision('revise', artifactId, beforeLine, afterLine);
    assert.deepEqual(await fs.readFile(artifactPath), before, 'Upstream revision must wait for approval.');
    assert.deepEqual(await fs.readFile(dependentPath), dependentBefore);
    const upstreamRevisionId = await applyRevision(firstEdit);
    const revisedText = text.replace(beforeLine, afterLine);
    assert.equal(await fs.readFile(artifactPath, 'utf8'), revisedText);
    assert.deepEqual(await fs.readFile(dependentPath), dependentBefore, 'Approving the upstream artifact must not change its dependent.');
    await openProject();
    await downstream.getByText('读取后有变更', { exact: true }).waitFor();
    assert.deepEqual(await affectedIds(), [dependentId]);
    assert.equal(await downstream.getByText(name, { exact: true }).count(), 1);
    assert.equal(await via.count(), 0);

    await prepareDraft(reviseButton(downstream), dependentId, artifactId, dependentName);
    const secondEdit = await previewRevision('reviseDependent', dependentId, dependentBeforeLine, dependentAfterLine);
    assert.deepEqual(await fs.readFile(dependentPath), dependentBefore, 'Downstream revision must wait for its own approval.');
    await page.screenshot({ path: path.join(profile, 'project-artifact-revision-review.png'), animations: 'disabled' });
    const downstreamRevisionId = await applyRevision(secondEdit);
    assert.equal(await fs.readFile(dependentPath, 'utf8'), dependentText.replace(dependentBeforeLine, dependentAfterLine));
    assert.equal(await fs.readFile(artifactPath, 'utf8'), revisedText);
    assert.deepEqual(await fs.readFile(otherPath), otherBefore);
    const currentSession = await page.evaluate(() => AgentUi.state.sessionId);
    const unsentDraft = '等下一次活动时检查报名说明。';
    await input.fill(unsentDraft);
    await page.evaluate(async archivedId => {
      await AgentUi.save();
      AgentUi.state.sessions = AgentUi.state.sessions.filter(row => row.id !== archivedId);
    }, task.sessionId);
    await openProject();
    await allChecked.waitFor();
    assert.equal(await affected.count(), 0);

    const sessionButton = id => page.locator('[data-project-session="' + id + '"]');
    await sessionButton(task.sessionId).getByText(originalPrompt, { exact: true }).waitFor();
    await page.locator('[data-project-session-list]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(profile, 'project-sessions.png'), animations: 'disabled' });
    const beforeReopen = requests;
    const reopenSession = async sessionId => {
      await sessionButton(sessionId).click();
      await page.waitForFunction(({ projectId, sessionId }) =>
        !$('#small-dialog').open && AgentUi.state.project?.id === projectId && AgentUi.state.sessionId === sessionId, { projectId, sessionId });
    };
    await reopenSession(task.sessionId);
    await page.waitForFunction(prompt => AgentUi.state.messages.some(message => message.role === 'user' && message.text === prompt), originalPrompt);
    await openProject();
    await reopenSession(currentSession);
    await page.waitForFunction(draft => $('#agent-input').value === draft, unsentDraft);
    assert.equal(requests, beforeReopen);

    assert.deepEqual(errors, []);
    await fs.writeFile(path.join(profile, 'project-artifact-sources-validation.json'), JSON.stringify({
      passed: true, projectId, artifactId, dependentId, sourceId, unaffectedArtifactId: otherId, taskId: task.id,
      upstreamRevisionId, downstreamRevisionId, postCreationReadExcluded: true, liveChangeDetected: true,
      affectedArtifactIds: [artifactId, dependentId], indirectPath: [artifactId, dependentId], indirectDraftIncludesUpstream: true,
      submittedRequestsFromDraft: 0, unchangedBeforeSeparateApprovals: true, downstreamStayedAffectedAfterUpstreamRevision: true,
      unaffectedArtifactUnchanged: true,
      affectedListClearedAfterRevision: true, archivedProjectSessionReopened: true, currentProjectDraftRestored: true,
      submittedRequestsFromReopening: 0
    }, null, 2));
    console.log('PASS: one project detected indirect impacts, approved revisions individually, and reopened saved sessions and drafts.');
  } catch (error) {
    if (page) await page.screenshot({ path: path.join(profile, 'project-artifact-sources-failure.png') }).catch(() => {});
    throw error;
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
