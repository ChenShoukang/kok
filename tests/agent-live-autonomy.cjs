'use strict';
// One opt-in scenario. The driver can only approve the exact substitution on its own two fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('./browser.cjs');
const profile = process.env.KOK_TEST_PROFILE;
const endpoint = 'https://api.deepseek.com';
const safe = value => String(value).replace(/sk-[A-Za-z0-9_-]{12,}/g, '[redacted]').slice(0, 250);
const goal = '按《采购清单》算出活动总费用，把《活动通知》和《报销备注》两份文档里的“待核算”分别替换为总金额（整数紧跟元，不加千位分隔符），其余文字保留，最后核对两份文档并告诉我结果。';
const report = { goal, approvals: [], passed: false };

async function run() {
  if (process.env.KOK_LIVE_AI !== '1' || !process.env.KOK_LIVE_KEY_FILE ||
      !profile || path.basename(profile) !== 'agent-live-autonomy') throw Error('Requires opt-in and isolated Electron test profile');
  const browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
  const page = browser.contexts()[0].pages().find(p => p.url().startsWith('https://app.kok.local'));
  let configured = false;
  page.setDefaultTimeout(120000);
  try {
    await page.waitForFunction(() => globalThis.AgentUi?.state.loaded && AgentUi.available());
    const docs = await page.evaluate(async () => {
      if (state.items.length || AgentUi.state.project || AgentUi.state.messages.length) throw Error('Expected empty profile');
      const result = [];
      for (const [name, text] of [['采购清单','37 份材料包，每份 48 元。全单另收一次运费 185 元，没有其他开支。'],
        ['活动通知','活动费用：待核算。\n集合地点：南门。'],['报销备注','合计：待核算。\n票据交给小周。']]) {
        const item = await native('createDocument', { name, text, format: 'md' });
        result.push({ id: item.id, name, text });
      }
      await refresh();
      navigate('agent');
      AgentUi.attachItems(result.map(d => d.id));
      return result;
    });
    const key = (await fs.readFile(process.env.KOK_LIVE_KEY_FILE, 'utf8')).match(/sk-[A-Za-z0-9_-]{16,}/)?.[0];
    if (!key) throw Error('No DeepSeek credential in supplied file');
    const models = await fetch(endpoint + '/models', {headers: { Authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(15000)});
    if (!models.ok) throw Error('Model list HTTP ' + models.status);
    const ids = (await models.json()).data.map(m => m.id);
    report.model = ['deepseek-v4-flash','deepseek-flash','deepseek-chat'].find(id => ids.includes(id));
    assert(report.model, 'No compatible economical model');
    configured = true;
    await page.evaluate(config => native('saveAiConfig', config), {endpoint, model:report.model, apiKey:key, automatic:false});
    const read = () => page.evaluate(async docs => Promise.all(docs.map(async d =>
      (await native('documentSource', {id:d.id})).text.replaceAll('\r\n','\n'))), docs);
    const expected = docs.map(d => d.text);
    assert.deepEqual(await read(), expected);
    console.log('Starting one task with', report.model);
    await page.locator('#agent-input').fill(goal);
    await page.locator('.agent-send').click();
    await page.waitForFunction(() => AgentUi.state.job?.id || AgentUi.state.recovery?.id || AgentUi.state.messages.some(m=>m.role==='error'||m.local));
    const taskId = await page.evaluate(() => AgentUi.state.job?.id || AgentUi.state.recovery?.id);
    assert(taskId, 'Could not start task');
    const seen = [];
    for (;;) {
      await page.waitForFunction(done => !AgentUi.state.job || AgentUi.state.messages.some(m =>
        m.status === 'pending' && !done.includes(m.id)), seen);
      const task = await page.evaluate(taskId => native('agentTaskRead',{taskId}),taskId);
      report.status = task.status;
      report.requests = task.usage.requests;
      report.plan = task.plan;
      report.calls = task.messages.filter(m=>m.tool).map(m=>({tool:m.tool,status:m.status,host:m.hostGenerated,error:m.error && safe(m.error)}));
      report.verification = task.verification?.level;
      console.log(task.status, task.usage.requests, report.calls.map(c=>c.tool+'='+c.status).join(', '));
      const call = task.messages.find(m=>m.status==='pending' && !seen.includes(m.id));
      if (!call) {
        if (task.running) continue;
        assert.equal(task.status,'completed',safe(task.error||task.status));
        assert(task.plan.length>=2 && task.planCurrent && task.plan.every(step=>step.status==='done'));
        assert(task.plan.some(step=>step.kind==='tool' && step.evidence.length));
        assert.equal(task.verification?.level,'evidence_checked');
        assert.equal(seen.length,2);
        assert(report.calls.filter(c=>c.host&&c.tool==='read_items'&&c.status==='done').length>=2);
        assert.deepEqual(await read(),expected);
        report.summary = safe(task.verification.summary);
        report.passed = true;
        break;
      }
      assert.equal(call.tool,'replace_document_text');
      const index = docs.findIndex(d=>d.id===call.args.id);
      assert(index>0 && expected[index].includes('待核算'));
      assert.equal(expected[index].replace(call.args.old_text, call.args.new_text),expected[index].replace('待核算','1961元'));
      assert(task.plan.length>=2 && task.planCurrent,'Plan expected before first edit');
      assert.equal(await page.locator('[data-agent-run-selected]').count(),0);
      assert.deepEqual(await read(),expected);
      if (!seen.length) await page.locator('.agent-mission').screenshot({path:path.join(profile,'plan.png'),animations:'disabled'});
      await page.locator('[data-agent-run="'+call.id+'"]').click();
      await page.waitForFunction(id=>AgentUi.state.messages.some(m=>m.id===id && m.status==='done'),call.id);
      expected[index] = expected[index].replace('待核算','1961元');
      assert.deepEqual(await read(),expected);
      report.approvals.push(docs[index].name);
      seen.push(call.id);
    }
  } catch (error) {
    report.error = safe(error.message);
    process.exitCode = 1;
  } finally {
    if (configured) {
      await page.evaluate(async () => {
        if (AgentUi.state.job) await AgentUi.stop();
        await native('saveAiConfig', {clearKey:true, automatic:false});
      }).catch(()=>{});
      await fs.rm(path.join(profile,'ai-settings.json'),{force:true});
    }
    await browser.close();
    await fs.writeFile(path.join(profile,'autonomy.json'), JSON.stringify(report,null,2));
    console.log(report.passed?'PASS':report.error);
  }
}
run().catch(error=>{console.error(safe(error.message));process.exitCode=1;});
