import {canLearn,skillImprovement} from './agent-personal.mjs';
import {progressMark,horizon} from './agent-marks.mjs';
const t=value=>I18n.text(value);
function renderWorkspace(task,tools){
 const tr=(zh,en)=>I18n.language==='en'?en:zh;
 const plan=task.plan||[],stale=plan.length>0&&task.planCurrent===false,verification=task.verification;
 const invalid=!!task.reviewInvalidation&&!verification;
 const calls=(task.calls||[]).filter(c=>!['finish_task','update_plan','update_task_spec'].includes(c.tool));
 const pending=calls.filter(c=>c.status==='pending'),done=stale?0:plan.filter(s=>s.status==='done').length;
 const messages=new Map((task.messages||[]).map(m=>[m.id,m]));
 const files=new Map();
 for(const c of calls){
  if(c.status!=='done'||!['create_document','replace_document_text','create_presentation','copy_presentation','edit_presentation','create_spreadsheet','edit_spreadsheet','recalculate_sheet','edit_image_project','edit_video_subtitle','export_video_project','apply_video_subtitles'].includes(c.tool))continue;
  const result=messages.get(c.id)?.result||{};
  files.set(result.id||result.imageProjectId||result.videoProjectId||c.id,c);
 }
 const label=c=>t(tools[c.tool]?.label||c.tool);
 const status=invalid?'核对已失效':verification?.status==='partial'?'部分完成':verification?.status==='needs_input'?'需要补充信息':verification?.level==='evidence_checked'?'工具依据已核对':verification?.level==='model_only'?'模型已自检，未使用资料证据':task.options?.kernelVersion<3?'旧任务未启用结果核对':'等待任务核对';
 const active=!stale&&plan.find(s=>s.status==='in_progress');
 const title=pending.length&&task.running?tr('等你确认','Awaiting approval'):task.running?active?.title||t(task.phase||'执行中'):invalid?t(status):t(({completed:'已完成',partial:'部分完成',failed:'执行失败',needs_input:'需要补充信息',limited:'已达到本次请求上限。',review_required:'核对已失效',cancelled:'任务已停止'})[task.status]||'任务已暂停');
 const badge=tr('已修复','Recovered');
 const jump=(c,text,cls='')=>`<button type="button" class="work-link ${cls}" data-work-jump="${esc(c.id)}">${text}</button>`;
 const receipts=ids=>(ids||[]).map(id=>calls.find(c=>c.id===id)).filter(Boolean).map(c=>jump(c,esc(label(c)),'work-proof')).join('');
 const count=new Set((verification?.checks||[]).flatMap(c=>c.evidence||[])).size;
 const planView=(stale?`<p role="status">${t('旧计划已失效，请重新规划。')}</p>`:'')+`<ol class="agent-plan">${plan.map((step,i)=>`<li data-plan-status="${stale?'stale':esc(step.status)}"><span class="agent-plan-index">${String(i+1).padStart(2,'0')}</span><span class="agent-plan-dot" aria-label="${esc(t(stale?'已失效':({pending:'待执行',in_progress:'执行中',done:'已完成',blocked:'受阻'})[step.status]||'待执行'))}"></span><span data-user-content>${esc(step.title)}</span><small>${stale?t('已失效'):step.kind==='reasoning'?t('模型判断'):step.evidence?.length||''}</small></li>`).join('')}</ol>`;
 const toolsView=calls.map((c,i)=>{
  const text=c.resolved?badge:t(({done:'已完成',running:'执行中',failed:'执行失败',skipped:'已跳过',undone:'已撤销',pending:'等待确认',queued:'待执行'})[c.status]||c.status);
  return jump(c,`<code>${String(i+1).padStart(2,'0')}</code><span>${esc(label(c))}</span><code>${esc(c.tool)}</code><small>${esc(text)}</small>`,'work-line '+(c.resolved?'resolved':c.status));
 }).join('');
 const checks=`<header><strong>${esc(t(status))}</strong><button type="button" class="text-button" data-agent-trace="${task.id}">${t('执行追踪')}</button></header>
 ${verification?`<p class="agent-verification-summary" data-user-content>${esc(verification.summary)}</p>`:''}
 ${(verification?.checks||[]).map(check=>`<div class="work-check"><span data-user-content>${esc(check.claim)}</span>${receipts(check.evidence)}</div>`).join('')}
 ${task.contextCheckpoint?`<button type="button" class="text-button" data-agent-context-checkpoint="${task.id}">${t('上下文检查点')} · ${t(task.contextCheckpoint.current?'当前有效':'已失效')}</button>`:''}
 <footer><small>${t('请求')} ${task.usage.requests} / ${task.options.requestLimit}</small><small>${t('修复')} ${calls.filter(c=>c.resolved).length} · ${t('重试')} ${(task.metrics||[]).filter(r=>r.attempt>1).length}</small><small>${t('资料上下文')} ≈ ${Number(task.contextUpperBound||0).toLocaleString()}</small></footer>`;
 const outputs=[...files].map(([id,c])=>{
  const item=byId(id),file=messages.get(c.id)?.result;
  const image=c.tool==='edit_image_project'&&file?.imageProjectId;
  const video=['edit_video_subtitle','apply_video_subtitles'].includes(c.tool)&&file?.videoProjectId;
  const preview=item?.ownedDocument&&['MD','TXT','DOCX','PPTX'].includes(item.ext);
  const body=`${svg(image?'photo':item?.ext==='PPTX'?'slide':'document')}<span data-user-content>${esc(item?.name||file?.name||label(c))}</span>`;
  const action=image||video?'data-work-project':preview?'data-pi-artifact':item?'data-agent-open-item':'';
  if(!action)return jump(c,body+'<small>'+tr('查看记录','Receipt')+' ↓</small>','work-file');
  return `<button type="button" class="work-link work-file" ${action}="${esc(image||video?c.id:id)}">${body}<small>${t(preview?'预览':image||video?'打开新版':'打开')} ↗</small></button>`;
 }).join('');
 const tab=(id,name,value,content,open=false)=>`<details name="kok-work" data-agent-disclosure="${id}" ${open?'open':''}><summary class="agent-activity-summary">${name}<b>${value}</b>${svg('chevron')}</summary><div class="agent-activity-body">${content}</div></details>`;
 const reviewed=task.id===globalThis.AgentUi?.state?.learnedTask;
 const additions=reviewed?[]:skillImprovement(task);
 const learnLabel=additions.length?tr('建议更新技能','Review skill improvements')+' · '+additions.length:t('保存为技能');
 const learn=!reviewed&&canLearn(task)?`<button type="button" class="text-button" ${additions.length?'data-skill-upgrade':''} data-save-task-skill="${esc(task.id)}">${svg('bookmark')}${esc(learnLabel)}</button>`:'';
 return `<section class="agent-mission kok-work" data-task="${esc(task.id)}" data-review="${invalid?'invalid':'current'}" aria-label="${t('任务计划与核对')}">
 <header class="work-head">${horizon}<div><small>kok / ${task.running?pending.length?'REVIEW':'WORKING':invalid?'RECHECK':task.status==='completed'?'DONE':task.status==='failed'?'FAILED':task.status==='partial'?'PARTIAL':task.status==='needs_input'?'INPUT':'PAUSED'}${task.planRevision?' · r'+Number(task.planRevision):''}</small>
 <strong data-user-content>${esc(title)}</strong></div>${plan.length&&!stale?progressMark(done,plan.length):''}
 ${task.running&&pending.length?jump(pending[0],tr('查看改动','Review')+' · '+pending.length+' ↓','work-review'):learn}</header>
 <div class="work-switch">${plan.length?tab('plan',tr('计划','Plan'),done+' / '+plan.length,planView,task.running&&!pending.length):''}
 ${calls.length?tab('tools',tr('工具','Tools'),calls.length,toolsView):''}
 ${tab('activity',tr('核对','Checks'),count||'·',checks)}${files.size?tab('outputs',tr('成果','Files'),files.size,outputs):''}</div></section>`;
}
export const AgentOperations={
 view(task,tools={}){
  return task?renderWorkspace(task,tools):'<div class="agent-mission" hidden></div>';
 },
 preserve(old,fresh){
  const active=old.contains(document.activeElement)?document.activeElement:null;
  const section=active?.closest('[data-agent-disclosure]')?.dataset.agentDisclosure;
  const wasOpen=old.querySelector('[data-agent-disclosure][open]');
  const keep=old.dataset.task===fresh.dataset.task&&(!fresh.querySelector('.work-review')||old.querySelector('.work-review'));
  if(keep&&(!fresh.querySelector('.agent-plan')||old.querySelector('.agent-plan')||wasOpen)){
   for(const panel of fresh.querySelectorAll('[data-agent-disclosure]'))panel.open=panel.dataset.agentDisclosure===wasOpen?.dataset.agentDisclosure;
  }
  const top=wasOpen?.querySelector('.agent-activity-body')?.scrollTop;
  old.replaceWith(fresh);
  const body=fresh.querySelector('[open] .agent-activity-body');
  if(body&&top)body.scrollTop=top;
  if(!active)return;
  const selector=['data-work-jump','data-agent-trace','data-save-task-skill','data-pi-artifact','data-work-project','data-agent-open-item'].find(attr=>active.hasAttribute(attr));
  const target=selector&&fresh.querySelector('['+selector+'="'+CSS.escape(active.getAttribute(selector))+'"]');
  (target||fresh.querySelector('[data-agent-disclosure="'+section+'"]>summary'))?.focus({preventScroll:true});
 },
 async result(taskId,eventId){
  const event=await native('agentTaskEvents',{taskId,eventId});
  showSmall(`<h2>${t('本地工具结果')}</h2><pre class="agent-full-result" data-user-content>${esc(event?.data?.result?.text||'')}</pre><button type="button" class="text-button" data-agent-trace="${taskId}">${t('返回执行追踪')}</button>`);I18n.localize($('#small-dialog'));
 },
 async trace(id){
  const data=await native('agentTaskTrace',{taskId:id}),requests=data.requests||[],events=data.events||[];
  showSmall(`<h2>${t('执行追踪')}</h2><p class="dialog-description">${t('诊断导出不包含提示词、正文、工具参数或密钥。')}</p><div class="agent-trace-summary"><span>${t('请求')} ${requests.length}</span><span>${t('事件')} ${events.length}</span><span data-user-content>${esc(data.status)}</span></div><div class="agent-trace-scroll"><table class="agent-trace-table"><thead><tr><th>${t('请求')}</th><th>${t('结果')}</th><th>${t('耗时')}</th><th>Tokens</th><th>${t('费用估算')}</th></tr></thead><tbody>${requests.map(r=>`<tr><td>${r.number} · ${esc(r.protocol||'')}<small>${t(({model:'模型请求',subagent:'子任务请求',compaction:'语义压缩'})[r.purpose]||'模型请求')}</small></td><td data-user-content>${esc(r.outcome)}${r.httpStatus?' · '+r.httpStatus:''}${r.attempt>1?' · '+t('重试')+' '+(r.attempt-1):''}</td><td>${r.durationMs} ms</td><td>${r.estimated?'≈ ':''}${r.inputTokens} / ${r.outputTokens}</td><td>${data.pricingConfigured?(r.estimated?'≈ ':'')+Number(r.cost||0).toFixed(5):'—'}</td></tr>`).join('')}</tbody></table><ol class="agent-trace-events">${events.slice(-120).map(e=>`<li><time>${esc(new Date(e.created).toLocaleTimeString())}</time><code>${esc(e.kind)}</code>${e.tool?`<small>${esc(e.tool)}</small>`:''}${e.retryDelayMs?`<small>${e.retryDelayMs} ms</small>`:''}${e.resultAvailable?`<button type="button" class="text-button" data-agent-event-result="${e.id}" data-task-id="${id}">${t('查看本地结果')}</button>`:''}</li>`).join('')}</ol></div><div class="document-form-actions"><button class="button secondary" id="agent-export-trace">${t('导出诊断 JSON')}</button><button class="text-button" data-close-small>${t('关闭')}</button></div>`);I18n.localize($('#small-dialog'));
  if(data.performance){
   const p=data.performance,summary=document.createElement('div');summary.className='agent-trace-summary';summary.dataset.agentPerformance='';
   summary.innerHTML=`<span>${t('模型耗时')} ${Number(p.modelMs||0)} ms</span><span>${t('工具耗时')} ${Number(p.toolMs||0)} ms</span><span>${t('等待确认')} ${Number(p.approvalWaitMs||0)} ms</span><span>${t('首个成果')} ${p.firstArtifactMs==null?'—':Number(p.firstArtifactMs)+' ms'}</span><span>${t('非缓存输入')} ${p.estimated?'≈ ':''}${Number(p.nonCachedInputTokens||0).toLocaleString()}</span><small>${t('各项耗时可能重叠，不能直接相加。')}</small>`;
   $('#small-dialog .agent-trace-summary')?.after(summary);
  }
  $('#agent-export-trace').onclick=async event=>{const button=event.currentTarget;button.disabled=true;try{const result=await native('exportAgentTrace',{taskId:id});toast(result.saved?'诊断已导出':'已取消导出');}catch(error){fail(error);}finally{if(button.isConnected)button.disabled=false;}};
 }
};
document.addEventListener('click',event=>{const button=event.target.closest('[data-agent-trace]'),result=event.target.closest('[data-agent-event-result]');if(button)AgentOperations.trace(button.dataset.agentTrace).catch(fail);else if(result)AgentOperations.result(result.dataset.taskId,result.dataset.agentEventResult).catch(fail);});
