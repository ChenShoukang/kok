'use strict';
const assert = require('node:assert/strict');
const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const JSZip = require('jszip');
const { chromium } = require('./browser.cjs');
const { workbook, importFiles } = require('./agent-weekly-report.cjs');

const evidenceName = 'weekly-report-validation.json';
const caseName = 'weekly-report-skill';
const skill = { name: '晨湾客户周报续做', sourceRule: 'series', series: '晨湾账目', labelStyle: 'workbook', prefix: '客户交付' };
const currentName = '晨湾账目第4期';
const label = '客户交付 · 晨湾账目第4期';

function fixturePath(root, file) {
  const relative = path.relative(root, file);
  assert(relative && !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..', 'Use an isolated weekly report test fixture.');
  return relative;
}

async function prepare(destination, { evidenceFile = evidenceName, periodIds = record => record.deliveries.map(period => period.operationId).reverse() } = {}) {
  assert(process.env.KOK_TEST_WEEKLY_REPORT_PROFILE, 'Set KOK_TEST_WEEKLY_REPORT_PROFILE to the prior agent-weekly-report test profile.');
  const testRoot = await fs.realpath(path.join(__dirname, '../test-output'));
  const source = await fs.realpath(process.env.KOK_TEST_WEEKLY_REPORT_PROFILE);
  const root = await fs.realpath(destination);
  fixturePath(testRoot, source);
  fixturePath(testRoot, root);
  assert(source !== root);
  const evidence = await fs.realpath(path.join(source, evidenceFile));
  fixturePath(source, evidence);
  const previous = JSON.parse(await fs.readFile(evidence, 'utf8'));
  assert(previous.passed);
  const sourceDatabase = await fs.realpath(path.join(source, 'library.sqlite'));
  fixturePath(source, sourceDatabase);
  const targetDatabase = path.join(root, 'library.sqlite');
  await fs.copyFile(sourceDatabase, targetDatabase, constants.COPYFILE_EXCL);
  const db = new DatabaseSync(targetDatabase);
  db.exec('BEGIN');
  try {
    const project = JSON.parse(db.prepare("SELECT data FROM objects WHERE kind = 'space' AND id = ?").get(previous.projectId).data);
    assert.deepEqual(project.reportPeriods.map(period => period.operationId), periodIds(previous));
    const update = db.prepare('UPDATE items SET path = ?, core = ? WHERE id = ?');
    const paths = new Map();
    for (const row of db.prepare('SELECT id, path, core FROM items').all()) {
      const file = await fs.realpath(row.path);
      const target = path.join(root, fixturePath(source, file));
      const item = JSON.parse(row.core);
      assert.equal(item.path, row.path);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(file, target, constants.COPYFILE_EXCL);
      paths.set(row.path, target);
      item.path = target;
      update.run(target, JSON.stringify(item), row.id);
    }
    const updateOperation = db.prepare('UPDATE operations SET data = ? WHERE id = ?');
    for (const row of db.prepare('SELECT id, data FROM operations').all()) {
      const operation = JSON.parse(row.data);
      for (const patch of operation.resources || []) {
        if (patch.kind !== 'item') continue;
        for (const version of ['before', 'after']) {
          if (!patch[version]) continue;
          const item = JSON.parse(patch[version]);
          if (!paths.has(item.path)) continue;
          item.path = paths.get(item.path);
          patch[version] = JSON.stringify(item);
        }
      }
      updateOperation.run(JSON.stringify(operation), row.id);
    }
    db.exec('COMMIT');
  } finally {
    db.close();
  }
  await fs.copyFile(evidence, path.join(root, evidenceFile), constants.COPYFILE_EXCL);
}

async function verify() {
  const root = process.env.KOK_TEST_PROFILE;
  assert(root, 'Run tools/test-electron.ps1 -Suites agent-weekly-report-skill.');
  const { projectId, deliveries } = JSON.parse(await fs.readFile(path.join(root, evidenceName), 'utf8'));
  const priorIds = deliveries.map(period => period.operationId).reverse();
  const previousTotal = deliveries.at(-1).after;
  const browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
  const page = browser.contexts()[0].pages().find(view => view.url().startsWith('https://app.kok.local'));
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const reportState = () => page.evaluate(id => native('projectSpreadsheetState', { projectId: id }), projectId);
  const openProject = async () => {
    await page.waitForFunction(() => globalThis.AgentUi?.state.loaded && AgentUi.available() && state.items.length > 0);
    assert(await page.evaluate(id => AgentUi.openProject(id), projectId));
    await page.locator('#agent-input').waitFor();
  };
  const editSkill = async () => {
    await page.locator('[data-agent-open-project]').first().click();
    await page.locator('[data-project-report-skill]').click();
    const form = page.locator('[data-project-report-skill-form]');
    await form.waitFor();
    return form;
  };
  const closeProject = () => page.locator('[data-project-back]').click();
  try {
    await openProject();
    const before = await reportState();
    assert.deepEqual(before.periods.map(period => period.operationId), priorIds);
    assert.equal(before.skill, null);
    const originals = await page.evaluate(ids => ids.map(byId), [...new Set(
      [...before.periods.flatMap(period => period.files), ...before.originals].map(file => file.id)
    )]);
    const previousFiles = await Promise.all(originals.map(item => fs.readFile(item.path)));

    let form = await editSkill();
    assert.equal(await form.locator('[name=series]').inputValue(), '晨湾预算');
    await form.locator('[type=submit]').click();
    await closeProject();
    form = await editSkill();
    for (const [key, value] of Object.entries(skill)) {
      if (['sourceRule', 'labelStyle'].includes(key)) await form.locator('[name=' + key + ']').selectOption(value);
      else await form.locator('[name=' + key + ']').fill(value);
    }
    await form.locator('[type=submit]').click();
    await closeProject();
    await page.reload();
    await openProject();
    assert.deepEqual((await reportState()).skill, skill);
    const input = page.locator('#agent-input');
    await input.fill('/skill:weekly');
    await page.locator('#agent-command-menu').getByText(skill.name, { exact: true }).waitFor();
    await input.fill('');

    const freshWorkbook = await workbook(path.join(root, currentName + '.xlsx'), 70, 31);
    const distractor = await workbook(path.join(root, '晨湾预算第4期.xlsx'), 900, 99);
    await page.evaluate(() => navigate('overview'));
    const cdp = await page.context().newCDPSession(page);
    const [sourceId] = await importFiles(page, cdp, [freshWorkbook, distractor]);
    await page.evaluate(() => navigate('agent'));
    assert.equal(await page.evaluate(() => AgentUi.state.context.length), 0);
    await input.fill('续做本期周报');
    await page.locator('.agent-send').click();
    const review = page.locator('[data-project-report-review]');
    await review.waitFor();
    assert.match(await review.innerText(), /晨湾客户周报续做/);
    assert.match(await review.innerText(), /客户交付 · 晨湾账目第4期/);
    assert.match(await review.innerText(), /晨湾预算第3期/);
    assert.doesNotMatch(await review.innerText(), /晨湾预算第4期/);
    const diff = await review.locator('[data-sheet-change]').allTextContents();
    assert.equal(diff.length, 2);
    assert(diff.every(text => new RegExp('更新前\\s*' + previousTotal + '[\\s\\S]*更新后\\s*101').test(text)));
    assert.deepEqual((await reportState()).periods.map(period => period.operationId), priorIds);
    assert(!(await fs.readdir(path.join(root, 'documents'))).some(name => name.includes(label)));
    await page.screenshot({ path: path.join(root, caseName + '-confirmation.png') });

    await review.locator('[data-project-report-apply]').click();
    const card = page.locator('[data-agent-weekly-report="completed"]');
    await card.getByText(label, { exact: true }).waitFor();
    await review.waitFor({ state: 'hidden' });
    const after = await reportState();
    const period = after.periods[0];
    assert.deepEqual(after.periods.slice(1).map(row => row.operationId), priorIds);
    assert.equal(period.source.id, sourceId);
    assert.equal(period.label, label);
    assert.deepEqual(after.skill, skill);
    assert.deepEqual(await card.locator('[data-agent-open-item]').evaluateAll(buttons => buttons.map(button => button.dataset.agentOpenItem)),
      period.files.map(file => file.id));
    const files = await page.evaluate(ids => ids.map(byId), period.files.map(file => file.id));
    assert(files.every(file => file.name.endsWith(label) && !originals.some(old => old.id === file.id)));
    const word = await JSZip.loadAsync(await fs.readFile(files.find(file => file.ext === 'DOCX').path));
    const wordText = await word.file('word/document.xml').async('string');
    assert.match(wordText, />101</);
    assert(wordText.includes('手写结论：交付节奏已由我调整为两周一次。'));
    const deck = await JSZip.loadAsync(await fs.readFile(files.find(file => file.ext === 'PPTX').path));
    assert.match(await deck.file('ppt/slides/slide1.xml').async('string'), />101</);
    assert((await deck.file('ppt/notesSlides/notesSlide1.xml').async('string')).includes('手写演讲备注：我补充了复核窗口。'));
    assert.deepEqual(await Promise.all(originals.map(item => fs.readFile(item.path))), previousFiles);
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => AgentUi.state.watch), '');
    await fs.writeFile(path.join(root, caseName + '-validation.json'), JSON.stringify({
      passed: true, projectId, priorIds, skill, before: previousTotal, after: 101, label, source: period.source.name,
      confirmationRequired: true, manualConclusionPreserved: true, speakerNotesPreserved: true, previousFilesIdentical: true,
      delivery: { operationId: period.operationId, files: files.map(file => file.name + '.' + file.ext.toLowerCase()) }
    }, null, 2));
    console.log('PASS: edited and reused the original project’s weekly report skill for one approved delivery.');
  } catch (error) {
    await page.screenshot({ path: path.join(root, caseName + '-failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

module.exports = { prepare };
if (require.main === module) {
  const run = process.argv[2] === '--prepare' ? prepare(process.argv[3]) : verify();
  run.catch(error => { console.error(error); process.exitCode = 1; });
}
