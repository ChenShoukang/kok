'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const JSZip = require('jszip');
const PptxGenJS = require('pptxgenjs');
const { chromium } = require('./browser.cjs');
const { workbook, importFiles } = require('./agent-weekly-report.cjs');
const { prepare } = require('./agent-weekly-report-skill.cjs');

const evidenceFile = 'weekly-report-skill-validation.json';
const caseName = 'weekly-report-template';
const projectName = '河岸运营周报';
const skillName = '续做河岸周报';
const currentName = '河岸进度第2期';
const conclusion = '手写结论：下期继续复核货期。';
const notes = '手写演讲备注：解释本周进度差异。';

async function verify() {
  const root = process.env.KOK_TEST_PROFILE;
  assert(root, 'Run tools/test-electron.ps1 -Suites agent-weekly-report-template.');
  const template = JSON.parse(await fs.readFile(path.join(root, evidenceFile), 'utf8'));
  const expectedSkill = { name: skillName, sourceRule: 'project', series: '',
    labelStyle: template.skill.labelStyle, prefix: template.skill.prefix };
  const label = template.skill.prefix + ' · ' + currentName;
  const projectId = randomUUID().replaceAll('-', '');
  const browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
  const page = browser.contexts()[0].pages().find(view => view.url().startsWith('https://app.kok.local'));
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const report = id => page.evaluate(projectId => native('projectSpreadsheetState', { projectId }), id);
  try {
    await page.waitForFunction(() => globalThis.AgentUi?.state.loaded && AgentUi.available() && state.items.length > 0);
    const sourceReport = await report(template.projectId);
    assert.deepEqual(sourceReport.skill, template.skill);
    assert.equal(sourceReport.skill.sourceRule, 'series');

    const initial = await workbook(path.join(root, '河岸运营第1期.xlsx'), 20, 20);
    const current = await workbook(path.join(root, currentName + '.xlsx'), 33, 36);
    const decoy = await workbook(path.join(root, '河岸运营第2期.xlsx'), 50, 53);
    const slides = path.join(root, '河岸演示原稿.pptx');
    const deck = new PptxGenJS();
    const slide = deck.addSlide();
    slide.addText('合计 {{sheet:预算!B4}} 元', { x: 1, y: 1, w: 8, h: 1 });
    slide.addNotes(notes);
    await deck.writeFile({ fileName: slides });
    const cdp = await page.context().newCDPSession(page);
    const [initialId, currentId, , slideId] = await importFiles(page, cdp, [initial, current, decoy, slides]);

    await page.evaluate(value => {
      window.weeklyReportFixtureSave = native('workspaceSave', { kind: 'space', id: value.id, value });
    }, { id: projectId, kind: 'project', name: projectName, status: 'active', members: [initialId, currentId] });
    await page.locator('#operation-apply').click();
    await page.evaluate(() => window.weeklyReportFixtureSave);
    assert(await page.evaluate(id => AgentUi.openProject(id), projectId));
    await page.locator('[data-agent-open-project]').first().click();
    await page.locator('[data-project-report-skill]').click();
    const form = page.locator('[data-project-report-skill-form]');
    await form.locator('[name=name]').fill(skillName);
    await form.locator('[name=sourceRule]').selectOption('project');
    await form.locator('[data-report-skill-templates] summary').click();
    await form.locator('[data-report-skill-template-source]').selectOption(template.projectId);
    assert.deepEqual(await form.evaluate(element => Object.fromEntries(new FormData(element))), expectedSkill);
    const unsaved = await report(projectId);
    assert.equal(unsaved.skill, null);
    assert.deepEqual(unsaved.sources, []);
    await page.screenshot({ path: path.join(root, caseName + '-copy.png') });
    await form.locator('[type=submit]').click();
    await page.locator('[data-project-back]').click();
    assert.deepEqual((await report(projectId)).skill, expectedSkill);

    await page.evaluate(async ({ projectId, initialId, slideId, conclusion }) => {
      const word = await native('createDocument', { name: '河岸周报原稿', format: 'docx', collection: '',
        text: '# 河岸运营周报\n\n合计 {{sheet:预算!B4}} 元\n\n' + conclusion });
      for (const templateId of [word.id, slideId]) {
        const args = { projectId, sourceId: initialId, templateId };
        const preview = await native('projectTemplatePreview', args);
        await native('projectTemplateApply', { ...args, signature: preview.signature });
      }
      await refresh();
    }, { projectId, initialId, slideId, conclusion });
    assert(await page.evaluate(id => AgentUi.openProject(id), projectId));
    const input = page.locator('#agent-input');
    await input.fill('/skill:weekly-report');
    await page.locator('.agent-send').click();
    const review = page.locator('[data-project-report-review]');
    await review.waitFor();
    assert(await review.getByText(label, { exact: true }).isVisible());
    assert.doesNotMatch(await review.innerText(), /河岸运营第2期|晨湾账目/);
    const differences = await review.locator('[data-sheet-change]').allTextContents();
    assert.equal(differences.length, 2);
    assert(differences.every(text => /更新前\s*40[\s\S]*更新后\s*69/.test(text)));
    assert.equal((await report(projectId)).periods.length, 0);
    assert(!(await fs.readdir(path.join(root, 'documents'))).some(file => file.includes(label)));
    await page.screenshot({ path: path.join(root, caseName + '-confirmation.png') });

    await review.locator('[data-project-report-apply]').click();
    const card = page.locator('[data-agent-weekly-report="completed"]');
    await card.getByText(label, { exact: true }).waitFor();
    await review.waitFor({ state: 'hidden' });
    const delivered = await report(projectId);
    assert.deepEqual(delivered.skill, expectedSkill);
    assert.equal(delivered.periods.length, 1);
    const [period] = delivered.periods;
    assert.equal(period.source.id, currentId);
    assert.equal(period.label, label);
    assert.deepEqual(await report(template.projectId), sourceReport);
    const files = await page.evaluate(ids => ids.map(byId), period.files.map(file => file.id));
    const word = await JSZip.loadAsync(await fs.readFile(files.find(file => file.ext === 'DOCX').path));
    const wordText = await word.file('word/document.xml').async('string');
    assert.match(wordText, />69</);
    assert(wordText.includes(conclusion));
    const presentation = await JSZip.loadAsync(await fs.readFile(files.find(file => file.ext === 'PPTX').path));
    assert.match(await presentation.file('ppt/slides/slide1.xml').async('string'), />69</);
    assert((await presentation.file('ppt/notesSlides/notesSlide1.xml').async('string')).includes(notes));
    assert.deepEqual(errors, []);
    await fs.writeFile(path.join(root, caseName + '-validation.json'), JSON.stringify({
      passed: true, templateProjectId: template.projectId, projectId, projectName, skill: delivered.skill,
      source: period.source.name, before: 40, after: 69, label, confirmationRequired: true,
      sourceProjectUnchanged: true, delivery: { operationId: period.operationId, files: files.map(file => path.basename(file.path)) }
    }, null, 2));
    console.log('PASS: reused delivery preferences in one new project, used its own spreadsheet rule, and delivered Word and PowerPoint after approval.');
  } catch (error) {
    await page.screenshot({ path: path.join(root, caseName + '-failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

const run = process.argv[2] === '--prepare'
  ? prepare(process.argv[3], { evidenceFile, periodIds: record => [record.delivery.operationId, ...record.priorIds] })
  : verify();
run.catch(error => { console.error(error); process.exitCode = 1; });
