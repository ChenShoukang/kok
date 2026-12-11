'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const PptxGenJS = require('pptxgenjs');
const { chromium } = require('./browser.cjs');

async function workbook(file, paper, delivery) {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('预算').addRows([['项目', '金额'], ['纸张', paper], ['装订', delivery], ['合计', paper + delivery]]);
  await book.xlsx.writeFile(file);
  return file;
}

async function importFiles(page, cdp, files) {
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await cdp.send('Input.dispatchDragEvent', { type, x: 500, y: 300, data: { items: [], files, dragOperationsMask: 1 } });
  }
  await page.waitForFunction(paths => paths.every(file => state.items.some(item => item.path === file)), files);
  return page.evaluate(paths => paths.map(file => state.items.find(item => item.path === file).id), files);
}

async function editSavedPart(file, part, before, after) {
  const archive = await JSZip.loadAsync(await fs.readFile(file));
  const text = await archive.file(part).async('string');
  assert(text.includes(before));
  archive.file(part, text.replace(before, after));
  await fs.writeFile(file, await archive.generateAsync({ type: 'nodebuffer' }));
}

async function main() {
  assert(process.env.KOK_TEST_PROFILE, 'Run tools/test-electron.ps1 -Suites agent-weekly-report.');
  const root = path.resolve(process.env.KOK_TEST_PROFILE);
  const spreadsheet = await workbook(path.join(root, '晨湾预算第1期.xlsx'), 10, 20);
  const slides = path.join(root, '晨湾演示原稿.pptx');
  const deck = new PptxGenJS();
  const slide = deck.addSlide();
  slide.addText('合计 {{sheet:预算!B4}} 元', { x: 1, y: 1, w: 8, h: 1 });
  slide.addNotes('手写演讲备注：提醒客户复核里程碑。');
  await deck.writeFile({ fileName: slides });

  const browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
  const page = browser.contexts()[0].pages().find(view => view.url().startsWith('https://app.kok.local'));
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    const cdp = await page.context().newCDPSession(page);
    const [sourceId, slideId] = await importFiles(page, cdp, [spreadsheet, slides]);
    const projectId = randomUUID().replaceAll('-', '');
    const word = await page.evaluate(() => native('createDocument', { name: '晨湾周报原稿', format: 'docx', collection: '',
      text: '# 晨湾项目周报\n\n合计 {{sheet:预算!B4}} 元\n\n手写结论：客户确认保留原交付节奏。' }));
    await page.evaluate(({ projectId, sourceId }) => {
      window.weeklyReportFixtureSave = native('workspaceSave', { kind: 'space', id: projectId, value: {
        id: projectId, kind: 'project', name: '晨湾客户周报', status: 'active', members: [sourceId] } });
    }, { projectId, sourceId });
    await page.locator('#operation-apply').click();
    await page.evaluate(() => window.weeklyReportFixtureSave);
    await page.evaluate(async ({ projectId, sourceId, templates }) => {
      for (const templateId of templates) {
        const args = { projectId, sourceId, templateId };
        const preview = await native('projectTemplatePreview', args);
        await native('projectTemplateApply', { ...args, signature: preview.signature });
      }
      await refresh();
      await AgentUi.openProject(projectId);
    }, { projectId, sourceId, templates: [word.id, slideId] });

    const reportState = () => page.evaluate(id => native('projectSpreadsheetState', { projectId: id }), projectId);
    const activeFiles = () => page.evaluate(async id => {
      const project = (await native('workspaceState')).spaces.find(space => space.id === id);
      return project.artifacts.map(byId);
    }, projectId);
    const goal = '按本周数据更新周报和 PPT，保留我手写的结论和演讲备注。';
    const baseline = await activeFiles();
    const savedBaseline = await Promise.all(baseline.map(item => fs.readFile(item.path)));
    let previous = baseline;
    let conclusion = '手写结论：客户确认保留原交付节奏。';
    let notes = '手写演讲备注：提醒客户复核里程碑。';
    const deliveries = [];
    for (const [index, before, paper, delivery] of [[2, 30, 40, 15], [3, 55, 60, 22]]) {
      if (index === 3) {
        const nextConclusion = '手写结论：交付节奏已由我调整为两周一次。';
        const nextNotes = '手写演讲备注：我补充了复核窗口。';
        await editSavedPart(previous.find(file => file.ext === 'DOCX').path, 'word/document.xml', conclusion, nextConclusion);
        await editSavedPart(previous.find(file => file.ext === 'PPTX').path, 'ppt/notesSlides/notesSlide1.xml', notes, nextNotes);
        conclusion = nextConclusion;
        notes = nextNotes;
      }
      const savedPrevious = await Promise.all(previous.map(item => fs.readFile(item.path)));
      const expectedName = `晨湾预算第${index}期`;
      const current = await workbook(path.join(root, `${expectedName}.xlsx`), paper, delivery);
      const distractor = await workbook(path.join(root, `其他项目预算第${index}期.xlsx`), 900, 99);
      await page.evaluate(() => navigate('overview'));
      const [currentId] = await importFiles(page, cdp, [current, distractor]);
      const after = paper + delivery;

      await page.evaluate(() => navigate('agent'));
      assert(!await page.evaluate(id => AgentUi.state.context.includes(id), currentId));
      await page.locator('#agent-input').fill(goal);
      await page.locator('.agent-send').click();
      const review = page.locator('[data-project-report-review]');
      await review.waitFor();
      assert.match(await review.innerText(), new RegExp(expectedName));
      const diff = await review.locator('[data-sheet-change]').allTextContents();
      assert.equal(diff.length, 2);
      assert(diff.every(text => new RegExp(`更新前\\s*${before}[\\s\\S]*更新后\\s*${after}`).test(text)));
      assert.equal((await reportState()).periods.length, index - 2);
      await review.locator('[data-project-report-apply]').click();
      const card = page.locator('[data-agent-weekly-report="completed"]').last();
      await card.getByText(expectedName, { exact: true }).waitFor();
      await review.waitFor({ state: 'hidden' });
      const { periods } = await reportState();
      assert.equal(periods.length, index - 1);
      assert.equal(periods[0].source.id, currentId);
      assert.equal(await page.locator('[data-agent-fork]').count(), 0);
      assert.deepEqual(await card.locator('[data-agent-open-item]').evaluateAll(buttons => buttons.map(button => button.dataset.agentOpenItem)),
        periods[0].files.map(file => file.id));

      const next = await activeFiles();
      assert.deepEqual(next.map(file => file.id).sort(), periods[0].files.map(file => file.id).sort());
      assert(next.every(file => previous.every(old => file.id !== old.id)));
      const word = await JSZip.loadAsync(await fs.readFile(next.find(file => file.ext === 'DOCX').path));
      const presentation = await JSZip.loadAsync(await fs.readFile(next.find(file => file.ext === 'PPTX').path));
      const wordText = await word.file('word/document.xml').async('string');
      assert.match(wordText, new RegExp(`>${after}<`));
      assert(wordText.includes(conclusion));
      assert.match(await presentation.file('ppt/slides/slide1.xml').async('string'), new RegExp(`>${after}<`));
      assert((await presentation.file('ppt/notesSlides/notesSlide1.xml').async('string')).includes(notes));
      assert.deepEqual(await Promise.all(previous.map(item => fs.readFile(item.path))), savedPrevious);
      assert.deepEqual(await Promise.all(baseline.map(item => fs.readFile(item.path))), savedBaseline);
      deliveries.push({ before, after, source: expectedName, operationId: periods[0].operationId, documents: next.map(file => file.name) });
      previous = next;
    }

    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => AgentUi.state.watch), '');
    await page.screenshot({ path: path.join(root, 'weekly-report-two-periods.png') });
    await fs.writeFile(path.join(root, 'weekly-report-validation.json'), JSON.stringify({
      passed: true, projectId, deliveries, manualConclusionPreserved: true, speakerNotesPreserved: true, previousFilesIdentical: true
    }, null, 2));
    console.log('PASS: one project, two one-sentence deliveries, current workbooks selected, Word and PowerPoint verified, and manual edits preserved.');
  } catch (error) {
    await page.screenshot({ path: path.join(root, 'weekly-report-failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

module.exports = { workbook, importFiles };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
