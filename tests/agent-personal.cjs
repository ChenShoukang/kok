'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { chromium } = require('./browser.cjs');
const { withModel } = require('./agent-legacy-project.cjs');

async function verify() {
  const browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
  const page = browser.contexts()[0].pages().find(p => p.url().startsWith('https://app.kok.local'));
  page.setDefaultTimeout(12000);
  const prompts = [], actions = [], schemas = [];
  const checkpoint=path.join(process.env.KOK_TEST_PROFILE,'personal-checkpoint.json');
  const model = input => {
    schemas.push(input.tools.map(t=>t.function.name));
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
      if(process.env.KOK_TEST_LEGACY_STAGE==='resume'){
        const {taskId,callId,skillId,revision}=JSON.parse(await fs.readFile(checkpoint,'utf8'));
        await page.evaluate(async endpoint=>{
          await native('saveAiConfig',{endpoint,model:'personal-fixture',clearKey:true,automatic:false});
          navigate('agent');
        },endpoint);
        await page.waitForFunction(id=>AgentUi.state.job?.id===id&&AgentUi.state.messages.some(m=>m.status==='pending'),taskId);
        assert.equal(prompts.length,0);
        await page.locator('.work-review').click();
        await page.waitForFunction(id=>document.activeElement?.dataset.agentCard===id,callId);
        assert.ok(await page.locator('.agent-pending .agent-diff[open]').isVisible());
        await page.screenshot({path:path.join(process.env.KOK_TEST_PROFILE,'workspace-review.png'),animations:'disabled'});
        await page.locator('[data-agent-run="'+callId+'"]').click();
        await page.waitForFunction(()=>!AgentUi.state.job);
        const finished=await page.evaluate(()=>AgentUi.state.recovery);
        assert.equal(finished.status,'completed');
        assert.deepEqual(finished.plan.map(s=>s.id),['inputs','edit','verify']);
        assert.ok(finished.plan.every(s=>s.status==='done'&&s.evidence.length));
        await page.locator('[data-agent-disclosure="outputs"]>summary').click();
        await page.locator('.work-file[data-pi-artifact]').click();
        await page.locator('[data-agent-disclosure="activity"]>summary').click();
        await page.screenshot({path:path.join(process.env.KOK_TEST_PROFILE,'workspace-done.png'),animations:'disabled'});
        assert.equal(finished.calls.filter(c=>c.tool==='replace_document_text').length,1);
        assert.ok(schemas[0].includes('read_spreadsheet'));
        const skill=()=>page.evaluate(async id=>(await native('agentMemoryList')).find(r=>r.record.id===id).record,skillId);
        await page.locator('[data-skill-upgrade]').click();
        assert.equal((await skill()).revision,revision);
        await page.locator('#agent-personal-form [type=submit]').click();
        await page.locator('#agent-personal-form').waitFor({state:'hidden'});
        const updated=await skill();
        assert.notEqual(updated.revision,revision);
        assert.match(updated.text,/read_items/);
        assert.match(updated.text,/保留其余内容/);
        console.log('Restored same pending approval after process restart, finished once and reviewed skill update.');
        return;
      }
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
          AgentUi.state.requestLimit=12;
        }, {id,earlier});
        prompts.length=schemas.length=0;
        if (i) actions.push(['read_document',{id,offset:5000,max_chars:2000}],null,['tool_search',{query:'read_items 表格'}],['read_document',{id,max_chars:2000}]);
        else actions.push(['read_document',{id,max_chars:2000}]);
        actions.push(['replace_document_text',{id,old_text:'周六签到',new_text:'周日签到'}]);
        await send(i?'帮我复核这次的签到安排，把文档里的签到日期改到周日，最后核对结果。':'阅读并修改所选文档，把周六签到改成周日签到。');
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
          assert.ok(snap.calls.some(c=>c.tool==='read_items'&&c.status==='done'&&c.hostGenerated&&c.repairFor));
          assert.equal(snap.plan[1].status,'in_progress');
          await page.locator('[data-agent-disclosure="tools"]>summary').click();
          assert.ok(await page.locator('.work-line.resolved').isVisible());
          assert.match(prompts[0],/保留其余内容/);
          assert(!prompts[0].includes(ids[0]));
          assert.equal(await page.locator('[data-agent-grant]').count(),0);
          assert.ok(schemas[0].includes('tool_search')&&!schemas[0].includes('read_spreadsheet'));
          assert.ok(schemas.at(-1).includes('read_spreadsheet'));
          await fs.writeFile(checkpoint,JSON.stringify({taskId:snap.id,callId:pending.id,skillId:snap.options.personalSkillId,revision:snap.options.personalSkillRevision}));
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
