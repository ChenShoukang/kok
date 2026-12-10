'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { chromium } = require('./browser.cjs');

(async () => {
  const hits = { search: 0, redirect: 0, article: 0 };
  let requests = 0, searchParams;
  const title = 'Weekly sourcing fixture';
  const site = 'Kok local evidence';
  const quote = 'The verified weekly total is 94.';
  const html = `<html><head><title>${title}</title><meta property="og:site_name" content="${site}"></head>
    <body><nav>NAVIGATION_ONLY</nav><article><p>${quote}</p><p hidden>HIDDEN_ONLY</p></article></body></html>`;
  let origin;
  const server = http.createServer((request, response) => {
    const target = new URL(request.url, origin);
    const route = target.pathname;
    if (route === '/search') {
      hits.search++;
      searchParams = Object.fromEntries(target.searchParams);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ results: [{ title, url: origin + '/read', content: 'Fixture evidence' }] }));
    } else if (route === '/read') {
      hits.redirect++;
      response.writeHead(302, { location: '/article' });
      response.end();
    } else if (route === '/article') {
      hits.article++;
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(html);
    } else if (route === '/v1/chat/completions') {
      request.resume();
      request.on('end', () => {
        const calls = [
          { name: 'web_search', args: { query: 'weekly evidence', limit: 1 } },
          { name: 'fetch_url', args: { url: origin + '/read' } }
        ];
        const call = calls[requests++];
        const delta = call
          ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.args) } }] }
          : { role: 'assistant', content: quote + ' ' + origin + '/article' };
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
    await page.locator('#agent-input').fill('先联网搜索一条本周数据来源，确认后读取该网页，再引用最终来源网址回答。');
    await page.locator('.agent-send').press('Enter');

    async function approval(tool) {
      await page.waitForFunction(name => AgentUi.state.messages.some(message => message.tool === name && message.status === 'pending'), tool);
      const id = await page.evaluate(name => AgentUi.state.messages.find(message => message.tool === name && message.status === 'pending').id, tool);
      return page.locator(`[data-agent-run="${id}"]`);
    }
    const search = await approval('web_search');
    assert.deepEqual(hits, { search: 0, redirect: 0, article: 0 });
    assert.equal(await page.locator('[data-agent-web-preview]').first().textContent(), `${origin}\nweekly evidence`);
    const searchId = await search.getAttribute('data-agent-run');
    await assert.rejects(() => page.evaluate(callId => native('agentTaskDecide', {
      taskId: AgentUi.state.watch, callId, approve: true, batch: true
    }), searchId), /逐项确认/);
    assert.equal(hits.search, 0);
    await search.press('Enter');
    const read = await approval('fetch_url');
    assert.deepEqual(hits, { search: 1, redirect: 0, article: 0 });
    assert.deepEqual(searchParams, { q: 'weekly evidence', format: 'json' });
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
    assert.doesNotMatch(receipt.readPreview, /NAVIGATION_ONLY|HIDDEN_ONLY/);
    assert.deepEqual(hits, { search: 1, redirect: 1, article: 1 });
    console.log('PASS: Electron showed the approved search origin and query, required individual confirmation, and retained the final page source from the bundled executor.');
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
