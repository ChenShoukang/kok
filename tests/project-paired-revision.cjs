'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {chromium} = require('./browser.cjs');
const {withModel} = require('./agent-legacy-project.cjs');

const profile = process.env.KOK_TEST_PROFILE;
const journal = path.join(profile, 'paired-revision.json');
const before = '周六签到', after = '周日签到';
let actions = [], errors = [];
function model(input) {
  const action = actions.shift();
  const call = typeof action === 'function' ? action(input) : action;
  const calls = Array.isArray(call?.[0]) ? call : call ? [call] : [];
  const delta = call ? {role:'assistant',tool_calls:calls.map(([name,args],index)=>{
    if(!input.tools.some(tool=>tool.function.name===name))errors.push('Missing '+name);
    return {index,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}};
  })} : {role:'assistant',content:'已核对本次结果。'};
  const chunk = {id:randomUUID(),object:'chat.completion.chunk',model:'project-fixture',
    choices:[{index:0,delta,finish_reason:call?'tool_calls':'stop'}],usage:{prompt_tokens:100,completion_tokens:30}};
  return {type:'text/event-stream',text:'data: '+JSON.stringify(chunk)+'\n\ndata: [DONE]\n\n'};
}

async function verify(endpoint) {
  const browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
  const page = browser.contexts()[0].pages().find(p => p.url().startsWith('https://app.kok.local'));
  page.setDefaultTimeout(20000);
  page.on('pageerror', error=>errors.push(error.message));
  const invoke = (name,args)=>page.evaluate(([name,args])=>native(name,args),[name,args]);
  const idle = ()=>page.waitForFunction(()=>!AgentUi.state.job);
  const pending = async (tool,exclude) => {
    const handle = await page.waitForFunction(([tool,exclude])=>AgentUi.state.messages.find(m=>m.tool===tool&&m.status==='pending'&&m.id!==exclude),[tool,exclude]);
    return handle.jsonValue();
  };
  const approve = call=>page.locator('[data-agent-run="'+call.id+'"]').click();
  const read = id=>['read_document',{id,max_chars:2000}];
  const sheetEdit = (id,value=after)=>request=>['edit_spreadsheet',{id,sheet:'排期',
    signature:JSON.parse(request.messages.filter(m=>m.role==='tool').at(-1).content).result.signature,
    edits:[{cell:'A1',value}]}];
  const text = async id=>(await invoke('documentSource',{id})).text.trim();
  const cell = async id=>(await invoke('spreadsheetRead',{id,sheet:'排期',range:'A1:A1'})).rows[0].cells[0].value;
  const diff = async (call,expected=after)=>{
    const details=page.locator('[data-agent-card="'+call.id+'"] .agent-diff[open]');
    await details.waitFor();
    const value=await details.innerText();
    assert(value.includes(before)&&value.includes(expected),value);
  };
  try {
    await page.waitForFunction(()=>globalThis.AgentUi?.state.loaded&&AgentUi.available());
    await invoke('saveAiConfig',{endpoint,model:'project-fixture',clearKey:true,automatic:false});
    if (process.env.KOK_TEST_LEGACY_STAGE==='resume') {
      const {doc,sheet,taskId,sessionId,first,second,stamp,poster}=JSON.parse(await fs.readFile(journal,'utf8'));
      const paused=await invoke('agentTaskRead',{taskId});
      assert.equal(paused.options.revisionSpreadsheetId,sheet);
      assert.equal(paused.messages.find(m=>m.id===first).status,'done');
      assert.equal(await text(doc),after);
      assert.equal(await cell(sheet),before);
      await page.evaluate(async sessionId=>{
        navigate('agent');
        if(AgentUi.state.sessionId!==sessionId)await AgentUi.newSession(sessionId);
        AgentUi.render();
      }, sessionId);
      await page.locator('[data-agent-continue="'+taskId+'"],[data-agent-continue-task="'+taskId+'"]').first().click();
      let proposal=await pending('edit_spreadsheet'), expected=after;
      assert.equal(proposal.taskId,taskId);
      assert.equal(proposal.id,second);
      await diff(proposal);
      assert.equal(await page.locator('.agent-result-status[data-state=done]').count(),0);
      const scenario=process.env.KOK_TEST_PAIR_CASE;
      if (scenario==='adjust') {
        expected='周日 18:30 签到';
        const change='只调整表格，排期 A1 改为'+expected+'。文档保持原样。';
        actions=[input=>{
          if(!input.messages.some(m=>m.role==='user'&&JSON.stringify(m.content).includes(change)))errors.push('Correction missing from model input');
          return ['read_spreadsheet',{id:sheet,sheet:'排期',range:'A1:A1'}];
        },sheetEdit(sheet,expected)];
        await page.locator('#agent-input').fill(change);
        await page.locator('.agent-send').click();
        proposal=await pending('edit_spreadsheet',second);
        assert.equal(proposal.taskId,taskId);
        await diff(proposal,expected);
        const updated=await invoke('agentTaskRead',{taskId});
        const old=updated.calls.find(c=>c.id===second);
        assert.equal(old.status,'skipped');
        assert.equal(old.error,'superseded');
        await invoke('agentTaskDecide',{taskId,callId:second,approve:true});
        assert.equal(await cell(sheet),before);
        assert.equal((await invoke('documentSource',{id:doc})).signature,stamp);
        assert.equal((await invoke('agentTaskRead',{taskId})).calls.find(c=>c.id===proposal.id).status,'pending');
      }
      if (scenario==='skip'||scenario==='external'||scenario==='source') {
        const file=await page.evaluate(id=>byId(id).path,sheet);
        if (scenario==='external') {
          const ExcelJS=require('exceljs');
          const workbook=new ExcelJS.Workbook();
          await workbook.xlsx.readFile(file);
          workbook.getWorksheet('排期').getCell('A1').value='人工确认时间';
          await workbook.xlsx.writeFile(file);
        }
        if (scenario==='source') {
          const sourcePath=await page.evaluate(id=>byId(id).path,paused.options.revisionSources[sheet][0]);
          await fs.appendFile(sourcePath,'\n临时取消签到。');
        }
        const checkpoint=await fs.readFile(file);
        if (scenario==='skip') await page.locator('[data-agent-skip="'+second+'"]').click();
        else await approve(proposal);
        await idle();
        const final=await invoke('agentTaskRead',{taskId});
        assert.notEqual(final.status,'completed');
        assert.equal(final.calls.find(c=>c.id===second).status,scenario==='skip'?'skipped':'failed');
        assert((await fs.readFile(file)).equals(checkpoint),'Workbook changed without a fresh approval');
        assert.equal((await invoke('documentSource',{id:doc})).signature,stamp);
        assert.equal(await text(poster),before);
        assert.deepEqual(errors,[]);
        console.log('PASS:',scenario,'keeps the sheet intact and prevents a full completion claim.',final.status);
        return;
      }
      await approve(proposal);
      await idle();
      const result=await invoke('agentTaskRead',{taskId});
      assert.equal(result.status,'completed',result.error||JSON.stringify(result.calls));
      await page.locator('[data-revision-receipt="'+doc+'"]').waitFor();
      await page.locator('[data-revision-receipt="'+sheet+'"]').waitFor();
      assert.equal(result.messages.filter(m=>m.tool==='replace_document_text'&&m.status==='done').length,1);
      assert.equal((await invoke('documentSource',{id:doc})).signature,stamp);
      assert.equal(await cell(sheet),expected);
      assert.equal(await text(poster),before);
      const changes=await invoke('projectArtifactHistory',{projectId:result.projectId});
      for(const id of [doc,sheet])assert(changes.find(row=>row.id===id&&row.revised&&row.sources.some(s=>s.status==='current')));
      await invoke('agentTaskUndo',{taskId,callId:proposal.id});
      assert.equal(await cell(sheet),before);
      assert.equal(await text(doc),after);
      await invoke('agentTaskUndo',{taskId,callId:first});
      assert.equal(await text(doc),before);
      assert.deepEqual(errors,[]);
      console.log('PASS:',scenario||'resume','reopened both receipts, approved XLSX once, undid edits independently.');
      return;
    }
    const projectId=randomUUID().replaceAll('-','');
    const source=(await invoke('createDocument',{name:'湖畔放映会安排',format:'md',text:before})).id;
    const poster=(await invoke('createDocument',{name:'海报文案',format:'md',text:before})).id;
    const op=invoke('workspaceSave',{kind:'space',id:projectId,value:{
      id:projectId,kind:'project',name:'湖畔放映会',status:'active',members:[source],artifacts:[poster]}});
    await page.locator('#operation-apply').click();
    await op;
    await page.evaluate(async()=>{await refresh();navigate('agent');});
    const send=async goal=>{
      await page.locator('#agent-input').fill(goal);
      await page.locator('.agent-send').click();
    };
    const create=async (tool,args,goal)=>{
      assert(await page.evaluate(id=>AgentUi.openProject(id),projectId));
      actions=[read(source),[tool,args]];
      await send(goal);
      const call=await pending(tool);
      await approve(call);
      await idle();
      const result=await invoke('agentTaskRead',{taskId:call.taskId});
      assert.equal(result.status,'completed',result.error||JSON.stringify(result.calls));
      return result.messages.find(m=>m.id===call.id).result.id;
    };
    const doc=await create('create_document',{name:'活动通知',format:'docx',text:before},'根据安排写一份活动通知并保存为 DOCX。');
    const sheet=await create('create_spreadsheet',{name:'排期表',format:'xlsx',sheet:'排期',edits:[{cell:'A1',value:before}]},'根据安排创建表格，保存为 XLSX。');
    await invoke('saveDocument',{id:source,text:after,signature:(await invoke('documentSource',{id:source})).signature,
      recipe:{kind:'text',format:'md',text:after,columns:1,fontSize:17}});
    await page.evaluate(async()=>{
      await refresh();await AgentUi.newSession();
      Object.assign(AgentUi.state,{project:null,scope:'all',context:[],requestLimit:16,approvalPolicy:'each'});
      AgentUi.render();
    });
    const files=await page.evaluate(ids=>ids.map(id=>byId(id).path),[source,doc,sheet,poster]);
    const snapshot=()=>Promise.all(files.map(file=>fs.readFile(file)));
    const untouched=await snapshot();
    actions=[['search_projects',{query:'湖畔放映会'}],input=>{
      if(input.tools.some(t=>['replace_document_text','edit_spreadsheet','create_document'].includes(t.function.name)))errors.push('write tool exposed');
      return ['inspect_project',{project_id:projectId}];
    }];
    await send('湖畔放映会改到周日了，帮我看看哪些材料受影响。先别改文件。');
    await page.locator('[data-chat-pair]').waitFor();
    await idle();
    const {id:taskId,sessionId,messages}=await page.evaluate(()=>AgentUi.state.recovery);
    const inspectionId=messages.find(m=>m.tool==='inspect_project').id;
    assert.deepEqual(await snapshot(),untouched);
    await assert.rejects(invoke('agentTaskAdjust',{taskId,text:'修改文档和表格',projectRevision:{inspectionId,documentId:poster,spreadsheetId:sheet}}));
    await page.locator('[data-chat-pair]').click();
    const parallel=process.env.KOK_TEST_PAIR_CASE==='parallel';
    const wordEdit=['replace_document_text',{id:doc,old_text:before,new_text:after}];
    const readSheet=['read_spreadsheet',{id:sheet,sheet:'排期',range:'A1:A1'}];
    const correction='排期 A1 去掉具体时间，只写周日签到。';
    actions=parallel ? [read(source),read(doc),readSheet,input=>[wordEdit,sheetEdit(sheet,'周日 17:00 签到')(input)],input=>{
      if(!input.messages.some(m=>m.role==='user'&&JSON.stringify(m.content).includes(correction)))errors.push('Scoped correction missing');
      return readSheet;
    },sheetEdit(sheet)]
      : [read(source),read(doc),wordEdit,readSheet,sheetEdit(sheet)];
    await page.locator('#project-pair-form [type=submit]').click();
    const first=await pending('replace_document_text');
    assert.equal(first.taskId,taskId);
    await diff(first);
    await assert.rejects(invoke('agentTaskDecide',{taskId,callId:first.id,approve:true,batch:true}),/逐项确认/);
    assert.deepEqual(await snapshot(),untouched);
    if(parallel){
      const outdated=await pending('edit_spreadsheet');
      await diff(outdated,'周日 17:00 签到');
      await page.locator('[data-agent-revise="'+outdated.id+'"]').click();
      await page.locator('#pair-adjust-form textarea').fill(correction);
      await page.locator('#pair-adjust-form [type=submit]').click();
      await page.locator('[data-agent-card="'+outdated.id+'"] [data-agent-superseded]').waitFor();
      await assert.rejects(invoke('agentTaskSteer',{taskId,proposalId:outdated.id,text:'过期要求'}),/预览已更新/);
      await invoke('agentTaskDecide',{taskId,callId:outdated.id,approve:true});
      assert.equal((await pending('replace_document_text')).id,first.id);
      assert.equal((await invoke('agentTaskRead',{taskId})).queue.length,0);
      assert.deepEqual(await snapshot(),untouched);
    }
    await approve(first);
    const second=await pending('edit_spreadsheet');
    assert.equal(second.taskId,taskId);
    await diff(second);
    const saved=await snapshot();
    for(const i of [0,2,3])assert.deepEqual(saved[i],untouched[i]);
    assert.equal(await text(doc),after);
    assert.equal(await cell(sheet),before);
    assert.deepEqual(errors,[]);
    await fs.writeFile(journal,JSON.stringify({taskId,sessionId,doc,sheet,poster,first:first.id,second:second.id,
      stamp:(await invoke('documentSource',{id:doc})).signature}));
    await page.evaluate(()=>AgentUi.stop());
    await idle();
    console.log('PASS: inspection and two independent proposals share one task. Paused before XLSX.');
  } catch(error) {
    console.error(await page.evaluate(()=>{const a=globalThis.AgentUi?.state;return [a?.recovery?.status,a?.recovery?.error,
      a?.messages.slice(-9).map(m=>[m.role,m.tool,m.status,m.error,m.text?.slice(0,120)]),document.body.innerText.slice(-650)]}),errors);
    throw error;
  } finally {await browser.close();}
}
withModel(model,verify).catch(error=>{console.error(error);process.exitCode=1;});
