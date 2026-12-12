'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const PptxGenJS = require('pptxgenjs');
const { chromium } = require('./browser.cjs');
const { execute } = require(path.join(process.env.KOK_TEST_RUNTIME || path.join(__dirname, '../dist/kok/runtime/research'), 'spreadsheet.cjs'));

async function chartParts(bytes, expectedType) {
  const packageFile = await JSZip.loadAsync(bytes);
  const chartPart = Object.keys(packageFile.files).find(name => /^ppt\/charts\/[^/]+\.xml$/.test(name));
  const linkedWorkbook = Object.keys(packageFile.files).find(name => /^ppt\/embeddings\/[^/]+\.xlsx$/.test(name));
  assert(chartPart && linkedWorkbook);
  const chartXml = await packageFile.file(chartPart).async('string');
  assert.match(chartXml, new RegExp('<c:' + expectedType + 'Chart>'));
  assert.match(chartXml, /<c:externalData r:id=/);
  const slideXml = await packageFile.file('ppt/slides/slide1.xml').async('string');
  assert.match(slideXml, /<c:chart r:id=/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await packageFile.file(linkedWorkbook).async('nodebuffer'));
  return { packageFile, chartXml, slideXml, workbook: workbook.getWorksheet('Sheet1') };
}

async function verifyWebTableEdition(page, { projectId, sourceId }) {
  const { inspectPageTables } = await import('../browser-extension/table-capture.mjs');
  await page.evaluate(() => {
    const fixture = document.createElement('section');
    fixture.id = 'web-table-fixture';
    fixture.style.cssText = 'position:fixed;left:-2000px;top:0;width:600px';
    fixture.innerHTML = `<table hidden><caption>隐藏表</caption><tr><td>skip</td></tr></table>
      <table><caption>其他项目</caption><tr><td>示例</td></tr></table>
      <table><caption>晨湾项目预算</caption>
        <thead><tr><th>项目</th><th>金额</th><th colspan="2">备注</th></tr></thead>
        <tbody><tr style="display:none"><td>隐藏行</td><td>900</td></tr>
          <tr><td>纸张</td><td>45</td><td rowspan="2">0012</td><td>=2+2</td></tr>
          <tr><td>装订</td><td>30</td><td>需复核</td></tr>
          <tr><td>合计</td><td>75</td><td></td><td></td></tr></tbody></table>`;
    document.body.append(fixture);
  });
  const catalog = await page.evaluate(inspectPageTables);
  assert.deepEqual(catalog.labels, ['其他项目', '晨湾项目预算']);
  const table = await page.evaluate(inspectPageTables, 1);
  assert.deepEqual(table.rows, [['项目','金额','备注',''],['纸张','45','0012','=2+2'],['装订','30','','需复核'],['合计','75','','']]);
  await page.evaluate(() => document.querySelector('#web-table-fixture').remove());

  await page.evaluate(async () => {
    if ($('#small-dialog').open) await closeSmall();
    navigate('works');
  });
  await page.locator(`[data-project-card="${projectId}"] [data-project-open]`).press('Enter');
  await page.locator('[data-project-report-new]').press('Enter');
  const form = page.locator('[data-project-report-form]');
  await form.locator('[name=label]').fill('网页预算第 2 周');
  const nextSource = form.locator('[name=nextSourceId]');
  await nextSource.selectOption(sourceId);

  const connection = await page.evaluate(async () => {
    await native('libraryAccessConfigure', { capture: true, read: false, ids: [] });
    return native('libraryAccessConnection');
  });
  const capture = { title: table.caption, url: 'https://client.example/projects/weekly?session=fixture#budget', table: table.rows };
  const sendCapture = (request, token = connection.captureToken) => fetch(connection.captureUrl, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token, origin: 'chrome-extension://kok-fixture' },
    body: JSON.stringify(request)
  });
  try {
    assert.equal((await sendCapture(capture, 'unpaired-fixture')).status, 403);
    assert.equal((await sendCapture({ ...capture, table: [['有效'], []] })).status, 400);
    const response = await sendCapture(capture);
    assert.equal(response.status, 200);
    const saved = await response.json();
    const duplicate = await sendCapture(capture);
    assert.equal(duplicate.status, 200);
    assert.equal((await duplicate.json()).id, saved.id);
    await form.locator('[data-project-capture-status]').filter({ hasText: '已收到网页表格' }).waitFor();
    assert.equal(await form.locator('[name=label]').inputValue(), '网页预算第 2 周');
    assert.equal(await nextSource.inputValue(), sourceId);
    await nextSource.selectOption(saved.id);
    await form.locator('[data-project-capture-origin]').getByText('https://client.example/projects/weekly', { exact: true }).waitFor();
    const workbook = await page.evaluate(id => byId(id), saved.id);
    assert.equal(workbook.ext, 'XLSX');
    assert.equal(workbook.sourceInfo.kind, 'table');
    assert(!Number.isNaN(Date.parse(workbook.sourceInfo.captured)));
    const data = new ExcelJS.Workbook();
    await data.xlsx.readFile(workbook.path);
    const sheet = data.getWorksheet('Sheet1');
    assert.equal(sheet.getCell('B4').value, 75);
    assert.equal(sheet.getCell('C2').value, '0012');
    assert.equal(sheet.getCell('D2').value, '=2+2');
    assert.equal(sheet.getCell('D2').formula, undefined);

    await form.locator('[data-project-report-rebind] summary').press('Enter');
    for (const field of await form.locator('[data-rebind-sheet]').all()) await field.fill('Sheet1');
    await form.locator('[type=submit]').press('Enter');
    const review = page.locator('[data-project-report-review]');
    await review.getByText('https://client.example/projects/weekly', { exact: true }).waitFor();
    assert.match(await review.innerText(), /预算!B4 → Sheet1!B4[\s\S]*75/);
    await review.locator('[data-project-report-apply]').press('Enter');
    const history = page.locator('[data-project-report-history]');
    await history.locator('[data-project-period]').getByText('网页预算第 2 周', { exact: true }).waitFor();
    const report = await page.evaluate(id => native('projectSpreadsheetState', { projectId: id }), projectId);
    assert.equal(report.periods[0].source.id, saved.id);
    assert.equal(report.periods[0].files.length, 2);
    await history.locator('[data-project-report-undo]').press('Enter');
    await history.locator('[data-project-period]').waitFor({ state: 'hidden' });
    assert.equal((await page.evaluate(id => native('projectSpreadsheetState', { projectId: id }), projectId)).sources[0].file.id, sourceId);
    assert(await page.evaluate(id => !!byId(id), saved.id));

    // A saved snapshot that was modified in Excel must not stand in for a fresh capture.
    const original = await fs.readFile(workbook.path);
    try {
      await fs.appendFile(workbook.path, '\n');
      const fresh = await sendCapture(capture);
      assert.equal(fresh.status, 200);
      assert.notEqual((await fresh.json()).id, saved.id);
    } finally {
      await fs.writeFile(workbook.path, original);
    }
  } finally {
    await page.evaluate(() => native('libraryAccessConfigure', { capture: false, read: false, ids: [] }));
  }
  console.log('PASS: visible web table, paired capture, workbook provenance, live report selection, edition and batch undo.');
}

async function verifyExistingTemplates(page, cdp, folder, sourceId) {
  const word = await page.evaluate(() => native('createDocument', { name: '海桥周报模板', format: 'docx',
    text: '# 海桥项目进度\n\n阶段金额 {{sheet:预算!B4}} 元\n\n保留正文：里程碑待复核。', collection: '' }));
  const wordPath = path.join(folder, '现有海桥周报.docx');
  const slidesPath = path.join(folder, '现有海桥演示.pptx');
  await fs.copyFile(word.path, wordPath);
  const presentation = new PptxGenJS();
  const slide = presentation.addSlide();
  slide.background = { color: '173854' };
  slide.addText(['阶段金额 {{sheet:', '预算', '!B4}} 元'].map(text => ({ text })), { x: 1.2, y: 2.1, w: 7, h: 1, color: 'D9EEE6', fontSize: 30 });
  slide.addNotes('下周复核的演讲备注');
  await presentation.writeFile({ fileName: slidesPath });

  const replacementPath = path.join(folder, '新版指标表.xlsx');
  const replacement = new ExcelJS.Workbook();
  replacement.addWorksheet('新预算').addRows([['项目', '金额'], ['纸张', 35], ['装订', 10], ['运输', 28], ['合计', 73]]);
  await replacement.xlsx.writeFile(replacementPath);
  const paths = [wordPath, slidesPath, replacementPath];
  const originals = await Promise.all(paths.map(file => fs.readFile(file)));
  await dropFiles(cdp, paths);
  await page.waitForFunction(files => files.every(file => state.items.some(item => item.path === file)), paths);
  const [wordId, slidesId, replacementId] = await page.evaluate(files => files.map(file => state.items.find(item => item.path === file).id), paths);

  await page.locator('.nav-primary [data-route="works"]').click();
  await page.locator('[data-project-new]').press('Enter');
  await page.locator('#project-name').fill('海桥模板续做');
  await page.locator(`[data-project-material="${sourceId}"]`).check();
  await page.locator('[data-project-save]').press('Enter');
  await page.locator('#operation-apply').press('Enter');
  const card = page.locator('[data-project-card]').filter({ hasText: '海桥模板续做' });
  const projectId = await card.getAttribute('data-project-card');
  await card.locator('[data-project-open]').press('Enter');
  const detail = page.locator(`[data-project-detail="${projectId}"]`);
  const templateForm = page.locator('[data-project-template-form]');
  const templateReview = page.locator('[data-project-template-review]');
  for (const templateId of [wordId, slidesId]) {
    await detail.locator('[data-project-template]').press('Enter');
    assert.equal(await templateForm.locator('[name=sourceId]').inputValue(), sourceId);
    await templateForm.locator('[name=templateId]').selectOption(templateId);
    await templateForm.locator('[type=submit]').press('Enter');
    await templateReview.waitFor();
    assert.match(await templateReview.innerText(), /预算!B4[\s\S]*30/);
    if (templateId === wordId) {
      await fs.appendFile(wordPath, Buffer.from('\n'));
      await templateReview.locator('[data-template-apply]').press('Enter');
      await templateReview.locator('[role=alert]').filter({ hasText: '关联内容已修改' }).waitFor();
      await fs.writeFile(wordPath, originals[0]);
    }
    await templateReview.locator('[data-template-apply]').press('Enter');
    await detail.waitFor();
  }
  const linked = await page.evaluate(async id => (await native('workspaceState')).spaces.find(project => project.id === id).artifacts.map(byId), projectId);
  const docs = await Promise.all(linked.map(item => fs.readFile(item.path)));
  for (const [index, originalPart] of ['word/styles.xml', 'ppt/slideMasters/slideMaster1.xml'].entries()) {
    const original = await JSZip.loadAsync(originals[index]);
    const current = await JSZip.loadAsync(docs[index]);
    assert.deepEqual(await current.file(originalPart).async('nodebuffer'), await original.file(originalPart).async('nodebuffer'));
  }
  assert.deepEqual(await Promise.all(paths.map(file => fs.readFile(file))), originals);

  await detail.locator('[data-project-report-new]').press('Enter');
  const periodForm = page.locator('[data-project-report-form]');
  await periodForm.locator('[name=label]').fill('新版指标');
  await periodForm.locator('[name=nextSourceId]').selectOption(replacementId);
  await periodForm.locator('[type=submit]').press('Enter');
  await periodForm.locator('[role=alert]').filter({ hasText: '预算!B4' }).waitFor();
  await periodForm.locator('[data-project-report-rebind] summary').press('Enter');
  const rows = periodForm.locator('[data-report-binding]');
  assert.equal(await rows.count(), 2);
  for (const row of await rows.all()) {
    await row.locator('[data-rebind-sheet]').fill('新预算');
    await row.locator('[data-rebind-range]').fill('B5');
  }
  await periodForm.locator('[type=submit]').press('Enter');
  const periodReview = page.locator('[data-project-report-review]');
  await periodReview.locator('[data-sheet-change]').first().waitFor();
  assert.match(await periodReview.innerText(), /预算!B4 → 新预算!B5[\s\S]*73/);
  await periodReview.locator('[data-project-report-apply]').press('Enter');
  await detail.locator('[data-project-period]').waitFor();
  const updated = await page.evaluate(async id => {
    const result = await native('projectSpreadsheetState', { projectId: id });
    return { bindings: result.sources[0].bindings, files: result.periods[0].files.map(file => byId(file.id)) };
  }, projectId);
  assert(updated.bindings.every(row => row.sheet === '新预算' && row.range === 'B5'));
  const document = await page.evaluate(id => native('documentSource', { id }), updated.files[0].id);
  assert.match(document.text, /阶段金额\s*73\s*元[\s\S]*里程碑待复核/);
  const deck = await JSZip.loadAsync(await fs.readFile(updated.files[1].path));
  assert.match(await deck.file('ppt/slides/slide1.xml').async('string'), /173854[\s\S]*D9EEE6[\s\S]*>73</);
  assert.match(await deck.file('ppt/notesSlides/notesSlide1.xml').async('string'), /下周复核的演讲备注/);
  await detail.locator('[data-project-report-undo]').press('Enter');
  await detail.locator('[data-project-period]').waitFor({ state: 'hidden' });
  assert.deepEqual(await Promise.all(linked.map(item => fs.readFile(item.path))), docs);
}

async function dropFiles(cdp, files) {
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await cdp.send('Input.dispatchDragEvent', { type, x: 500, y: 300, data: { items: [], files, dragOperationsMask: 1 } });
  }
}

async function listenForModel(server) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1';
    try {
      const ready = await fetch(endpoint, { method: 'HEAD', signal: AbortSignal.timeout(4000) });
      assert.equal(ready.status, 204);
      return endpoint;
    } catch (error) {
      await new Promise(resolve => server.close(resolve));
      if (error.cause?.message !== 'bad port') throw error;
    }
  }
  throw new Error('No fetch-compatible loopback port for the model fixture.');
}

async function addManualReportNotes(doc, deck) {
  const reportPackage = await JSZip.loadAsync(await fs.readFile(doc.path));
  const body = await reportPackage.file('word/document.xml').async('string');
  assert.match(body, /备注保留。/);
  reportPackage.file('word/document.xml', body.replace('备注保留。', '客户确认保留现有交付节奏。'));
  await fs.writeFile(doc.path, await reportPackage.generateAsync({ type: 'nodebuffer' }));
  const presentation = await JSZip.loadAsync(await fs.readFile(deck.path));
  const notesPart = 'ppt/notesSlides/notesSlide1.xml';
  const notes = await presentation.file(notesPart).async('string');
  assert.match(notes, /外部追加的演讲备注/);
  presentation.file(notesPart, notes.replace('外部追加的演讲备注', '下周向客户复核里程碑。'));
  await fs.writeFile(deck.path, await presentation.generateAsync({ type: 'nodebuffer' }));
}

async function verifyProjectEditions(page, cdp, folder, { projectId, sourceId, notesId, updated, doc, deck, pie }) {
  await page.evaluate(() => closeViewer());
  const reopen = async () => {
    await page.evaluate(() => navigate('works'));
    await page.locator(`[data-project-card="${projectId}"] [data-project-open]`).press('Enter');
  };

  await addManualReportNotes(doc, deck);
  const previous = await Promise.all([doc, deck, pie].map(item => fs.readFile(item.path)));
  const invalid = path.join(folder, '缺少合计行.xlsx');
  const incomplete = new ExcelJS.Workbook();
  incomplete.addWorksheet('预算').addRows([['项目', '金额'], ['纸张', 35]]);
  await incomplete.xlsx.writeFile(invalid);

  // Drop the replacement workbook as a separate library file, then reopen the project in a fresh renderer.
  await page.locator('#small-dialog').waitFor({ state: 'hidden' });
  await dropFiles(cdp, [updated, invalid]);
  await page.waitForFunction(files => files.every(file => state.items.some(item => item.path === file)), [updated, invalid]);
  const ids = await page.evaluate(files => files.map(file => state.items.find(item => item.path === file).id), [updated, invalid]);
  const [nextSourceId, invalidId] = ids;
  const currentSource = page.locator('.agent-recent-facts dd').first();
  const recent = page.locator('.agent-recent-project');
  const nextEdition = recent.locator('[data-agent-open-project]');
  const form = page.locator('[data-project-report-form]');

  // The bound project can be inspected from an existing session. An empty session shows the resume card.
  await page.locator('.nav-primary [data-route="agent"]').click();
  await page.locator(`.agent-project [data-agent-open-project="${projectId}"]`).press('Enter');
  await page.locator(`[data-project-detail="${projectId}"]`).waitFor();
  await page.evaluate(async () => { await closeSmall(); await setting({ startPage: 'agent' }); });
  await page.locator('[data-agent-new]').press('Enter');
  await page.locator('[data-agent-project-clear]').press('Enter');
  await page.evaluate(() => AgentUi.save());
  await page.reload();
  await page.waitForFunction(() => typeof native === 'function' && !document.body.classList.contains('booting'));
  await recent.getByRole('heading', { name: '晨湾客户周报' }).waitFor();
  assert.equal(await currentSource.innerText(), '预算');
  assert.match(await recent.innerText(), /已有成果\s+DOCX \/ PPTX/);
  await page.screenshot({ path: path.join(folder, 'agent-recent-project.png'), animations: 'disabled' });
  const draft = page.locator('#agent-input');
  await draft.fill('整理下周给客户的问题');
  await nextEdition.press('Enter');
  await form.waitFor();
  assert.equal(await form.locator('[name=sourceId]').inputValue(), sourceId);
  await form.locator('[data-project-open]').press('Enter');
  const bindings = page.locator('[data-project-report-source]');
  await bindings.locator('summary').press('Enter');
  assert.match(await bindings.innerText(), /预算!B4/);
  assert.match(await bindings.innerText(), /预算!A1:B3/);
  await bindings.locator('[data-project-report-new]').press('Enter');
  await form.locator('[name=label]').fill('第 2 周');
  await form.locator('[name=nextSourceId]').selectOption(invalidId);
  await form.locator('[type=submit]').press('Enter');
  await form.locator('[role=alert]').filter({ hasText: '预算!B4' }).waitFor();
  await form.locator('[name=nextSourceId]').selectOption(nextSourceId);
  await form.locator('[type=submit]').press('Enter');
  const review = page.locator('[data-project-report-review]');
  await review.waitFor();
  assert.equal(await review.locator('[data-sheet-change]').count(), 3);
  assert.match(await review.innerText(), /已重算/);
  assert.match(await review.innerText(), /55/);
  assert.match(await review.innerText(), /30/);
  assert.deepEqual(await Promise.all([doc, deck, pie].map(item => fs.readFile(item.path))), previous);
  await page.screenshot({ path: path.join(folder, 'project-edition-review.png') });

  const replacement = await fs.readFile(updated);
  await fs.appendFile(updated, Buffer.from('\n'));
  await review.locator('[data-project-report-apply]').press('Enter');
  await review.locator('[role=alert]').filter({ hasText: '关联内容已修改' }).waitFor();
  await fs.writeFile(updated, replacement);
  const beforeDeliver = await page.evaluate(() => state.items.filter(item => item.ownedDocument).length);
  assert.equal(beforeDeliver, 3);
  await review.locator('[data-project-report-back]').press('Enter');
  assert.equal(await form.locator('[name=nextSourceId]').inputValue(), nextSourceId);
  await page.evaluate(async () => { await setting({ theme: 'dark' }); applyTheme(); });
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: Math.floor(viewport.width / 1.25),
    height: Math.floor(viewport.height / 1.25), deviceScaleFactor: 1.25, mobile: false });
  await form.locator('[type=submit]').press('Enter');
  await review.waitFor();
  assert(await review.locator('[role=region]').evaluate(element => document.activeElement === element));
  assert.equal(await page.evaluate(() => document.body.dataset.theme), 'dark');
  assert(await review.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  await page.screenshot({ path: path.join(folder, 'project-edition-review-dark-125.png') });
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  assert(await review.locator('[data-project-report-apply]').evaluate(element => document.activeElement === element));
  await page.keyboard.press('Enter');
  const history = page.locator('[data-project-report-history]');
  await history.locator('[data-project-period]').waitFor();
  assert.equal(await history.locator('[data-project-delivered]').count(), 4);
  assert(await history.evaluate(element => !!(element.compareDocumentPosition(document.querySelector('[data-project-artifact]')) & Node.DOCUMENT_POSITION_FOLLOWING)));
  const period = await page.evaluate(async id => (await native('projectSpreadsheetState', { projectId: id })).periods[0], projectId);
  assert.equal(period.source.id, nextSourceId);
  const newFiles = await page.evaluate(ids => ids.map(byId), period.files.map(file => file.id));
  const report = newFiles.find(item => item.ext === 'DOCX');
  const slides = newFiles.find(item => item.ext === 'PPTX');
  const reportText = await page.evaluate(id => native('documentSource', { id }), report.id);
  assert.match(reportText.text, /合计为\s*55\s*元/);
  assert.match(reportText.text, /客户确认保留现有交付节奏/);
  const slidesParts = await chartParts(await fs.readFile(slides.path), 'bar');
  assert.match(slidesParts.slideXml, />55</);
  assert.equal(slidesParts.workbook.getCell('B2').value, 35);
  assert.match(await slidesParts.packageFile.file('ppt/notesSlides/notesSlide1.xml').async('string'), /下周向客户复核里程碑/);
  assert.deepEqual(await Promise.all([doc, deck, pie].map(item => fs.readFile(item.path))), previous);

  const active = await page.evaluate(async id => (await native('workspaceState')).spaces.find(row => row.id === id), projectId);
  assert.deepEqual(active.artifacts, [report.id, slides.id]);
  assert.deepEqual(active.members, [nextSourceId, notesId]);
  const oldLinks = await page.evaluate(id => native('spreadsheetLinks', { id }), sourceId);
  assert.deepEqual(oldLinks.map(item => item.id), [pie.id]);
  const currentLinks = await page.evaluate(id => native('spreadsheetLinks', { id }), nextSourceId);
  assert.deepEqual(new Set(currentLinks.map(item => item.id)), new Set(active.artifacts));
  await page.screenshot({ path: path.join(folder, 'project-edition-deliveries.png') });

  await page.evaluate(() => closeSmall());
  await recent.getByText('第 2 周 · DOCX / PPTX', { exact: true }).waitFor();
  assert.equal(await currentSource.innerText(), await page.evaluate(id => byId(id).name, nextSourceId));
  assert.equal(await draft.inputValue(), '整理下周给客户的问题');
  assert(await recent.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  await page.screenshot({ path: path.join(folder, 'agent-recent-project-dark-125.png'), animations: 'disabled' });
  await nextEdition.press('Enter');
  await form.waitFor();
  assert.equal(await form.locator('[name=sourceId]').inputValue(), nextSourceId);
  await form.locator('[data-project-open]').press('Enter');

  for (const item of [doc, deck, report, slides]) {
    await history.locator(`[data-project-delivered="${item.id}"]`).press('Enter');
    await page.waitForFunction(id => state.viewer?.id === id, item.id);
    if (item.ext === 'PPTX') await page.locator('#ppt-slide kok-spreadsheet-chart canvas').waitFor();
    else await page.waitForFunction(() => state.book?.chapters?.length > 0);
    await page.evaluate(() => closeViewer());
    await reopen();
  }
  const persistedFiles = await Promise.all(newFiles.map(item => fs.readFile(item.path)));
  await fs.appendFile(report.path, Buffer.from('\n'));
  await history.locator('[data-project-report-undo]').press('Enter');
  await history.locator('[role=alert]').filter({ hasText: '内容已被修改' }).waitFor();
  assert.equal(await history.locator('[data-project-period] [data-project-delivered]').count(), 2);
  await fs.writeFile(report.path, persistedFiles[newFiles.indexOf(report)]);
  await history.locator('[data-project-report-undo]').press('Enter');
  await history.locator('[data-project-period]').waitFor({ state: 'hidden' });
  const restored = await page.evaluate(async id => (await native('workspaceState')).spaces.find(row => row.id === id), projectId);
  assert.deepEqual(restored.artifacts, [doc.id, deck.id]);
  assert.deepEqual(restored.members, [sourceId, notesId]);
  assert.deepEqual(restored.reportPeriods, []);
  assert.deepEqual(await Promise.all([doc, deck, pie].map(item => fs.readFile(item.path))), previous);
  assert.deepEqual(await Promise.all(newFiles.map(item => fs.readFile(item.path))), persistedFiles);
  await page.evaluate(() => closeSmall());
  await page.locator('.nav-primary [data-route="agent"]').click();
  await recent.getByText('预算', { exact: true }).waitFor();
  assert.equal(await nextEdition.getAttribute('data-agent-report-source'), sourceId);

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 440, height: 420, deviceScaleFactor: 1, mobile: false });
  assert(await recent.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  assert(await page.locator('.agent-main').evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  await nextEdition.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(folder, 'agent-recent-project-compact.png'), animations: 'disabled' });

  const sourcePath = await page.evaluate(id => byId(id).path, sourceId);
  const moved = path.join(folder, '暂存的首期表格.xlsx');
  await fs.rename(sourcePath, moved);
  try {
    // Recheck an open action from a stale card. The project remains accessible if the source moved.
    await nextEdition.press('Enter');
    await bindings.getByText('预算', { exact: true }).waitFor();
    assert(await form.isHidden());
    await page.evaluate(async () => { await closeSmall(); await refresh(); });
    await recent.getByText('预算 · 文件已移除', { exact: true }).waitFor();
    assert.equal(await nextEdition.innerText(), '打开项目');
  } finally {
    await fs.rename(moved, sourcePath);
  }
  await page.evaluate(() => refresh());
  await recent.getByText('预算', { exact: true }).waitFor();
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await fs.writeFile(path.join(folder, 'project-editions.json'), JSON.stringify({ projectId, officeMode: 'External Office package edits', sourceId, nextSourceId,
    prior: [doc, deck], delivered: newFiles, valueBefore: 30, valueAfter: 55, originalFilesIdentical: true, undoRestoredProject: true }, null, 2));
}

async function main() {
  assert(process.env.KOK_TEST_PROFILE, 'Run tools/test-electron.ps1 -Suites spreadsheet-links.');
  const folder = path.resolve(process.env.KOK_TEST_PROFILE);
  const source = path.join(folder, '预算.xlsx');
  const meetingNotes = path.join(folder, '第一周会议纪要.md');
  await fs.writeFile(meetingNotes, '# 会议纪要\n\n客户希望下周一起复核交付节奏。\n');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('预算');
  sheet.addRows([['项目', '金额'], ['纸张', 10], ['笔', 20]]);
  sheet.getCell('B4').value = { formula: 'SUM(B2:B3)', result: 30 };
  await workbook.xlsx.writeFile(source);
  let sourceId;
  let notesId;
  let turn = 0;
  let browser;
  let page;
  const errors = [];
  const fixtureErrors = [];
  const model = http.createServer((request, response) => {
    if (request.method === 'HEAD') {
      response.writeHead(204);
      response.end();
      return;
    }
    let raw = '';
    request.on('data', chunk => { raw += chunk; });
    request.on('end', () => {
      try {
        const body = JSON.parse(raw);
        const link = '{{sheet:' + sourceId + '!预算!B4}}';
        const actions = [
          ['read_spreadsheet', { id: sourceId, sheet: '预算', range: 'A1:B4' }],
          ['read_items', { ids: [notesId] }],
          ['create_document', { name: '预算报告', format: 'docx', text: '# 预算\n\n合计为 ' + link + ' 元。\n\n客户希望下周一起复核交付节奏。\n\n备注保留。' }],
          ['create_presentation', { title: '预算演示', slides: [{ title: '支出概览', subtitle: '合计 ' + link + ' 元',
            notes: '保留的演讲备注', sheet_chart: { id: sourceId, sheet: '预算', range: 'A1:B3', type: 'column' } }] }]
        ];
        if (turn === 2) assert(body.messages.some(message => typeof message.content === 'string' && message.content.includes('客户希望下周一起复核交付节奏')));
        const action = actions[turn++];
        if (action) assert(body.tools.some(tool => tool.function.name === action[0]));
        const delta = action ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
          function: { name: action[0], arguments: JSON.stringify(action[1]) } }] }
          : { role: 'assistant', content: '预算报告和一页演示已生成，图表与合计引用预算工作表。' };
        const chunk = { id: randomUUID(), object: 'chat.completion.chunk', model: 'links-fixture',
          choices: [{ index: 0, delta, finish_reason: action ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 40 } };
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n');
      } catch (error) {
        fixtureErrors.push(error.stack);
        response.writeHead(500);
        response.end('fixture failed');
      }
    });
  });
  const endpoint = await listenForModel(model);
  try {
    browser = await chromium.connectOverCDP('http://127.0.0.1:9225');
    page = browser.contexts()[0].pages().find(view => view.url().startsWith('https://app.kok.local'));
    page.setDefaultTimeout(30000);
    page.on('pageerror', error => errors.push(error.message));
    const cdp = await page.context().newCDPSession(page);
    await page.evaluate(() => navigate('works'));
    await page.locator('[data-project-weekly]').press('Enter');
    await page.locator('#project-name').fill('晨湾客户周报');
    await page.locator('[data-project-save]').press('Enter');
    await page.locator('#project-form [role=alert]').filter({ hasText: 'XLSX 或 CSV' }).waitFor();
    await page.locator('#project-form [data-close-small]').click();
    await page.locator('#small-dialog').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(async () => (await native('workspaceState')).spaces.length), 0);

    await dropFiles(cdp, [source, meetingNotes]);
    await page.waitForFunction(files => files.every(file => state.items.some(item => item.path === file)), [source, meetingNotes]);
    [sourceId, notesId] = await page.evaluate(files => files.map(file => state.items.find(item => item.path === file).id), [source, meetingNotes]);
    await page.evaluate(endpoint => native('saveAiConfig', { endpoint, model: 'links-fixture', clearKey: true, automatic: false }), endpoint);
    await page.locator('.nav-primary [data-route="works"]').click();
    await page.locator('[data-project-weekly]').press('Enter');
    await page.locator('#project-name').fill('晨湾客户周报');
    await page.locator(`[data-project-material="${notesId}"]`).check();
    await page.locator(`[data-project-material="${sourceId}"]`).check();
    await page.screenshot({ path: path.join(folder, 'first-week-project-form.png'), animations: 'disabled' });
    await page.locator('[data-project-save]').press('Enter');
    await page.locator('#operation-apply').press('Enter');
    await page.locator('.agent-project[data-agent-project]').waitFor();
    const projectId = await page.locator('.agent-project[data-agent-project]').getAttribute('data-agent-project');
    const draft = await page.locator('#agent-input').inputValue();
    assert.match(draft, /DOCX.*PPTX.*绑定.*可编辑图表/);
    assert.equal(turn, 0);
    const scope = await page.evaluate(() => AgentUi.scope());
    assert.deepEqual(scope, { mode: 'selected', ids: [sourceId, notesId], collection: '' });
    await page.screenshot({ path: path.join(folder, 'first-week-agent-draft.png') });
    await page.locator('.agent-send').click();
    for (const tool of ['create_document', 'create_presentation']) {
      await page.waitForFunction(name => AgentUi.state.messages.some(message => message.tool === name && message.status === 'pending'), tool);
      const call = await page.evaluate(name => AgentUi.state.messages.find(message => message.tool === name && message.status === 'pending'), tool);
      assert.match(call.afterText, /预算!B4\n30/);
      await page.locator('[data-agent-run="' + call.id + '"]').click();
    }
    await page.waitForFunction(() => !AgentUi.state.job);
    const finished = await page.evaluate(() => native('agentTaskRead', { taskId: AgentUi.state.watch }));
    assert.equal(finished.status, 'completed', finished.error);
    await page.evaluate(async id => { await refresh(); await openItem(id, { play: false }); }, sourceId);
    await page.locator('[data-sheet-chart]').click();
    assert(await page.locator('[data-sheet-undo]').isHidden());
    await page.locator('[data-create-sheet-chart] [name=range]').fill('A1:B3');
    await page.locator('[data-create-sheet-chart] [name=title]').fill('预算占比');
    await page.locator('[data-create-sheet-chart] [name=type]').selectOption('pie');
    await page.locator('[data-create-sheet-chart] [type=submit]').click();
    await page.locator('#ppt-slide kok-spreadsheet-chart canvas').waitFor();
    assert(await page.locator('[data-ppt-action=save]').isHidden());
    await page.screenshot({ path: path.join(folder, 'native-chart-preview.png') });

    const artifacts = await page.evaluate(() => state.items.filter(item => ['DOCX', 'PPTX'].includes(item.ext)));
    assert.equal(artifacts.length, 3);
    const doc = artifacts.find(item => item.ext === 'DOCX');
    const deck = artifacts.find(item => item.name === '预算演示');
    const pie = artifacts.find(item => item.name === '预算占比');
    const firstProject = await page.evaluate(async id => (await native('workspaceState')).spaces.find(row => row.id === id), projectId);
    assert.deepEqual(firstProject.artifacts, [doc.id, deck.id]);
    const before = await Promise.all(artifacts.map(item => fs.readFile(item.path)));
    const original = item => before[artifacts.indexOf(item)];
    const deckBefore = await chartParts(original(deck), 'bar');
    await chartParts(original(pie), 'pie');
    assert.equal(deckBefore.workbook.getCell('B2').value, 10);
    const docBefore = await JSZip.loadAsync(original(doc));
    assert.match(await docBefore.file('word/document.xml').async('string'), /<w:sdt>/);
    assert.equal((await page.evaluate(id => native('documentSource', { id }), doc.id)).linked, true);

    const current = await execute({ operation: 'read', input: { file: source, sheet: '预算', range: 'B2' } });
    assert.equal(current.ok, true, current.error);
    const updated = path.join(folder, '已重算.xlsx');
    const computed = await execute({ operation: 'edit', input: { file: source, signature: current.value.signature,
      output: updated, sheet: '预算', edits: [{ cell: 'B2', value: 35 }] } });
    assert.equal(computed.ok, true, computed.error);
    await fs.copyFile(updated, source);

    await page.evaluate(id => openItem(id, { play: false }), sourceId);
    await page.locator('[data-sheet-refresh]:enabled').click();
    const reviewed = page.locator('[data-sheet-refresh-review]');
    await reviewed.waitFor();
    assert.equal(await reviewed.locator('[data-sheet-change]').count(), 4);
    assert.match(await reviewed.innerText(), /55/);
    assert.deepEqual(await Promise.all(artifacts.map(item => fs.readFile(item.path))), before);
    await page.screenshot({ path: path.join(folder, 'linked-refresh-preview.png') });

    const preview = await page.evaluate(id => native('spreadsheetRefreshPreview', { id }), sourceId);
    const lateEdit = await JSZip.loadAsync(original(deck));
    const notes = await lateEdit.file('ppt/notesSlides/notesSlide1.xml').async('string');
    lateEdit.file('ppt/notesSlides/notesSlide1.xml', notes.replace('保留的演讲备注', '外部追加的演讲备注'));
    const manuallyEdited = await lateEdit.generateAsync({ type: 'nodebuffer' });
    await fs.writeFile(deck.path, manuallyEdited);
    await assert.rejects(page.evaluate(args => native('spreadsheetRefreshApply', args), { id: sourceId, signature: preview.signature }), /关联内容已修改/);
    assert.deepEqual(await fs.readFile(doc.path), original(doc));
    await page.evaluate(() => closeSmall());
    await page.locator('[data-sheet-refresh]').click();
    await page.locator('[data-sheet-refresh-apply]').click();
    await page.locator('[data-sheet-undo]').waitFor();

    const docAfter = await page.evaluate(id => native('documentSource', { id }), doc.id);
    assert.match(docAfter.text, /合计为\s*55\s*元/);
    const deckAfter = await chartParts(await fs.readFile(deck.path), 'bar');
    assert.match(deckAfter.slideXml, />55</);
    assert.equal(deckAfter.workbook.getCell('B2').value, 35);
    assert.match(await deckAfter.packageFile.file('ppt/notesSlides/notesSlide1.xml').async('string'), /外部追加的演讲备注/);
    const pieAfter = await chartParts(await fs.readFile(pie.path), 'pie');
    assert.equal(pieAfter.workbook.getCell('B2').value, 35);
    for (const artifact of artifacts) {
      const history = await page.evaluate(id => native('documentVersions', { id }), artifact.id);
      assert(history.versions.some(row => row.available && !row.current));
    }

    await page.locator('[data-sheet-undo]').click();
    await page.locator('[data-sheet-undo]').waitFor({ state: 'hidden' });
    assert.deepEqual(await fs.readFile(deck.path), manuallyEdited);
    assert.deepEqual(await fs.readFile(doc.path), original(doc));
    assert.deepEqual(await fs.readFile(pie.path), original(pie));
    await workbook.xlsx.writeFile(source);
    await verifyProjectEditions(page, cdp, folder, { projectId, sourceId, notesId, updated, doc, deck, pie });
    await verifyExistingTemplates(page, cdp, folder, sourceId);
    await verifyWebTableEdition(page, { projectId, sourceId });
    if (process.env.KOK_TEST_REAL_EXCEL === '1') {
      const { verifyExcelDesktopEdition } = require('./excel-desktop-fixture.cjs');
      await verifyExcelDesktopEdition(page, folder, { projectId, sourceId });
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(fixtureErrors, []);
    console.log('Linked spreadsheet Electron suite passed: native charts, spreadsheet refresh, project editions, preserved Office edits and batch undo.');
  } catch (error) {
    if (page) {
      await page.screenshot({ path: path.join(folder, 'links-failure.png') }).catch(() => {});
      const task = await page.evaluate(() => AgentUi.state.watch && native('agentTaskRead', { taskId: AgentUi.state.watch })).catch(() => null);
      await fs.writeFile(path.join(folder, 'links-failure.json'), JSON.stringify({ task, errors, fixtureErrors, turn }, null, 2));
    }
    throw error;
  } finally {
    if (browser) await browser.close();
    model.closeAllConnections();
    await new Promise(resolve => model.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
