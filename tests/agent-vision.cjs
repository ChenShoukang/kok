'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const { PDFDocument } = require('pdf-lib');
const sharp = require('sharp');
const { chromium } = require('./browser.cjs');

function webp(background) {
  return sharp({ create: { width: 1600, height: 900, channels: 3, background } }).webp().toBuffer();
}

async function verifyPhoto(attachment, channel) {
  const { format, width, height } = await sharp(attachment.jpeg).metadata();
  assert.deepEqual([format, width, height], ['jpeg', 1280, 720]);
  const pixel = await sharp(attachment.jpeg).extract({ left: 4, top: 4, width: 1, height: 1 }).raw().toBuffer();
  assert(pixel[channel] > 210 && pixel[(channel + 1) % 3] < 65 && pixel[(channel + 2) % 3] < 65);
}

(async () => {
  const folder = path.join(process.env.KOK_TEST_PROFILE, 'visual-sources');
  await fs.mkdir(folder);
  const photo = path.join(folder, 'weekly-photo.webp');
  const report = path.join(folder, 'weekly-report.pdf');
  const unselected = path.join(folder, 'unselected.webp');
  const updatedPhoto = await webp('#17e11a');
  const pdf = await PDFDocument.create();
  pdf.addPage([300, 200]);
  pdf.addPage([300, 200]).drawText('KOK VISION PAGE TWO', { x: 24, y: 110, size: 18 });
  const pdfBytes = Buffer.from(await pdf.save());
  await Promise.all([fs.writeFile(photo, await webp('#e1181a')), fs.writeFile(report, pdfBytes), fs.writeFile(unselected, updatedPhoto)]);

  const requests = [];
  const model = 'vision-fixture';
  const summary = '已核对更新后的图片与 PDF 第 2 页。';
  let calls, serverError, page;
  const server = http.createServer(async (request, response) => {
    if (request.url !== '/v1/chat/completions') { response.writeHead(404).end(); return; }
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const index = requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8'))) - 1;
      if (index === 1) {
        await fs.writeFile(photo, updatedPhoto);
        const modified = new Date(Date.now() + 60000);
        await fs.utimes(photo, modified, modified);
      }
      if (index === 3) await page.evaluate(() => native('saveAiConfig', { vision: false }));
      const args = calls[index];
      const delta = args
        ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function', function: { name: 'read_image', arguments: JSON.stringify(args) } }] }
        : { role: 'assistant', content: summary };
      const event = { id: randomUUID(), object: 'chat.completion.chunk', model,
        choices: [{ index: 0, delta, finish_reason: args ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 300, completion_tokens: 30 } };
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
    } catch (error) {
      serverError = error;
      response.writeHead(500).end('fixture failed');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  let browser;
  try {
    browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
    const context = browser.contexts()[0];
    page = context.pages().find(candidate => candidate.url().startsWith('https://app.kok.local'));
    await page.waitForFunction(() => !$('#startup'));
    const files = [photo, report, unselected];
    const cdp = await context.newCDPSession(page);
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await cdp.send('Input.dispatchDragEvent', { type, x: 500, y: 300, data: { items: [], files, dragOperationsMask: 1 } });
    }
    await page.waitForFunction(paths => paths.every(file => state.items.some(item => item.path === file)), files);
    const [photoId, reportId] = await page.evaluate(paths => paths.map(file => state.items.find(item => item.path === file).id), files);
    calls = [{ id: photoId }, { id: reportId, page: 2 }, { id: photoId }, { id: reportId, page: 2 }];
    await page.evaluate(async ({ endpoint, model, ids }) => {
      await native('saveAiConfig', { endpoint, model, vision: true, clearKey: true, automatic: false });
      await refresh();
      navigate('agent');
      await AgentUi.newSession();
      Object.assign(AgentUi.state, { skill: '', intent: 'assist', protocol: 'auto', scope: 'selected', context: ids, requestLimit: 8 });
      AgentUi.render();
    }, { endpoint: `http://127.0.0.1:${server.address().port}/v1`, model, ids: [photoId, reportId] });
    await page.locator('#agent-input').fill('读取选中的图片和 PDF 第 2 页，核对可见内容后简短回答。');
    await page.locator('.agent-send[type=submit]').click();
    await page.waitForFunction(() => AgentUi.state.watch && !AgentUi.state.job, null, { timeout: 60000 });
    if (serverError) throw serverError;

    const task = await page.evaluate(() => native('agentTaskRead', { taskId: AgentUi.state.watch }));
    assert.equal(task.status, 'completed', task.error || JSON.stringify(task.messages));
    const receipts = task.messages.filter(message => message.tool === 'read_image' && message.status === 'done');
    assert.equal(receipts.length, 4);
    const attachments = requests.map(body => body.messages.flatMap(message => {
      if (message.role !== 'user' || !Array.isArray(message.content)) return [];
      return message.content.flatMap((part, index) => {
        if (part.type !== 'image_url') return [];
        const prefix = 'data:image/jpeg;base64,';
        assert(part.image_url.url.startsWith(prefix));
        const jpeg = Buffer.from(part.image_url.url.slice(prefix.length), 'base64');
        assert(jpeg.length > 0 && jpeg.length <= 1200 * 1024);
        return [{ label: message.content[index - 1].text, jpeg }];
      });
    }));
    assert.deepEqual(attachments.map(frames => frames.length), [0, 1, 1, 2, 0]);
    assert(attachments[1][0].label.includes(receipts[0].id) && attachments[1][0].label.includes('weekly-photo'));
    await verifyPhoto(attachments[1][0], 0);
    const pdfAttachment = attachments[2][0];
    assert(pdfAttachment.label.includes(receipts[1].id) && pdfAttachment.label.includes('weekly-report · PDF page 2'));
    const pdfImage = sharp(pdfAttachment.jpeg);
    const { format, width, height } = await pdfImage.metadata();
    assert.deepEqual([format, width, height], ['jpeg', 600, 400]);
    assert((await pdfImage.stats()).channels[0].min < 100, 'The sent PDF frame includes the second page text.');
    assert.deepEqual(attachments[3][0].jpeg, pdfAttachment.jpeg);
    assert(attachments[3][1].label.includes(receipts[2].id));
    await verifyPhoto(attachments[3][1], 1);
    assert.match(receipts[3].readPreview, /Vision is disabled/);
    assert.deepEqual(await fs.readFile(photo), updatedPhoto);
    assert.deepEqual(await fs.readFile(report), pdfBytes);
    assert.doesNotMatch(JSON.stringify(task), /data:image\/jpeg|unselected/);

    const checkpoints = await page.evaluate(async () => {
      const taskId = AgentUi.state.watch;
      const events = await native('agentTaskEvents', { taskId });
      return Promise.all(events.filter(row => row.kind === 'research.checkpoint').map(row => native('agentTaskEvents', { taskId, eventId: row.id })));
    });
    assert.equal(checkpoints.length, requests.length);
    for (const event of checkpoints) {
      const snapshot = JSON.parse(gunzipSync(Buffer.from(event.data.snapshot.data, 'base64')).toString('utf8'));
      for (const op of snapshot.operations) {
        assert(!Buffer.from(op.data, 'base64').includes('data:image/jpeg;base64,'), 'Provider frames stay out of saved graph history.');
      }
    }
    console.log('PASS: Electron sent current WebP and PDF page pixels, skipped a changed frame, stopped sending frames when disabled, and kept pixels out of saved checkpoints.');
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
