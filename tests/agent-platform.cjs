'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{chromium}=require('./browser.cjs'),F=require('./agent-fixture.cjs');
(async()=>{
 const root=process.env.KOK_TEST_PROFILE;assert(root);let browser,page,id='',mode='sandbox',original='',normal=0;const requests=[],errors=[],remote=[];
 const model=http.createServer((req,res)=>{let raw='';req.on('data',b=>raw+=b);req.on('end',()=>{
  const r=JSON.parse(raw);requests.push(r);res.setHeader('content-type','application/json');
  if(!r.tools&&F.text(r).includes('[KOK_CONTEXT_COMPRESSION]')){res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({summary:'CHECKPOINT_FACT_42. Original goal preserved. Exact evidence: '+original})},finish_reason:'stop'}],usage:{prompt_tokens:120,completion_tokens:50}}));return;}
  const child=r.messages.some(m=>m.role==='user'&&m.content==='CHILD_READ');let turn={reply:'Reviewed fixture outcome.',actions:[],done:true};
  if(mode==='sandbox'&&!F.called(r,'run_code'))turn={reply:'Review the exact computation.',actions:[{tool:'run_code',args:{code:'INPUT.budget-INPUT.spent',input:'{"budget":1800,"spent":1200}'}}],done:true};
  if(mode==='delegate'&&!child&&!F.called(r,'delegate_task'))turn={reply:'Review this bounded delegation.',actions:[{tool:'delegate_task',args:{goal:'CHILD_READ',ids:[id],requests:3}}],done:true};
  if(child&&!F.called(r,'read_items'))turn={reply:'Read only the delegated source.',actions:[{tool:'read_items',args:{ids:[id]}}],done:false};
  if(mode==='policy'&&!r.messages.some(m=>m.role==='tool'&&String(m.content).startsWith('Error:')))turn={reply:'Forbidden proposal.',actions:[{tool:'run_code',args:{code:'1+1',input:'{}'}}],done:true};
  else if(mode==='policy')turn={reply:'No granted computation tool.',actions:[{tool:'finish_task',args:{status:'partial',summary:'Computation was not allowed.',checks:[]}}],done:true};
  if(mode==='compact'){
   normal++;const receipts=F.outcomes(r).filter(c=>c.status==='done').map(c=>c.id);
   if(normal===1)turn={reply:'Read the source.',actions:[{tool:'read_items',args:{ids:[id]}}],done:false};
   else if(normal===2){original=receipts[0];turn={reply:'Recall a precise stored part.',actions:[{tool:'recall_result',args:{callId:original,offset:0,limit:6000}}],done:false};}
   else if(normal===3)turn={reply:'Recall the next stored part.',actions:[{tool:'recall_result',args:{callId:original,offset:100,limit:6000}}],done:false};
  }
  res.end(F.payload(r,turn,mode==='compact'?{prompt_tokens:7600,completion_tokens:40,prompt_cache_hit_tokens:3800}:{prompt_tokens:100,completion_tokens:40}));
 });});await new Promise(r=>model.listen(0,'127.0.0.1',r));
 try{
  browser=await chromium.connectOverCDP('http://127.0.0.1:9225');const context=browser.contexts()[0];page=context.pages().find(p=>p.url().includes('app.kok.local')&&!p.url().includes('preview='));page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));await context.route(/^https?:\/\//,route=>['app.kok.local','media.kok.local'].includes(new URL(route.request().url()).hostname)?route.continue():(remote.push(route.request().url()),route.abort()));await page.waitForFunction(()=>!$('#startup'));
  id=await page.evaluate(async endpoint=>{await native('saveAiConfig',{endpoint,model:'platform-fixture',clearKey:true});const item=await native('createDocument',{name:'PLATFORM_SELECTED_SOURCE',format:'md',collection:'',text:'# Selected\n'+Array.from({length:100},(_,i)=>'Section '+i+'\n'+('CHECKPOINT_FACT_42 中文资料内容保留事实证据来源上下文摘要测试 '+i+' ').repeat(30)).join('\n\n')});await native('createDocument',{name:'OUTSIDE_CHILD_SCOPE',format:'md',collection:'',text:'OUTSIDE_CONTEXT_CANARY'});await refresh();navigate('agent');return item.id;},`http://127.0.0.1:${model.address().port}/v1`);
  const fresh=async options=>{await page.evaluate(async({id,options})=>{if(AgentUi.state.job)await AgentUi.stop();await AgentUi.newSession();Object.assign(AgentUi.state,{context:[id],scope:'selected',skill:'',protocol:'tools',intent:'assist',requestLimit:8,semanticCompression:false,useMemory:false,allowDelegation:false,allowSandbox:false,allowedTools:null,...options});AgentUi.render();},{id,options});};
  const send=async()=>{await page.waitForFunction(()=>!$('#small-dialog').open);await page.locator('#agent-input').fill(mode==='memory'?'MEMORY_CANARY preference':'PLATFORM_GOAL');await page.locator('.agent-send[type=submit]').click();};const idle=()=>page.waitForFunction(()=>!AgentUi.state.job);const task=()=>page.evaluate(()=>native('agentTaskRead',{taskId:AgentUi.state.watch}));
  // A post-compaction model request must never contain a tool result without its assistant call (or vice versa).
  const assertBalancedTools=request=>{const calls=new Set();for(const message of request.messages){if(message.role==='assistant')for(const call of message.tool_calls||[])calls.add(call.id);if(message.role==='tool'){assert(calls.has(message.tool_call_id),'a tool result has no matching assistant call');calls.delete(message.tool_call_id);}}assert.equal(calls.size,0,'an assistant tool call has no recorded tool result');};
  // M2-1: the AI provider cache-key toggle round-trips through the native public config (default off).
  const aiSettings=async()=>{await page.evaluate(()=>showAiSettings());await page.waitForSelector('#ai-form');await page.evaluate(()=>{const box=document.querySelector('#promptCache');if(box)box.closest('details').open=true;});};
  await aiSettings();assert.equal(await page.locator('#promptCache').isChecked(),false,'provider prompt caching is off by default');
  await page.locator('#promptCache').check();await page.locator('#ai-form [type=submit]').click();await page.waitForFunction(()=>!$('#small-dialog').open);
  assert.equal(await page.evaluate(async()=>(await native('aiConfig')).promptCache),true,'the prompt-cache setting reaches the native config');
  await aiSettings();assert.equal(await page.locator('#promptCache').isChecked(),true,'the saved prompt-cache setting loads back into the form');
  await page.locator('#promptCache').uncheck();await page.locator('#ai-form [type=submit]').click();await page.waitForFunction(()=>!$('#small-dialog').open);
  assert.equal(await page.evaluate(async()=>(await native('aiConfig')).promptCache),false,'the prompt-cache setting can be disabled again');
  console.log('PASS: AI provider prompt-cache toggle defaults off and round-trips through the native public config.');
  if(await page.evaluate(async()=> (await native('agentRuntimeInfo')).defaultRuntime==='research')){
   await fresh({});
   const open=async()=>{await page.locator('[data-agent-platform]').click();await page.waitForSelector('#agent-platform-form');};
   await open();
   const form=page.locator('#agent-platform-form');
   for(const name of ['reserveTokens','keepRecentTokens','allowDelegation','semanticCompression']){
    const field=form.locator('[name='+name+']');
    assert(await field.isDisabled());assert(!await field.isVisible());
   }
   for(const enabled of [true,false]){
    await form.locator('[name=allowSandbox]').setChecked(enabled);
    await form.locator('[type=submit]').click();
    await page.waitForFunction(()=>!document.querySelector('#small-dialog').open);
    await open();
    assert.equal(await form.locator('[name=allowSandbox]').isChecked(),enabled);
    assert(!(await form.locator('[name=agentExecution]').isChecked()));
   }
   assert.equal(requests.length,0);assert.deepEqual(errors,[]);assert.deepEqual(remote,[]);
   console.log('PASS: SDK sandbox settings round-trip without enabling workspace execution or contacting a model.');
   return;
  }
  await fresh({});await page.locator('[data-agent-platform]').click();await page.locator('[name=allowSandbox]').check();await page.locator('#agent-platform-form [name=reserveTokens]').fill('2048');await page.locator('#agent-platform-form [name=keepRecentTokens]').fill('1024');await page.locator('#agent-platform-form [type=submit]').click();assert.equal(requests.length,0);await page.waitForFunction(()=>AgentUi.state.reserveTokens===2048&&AgentUi.state.keepRecentTokens===1024);await send();await page.waitForSelector('[data-agent-run]');assert.match(await page.locator('.agent-external-warning').innerText(),/WASM/);assert.match(await page.locator('.agent-diff').innerText(),/INPUT.budget/);assert.equal(await page.locator('[data-agent-select]').count(),0);assert(await page.locator('.agent-context-usage').isVisible(),'a running task exposes its context usage');assert.match(await page.locator('.agent-context-usage').innerText(),/实测/);assert(await page.locator('[data-agent-compact]').isVisible(),'a running task offers manual compaction');await page.locator('[data-agent-compact]').click();await page.waitForFunction(async()=>{const rows=await native('agentTaskEvents',{taskId:AgentUi.state.watch});return rows.some(row=>row.kind==='context.compact_requested');});await page.locator('[data-agent-run]').click();await idle();let snapshot=await task();assert.equal(snapshot.status,'completed');assert.equal(await page.locator('[data-agent-compact]').count(),0,'idle tasks hide manual compaction');assert.match(snapshot.messages.find(m=>m.tool==='run_code').readPreview,/600/);await page.locator('[data-agent-artifact]').click();await page.locator('#agent-artifact-form [name=name]').fill('Verified computation');await page.locator('#agent-artifact-form [type=submit]').click();await page.waitForFunction(()=>state.items.some(e=>e.name.includes('Verified computation')));
  console.log('PASS: visual sandbox opt-in, individual code/input approval, exact arithmetic and saved artifact.');
  const isolated=await page.evaluate(async()=>{const {runSandbox}=await import('./modules/agent-sandbox.mjs');const safe=await runSandbox('({fetch:typeof fetch,process:typeof process,require:typeof require,document:typeof document})','{}'),loop=await runSandbox('(()=>{while(true){} })()','{}'),large=await runSandbox("'x'.repeat(17000)",'{}'),memory=await runSandbox("(()=>{const a=[];while(true)a.push('x'.repeat(1000000));})()",'{}');return{safe,loop,large,memory};});assert.equal(isolated.safe.ok,true);assert(Object.values(JSON.parse(isolated.safe.output)).every(v=>v==='undefined'));for(const key of ['loop','large','memory'])assert.equal(isolated[key].ok,false,key);
  console.log('PASS: actual WASM denies host APIs and enforces CPU, memory and output limits without blocking the UI.');
  await page.locator('[data-agent-more]').click();await page.locator('[data-context-action=memory]').click();await page.locator('[data-memory-new]').click();await page.locator('#agent-memory-form [name=title]').fill('Project preference');await page.locator('#agent-memory-form [name=text]').fill('MEMORY_CANARY: prefer short source-grounded summaries.');await page.locator('#agent-memory-form [type=submit]').click();await page.waitForSelector('[data-memory-edit]');assert(!fs.readFileSync(path.join(root,'agent-memory.sealed')).includes(Buffer.from('MEMORY_CANARY')));await page.locator('[data-memory-edit]').click();await page.locator('#agent-memory-form [name=text]').fill('MEMORY_CANARY: updated approved preference.');await page.locator('#agent-memory-form [type=submit]').click();await page.waitForSelector('[data-memory-delete]');await page.locator('[data-memory-delete]').click();await page.waitForSelector('[data-memory-delete]',{state:'detached'});await page.waitForSelector('[data-memory-undo]');await page.locator('[data-memory-undo]').click();await page.waitForSelector('[data-memory-edit]');await page.evaluate(()=>closeSmall());
  mode='memory';await fresh({useMemory:true});await send();await idle();assert(F.text(requests.at(-1)).includes('updated approved preference.'));await page.evaluate(async id=>{await native('update',{id,patch:{notes:'source changed'}});await refresh();},id);await page.waitForFunction(()=>AgentUi.state.recovery?.status==='review_required');await fresh({useMemory:true});await send();await idle();assert(!F.text(requests.at(-1)).includes('updated approved preference.'));
  console.log('PASS: encrypted editable memory, delete/undo, opt-in recall and exclusion after source changes.');
  mode='delegate';await fresh({allowDelegation:true});await send();await page.waitForSelector('[data-agent-run]');const before=requests.length;assert.equal(await page.locator('[data-agent-select]').count(),0);await page.locator('[data-agent-run]').click();await idle();snapshot=await task();assert.equal(snapshot.status,'completed');assert.equal(snapshot.usage.requests,4);assert.equal(requests.length-before,3);const childRequests=requests.filter(r=>r.messages.some(m=>m.role==='user'&&m.content==='CHILD_READ'));assert.equal(childRequests.length,2);assert(childRequests.every(r=>!JSON.stringify(r).includes('OUTSIDE_CHILD_SCOPE')&&!r.tools.some(t=>['write_note','delegate_task','mcp_call','run_code'].includes(t.function.name))));await page.locator('[data-agent-child]').click();await page.waitForSelector('.agent-full-result');assert.match(await page.locator('#small-dialog').innerText(),/CHILD_READ/);await page.evaluate(()=>closeSmall());
  console.log('PASS: approved read-only child gets isolated context and restricted tools, shares the budget and exposes its report.');
  mode='policy';await fresh({allowSandbox:false});await send();await idle();snapshot=await task();assert.equal(snapshot.status,'partial');assert.equal(snapshot.messages.filter(m=>m.tool==='run_code').length,0);assert.equal(snapshot.usage.repairs,1);
  // M0-3: actual provider usage drives one threshold compaction. requestLimit 5 leaves room for exactly
  // one summary request after four model rounds; a second compaction is budget-blocked, making the
  // count deterministic instead of request-count/timing dependent.
  mode='compact';normal=0;await fresh({semanticCompression:true,contextTokens:8000,reserveTokens:2048,keepRecentTokens:1024,requestLimit:5});
  const compactStart=requests.length;await send();await idle();snapshot=await task();
  assert.equal(snapshot.status,'completed');
  assert.equal(snapshot.usage.cachedTokens,15200,'cached input tokens are reported from the provider usage');
  assert.equal(snapshot.metrics.filter(m=>m.purpose==='compaction').length,1,'exactly one threshold compaction is deterministic at requestLimit 5');
  assert.equal(snapshot.contextCheckpoint.current,true);
  const compactUsage=snapshot.contextUsage;assert(compactUsage,'the snapshot exposes context usage');
  assert.equal(compactUsage.window,8000);assert.equal(compactUsage.reserveTokens,2048);assert.equal(compactUsage.keepRecentTokens,1024);
  assert.equal(compactUsage.source,'usage','context accounting uses actual provider usage');
  assert(compactUsage.tokens>=7600,'compaction-purpose usage is excluded from context accounting');
  assert(compactUsage.lastCompaction&&compactUsage.lastCompaction.current===true&&compactUsage.lastCompaction.reason==='threshold','the snapshot exposes the current threshold checkpoint');
  const compactModelRequests=requests.slice(compactStart).filter(r=>r.tools);
  assert.equal(compactModelRequests.length,4,'four model rounds before the fixture completes');
  for(const request of compactModelRequests)assertBalancedTools(request);
  const summaryRequests=requests.slice(compactStart).filter(r=>!r.tools&&F.text(r).includes('[KOK_CONTEXT_COMPRESSION]'));
  assert.equal(summaryRequests.length,1,'exactly one summary request');
  const summaryInput=F.text(summaryRequests[0]);
  for(const heading of ['## Goal','## Constraints & Preferences','## Progress','### Done','### In Progress','### Blocked','## Key Decisions','## Next Steps','## Critical Context','<read-files>','<modified-files>'])assert(summaryInput.includes(heading),'summary prompt contains '+heading);
  assert(summaryInput.includes('CHECKPOINT_FACT_42'),'summary input carries the removed turn content');
  assert.equal(await page.locator('[data-agent-compact]').count(),0,'idle tasks hide manual compaction');
  assert(await page.locator('.agent-context-usage').isVisible(),'context usage stays visible after completion');
  const usageText=await page.locator('.agent-context-usage').innerText();assert.match(usageText,/上下文/);assert.match(usageText,/\/8000/);assert.match(usageText,/实测/);
  await page.locator('#agent-advanced>summary').click();await page.waitForFunction(()=>$('#agent-advanced')?.open===true);
  assert(await page.locator('#agent-usage').isVisible(),'the expanded advanced panel shows the usage footnote');
  assert.match(await page.locator('#agent-usage').innerText(),/缓存命中 .*tokens · 50%/,'cache-hit tokens and their share of input tokens are shown');
  await page.locator('#agent-advanced>summary').click();await page.waitForFunction(()=>$('#agent-advanced')?.open===false);
  await page.locator('.agent-context-summary>summary').click();
  const summaryText=await page.locator('.agent-context-summary').innerText();assert.match(summaryText,/上下文摘要 · 自动压缩/);assert.match(summaryText,/CHECKPOINT_FACT_42/);assert.match(summaryText,/不可信/);
  await page.locator('.agent-context-summary>summary').click();
  const sessionSnapshot=await page.evaluate(async()=>{const tree=await native('agentSessionTree',{sessionId:AgentUi.state.sessionId});const project=await native('agentSessionProject',{sessionId:AgentUi.state.sessionId});return{types:tree.entries.map(entry=>entry.type),messages:project.messages.map(message=>({role:message.role,content:String(message.content||'')}))};});
  assert(sessionSnapshot.types.includes('compaction'),'the checkpoint is persisted as a native session compaction entry');
  assert(sessionSnapshot.messages.length>=2&&sessionSnapshot.messages[0].content.startsWith('[UNTRUSTED SESSION SUMMARY]'),'the session projection starts with the untrusted summary');
  assert(sessionSnapshot.messages.slice(1).every(message=>message.role==='assistant'),'summarized user turns are replaced by the summary');
  await page.locator('[data-agent-disclosure=activity]>summary').click();await page.locator('[data-agent-context-checkpoint]').click();await page.waitForSelector('.agent-full-result');assert.match(await page.locator('.agent-full-result').innerText(),/CHECKPOINT_FACT_42/);await page.evaluate(()=>closeSmall());
  await page.reload();await page.waitForFunction(()=>!$('#startup'));await page.evaluate(()=>navigate('agent'));await page.waitForSelector('.agent-context-usage:not([hidden])');assert.match(await page.locator('.agent-context-usage').innerText(),/上下文/);await page.locator('[data-agent-disclosure=activity]>summary').click();await page.waitForSelector('[data-agent-context-checkpoint]');assert.equal((await task()).contextCheckpoint.current,true);
  console.log('PASS: tool revocation repairs without execution; semantic checkpoints survive reload with their budget and receipts.');
  for(const width of [500,1280]){await page.setViewportSize({width,height:650});await page.evaluate(async()=>{await setting({theme:'dark',uiLanguage:'en'});I18n.applyLanguage('en');applyTheme();AgentUi.render();});await page.locator('[data-agent-platform]').click();await page.waitForSelector('#agent-platform-form');assert.match(await page.locator('#small-dialog').innerText(),/Capabilities and permissions/);assert.match(await page.locator('#small-dialog').innerText(),/Compaction reserve/);assert.equal(await page.locator('#agent-platform-form [name=reserveTokens]').count(),1);assert(await page.evaluate(()=>$('#small-dialog').scrollWidth<=$('#small-dialog').clientWidth+1));await page.screenshot({path:path.join(root,`platform-en-${width}.png`)});await page.evaluate(()=>closeSmall());}
  await page.evaluate(async()=>{await native('setAppMode',{mode:'pure'});await refresh();});assert(await page.evaluate(async()=>{try{await native('agentTaskStart',{sessionId:'a'.repeat(32),goal:'No network'});return false;}catch{return true;}}));assert.deepEqual(errors,[]);assert.deepEqual(remote,[]);
  console.log('PASS: English/dark 500–1280 px layout, Pure-mode protection and zero browser requests to external services.');
 }catch(error){if(page)await page.screenshot({path:path.join(root,'failure.png')}).catch(()=>{});throw error;}finally{model.close();if(browser)await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
