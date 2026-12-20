'use strict';
// Real WebView/native integration, synthetic loopback model only. No API credentials or Internet.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{chromium}=require('./browser.cjs'),F=require('./agent-fixture.cjs');
(async()=>{
 const root=process.env.KOK_TEST_PROFILE;assert(root);let browser,page,mode='planned',id='',attempt=0;const requests=[],errors=[],remote=[];
 const server=http.createServer((req,res)=>{let raw='';req.on('data',c=>raw+=c);req.on('end',()=>{const r=JSON.parse(raw);requests.push(r);res.setHeader('content-type','application/json');
  if(mode==='research'){
   const message=requests.length===1?{role:'assistant',content:null,tool_calls:[{type:'function',id:'call_source',function:{name:'read_items',arguments:JSON.stringify({ids:[id]})}}]}:{role:'assistant',content:'The source says LOCAL_EVIDENCE.'};
   res.end(JSON.stringify({model:'kernel-fixture',choices:[{index:0,message,finish_reason:message.tool_calls?'tool_calls':'stop'}],usage:{prompt_tokens:90,completion_tokens:40}}));return;
  }
  if(mode==='retry'&&attempt++<2){res.statusCode=503;res.end(JSON.stringify({error:{code:'overloaded',message:'PRIVATE_PROVIDER_ERROR'}}));return;}
  if(mode==='bad400'){res.statusCode=400;res.end(JSON.stringify({error:{param:'temperature',message:'temperature out of range'}}));return;}
  if(mode==='fallback'&&r.tools){res.statusCode=422;res.end(JSON.stringify({error:{code:'unsupported_parameter',param:'tools'}}));return;}
  if(mode==='plain'){res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'Unverified plain answer'},finish_reason:'stop'}]}));return;}
  let turn={reply:'Reviewed fixture outcome',actions:[],done:true};
  if(mode==='planned'&&!F.called(r,'read_items'))turn={reply:'Read the selected source first.',actions:[{tool:'update_plan',args:{steps:[{id:'source',title:'Read and check the selected source',status:'in_progress',evidence:[]}]}},{tool:'read_items',args:{ids:[id]}}],done:false};
  else if(mode==='planned'){const evidence=F.outcomes(r).filter(c=>c.tool==='read_items'&&c.status==='done').map(c=>c.id);turn={reply:'The source says LOCAL_EVIDENCE.',actions:[{tool:'update_plan',args:{steps:[{id:'source',title:'Read and check the selected source',status:'done',evidence}]}},{tool:'finish_task',args:{status:'completed',summary:'Read the selected source; no source bytes changed.',checks:[{claim:'The response uses the selected source',evidence}]}}],done:true};}
  if(mode==='read-write'){
   const written=F.outcomes(r).find(c=>c.tool==='write_note'&&c.status==='done');
   turn=!F.called(r,'read_items')?{reply:'Read before proposing a note.',actions:[{tool:'read_items',args:{ids:[id]}}],done:false}:!written?{reply:'Review the note based on the read.',actions:[{tool:'write_note',args:{id,text:'READ_THEN_WRITE_NOTE',mode:'append'}}],done:true}:{reply:'Read back the approved metadata and review current evidence.',actions:[{tool:'read_items',args:{ids:[id]}},{tool:'update_plan',args:{steps:[{id:'note',title:'Write from the source',status:'done',evidence:[written.id]}]}},{tool:'finish_task',args:{status:'completed',summary:'Approved note verified against current write receipt.',checks:[{claim:'The approved note is present',evidence:[written.id]}]}}],done:true};
  }
  if(mode==='write')turn={reply:'Review a note change.',actions:[{tool:'write_note',args:{id,text:'REVIEW_UNDO_NOTE',mode:'append'}}],done:true};
  if(mode==='needinfo')turn={reply:'Provide more detail.',actions:[{tool:'finish_task',args:{status:F.text(r).includes('SUPPLIED_DETAIL')?'completed':'needs_input',summary:'Information reviewed.',checks:[]}}],done:true};
  if(mode==='steer-plan')turn=!F.called(r,'read_items')?{reply:'Keep a completed planning step.',actions:[{tool:'update_plan',args:{steps:[{id:'old',title:'OLD_PLAN',kind:'reasoning',status:'done',evidence:[]}]}},{tool:'read_items',args:{ids:[id]}}],done:false}:{reply:'Late result',actions:[],done:true};
  if(mode==='skip')turn={reply:'Review this tag proposal',actions:[{tool:'add_tags',args:{ids:[id],tags:['reviewed']}}],done:true};
  const payload=F.payload(r,turn,{prompt_tokens:90,completion_tokens:40});if(mode==='steer-plan'&&F.called(r,'read_items'))setTimeout(()=>res.end(payload),1200);else res.end(payload);
 });});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  browser=await chromium.connectOverCDP('http://127.0.0.1:9225');const context=browser.contexts()[0];page=context.pages().find(p=>p.url().includes('app.kok.local')&&!p.url().includes('preview='));page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
  await context.route(/^https?:\/\//,route=>['app.kok.local','media.kok.local'].includes(new URL(route.request().url()).hostname)?route.continue():(remote.push(route.request().url()),route.abort()));
  await page.waitForFunction(()=>!$('#startup'));id=await page.evaluate(async endpoint=>{await native('saveAiConfig',{endpoint,model:'kernel-fixture',clearKey:true});const item=await native('createDocument',{name:'PRIVATE_FILENAME_CANARY',format:'md',collection:'',text:'# PRIVATE_BODY_CANARY\nLOCAL_EVIDENCE'});await refresh();navigate('agent');return item.id;},`http://127.0.0.1:${server.address().port}/v1`);
  const fresh=()=>page.evaluate(async id=>{if(AgentUi.state.job)await AgentUi.stop();await AgentUi.newSession();Object.assign(AgentUi.state,{context:[id],scope:'selected',skill:'',protocol:'auto',requestLimit:5,intent:'assist',costLimit:0});AgentUi.render();},id);
  const send=async()=>{await page.locator('#agent-input').fill('PRIVATE_GOAL_CANARY: check this source');await page.locator('.agent-send[type=submit]').click();};
  const idle=()=>page.waitForFunction(()=>!AgentUi.state.job);
  const task=()=>page.evaluate(()=>native('agentTaskRead',{taskId:AgentUi.state.watch}));
  if(await page.evaluate(async()=> (await native('agentRuntimeInfo')).defaultRuntime==='research')){
   mode='research';
   await fresh();await send();await idle();
   const result=await task();
   assert.equal(result.status,'completed',JSON.stringify(result.error));
   assert.equal(requests.length,2);
   assert(requests[0].stream);
   assert(requests[1].messages.some(m=>m.role==='tool'&&JSON.stringify(m).includes('LOCAL_EVIDENCE')));
   assert(result.calls.some(c=>c.tool==='read_items'&&c.status==='done'));
   const trace=await page.evaluate(()=>native('agentTaskTrace',{taskId:AgentUi.state.watch}));
   assert(!JSON.stringify(trace).includes('PRIVATE_'));
   assert.equal(trace.performance.nonCachedInputTokens,180);
   assert.deepEqual(errors,[]);assert.deepEqual(remote,[]);
   console.log('PASS: SDK received a non-streaming JSON tool call and final answer, read the selected source once and redacted the trace.');
   return;
  }
  await fresh();await send();await idle();let snap=await task();assert.equal(snap.status,'completed');assert.equal(snap.verification.level,'evidence_checked');assert.equal(snap.plan[0].status,'done');assert.match(await page.locator('.agent-mission').textContent(),/工具依据已核对/);assert.equal(await page.locator('[data-agent-card]:has-text("核对任务结果")').count(),0);
  assert(requests.every(r=>!JSON.stringify(r.messages.filter(m=>m.role==='system')).includes('PRIVATE_FILENAME_CANARY')));
  await page.locator('[data-agent-disclosure=activity]>summary').click();await page.locator('[data-agent-trace]').click();await page.waitForSelector('.agent-trace-table tbody tr');assert.equal(await page.locator('.agent-trace-table tbody tr').count(),2);assert((await page.locator('.agent-trace-events').innerText()).includes('task.verified'));
  const trace=await page.evaluate(()=>native('agentTaskTrace',{taskId:AgentUi.state.watch}));assert(!JSON.stringify(trace).includes('PRIVATE_'));assert(trace.requests.every(r=>r.durationMs>=0&&r.outcome==='success'));await page.evaluate(()=>closeSmall());await page.screenshot({path:path.join(root,'kernel-plan-1280.png')});
  console.log('PASS: persisted plan, evidence review, clean system context, compact UI and content-free request trace.');
  await page.evaluate(async id=>{await native('update',{id,patch:{notes:'MANUAL_EDIT_AFTER_REVIEW'}});await refresh();},id);await page.waitForFunction(()=>AgentUi.state.recovery?.status==='review_required');snap=await task();assert.equal(snap.verification,null);assert.equal(snap.reviewInvalidation,'source_changed');assert.match(await page.locator('.agent-mission').textContent(),/核对已失效/);await page.evaluate(async id=>{await native('update',{id,patch:{notes:''}});await refresh();},id);
  mode='read-write';await fresh();await send();await page.waitForSelector('[data-agent-run]');await page.locator('[data-agent-run]').click();await idle();snap=await task();assert.equal(snap.status,'completed');assert.equal(snap.verification.level,'evidence_checked');await page.locator('[data-agent-undo]').click();await page.waitForFunction(()=>AgentUi.state.recovery?.status==='review_required');
  mode='write';await fresh();await send();await page.waitForSelector('[data-agent-run]');await page.locator('[data-agent-run]').click();await idle();assert.equal((await task()).status,'completed');await page.locator('[data-agent-undo]').click();await page.waitForFunction(()=>AgentUi.state.recovery?.status==='review_required');snap=await task();assert.equal(snap.verification,null);assert.equal(snap.reviewInvalidation,'undo');assert.match(await page.locator('.agent-mission').textContent(),/核对已失效/);const invalidatedId=snap.id;await page.reload();await page.waitForFunction(()=>!$('#startup'));await page.evaluate(()=>navigate('agent'));await page.waitForFunction(id=>AgentUi.state.recovery?.id===id,invalidatedId);assert.match(await page.locator('.agent-mission').textContent(),/核对已失效/);
  mode='steer-plan';await fresh();await send();await page.waitForFunction(()=>AgentUi.state.recovery?.plan?.some(p=>p.status==='done')&&AgentUi.state.usage.requests>=2);await page.locator('#agent-input').fill('New instruction for this task');await page.locator('#agent-form [type=submit]').click();await page.waitForFunction(()=>AgentUi.state.recovery?.planCurrent===false);assert.match(await page.locator('.agent-mission').textContent(),/旧计划已失效/);assert.equal(await page.locator('.agent-plan [data-plan-status=done]').count(),0);await page.locator('[data-agent-stop]').click();await idle();
  mode='needinfo';await fresh();await send();await idle();const waiting=await task();assert.equal(waiting.status,'needs_input');assert.equal(waiting.respondable,true);assert.match(await page.locator('.agent-send').innerText(),/补充并继续/);await page.locator('#agent-input').fill('SUPPLIED_DETAIL');await page.locator('.agent-send[type=submit]').click();await idle();snap=await task();assert.equal(snap.id,waiting.id);assert.equal(snap.status,'completed');assert.equal(snap.usage.requests,2);assert.equal(snap.options.requestLimit,waiting.options.requestLimit);
  console.log('PASS: undo invalidates completion across reload, steering marks plans stale and needs-input accepts task-local supplementation.');
  mode='retry';attempt=0;await fresh();const before=requests.length;await send();await idle();snap=await task();assert.equal(requests.length-before,3);assert.equal(snap.status,'completed');assert.deepEqual(snap.metrics.map(r=>r.httpStatus),[503,503,200]);assert.equal(snap.metrics.filter(r=>r.attempt>1).length,2);assert.match(await page.locator('.agent-mission').textContent(),/重试 2/);
  mode='bad400';await fresh();const invalid=requests.length;await send();await idle();snap=await task();assert.equal(requests.length-invalid,1);assert.equal(snap.errorKind,'request');assert.equal(snap.protocol,'tools');
  mode='fallback';await fresh();const compatible=requests.length;await send();await idle();snap=await task();assert.equal(requests.length-compatible,2);assert.equal(snap.protocol,'json');assert.equal(snap.status,'completed');
  console.log('PASS: visible bounded 503 retries, no false fallback for bad parameters, explicit tools fallback once.');
  mode='skip';await fresh();await send();await page.waitForSelector('[data-agent-run]');assert.deepEqual(await page.evaluate(id=>byId(id).tags||[],id),[]);await page.locator('[data-agent-skip]').click();await idle();snap=await task();assert.equal(snap.status,'partial');assert.equal(snap.verification.status,'partial');assert.equal((await page.evaluate(()=>native('agentTaskList'))).find(t=>t.id===snap.id).status,'partial');
  mode='plain';await fresh();await page.evaluate(()=>{AgentUi.state.requestLimit=2;AgentUi.render();});await send();await idle();snap=await task();assert.equal(snap.status,'limited');assert.equal(snap.resumable,false);assert.equal(snap.verification,null);assert.match(await page.locator('.agent-mission').textContent(),/尚未完成核对/);
  const refused=await page.evaluate(async()=>{try{await native('agentTaskResume',{taskId:AgentUi.state.watch});return false;}catch{return true;}});assert(refused);
  console.log('PASS: rejection stays partial in task history; unverified answers stop at the budget and cannot fake completion.');
  for(const [theme,width,height] of [['dark',1280,860],['light',660,760],['dark',500,480]]){await page.setViewportSize({width,height});await page.evaluate(async theme=>{await setting({theme,uiLanguage:'en'});applyTheme();I18n.applyLanguage('en');AgentUi.render();},theme);await page.locator('.agent-send').scrollIntoViewIfNeeded();assert(await page.locator('.agent-send').isVisible());assert(await page.evaluate(()=>$('#main').scrollWidth<=$('#main').clientWidth+1));assert((await page.locator('.agent-mission').textContent()).includes('Request limit reached'));await page.screenshot({path:path.join(root,`kernel-${theme}-${width}.png`)});}
  assert.deepEqual(errors,[]);assert.deepEqual(remote,[]);assert(!requests.some(r=>JSON.stringify(r).includes(root.replaceAll('\\','\\\\'))));
  console.log('PASS: English, light/dark and 500–1280 px without overflow, page errors or remote browser requests.');
 }catch(error){if(page)await page.screenshot({path:path.join(root,'failure.png')}).catch(()=>{});throw error;}finally{server.close();if(browser)await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
