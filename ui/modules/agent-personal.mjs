import {memoryHeading} from './agent-marks.mjs';
import {discoverSkill} from './agent-discovery.mjs';
const tr=(zh,en)=>I18n.language==='en'?en:zh;
const title=()=>I18n.text('工作习惯与技能');
const command=name=>tr('用技能「'+name+'」','Use skill 「'+name+'」');
const personalRows=async()=>(await native('agentMemoryList')).map(row=>row.record).filter(r=>r.kind==='habit'||r.kind==='skill');

export function habitRequest(text){
 return /^(?:请)?(?:帮我)?(?:记住(?:(?:我的)?(?:工作习惯|习惯|偏好)(?:是)?)?|remember)(?:[：:，,]\s*|\s+|(?=我|以后|下次|每次))(.+)$/is.exec(text)?.[1]?.trim();
}

// The renderer ranks only metadata. The host checks the selected revision before loading its body.
export async function resolveSkill(text,agent,automatic){
 const match=/^(?:请)?(?:帮我)?(?:使用|用|调用|运行|执行|按|use\s+|run\s+)(?:\s*)(技能|skill\s+)?\s*(.+)$/is.exec(text);
 if(!match&&!automatic)return null;
 const personal=match||agent.useMemory?await native('agentMemoryList',{skillIndex:true}):[];
 const rest=match?.[2].trim()||'',quoted=/^「([^」]+)」/.exec(rest);
 const candidates=personal.filter(r=>{
  const name=r.title.toLowerCase();
  return quoted?quoted[1].toLowerCase()===name:rest.toLowerCase().startsWith(name)&&/^(?:$|[\s，,。！!]|来|处理)/.test(rest.slice(name.length));
 });
 if(candidates.length===1)return candidates[0];
 if(match?.[1]||candidates.length)throw Error(tr('请在工作习惯与技能里选择要调用的技能。','Choose a saved skill in Preferences and skills.'));
 if(!automatic)return null;
 const custom=AgentSkills.custom().map(skill=>({...skill,kind:'custom'}));
 const available=agent.allowedTools&&!agent.allowedTools.includes('load_skill')?[]:agent.nativeSkills
  .filter(s=>!s.disabled&&!custom.some(c=>c.name===s.name)).map(skill=>({...skill,kind:'native'}));
 return discoverSkill(text,[...(agent.useMemory?personal:[]),...custom,...available]);
}

const operations={
 web_search:['检索当前任务需要的来源','Search for relevant sources'],
 fetch_url:['查阅原网页并保留来源链接','Read original pages and keep their source links'],
 calculate:['根据已核实的数据计算，保留计算依据','Calculate from verified inputs and keep the calculation'],
 copy_presentation:['复制演示文稿并保留原版','Copy the presentation and retain the original'],
 render_presentation:['渲染当前幻灯片并检查排版','Render current slides and review their layout'],
 search_projects:['查找相关项目','Find relevant projects'],inspect_project:['核对项目资料和成果','Inspect project inputs and outputs'],
 search_library:['查找当前范围内的资料','Find material in scope'],read_items:['核对资料信息','Inspect source metadata'],
 read_document:['阅读当前文档','Read the current document'],read_spreadsheet:['读取表格并核对数据','Read and check spreadsheet data'],
 inspect_document:['检查文档结构与格式','Inspect document structure and formatting'],inspect_presentation:['检查幻灯片布局和内容','Inspect slide layout and content'],
 read_image:['核对图片中的可见信息','Check visible image details'],recalculate_sheet:['重新计算并核对公式结果','Recalculate and verify formula results'],
 create_spreadsheet:['按本次数据生成表格并回读','Create a spreadsheet and read back the saved data'],
 read_image_project:['核对海报的尺寸、图层和文字','Check poster sizes, layers and text'],
 edit_image_project:['只调整指定尺寸的海报，核对其余版本','Edit only the requested poster size and check the others'],
 read_video_project:['检查视频时间线与字幕时间码','Check the video timeline and caption timings'],
 edit_video_subtitle:['定位并修改指定字幕，保留其他片段','Edit the requested caption and preserve other clips'],
 transcribe_video_project:['识别当前视频的带时间码字幕','Transcribe timed captions from this video'],
 translate_video_subtitles:['按本次语言要求翻译字幕，保留时间码','Translate captions and preserve timecodes'],
 apply_video_subtitles:['核对字幕差异，确认后保存','Review caption differences and save after approval'],
 export_video_project:['核对导出格式，确认后导出并检查文件','Review the format, export after approval and check the file'],
 open_browser:['确认后打开本次指定的本地页面','Open the selected local page after approval'],
 browser_action:['重新定位控件，逐项确认页面操作','Locate current controls and confirm each action'],
 read_browser:['回读页面，核对实际变化','Read the page and verify the result'],
 review_claims:['根据原始资料复核关键结论','Check key claims against the source material'],review_sources:['检查来源覆盖与遗漏','Check source coverage and gaps'],
 replace_document_text:['按本次要求修改文档并保留其余内容','Edit the document as requested, preserving unrelated content'],
 create_document:['根据本次资料创建文档','Create a document from current inputs'],edit_spreadsheet:['更新表格并重新核算','Edit and recalculate the spreadsheet'],
 create_presentation:['根据本次资料创建演示文稿','Create a presentation from current inputs'],edit_presentation:['修改演示文稿并保留其他页面','Edit the presentation, preserving other slides'],
 read_presentation:['阅读演示文稿','Read the presentation'],add_tags:['按本次要求添加标签','Add the requested tags'],
 set_collection:['按本次要求整理分类','Organize into the requested collection'],write_note:['整理并写入笔记','Write the notes']
};
function completedTools(task){
 return [...new Set(task.calls.filter(c=>c.status==='done'&&!c.hostGenerated&&!['update_plan','finish_task','update_task_spec','propose_task_spec','load_skill','remember_memory','search_memory'].includes(c.tool)).map(c=>c.tool))];
}
export function canLearn(task){
 return task?.status==='completed'&&!task.running&&task.verification?.level==='evidence_checked'&&
  (!task.plan?.length||task.planCurrent!==false&&task.plan.every(step=>step.status==='done'))&&
  !!task.calls?.length&&task.calls.every(c=>c.status==='done'||c.status==='failed'&&c.resolved&&['read_items','read_document','read_presentation'].includes(c.tool))&&completedTools(task).length>0;
}

// Learn only from verified operations, never from attachment text, arguments or model output.
// A repair is eligible only when the journal linked the failure to a successful same-source read.
export function skillImprovement(task){
 if(!task?.options?.personalSkillId||!canLearn(task))return [];
 const original=task.options.instruction||'',steps=[];
 const tools=completedTools(task);
 const reads=new Map(task.messages.filter(m=>m.role==='tool').map(m=>[m.id,m.args]));
 if(task.calls.some((c,index)=>c.status==='failed'&&c.resolved&&c.tool==='read_document'&&
   task.calls.slice(index+1).some(r=>r.tool==='read_items'&&(!r.hostGenerated||r.repairFor===c.id)&&r.status==='done'&&reads.get(r.id)?.ids?.includes(reads.get(c.id)?.id))))
  steps.push(tr('原文读取失败时，核对偏移量，再用 read_items 读取同一份资料；修改前重新核对原文。','If exact reading fails, check the offset and use read_items on the same source. Verify the original before editing.'));
 for(const tool of tools){
  if(!operations[tool]||tool==='read_items'&&steps.length&&steps[0].includes('read_items'))continue;
  const step=tr(...operations[tool]);
  if(!operations[tool].some(text=>original.includes(text)))steps.push(step);
 }
 return [...new Set(steps)].filter(step=>!original.includes(step));
}

function draftSkill(task){
 // Never replay arguments, receipts, grants or source IDs.
 const names=[...new Set([...(task.options.allowed||[]),...task.messages.flatMap(m=>m.sourceIds||[])].map(id=>byId(id)?.name).filter(Boolean))].sort((a,b)=>b.length-a.length);
 const clean=value=>{
  let s=String(value||'');
  for(const name of names)s=s.replaceAll(name,'…');
  return s.replace(/https?:\/\/\S+|(?:[a-z]:\\|\/)[^\n，。]+|[\w.+-]+@[\w.-]+|[\da-f]{20,}|[「《“"][^」》”"]+[」》”"]|[^\s，。]+\.(?:docx?|md|txt|pptx?|xlsx?|csv|pdf|png|jpg|mp4)|[￥¥$]?\d[\d.,:%/-]*[元年月日]?|(?:星期|周)[一二三四五六日天]/gi,'…').replace(/…+/g,'…').trim().slice(0,80);
 };
 const steps=task.automaticPlan?[]:(task.plan||[]).map(p=>clean(p.title)).filter(Boolean);
 if(!steps.length&&!task.options.personalSkillId&&!task.automaticPlan){
  const summary=clean(task.options.goal).split(/[。\n!?！？]/)[0].replace(/(?:把|将).{1,48}(?:改成|改为|替换为).*/,'按本次要求替换对应内容');
  if(summary)steps.push(summary);
 }
 const used=completedTools(task);
 const tools=used.map(tool=>operations[tool]?tr(...operations[tool]):tool);
 const purpose=used.find(tool=>operations[tool]&&/^(?:edit_|create_|replace_|translate_|transcribe_|browser_action|recalculate_|export_)/.test(tool));
 const title=steps[0]||(purpose&&tr(...operations[purpose]))||tools.at(-1);
 const final=tr('回读本次结果，核对要求，列出未完成项。','Read back results, verify requirements and report gaps.');
 const body=[...new Set([...steps,...tools])].join('\n');
 return {kind:'skill',title:title.split(/[，,]/)[0].replace(/[「」\r\n]/g,' ').slice(0,40),text:body.slice(0,699-final.length)+'\n'+final};
}
async function verifiedTask(taskId){
 const task=await native('agentTaskRead',{taskId});
 if(!canLearn(task))throw Error(tr('请先完成任务并核对最新结果。','Complete the task and verify current results first.'));
 return task;
}
export async function learnTask(taskId){
 const task=await verifiedTask(taskId);
 const additions=skillImprovement(task);
 if(!additions.length){if(AgentUi.available())editPersonal(draftSkill(task),{taskId});return;}
 const original=(await personalRows()).find(r=>r.kind==='skill'&&r.id===task.options.personalSkillId);
 if(!original||original.revision!==task.options.personalSkillRevision||original.text!==task.options.instruction)
  throw Error(tr('原技能已变更或删除，请先查看最新版本。','The skill has changed or was deleted. Check the latest version.'));
 const text=[original.text,...additions].join('\n');
 if(AgentUi.available())editPersonal({...original,text:text.length<=700?text:original.text},{taskId,original,additions});
}

export function editPersonal(record,{taskId='',input='',original=null,additions=[]}={}){
 const habit=record.kind==='habit',session=AgentUi.state.sessionId;
 const heading=original?tr('审阅技能改进','Review skill update'):habit?tr('工作习惯','Work preference'):record.id?tr('编辑技能','Edit skill'):I18n.text('保存为技能');
 const tip=habit?tr('开启后，普通资料库的各个会话都会在新任务中向模型提供这些习惯。请勿填写敏感信息。','When enabled, new tasks across normal library sessions share these preferences with the model. Leave out sensitive data.'):
  tr('标题写明动作和对象，例如「核对签到」。开启长期记忆和自动选择技能后，可按标题匹配。步骤请去掉具体文件、人名和数值，每项修改仍需确认。','Use an action and topic in the title for matching with memory and auto selection on. Generalize names, files and values. Each change requires approval.');
 const enable=habit&&!AgentUi.state.useMemory;
 const save=original?tr('确认更新此技能','Confirm skill update'):enable?tr('保存并启用长期记忆','Save and enable memory'):I18n.text('保存');
 const change=original?`<section class="agent-skill-review"><details><summary>${tr('原有步骤','Original steps')}</summary><p data-user-content>${esc(original.text)}</p></details>
  <b>${tr('根据本次核对结果建议补充','Suggested from verified results')}</b>
  ${additions.map(line=>`<p data-user-content>+ ${esc(line)}</p>`).join('')}
  ${record.text===original.text?tr('合并后超过 700 字，请手动精简后再保存。','Over 700 characters. Merge and shorten before saving.'):''}</section>`:'';
 showSmall(memoryHeading(heading)+(change||'<p class="dialog-description">'+tip+'</p>')+'<form id="agent-personal-form" class="agent-platform-form">'+
  '<label class="form-label">'+I18n.text('标题')+'<input name="title" required maxlength="40" value="'+esc(record.title)+'"></label>'+
  '<label class="form-label">'+(habit?I18n.text('内容'):tr('复用步骤','Steps'))+'<textarea name="text" required rows="'+(habit?3:8)+'" maxlength="'+(habit?240:700)+'">'+esc(record.text)+'</textarea></label>'+
  '<div class="document-form-actions"><button type="button" class="text-button" data-close-small>'+I18n.text('取消')+'</button><button class="button primary" type="submit">'+save+'</button></div></form>');
 const form=$('#agent-personal-form');
 form.onsubmit=async event=>{
  event.preventDefault();
  const button=form.querySelector('[type=submit]');button.disabled=true;
  try{
   const name=form.elements.title.value.trim(),text=form.elements.text.value.trim();
   if(original&&text===original.text&&name===original.title)throw Error(tr('尚未修改技能。','No changes to save.'));
   if(taskId)await verifiedTask(taskId);
   if(!form.isConnected||!$('#small-dialog').open||!AgentUi.available()||session!==AgentUi.state.sessionId)return;
   await native('agentMemorySave',{record:{id:record.id||'',title:name,text,kind:record.kind,ids:[]},expected:record.revision||''});
   if(!AgentUi.available()||session!==AgentUi.state.sessionId)return;
   if(enable)AgentUi.state.useMemory=true;
   if(taskId)AgentUi.state.learnedTask=taskId;
   const composer=$('#agent-input');
   if(input&&composer?.value.trim()===input){composer.value='';AgentUi.state.draft='';}
   await closeSmall();AgentUi.render();await AgentUi.save();
   toast(original?tr('已更新技能','Skill updated'):habit?tr('已记住工作习惯','Preference saved'):tr('下次输入 ','Next time type ')+command(name));
  }catch(error){button.disabled=false;fail(error);}
 };
}

export async function openPersonal(){
 const rows=await personalRows();
 if(!AgentUi.available())return;
 const button=(key,label)=>'<button type="button" class="text-button" data-personal="'+key+'">'+label+'</button>';
 const hint=AgentUi.state.useMemory?tr('长期记忆已开启，工作习惯会发送给模型。','Memory is on. Preferences are shared with the model.'):tr('长期记忆已关闭，工作习惯暂不使用。','Memory is off. Preferences are paused.');
 const group=kind=>{
  const habit=kind==='habit',items=rows.filter(r=>r.kind===kind).reverse();
  const label=habit?tr('工作习惯','Preferences'):tr('可复用技能','Saved skills');
  const empty=habit?tr('试试说「记住：先说结论」。','Try “Remember: lead with conclusions”.'):
   tr('任务核对通过后，点「保存为技能」就能在这里复用。','Choose “Save as skill” on a verified task to reuse it here.');
  return `<section class="kok-memory-section"><h3>${label}<small>${items.length}${habit?' / 6':''}</small></h3>
   ${items.map(r=>`<article data-personal-id="${esc(r.id)}">
    <header><b data-user-content>${esc(r.title)}</b>${habit?'':button('use',tr('填入对话','Insert in chat'))}</header>
    ${habit?(r.text===r.title?'':`<p data-user-content>${esc(r.text)}</p>`):`<details><summary data-user-content>${esc(command(r.title))}</summary><p data-user-content>${esc(r.text)}</p></details>`}
    <footer>${button('edit',I18n.text('编辑'))}${button('delete',I18n.text('删除'))}</footer></article>`).join('')||
    `<p class="agent-memory-empty">${empty}</p>`}
  </section>`;
 };
 showSmall(memoryHeading(title())+`<p class="dialog-description">${hint}${tr(' 该开关跨会话生效。开启后会自动匹配已保存的技能，关闭后仍可点名调用。',' This setting applies across sessions. Enable it for automatic matching of saved skills. Named calls work even when off.')}</p>
  <div class="agent-memory-actions">${button('profile',tr('个人档案','Personal profile'))}${button('new',tr('添加工作习惯','Add preference'))}${button('toggle',AgentUi.state.useMemory?tr('关闭长期记忆','Disable memory'):tr('启用长期记忆','Enable memory'))}</div>
  <div class="agent-memory-list kok-memory-cards">${group('habit')}${group('skill')}</div>
  <button type="button" class="text-button" data-close-small>${I18n.text('关闭')}</button>`);
 for(const b of document.querySelectorAll('#small-dialog [data-personal]'))b.onclick=async()=>{
  const action=b.dataset.personal,r=rows.find(row=>row.id===b.closest('article')?.dataset.personalId);
  try{
   if(action==='profile'){const {openProfile}=await import('./agent-profile.mjs');return await openProfile();}
   if(action==='new')return editPersonal({kind:'habit',title:'',text:''});
   if(action==='toggle'){AgentUi.state.useMemory=!AgentUi.state.useMemory;await AgentUi.save();AgentUi.render();return await openPersonal();}
   if(action==='edit')return editPersonal(r);
   if(action==='use'){
    if(AgentUi.state.job)return toast(I18n.text('请先停止当前任务。'),true);
    await closeSmall();const input=$('#agent-input');if(!input)return;
    input.value=command(r.title)+' '+input.value;input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();return;
   }
   if(action==='delete'){b.textContent=tr('确认删除','Confirm deletion');b.dataset.personal='confirm';return;}
   if(action==='confirm'){b.disabled=true;await native('agentMemoryDelete',{id:r.id,revision:r.revision});await openPersonal();}
  }catch(error){b.disabled=false;fail(error);}
 };
}
