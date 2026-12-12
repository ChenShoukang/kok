'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const sharp = require('sharp');
const { chromium } = require('./browser.cjs');

async function main() {
  assert(process.env.KOK_TEST_PROFILE, 'Run tools/test-electron.ps1 -Suites image-agent.');
  const profile = path.resolve(process.env.KOK_TEST_PROFILE);
  const source = path.join(profile, 'Poster-source.png');
  await sharp({ create: { width: 320, height: 240, channels: 3, background: '#21466b' } }).png().toFile(source);
  const originalSource = await fs.readFile(source);
  let round = 0;
  const errors = [], providerErrors = [], offeredTools = [];
  const provider = http.createServer((request, response) => {
    let raw = '';
    request.on('data', chunk => { raw += chunk; });
    request.on('end', () => {
      try {
        const body = JSON.parse(raw);
        const names = body.tools.map(tool => tool.function.name);
        offeredTools.push(names);
        assert(names.includes('read_image_project') && names.includes('edit_image_project'));
        assert(!names.includes('create_document') && !names.includes('edit_presentation'));
        assert(!raw.includes('data:image/jpeg;base64,'), 'Local preview must stay outside the model request.');
        const action = [['read_image_project', {}], ['edit_image_project', { output: 2, caption: { y: 14 } }]][round++];
        const delta = action ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
          function: { name: action[0], arguments: JSON.stringify(action[1]) } }] }
          : { role: 'assistant', content: '已处理第 2 个尺寸的海报标题。' };
        const chunk = { id: randomUUID(), object: 'chat.completion.chunk', model: 'image-fixture',
          choices: [{ index: 0, delta, finish_reason: action ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 40 } };
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n');
      } catch (error) {
        providerErrors.push(error.message);
        response.writeHead(500).end('fixture failed');
      }
    });
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  let browser, page;
  try {
    browser = await chromium.connectOverCDP('http://127.0.0.1:9225');
    page = browser.contexts()[0].pages().find(view => view.url().startsWith('https://app.kok.local'));
    page.setDefaultTimeout(30_000);
    page.on('pageerror', error => errors.push(error.message));
    const item = await page.evaluate(async ({ file, endpoint }) => {
      await native('saveAiConfig', { endpoint, model: 'image-fixture', clearKey: true, automatic: false });
      await native('importDropped', { paths: [file] });
      await refresh();
      const item = state.items.find(row => row.kind === 'photo');
      await openItem(item.id, { play: false });
      return item;
    }, { file: source, endpoint: 'http://127.0.0.1:' + provider.address().port + '/v1' });
    await page.locator('#viewer [data-viewer-tab=edit]').click();
    const field = name => page.locator(`[data-image-project-form] [name=${name}]`);
    await field('name').fill('三尺寸海报');
    await page.locator('[data-image-add]').click();
    await page.locator('[data-image-add]').click();
    await field('width1').fill('420');
    await field('height1').fill('540');
    await field('format1').selectOption('png');
    await page.locator('[data-image-size="1"] summary').click();
    await field('caption1').fill('春季活动');
    await field('titleY1').fill('35');
    assert(await page.locator('[data-image-agent]').isDisabled());
    await page.locator('[data-image-run=imageProjectSave]').click();
    await page.waitForFunction(() => document.querySelector('[data-image-status]')?.textContent.includes('工程已保存'));
    const projectId = await field('saved').inputValue();
    const file = path.join(profile, 'image-projects', projectId + '.kokimage');
    const before = await fs.readFile(file), project = JSON.parse(before);
    await assert.rejects(page.evaluate(imageProjectId => native('agentTaskStart', {
      sessionId: uid(), goal: '读取海报工程', imageProjectId, scope: { mode: 'all' }
    }), projectId), /选择工程素材/);
    assert.equal(offeredTools.length, 0);
    await field('size').selectOption('1');
    await page.locator('[data-image-agent]').click();
    const input = page.locator('#agent-input');
    await input.waitFor();
    await page.waitForFunction(id => AgentUi.state.imageProject?.id === id && document.querySelector('#agent-input')?.value.includes('420 × 540'), projectId);
    assert(!(await input.inputValue()).includes(projectId));
    assert.deepEqual(await page.evaluate(() => AgentUi.state.context), [item.id]);

    const goal = '请将尺寸 2 的海报标题向上移动到距顶部 14%。';
    async function propose() {
      await input.fill(goal);
      await page.locator('.agent-send').click();
      await page.waitForFunction(() => AgentUi.state.messages.some(message => message.tool === 'edit_image_project' && message.status === 'pending'));
      return page.evaluate(() => AgentUi.state.messages.find(message => message.tool === 'edit_image_project' && message.status === 'pending'));
    }
    const proposal = await propose();
    assert.equal(await page.locator(`[data-agent-select="${proposal.id}"]`).count(), 0);
    assert.match(proposal.beforeText, /距顶部 35%/);
    assert.match(proposal.afterText, /距顶部 14%/);
    assert.deepEqual(await fs.readFile(file), before);
    await page.locator(`[data-agent-preview-caption="${proposal.id}"]`).click();
    const comparison = page.locator('[data-image-caption-comparison]');
    await comparison.waitFor();
    await comparison.evaluate(async panel => {
      await Promise.allSettled(panel.closest('dialog').getAnimations().map(animation => animation.finished));
      await Promise.all(Array.from(panel.querySelectorAll('img'), image => image.decode()));
    });
    const preview = await comparison.locator('img').evaluateAll(images => images.map(image => image.src));
    assert.equal(preview.length, 2);
    assert(preview.every(value => value.startsWith('data:image/jpeg;base64,')));
    assert.notEqual(preview[0], preview[1]);
    await page.screenshot({ path: path.join(profile, 'agent-poster-preview.png') });
    assert.deepEqual(await fs.readFile(file), before);
    await page.evaluate(() => closeSmall());
    await assert.rejects(page.evaluate(({taskId,id}) => native('agentTaskDecide', { taskId, callId:id, approve:true, batch:true }), proposal), /需要单独确认/);
    await page.locator(`[data-agent-run="${proposal.id}"]`).click();
    await page.waitForFunction(() => !AgentUi.state.job);
    const completed = await page.evaluate(id => native('agentTaskRead', { taskId:id }), proposal.taskId);
    assert.equal(completed.status, 'completed', completed.error);
    assert(completed.messages.find(message => message.id === proposal.id)?.result?.readBackVerified);
    const modified = JSON.parse(await fs.readFile(file));
    project.recipe.outputs[1].caption.y = 14;
    assert.deepEqual(modified, project);
    assert.deepEqual(await fs.readFile(source), originalSource);

    await page.locator('[data-agent-disclosure="outputs"] > summary').click();
    await page.locator(`[data-work-project="${proposal.id}"]`).click();
    await field('size').waitFor();
    assert.equal(await field('size').inputValue(), '1');
    assert.equal(await field('titleY1').inputValue(), '14');
    await page.locator('[data-image-run=size]').click();
    await page.waitForFunction(() => document.querySelector('[data-image-status]')?.textContent.includes('已导出 1 张图片'));
    const exportRoot = path.join(profile, 'image-exports');
    const [directory] = await fs.readdir(exportRoot);
    const names = await fs.readdir(path.join(exportRoot, directory));
    assert.equal(names.length, 1);
    assert.match(names[0], /-2-420x540\.png$/);
    await page.evaluate(() => closeSmall());
    await page.locator(`[data-agent-undo="${proposal.id}"]`).click();
    await page.waitForFunction(id => AgentUi.state.messages.find(message => message.id === id)?.status === 'undone', proposal.id);
    assert.deepEqual(await fs.readFile(file), before);

    await page.evaluate(async ({id, projectId}) => {
      await AgentUi.newSession();
      Object.assign(AgentUi.state, { context:[id], scope:'selected', intent:'assist', requestLimit:9, imageProject:{id:projectId,name:'三尺寸海报'} });
      AgentUi.render();
    }, {id:item.id, projectId});
    round = 0;
    const stale = await propose();
    const later = JSON.parse(before);
    later.recipe.outputs[0].width = 1234;
    const laterBytes = Buffer.from(JSON.stringify(later));
    await fs.writeFile(file, laterBytes);
    await assert.rejects(page.evaluate(message => native('imageCaptionPreview', {
      id:message.imageProject.id, signature:message.imageProject.signature, output:2, caption:{y:14}
    }), stale), /图片工程已变化/);
    await page.locator(`[data-agent-run="${stale.id}"]`).click();
    await page.waitForFunction(id => AgentUi.state.messages.find(message => message.id === id)?.status === 'failed', stale.id);
    assert.deepEqual(await fs.readFile(file), laterBytes);
    assert.deepEqual(errors, []);
    assert.deepEqual(providerErrors, []);
    assert(offeredTools.length >= 4);
    console.log('Agent image project passed: scoped tools, local before/after preview, individual approval, one caption update, single-size export, stale conflict and byte-exact undo.');
  } catch (error) {
    if (page) {
      await page.screenshot({ path: path.join(profile, 'image-agent-failure.png') }).catch(() => {});
      const task = await page.evaluate(() => AgentUi.state.watch && native('agentTaskRead', {taskId:AgentUi.state.watch})).catch(() => null);
      await fs.writeFile(path.join(profile, 'image-agent-failure.json'), JSON.stringify({ task, errors, providerErrors, round }, null, 2));
    }
    throw error;
  } finally {
    if (browser) await browser.close();
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
