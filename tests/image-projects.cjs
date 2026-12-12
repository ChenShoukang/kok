'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const { chromium } = require('./browser.cjs');

async function main() {
  assert(process.env.KOK_TEST_PROFILE, 'Run tools/test-electron.ps1 -Suites image-projects.');
  const profile = path.resolve(process.env.KOK_TEST_PROFILE);
  const runtime = path.resolve(process.env.KOK_TEST_RUNTIME || 'dist/kok/runtime/research');
  assert(require.resolve('sharp', { paths: [runtime] }).startsWith(path.join(runtime, 'node_modules') + path.sep));
  const originals = [];
  for (let index = 0; index < 12; index++) {
    const file = path.join(profile, 'Photo-' + (index + 1) + '.jpeg');
    const bytes = await sharp({ create: { width: 320, height: 240, channels: 3,
      background: { r: 45, g: 81 + index * 3, b: 130 } } }).jpeg().toBuffer();
    await fs.writeFile(file, bytes);
    originals.push({ file, bytes });
  }
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9225');
  const page = browser.contexts()[0].pages().find(view => view.url().startsWith('https://app.kok.local'));
  const errors = [];
  const exportsRoot = path.join(profile, 'image-exports');
  page.setDefaultTimeout(30_000);
  page.on('pageerror', error => errors.push(error.message));
  const status = page.locator('[data-image-status]');
  const input = name => page.locator(`[data-image-project-form] [name=${name}]`);
  const run = operation => page.locator(`[data-image-run=${operation}]`).click();
  const waitFor = text => status.getByText(text, { exact: false }).waitFor();
  const folders = () => fs.readdir(exportsRoot).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  const newExport = async previous => {
    const added = (await folders()).filter(folder => !previous.includes(folder));
    assert.equal(added.length, 1);
    const output = path.join(exportsRoot, added[0]);
    return (await fs.readdir(output)).map(file => path.join(output, file)).sort();
  };

  try {
    await page.evaluate(async paths => {
      await native('importDropped', { paths });
      await refresh();
      navigate('photo');
    }, originals.map(source => source.file));
    const ids = await page.evaluate(() => state.items.filter(item => item.kind === 'photo').map(item => item.id));
    assert.equal(ids.length, 12);
    await page.evaluate(ids => Warehouse.select(ids), ids);
    await page.locator('[data-batch-images]').click();
    await input('name').fill('照片批处理');
    await input('rotation').selectOption('90');
    await input('brightness').fill('115');
    await input('saturation').fill('77');
    await page.getByText('裁剪区域（旋转后）', { exact: true }).click();
    await input('cropWidth').fill('90');
    await input('left').fill('5');
    await input('width0').fill('320');
    await input('height0').fill('240');
    await run('imagePreview');
    await page.locator('img[data-image-preview]').waitFor();
    await waitFor('320 × 240 px');
    await run('imageProjectSave');
    await waitFor('工程已保存');
    await run('imageExport');
    await waitFor('已导出 12 张图片');
    const batch = await newExport([]);
    assert.equal(batch.length, 12);
    for (const file of batch) {
      const { width, height } = await sharp(file).metadata();
      assert.deepEqual([width, height], [320, 240]);
    }

    await page.evaluate(() => closeSmall());
    await page.evaluate(id => openItem(id, { play: false }), ids[0]);
    await page.locator('#viewer [data-viewer-tab=edit]').click();
    await input('name').fill('三尺寸海报');
    await input('width0').fill('640');
    await input('height0').fill('360');
    await page.locator('[data-image-add]').click();
    await page.locator('[data-image-add]').click();
    await input('width1').fill('420');
    await input('height1').fill('540');
    await input('width2').fill('360');
    await input('height2').fill('360');
    for (let index = 0; index < 3; index++) await input('format' + index).selectOption('png');
    await page.locator('[data-image-size="1"] summary').click();
    await input('caption1').fill('产品图 <&>');
    await input('titleY1').fill('35');
    await input('size').selectOption('1');
    await run('imagePreview');
    await waitFor('420 × 540 px');
    await page.screenshot({ path: path.join(profile, 'image-project-preview.png') });
    await run('imageProjectSave');
    await waitFor('工程已保存');
    const savedId = await input('saved').inputValue();
    const manifest = JSON.parse(await fs.readFile(path.join(profile, 'image-projects', savedId + '.kokimage'), 'utf8'));
    assert.equal(manifest.version, 1);
    assert.equal(manifest.sources.length, 1);
    assert.match(manifest.sources[0].signature, /^sha256:[a-f0-9]{64}$/);
    assert(!JSON.stringify(manifest).includes(profile));
    let previous = await folders();
    await run('imageExport');
    await waitFor('已导出 3 张图片');
    const posters = await newExport(previous);
    assert.deepEqual(await Promise.all(posters.map(file => sharp(file).metadata().then(info => [info.width, info.height]))),
      [[640, 360], [420, 540], [360, 360]]);
    const posterBytes = await Promise.all(posters.map(file => fs.readFile(file)));

    await page.evaluate(() => closeSmall());
    await page.locator('#viewer [data-viewer-tab=edit]').click();
    await input('saved').selectOption(savedId);
    await page.waitForFunction(() => document.querySelector('[name=titleY1]')?.value === '35');
    await input('titleY1').fill('14');
    await input('size').selectOption('1');
    previous = await folders();
    await run('size');
    await waitFor('已导出 1 张图片');
    const second = await newExport(previous);
    assert.equal(second.length, 1);
    assert.match(path.basename(second[0]), /-2-420x540\.png$/);
    assert.notDeepEqual(await fs.readFile(second[0]), posterBytes[1]);
    assert.deepEqual(await Promise.all(posters.map(file => fs.readFile(file))), posterBytes);

    previous = await folders();
    await input('titleY1').fill('95');
    await input('titleSize1').fill('20');
    await run('imageExport');
    await waitFor('标题超出图片边界');
    assert.deepEqual(await folders(), previous);
    assert(!previous.some(dir => dir.startsWith('.kok-images-')));

    for (const source of originals) assert.deepEqual(await fs.readFile(source.file), source.bytes);
    const changedSource = await page.evaluate(id => state.items.find(item => item.id === id).path, ids[0]);
    await fs.appendFile(changedSource, Buffer.from([0]));
    await input('titleY1').fill('14');
    await run('imageExport');
    await waitFor('来源图片已更改');
    assert.deepEqual(await folders(), previous);
    assert.deepEqual(errors, []);
    console.log('Image projects passed: 12-image batch, saved/reopened three-size poster, single-size title revision, conflict and staged-export rollback.');
  } catch (error) {
    await page.screenshot({ path: path.join(profile, 'image-project-failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
