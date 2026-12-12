'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { chromium } = require('./browser.cjs');

(async () => {
  const hits = { search: 0, redirect: 0, article: 0 };
  let requests = 0, searchParams, selectedReadGoal;
  let unselectedReads = 0;
  const title = 'Device setup guide';
  const site = 'Kok local evidence';
  const quote = 'The supported sampling interval is ten seconds.';
  const finalParagraph = 'Keep the exported settings with the device inventory.';
  const html = `<html><head><title>${title}</title><meta property="og:site_name" content="${site}"></head>
    <body><nav>NAVIGATION_ONLY</nav><article><p>${quote}</p>
    <p>${'Record the previous settings before checking the device. '.repeat(45)}</p>
    <p>${finalParagraph}</p><p hidden>HIDDEN_ONLY</p></article></body></html>`;
  let origin;
  const server = http.createServer((request, response) => {
    const target = new URL(request.url, origin);
    const route = target.pathname;
    if (route === '/search') {
      hits.search++;
      searchParams = Object.fromEntries(target.searchParams);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ results: [
        { title: 'Archived settings overview', url: origin + '/old', content: 'Earlier device settings.' },
        { title, url: origin + '/read', content: 'Sampling and inventory instructions' }
      ] }));
    } else if (route === '/old') {
      unselectedReads++;
      response.end('Archived instructions');
    } else if (route === '/read') {
      hits.redirect++;
      response.writeHead(302, { location: '/article' });
      response.end();
    } else if (route === '/article') {
      hits.article++;
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(html);
    } else if (route === '/v1/chat/completions') {
      request.setEncoding('utf8');
      let body = '';
      request.on('data', chunk => { body += chunk; });
      request.on('end', () => {
        const step = requests++;
        let call;
        if (step === 0) call = { name: 'web_search', args: { query: 'device setup', limit: 2 } };
        if (step === 2) {
          selectedReadGoal = JSON.parse(body).messages.findLast(row => row.role === 'user')?.content;
          call = { name: 'fetch_url', args: { url: origin + (String(selectedReadGoal).includes(origin + '/read') ? '/read' : '/old') } };
        }
        const delta = call
          ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.args) } }] }
          : { role: 'assistant', content: step === 1 ? '找到了两条设备设置资料。' : quote + ' ' + origin + '/article' };
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end('data: ' + JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', model: 'web-fixture',
          choices: [{ index: 0, delta, finish_reason: call ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 30 } }) + '\n\ndata: [DONE]\n\n');
      });
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
    const page = browser.contexts()[0].pages().find(candidate => candidate.url().startsWith('https://app.kok.local'));
    await page.waitForFunction(() => !$('#startup'));
    await page.evaluate(async url => {
      await native('saveAiConfig', { endpoint: url + '/v1', searchEndpoint: url + '/search', model: 'web-fixture', clearKey: true, automatic: false });
      await refresh();
      navigate('agent');
      await AgentUi.newSession();
      Object.assign(AgentUi.state, { skill: '', intent: 'assist', protocol: 'auto', scope: 'all', requestLimit: 8 });
      AgentUi.render();
    }, origin);
    const profile = process.env.KOK_TEST_PROFILE;
    const input = page.locator('#agent-input');
    await input.fill('请联网搜索设备设置资料，给我两个网页选项。');
    await page.locator('.agent-send').press('Enter');

    async function approval(tool) {
      await page.waitForFunction(name => AgentUi.state.messages.some(message => message.tool === name && message.status === 'pending'), tool);
      const id = await page.evaluate(name => AgentUi.state.messages.find(message => message.tool === name && message.status === 'pending').id, tool);
      return page.locator(`[data-agent-run="${id}"]`);
    }
    const search = await approval('web_search');
    assert.deepEqual(hits, { search: 0, redirect: 0, article: 0 });
    assert.equal(await page.locator('[data-agent-web-preview]').first().textContent(), `${origin}\ndevice setup`);
    const searchId = await search.getAttribute('data-agent-run');
    await assert.rejects(() => page.evaluate(callId => native('agentTaskDecide', {
      taskId: AgentUi.state.watch, callId, approve: true, batch: true
    }), searchId), /逐项确认/);
    assert.equal(hits.search, 0);
    await search.press('Enter');
    await page.waitForFunction(() => !AgentUi.state.job);
    const requestsBeforeSelection = requests;
    const nextNote = '请记下采样间隔。';
    await input.fill(nextNote);
    await page.locator('[data-agent-search-results]').click();
    const options = page.locator('[data-web-search-results]');
    await options.getByText('Archived settings overview').waitFor();
    assert.equal(await options.locator('[data-web-select-result]').count(), 2);
    assert(await options.getByText('Sampling and inventory instructions', { exact: true }).isVisible());
    const chosen = options.locator('li').filter({ hasText: title });
    assert(await chosen.getByText(origin + '/read', { exact: true }).isVisible());
    if (profile) await page.screenshot({ path: path.join(profile, 'agent-web-search-results.png'), animations: 'disabled' });
    await chosen.locator('[data-web-select-result]').click();
    await options.waitFor({ state: 'hidden' });
    const draft = await input.inputValue();
    assert(draft.startsWith(nextNote) && draft.endsWith(origin + '/read'));
    assert.equal(requests, requestsBeforeSelection);
    assert.deepEqual(hits, { search: 1, redirect: 0, article: 0 });
    await page.locator('.agent-send').press('Enter');
    const read = await approval('fetch_url');
    assert(String(selectedReadGoal).includes(nextNote) && String(selectedReadGoal).includes(origin + '/read'));
    assert(!String(selectedReadGoal).includes('Sampling and inventory instructions'));
    assert.deepEqual(hits, { search: 1, redirect: 0, article: 0 });
    assert.deepEqual(searchParams, { q: 'device setup', format: 'json' });
    assert((await page.locator('[data-agent-web-preview]').allTextContents()).includes(origin + '/read'));
    await read.press('Enter');
    await page.waitForFunction(() => !AgentUi.state.job);
    const task = await page.evaluate(() => native('agentTaskRead', { taskId: AgentUi.state.watch }));
    assert.equal(task.status, 'completed', task.error);
    const receipt = task.messages.find(message => message.tool === 'fetch_url' && message.status === 'done');
    assert(receipt, 'The approved read must produce a tool receipt.');
    assert.deepEqual([receipt.result.url, receipt.result.title, receipt.result.site], [origin + '/article', title, site]);
    assert(receipt.readPreview.includes('Fetched ' + origin + '/article'));
    assert(receipt.readPreview.includes('Title: ' + title));
    assert(receipt.readPreview.includes('Site: ' + site));
    assert(receipt.readPreview.includes(quote));
    assert(!receipt.readPreview.includes(finalParagraph), 'The card preview must be shorter than the saved text.');
    assert.doesNotMatch(receipt.readPreview, /NAVIGATION_ONLY|HIDDEN_ONLY/);
    const card = page.locator(`[data-agent-card="${receipt.id}"] [data-agent-web-source]`);
    await card.getByText(title, { exact: true }).waitFor();
    assert(await card.getByText(origin + '/article', { exact: true }).isVisible());
    assert.equal(await page.evaluate(url => state.items.filter(item => item.sourceInfo?.url === url).length, origin + '/article'), 0);
    await card.locator('[data-agent-save-web-source]').click();
    const open = card.locator('[data-agent-open-item]');
    await open.waitFor();
    const savedId = await open.getAttribute('data-agent-open-item');
    const { item, text } = await page.evaluate(async id => ({
      item: byId(id), text: (await native('documentSource', { id })).text
    }), savedId);
    assert.deepEqual([item.name, item.ext, item.collection, item.sourceInfo?.url], [title, 'MD', 'Inbox', origin + '/article']);
    assert(text.includes(quote) && text.includes(finalParagraph));
    assert.doesNotMatch(text, /Fetched |NAVIGATION_ONLY|HIDDEN_ONLY/);
    if (profile) {
      await card.locator('summary').click();
      await card.locator('pre').waitFor();
      await page.screenshot({ path: path.join(profile, 'agent-web-source-saved.png'), animations: 'disabled' });
    }

    await page.evaluate(() => AgentUi.newSession());
    await page.locator('#agent-input').fill('@Device');
    await page.locator('#agent-command-menu').getByText(title, { exact: true }).click();
    assert(await page.evaluate(id => AgentUi.state.context.includes(id), savedId));
    assert.deepEqual(hits, { search: 1, redirect: 1, article: 1 });
    assert.equal(unselectedReads, 0);
    if (profile) await fs.writeFile(path.join(profile, 'agent-web-source-validation.json'), JSON.stringify({
      passed: true, finalUrl: item.sourceInfo.url, title: item.name, collection: item.collection, savedId,
      candidates: 2, chosenUrl: origin + '/read', draftPreserved: true, unselectedReads,
      savedTextBeyondPreview: true, reusedInNewSession: true, articleRequests: hits.article
    }, null, 2));
    console.log('PASS: selected a search result, kept the draft, approved one redirected page read, and reused the saved source.');
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
