export const spreadsheetWrites = ['create_spreadsheet', 'edit_spreadsheet', 'recalculate_sheet'];

function agentResultState(status){return status==='completed'?'done':['partial','limited'].includes(status)?'partial':'stopped';}
function agentResultStatus(status,errorKind){return errorKind==='output_limit'?I18n.text('回答未完成'):status==='completed'?I18n.text('已完成'):status==='partial'||status==='limited'?I18n.text('部分完成'):status==='needs_input'||status==='review_required'?I18n.text('需要补充信息'):I18n.text('已停止');}
function agentResultCounts(sources,citations){return I18n.text('使用 '+sources+' 份资料 · '+citations+' 处来源引用');}
export function agentTaskResult(job,snap){
 const messages=snap.messages||[],calls=messages.filter(m=>m.role==='tool'),hex=id=>/^[a-f0-9]{32}$/.test(String(id||''));
 // #26 input sources vs generated outputs: ids this task created/copied are deliverables, not sources. The
 // artifact itself stays in artifactId / the open button; counts and source chips must not include it.
 const createdIds=new Set(calls.filter(m=>m.status==='done'&&['create_document','create_presentation','copy_presentation','export_video_project'].includes(m.tool)&&hex(m.result?.id)).map(m=>m.result.id));
 const sourceId=id=>hex(id)&&!createdIds.has(id);
 const sourceIds=[...new Set(calls.flatMap(m=>(m.sourceIds||[]).filter(sourceId)))];if(!sourceIds.length)for(const m of calls)for(const r of m.result?.references||[])if(sourceId(r?.fileId)&&!sourceIds.includes(r.fileId))sourceIds.push(r.fileId);
 const citations=[...new Set(messages.filter(m=>m.role==='agent'&&!m.meta&&!m.interrupted).flatMap(m=>(m.sourceIds||[]).filter(sourceId)))];
 const artifact=[...calls].reverse().find(m=>['create_document','create_presentation','copy_presentation','edit_presentation','replace_document_text','export_video_project',...spreadsheetWrites].includes(m.tool)&&m.status==='done'&&hex(m.result?.id));
 const reply=[...messages].reverse().find(m=>m.role==='agent'&&!m.meta&&!m.interrupted);
 return {id:uid(),role:'result',kind:'task',resultTaskId:snap.id,revisions:revisionReceipts(snap,calls),local:false,errorKind:String(snap.errorKind||''),status:String(snap.status||'stopped'),title:String(artifact?(artifact.result.name||artifact.args?.name||artifact.args?.title||''):'').slice(0,200),summary:String(snap.verification?.summary||reply?.text||'').slice(0,600),sourceCount:sourceIds.length,citationCount:citations.length,sourceIds:sourceIds.slice(0,24),artifactId:artifact?.result?.id||'',deliveryFormat:artifact?.tool==='export_video_project'?artifact.result.format:'',goal:job.goal||''};
}
export function agentResultCard(m,agentSourceButtons){
 if(m.revisions?.length)return revisionCard(m);
 const artifactId=/^[a-f0-9]{32}$/.test(String(m.artifactId||''))&&(!m.deliveryFormat||byId(m.artifactId))?m.artifactId:'';
 const counts=m.sourceCount||m.citationCount?agentResultCounts(m.sourceCount||0,m.citationCount||0):'';
 const ids=(m.sourceIds||[]).filter(id=>byId(id));
 const sources=ids.length?`<div class="agent-sources">${agentSourceButtons(ids)}</div>`:`<p class="agent-result-note">${I18n.text('本次任务未引用资料')}</p>`;
 return `<article class="agent-result ${artifactId?'agent-result-artifact':'agent-result-compact'}" data-agent-result="${esc(m.id)}"><header class="agent-result-head"><span class="agent-result-status" data-state="${esc(agentResultState(m.errorKind==='output_limit'?'partial':m.status))}">${svg(m.status==='completed'?'check':'info')}<span>${esc(agentResultStatus(m.status,m.errorKind))}</span></span>${m.title?`<h3 data-user-content>${esc(m.title)}</h3>`:''}</header>${counts?`<p class="agent-result-counts">${esc(counts)}</p>`:''}<div class="agent-result-actions">${artifactId?`${byId(artifactId)?.ownedDocument&&['MD','TXT','DOCX'].includes(byId(artifactId).ext)?`<button type="button" class="button secondary" data-pi-artifact="${esc(artifactId)}">${svg('panel')}${I18n.text('预览')}</button>`:''}<button type="button" class="text-button" data-agent-open-item="${esc(artifactId)}">${svg('external')}${I18n.text(m.deliveryFormat==='srt'?'打开 SRT':m.deliveryFormat==='mp4'?'播放 MP4':'打开文档')}</button>${m.deliveryFormat?`<button type="button" class="text-button" data-native="reveal" data-id="${esc(artifactId)}">${svg('folder')}${I18n.text('在文件夹中显示')}</button>`:''}`:''}${ids.length?`<details class="agent-result-sources"><summary class="text-button">${I18n.text('查看来源')}</summary>${sources}</details>`:''}<button type="button" class="text-button" data-agent-result-continue="${esc(m.id)}">${I18n.text(m.errorKind==='output_limit'?'分段继续':m.status==='needs_input'?'补充信息':'继续修改')}</button></div></article>`;
}
export function agentLocalCard(m){
 // Native local answers self-localize from the goal language, so title/summary/stats/followups stay raw data.
 const stats=(m.stats||[]).slice(0,8).map(stat=>`<div class="agent-local-stat"><span>${esc(String(stat.label||''))}</span><b data-user-content>${esc(String(stat.value??''))}</b></div>`).join('');
 const items=(m.items||[]).slice(0,12).map(item=>`<button type="button" class="agent-source" data-agent-open-item="${esc(item.id)}" title="${esc(item.name)}" data-user-content>${svg(item.kind)}<span>${esc(item.name)}</span></button>`).join('');
 const followups=(m.followups||[]).slice(0,4).map(text=>`<button type="button" class="button secondary agent-local-followup" data-agent-local-followup="${esc(text)}" data-agent-result-id="${esc(m.id)}" data-user-content>${esc(I18n.text(text))}</button>`).join('');
 const shown=(m.items||[]).length,total=Number(m.total)||0;
 return `<article class="agent-result agent-result-local" data-agent-local="${esc(m.id)}"><header class="agent-result-head"><span class="agent-result-status" data-state="done">${svg('check')}<span>${I18n.text('本地完成')}</span></span><small>${I18n.text('未调用模型')}</small></header><h3 data-user-content>${esc(m.title?I18n.text(m.title):I18n.text('任务结果'))}</h3>${m.summary?`<p class="agent-result-summary" data-user-content>${esc(m.summary)}</p>`:''}${stats?`<div class="agent-local-stats">${stats}</div>`:''}${items?`<div class="agent-sources agent-local-items" aria-label="${I18n.text('相关资料')}">${items}</div>`:''}${m.truncated&&shown?`<small class="agent-result-note">${esc(I18n.text('仅显示前 '+shown+' 项'))}${total?` · ${esc(I18n.text('共 '+total+' 项'))}`:''}</small>`:''}${followups?`<div class="agent-result-actions">${followups}</div>`:''}</article>`;
}

function revisionReceipts(snap, calls) {
  const {revisionArtifactId, revisionSpreadsheetId} = snap.options || {};
  if (!revisionSpreadsheetId) return;
  return [revisionArtifactId, revisionSpreadsheetId].map(id => {
    const write = calls.findLast(call => call.args?.id === id && call.errorKind !== 'superseded' &&
      ['replace_document_text','edit_spreadsheet'].includes(call.tool));
    return { id, status: write?.status || 'pending' };
  });
}

function revisionCard(message) {
  const t = (zh,en) => I18n.language === 'en' ? en : zh;
  const labels = {
    done: t('已保存','Saved'), skipped: t('已跳过','Skipped'),
    undone: t('已撤销','Undone'), failed: t('失败','Failed')
  };
  const rows = message.revisions.filter(row => /^[a-f0-9]{32}$/.test(row.id)).map(row => {
    const item = byId(row.id);
    const label = labels[row.status] || t('待处理','Pending');
    return `<li data-revision-receipt="${row.id}">
      <button class="text-button" type="button" data-agent-open-item="${row.id}" ${item ? '' : 'disabled'}>
        <span data-user-content>${esc(item?.name || I18n.text('资料已移除。'))}</span>${svg('external')}
      </button>
      <small>${esc(label)}</small>
    </li>`;
  }).join('');
  return `<article class="agent-result" data-agent-result="${esc(message.id)}">
    <header class="agent-result-head">
      <span class="agent-result-status" data-state="${agentResultState(message.status)}">
        ${esc(agentResultStatus(message.status,message.errorKind))}
      </span>
      <h3>${t('文档和表格修订','Document and spreadsheet revisions')}</h3>
    </header>
    <ul class="agent-project-changes">${rows}</ul>
    <small>${t('其他文件未修改','Other files were left unchanged')}</small>
  </article>`;
}
