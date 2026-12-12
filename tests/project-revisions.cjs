'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { chromium } = require('./browser.cjs');
const { withModel } = require('./agent-legacy-project.cjs');

async function verify() {
  const profile = process.env.KOK_TEST_PROFILE;
  const { projectId, itemId, oldTaskId } = JSON.parse(await fs.readFile(path.join(profile, 'legacy-project-seed.json'), 'utf8'));
  const browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
  const page = browser.contexts()[0].pages().find(view => view.url().startsWith('https://app.kok.local'));
  page.setDefaultTimeout(16000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let actions = [];
  let reply = '已完成活动安排修订。';
  const read = id => ['read_document', { id, max_chars: 2000 }];
  const oldText = '周六签到', nextText = '周日签到';
  const model = input => {
    const action = actions.shift();
    const call = typeof action === 'function' ? action(input) : action;
    if (call && !input.tools.some(tool => tool.function.name === call[0])) errors.push('Missing tool ' + call[0]);
    const delta = call ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
      function: { name: call[0], arguments: JSON.stringify(call[1]) } }] } : { role: 'assistant', content: reply };
    const chunk = { id: randomUUID(), object: 'chat.completion.chunk', model: 'project-fixture',
      choices: [{ index: 0, delta, finish_reason: call ? 'tool_calls' : 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 30 } };
    return { type: 'text/event-stream', text: 'data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n' };
  };
  try {
    await withModel(model, async (endpoint, requests) => {
      await page.waitForFunction(() => globalThis.AgentUi?.state.loaded && AgentUi.available());
      const files = ['落日与远山.png', '一段安静的时光.webm'].map(name => path.resolve('samples', name));
      const { poster, video } = await page.evaluate(async ({ endpoint, files, oldTaskId }) => {
        await native('saveAiConfig', { endpoint, model: 'project-fixture', clearKey: true, automatic: false });
        if ((await native('agentTaskRead', { taskId: oldTaskId })).options.runtime !== 'native') throw Error('Missing legacy task');
        await native('importDropped', { paths: files });
        await refresh();
        const [photo, video] = files.map(file => state.items.find(item => item.path === file).id);
        const poster = await native('imageProjectSave', { ids: [photo], recipe: {
          name: '签到海报', rotation: 0, brightness: 100, saturation: 100,
          outputs: [{ width: 720, height: 480, fit: 'cover', format: 'png', caption: { text: '签到', x: 10, y: 20, size: 9, color: '#ffffff' } }]
        } });
        const { signature } = await native('creativeSource', { id: video });
        await native('saveCreativeDraft', { id: video, draft: { kind: 'video', signature,
          edit: { start: 0, end: 2, rate: 1, volume: 1 }, format: 'mp4',
          video: { resolution: 'source', subtitles: { name: '签到字幕', cues: [{ start: 0.1, end: 1.4, text: '签到' }] } }
        } });
        await refresh();
        return { poster: poster.id, video };
      }, { endpoint, files, oldTaskId });
      const openProject = async () => {
        await page.locator('[data-agent-open-project]').first().click();
        await page.locator('[data-project-detail="' + projectId + '"]').waitFor();
      };
      const input = page.locator('#agent-input');
      const send = async (steps, tool) => {
        actions = steps;
        await page.locator('.agent-send').click();
        const handle = await page.waitForFunction(tool => AgentUi.state.messages.find(m =>
          m.tool === tool && m.status === 'pending' || m.role === 'error'), tool);
        const call = await handle.jsonValue();
        if (call.role === 'error') throw Error(call.text);
        return call;
      };
      const approve = async call => {
        await page.locator('[data-agent-run="' + call.id + '"]').click();
        await page.waitForFunction(() => !AgentUi.state.job);
        const task = await page.evaluate(taskId => native('agentTaskRead', { taskId }), call.taskId);
        const result = task.messages.find(row => row.id === call.id);
        assert.equal(result.status, 'done', result.error);
        assert.equal(task.status, 'completed', task.error || task.status);
        assert.equal(task.projectId, projectId);
        return result.result;
      };
      const create = async (name, args, goal) => {
        assert(await page.evaluate(id => AgentUi.openProject(id), projectId));
        await input.fill(goal);
        const call = await send([read(itemId), [name, args]], name);
        return (await approve(call)).id;
      };
      const doc = await create('create_document', { name: '现场说明', format: 'md', text: '# 现场说明\n\n' + oldText },
        '根据活动安排写一份现场说明并保存为 Markdown。');
      const sheet = await create('create_spreadsheet', { name: '签到清单', format: 'xlsx', sheet: '安排',
        edits: [{ cell: 'A1', value: oldText }] }, '根据活动安排创建签到表格，保存为 XLSX。');
      const posterSteps = text => [read(itemId), ['read_image_project', {}], ['edit_image_project', { output: 1, caption: { text } }]];
      const videoSteps = text => [read(itemId), ['read_video_project', { start: 1, limit: 1 }], ['edit_video_subtitle', { cue: 1, text }]];
      for (const [target, steps] of [[poster, posterSteps(oldText)], [video, videoSteps(oldText)]]) {
        await openProject();
        await page.locator('[data-project-add-artifact]').click();
        await page.locator('[data-project-link-artifact="' + target + '"]').click();
        await page.locator('[data-project-artifact-sources="' + target + '"]').click();
        await page.locator('[data-artifact-sources-revise]').click();
        await page.waitForFunction(target => AgentUi.state.revisionArtifactId === target, target);
        await approve(await send(steps, steps.at(-1)[0]));
      }

      const snapshot = () => page.evaluate(async ({ doc, sheet, poster, video }) => [
        (await native('documentSource', { id: doc })).text,
        (await native('spreadsheetRead', { id: sheet, sheet: '安排', range: 'A1:A1' })).rows[0].cells[0].value,
        (await native('imageProjectRead', { id: poster })).recipe.outputs[0].caption.text,
        (await native('creativeSource', { id: video })).draft.video.subtitles.cues[0].text
      ], { doc, sheet, poster, video });
      const expected = ['# 现场说明\n\n' + oldText, oldText, oldText, oldText];
      assert.deepEqual(await snapshot(), expected);
      await openProject();
      const impacts = page.locator('[data-project-artifact-impacts]');
      const clean = impacts.getByText('已核对的成果资料版本一致。', { exact: true });
      await clean.waitFor();
      await page.evaluate(async id => {
        const source = await native('documentSource', { id });
        const text = source.text.replace('周六', '周日');
        await native('saveDocument', { id, text, signature: source.signature,
          recipe: { kind: 'text', format: 'md', text, columns: 1, fontSize: 17 } });
      }, itemId);
      const targets = [doc, sheet, poster, video];
      // Fresh conversation with no project pinned. Resolve the project ID only from the search result.
      await page.evaluate(async () => {
        await closeSmall();
        await AgentUi.newSession();
        AgentUi.state.project = null;
        AgentUi.state.scope = 'all';
        AgentUi.state.approvalPolicy = 'each';
        AgentUi.render();
      });
      const lastResult = input => JSON.parse(input.messages.filter(m => m.role === 'tool').at(-1).content).result;
      let inspection;
      reply = '已核对活动安排，未写入修改。';
      actions = [
        ['search_projects', {query:'签到清单'}],
        request => {
          if (request.tools.some(t => ['edit_spreadsheet','replace_document_text','write_note','edit_image_project','edit_video_subtitle'].includes(t.function.name)))
            errors.push('Write tool exposed for check-only request');
          const projects = lastResult(request).projects;
          if (projects?.length !== 1) { errors.push('Missing project candidates'); return null; }
          return ['inspect_project', {project_id: projects[0].id}];
        },
        request => {
          inspection = JSON.parse(lastResult(request).text);
          return null;
        }
      ];
      await input.fill('签到清单对应的活动改期了，帮我查查还有哪些成果受影响。只检查。');
      await page.locator('.agent-send').click();
      await page.waitForFunction(() => !AgentUi.state.job && AgentUi.state.messages.length > 0);
      assert.equal(inspection?.affected, 4, JSON.stringify(errors));
      assert.deepEqual(inspection.artifacts.filter(row => row.status === 'affected').map(row => row.id).sort(), [...targets].sort());
      assert.deepEqual(await snapshot(), expected);
      const checked = page.locator('[data-agent-card] [data-agent-open-project="' + projectId + '"]').filter({hasText:'受影响的成果'});
      await checked.waitFor();
      assert.equal(await page.locator('[data-chat-revise]').count(), 4);
      await page.locator('.agent-project-changes').screenshot({ path: path.join(profile, 'chat-impact.png'), animations: 'disabled' });
      reply = '已完成活动安排修订。';
      const steps = [
        [read(itemId), read(doc), ['replace_document_text', { id: doc, old_text: oldText, new_text: nextText }]],
        [read(itemId), ['read_spreadsheet', { id: sheet, sheet: '安排', range: 'A1:A1' }], input => {
          const last = input.messages.filter(m => m.role === 'tool').at(-1);
          return ['edit_spreadsheet', { id: sheet, sheet: '安排', signature: JSON.parse(last.content).result.signature,
            edits: [{ cell: 'A1', value: nextText }] }];
        }],
        posterSteps(nextText), videoSteps(nextText)
      ];
      const tools = ['replace_document_text', 'edit_spreadsheet', 'edit_image_project', 'edit_video_subtitle'];
      const calls = [];
      for (const [index, target] of targets.entries()) {
        const row = impacts.locator('[data-project-affected-artifact="' + target + '"]');
        if (index) {
          await row.getByText('活动安排', { exact: true }).waitFor();
          assert.equal(await impacts.locator('[data-project-affected-artifact]').count(), 4 - index);
        }
        const count = requests();
        if (!index) await page.locator('[data-chat-revise="' + target + '"]').click();
        else await row.locator('[data-project-impact-revise]').click();
        await page.waitForFunction(target => AgentUi.state.revisionArtifactId === target && AgentUi.state.context.length > 0, target);
        assert.equal(requests(), count);
        const call = await send(steps[index], tools[index]);
        const card = page.locator('[data-agent-card="' + call.id + '"]');
        await card.locator('.agent-diff[open]').waitFor();
        const diff = await card.locator('.agent-diff').innerText();
        assert(diff.includes(oldText) && diff.includes(nextText), diff);
        if (target === poster) {
          await card.locator('[data-agent-preview-caption]').click();
          await page.locator('[data-image-caption-comparison]').waitFor();
          await page.evaluate(() => closeSmall());
        }
        await assert.rejects(page.evaluate(({ id, taskId }) => native('agentTaskDecide',
          { taskId, callId: id, approve: true, batch: true }), call), /逐项确认/);
        assert.deepEqual(await snapshot(), expected);
        const result = await approve(call);
        assert.equal(result.projectRevision, true);
        expected[index] = expected[index].replace(oldText, nextText);
        assert.deepEqual(await snapshot(), expected);
        await card.getByText('打开新版', { exact: true }).waitFor();
        await openProject();
        const open = page.locator('[data-project-artifact-open-latest="' + target + '"]');
        await open.click();
        if (target === doc) {
          assert.equal(await page.locator('#creative-text').inputValue(), expected[index]);
          await page.evaluate(() => closeCreative({ save: false }));
        } else if (target === sheet) {
          await page.locator('.spreadsheet-grid').getByText(nextText, { exact: true }).waitFor();
          await page.evaluate(() => closeViewer());
        } else if (target === poster) {
          assert.equal(await page.locator('[data-image-project-form] [name=caption0]').inputValue(), nextText);
          await page.evaluate(() => closeSmall());
        } else {
          assert.equal(await page.locator('[data-video-cue-text]').inputValue(), nextText);
          await page.evaluate(() => closeCreative({ save: false }));
        }
        calls.push({ target, tool: call.tool, taskId: call.taskId });
        await openProject();
      }
      await clean.waitFor();
      assert.equal(await page.locator('[data-project-artifact-open-latest]').count(), 4);
      assert.deepEqual(errors, []);
      await fs.writeFile(path.join(profile, 'project-revisions.json'), JSON.stringify({
        projectId, oldTaskId, calls, discoveredFromChat: inspection.affected, checkedDiffs: 4, batchApprovalsRejected: 4, openedLatest: 4, outstanding: 0
      }, null, 2));
      console.log('PASS: one legacy project, four separate diff previews, approvals and reopened revisions.');
    });
  } catch (error) {
    await page.screenshot({ path: path.join(profile, 'revision-failure.png') }).catch(() => {});
    console.error(await page.evaluate(() => globalThis.AgentUi?.state.messages.slice(-5).map(m => [m.tool, m.status, m.error, m.text?.slice(0, 140)])), errors);
    throw error;
  } finally { await browser.close(); }
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
