'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require('./browser.cjs');
const { withModel } = require('./agent-legacy-project.cjs');

async function verify() {
  const browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
  const page = browser.contexts()[0].pages().find(p => p.url().startsWith('https://app.kok.local'));
  page.setDefaultTimeout(12000);
  const prompts = [], actions = [];
  const model = input => {
    prompts.push(JSON.stringify(input.messages));
    const call = actions.shift();
    const delta = call ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
      function: { name: call[0], arguments: JSON.stringify(call[1]) } }] } : { role: 'assistant', content: actions.length ? '接下来核对签到安排。' : '已修改并核对签到时间。' };
    const chunk = { id: randomUUID(), object: 'chat.completion.chunk', model: 'personal-fixture',
      choices: [{ index: 0, delta, finish_reason: call ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 30 } };
    return { type: 'text/event-stream', text: 'data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n' };
  };
  try {
    await withModel(model, async endpoint => {
      await page.waitForFunction(() => globalThis.AgentUi?.state.loaded && AgentUi.available());
      const ids = await page.evaluate(async endpoint => {
        if (state.items.length) throw Error('Expected empty profile');
        await native('saveAiConfig', { endpoint, model: 'personal-fixture', clearKey: true, automatic: false });
        const ids = [];
        for (const name of ['甲组活动','乙组活动'])
          ids.push((await native('createDocument', { name, format:'md', text:'周六签到' })).id);
        await refresh(); navigate('agent');
        return ids;
      }, endpoint);
      const send = async text => {
        await page.locator('#agent-input').fill(text);
        await page.locator('.agent-send').click();
      };
      const save = async () => {
        await page.locator('#agent-personal-form [type=submit]').click();
        await page.locator('#agent-personal-form').waitFor({state:'hidden'});
      };
      const earlier=await page.evaluate(async id=>{
        const previous=AgentUi.state.sessionId;
        await AgentUi.newSession(); AgentUi.attachItems([id]);
        return previous;
      },ids[0]);
      await send('记住：先给结论再列出依据');
      await page.locator('#agent-personal-form').waitFor();
      assert.equal(await page.evaluate(async () => (await native('agentMemoryList')).length), 0);
      await save();
      for (const [i, id] of ids.entries()) {
        if (i) await page.evaluate(async ({id,earlier}) => {
          await AgentUi.newSession(earlier); AgentUi.attachItems([id]); AgentUi.state.approvalPolicy='task';
        }, {id,earlier});
        prompts.length=0;
        if (i) actions.push(['update_plan',{steps:[
          {id:'inspect',title:'核对签到',kind:'tool',status:'in_progress',evidence:[]},
          {id:'edit',title:'更新安排',kind:'tool',status:'pending',evidence:[]}
        ]}],['read_document',{id,offset:5000,max_chars:2000}],null,['read_items',{ids:[id]}]);
        else actions.push(['read_document',{id,max_chars:2000}]);
        actions.push(['replace_document_text',{id,old_text:'周六签到',new_text:'周日签到'}]);
        await send(i?'帮我复核这次的签到安排，改到周日':'阅读并修改所选文档，把周六签到改成周日签到。');
        await page.waitForFunction(() => AgentUi.state.messages.some(m=>m.status==='pending'||m.role==='error'));
        const snap=await page.evaluate(()=>AgentUi.state.recovery);
        const pending=snap.messages.find(m=>m.status==='pending');
        assert.equal(pending?.args.id,id);
        assert.equal(snap.options.approvalPolicy,'each');
        assert.match(prompts[0],/先给结论再列出依据/);
        if (i) {
          assert.equal(await page.evaluate(()=>AgentUi.state.sessionId),earlier);
          assert.ok(snap.options.personalSkillId);
          assert.ok(prompts.some(p=>p.includes('change the approach')));
          assert.ok(prompts.some(p=>p.includes('Host execution checkpoint')));
          assert.ok(snap.calls.some(c=>c.tool==='read_document'&&c.status==='failed'));
          assert.ok(snap.calls.some(c=>c.tool==='read_items'&&c.status==='done'));
          assert.match(prompts[0],/保留其余内容/);
          assert(!prompts[0].includes(ids[0]));
          assert.equal(await page.locator('[data-agent-grant]').count(),0);
          break;
        }
        await page.locator('[data-agent-run="'+pending.id+'"]').click();
        await page.waitForFunction(()=>!AgentUi.state.job);
        await page.locator('[data-save-task-skill]').click();
        await page.locator('#agent-personal-form [name=title]').fill('核对签到');
        await save();
      }
      console.log('Preference saved, verified skill reused with fresh scope, second write pending individual approval.');
    });
  } catch (error) {
    console.error(await page.evaluate(()=>[document.body.innerText.slice(-450),AgentUi.state.recovery?.status]));
    throw error;
  } finally { await browser.close(); }
}
verify().catch(error=>{ console.error(error); process.exitCode=1; });
