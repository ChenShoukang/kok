'use strict';
Kok.extend('editing','media-timeline.js:beforeTimelineRecipe','creativeRecipe',beforeTimelineRecipe=>()=>{
 const recipe=beforeTimelineRecipe(),s=creative.session;
 if(s&&['video','music'].includes(s.kind)){
  recipe.clips=(s.clips||[]).map(clip=>({id:clip.id,edit:{...clip.edit}}));
  recipe.currentSourceId=s.currentSourceId||s.item.id;
  if(s.video)recipe.video=structuredClone(s.video);
 }
 return recipe;
});
function creativeMediaPayload(s){
 return {id:s.item.id,format:$('#creative-format').value,edit:{...s.edit},
  clips:s.clips?.length?s.clips:[{id:s.currentSourceId||s.item.id,edit:{...s.edit}}],...(s.video?{video:s.video}:{})};
}
function commitClipHistory(){const s=creative.session;if(!s?.clips)return;s.clipHistory.splice(s.clipHistoryAt+1);s.clipHistory.push(JSON.stringify(s.clips));if(s.clipHistory.length>40)s.clipHistory.shift();s.clipHistoryAt=s.clipHistory.length-1;}
function renderCreativeTimeline(){const s=creative.session,root=$('#creative-clip-list');if(!s||!root)return;root.innerHTML=s.clips.length?s.clips.map((clip,index)=>`<article class="creative-clip ${s.selectedClip===index?'selected':''}" draggable="true" data-clip-index="${index}"><button data-clip-select="${index}" ${byId(clip.id)?'':'disabled'}><b data-user-content>${index+1} · ${esc(byId(clip.id)?.name||I18n.text('素材已移除'))}</b><small data-user-content>${time(clip.edit.start)} — ${time(clip.edit.end)} · ${((clip.edit.end-clip.edit.start)/(clip.edit.rate||1)).toFixed(1)} s</small></button><button class="icon-button" data-clip-delete="${index}" title="移除片段" aria-label="移除片段">${svg('close')}</button></article>`).join(''):'<span class="creative-timeline-empty">选好入点与出点后，加入时间线。</span>';$('#creative-clip-summary').textContent=s.clips.length?String(s.clips.length)+' · '+s.clips.reduce((n,c)=>n+(c.edit.end-c.edit.start)/(c.edit.rate||1),0).toFixed(1)+' s':'';I18n.localize(root);s.onTimelineChange?.();}
async function switchCreativeSource(id,edit=null){const s=creative.session,item=byId(id);if(!s||!item||item.kind!==s.item.kind)return;s.player.pause();s.currentSourceId=id;s.duration=0;s.edit={start:0,end:0,rate:1,volume:1,fadeIn:0,fadeOut:0,rotation:0,mute:false,caption:"",...(edit||{})};s.player.src=media(item);s.player.load();$('#creative-wave').hidden=true;for(const input of document.querySelectorAll('[data-creative-param]')){if(input.type==='checkbox')input.checked=!!s.edit[input.dataset.creativeParam];else input.value=s.edit[input.dataset.creativeParam];}const label=$('#creative-source');if(label)label.value=id;syncCreativeRange();
 s.player.addEventListener('loadedmetadata',()=>{if(creative.session!==s||s.currentSourceId!==id)return;if(edit&&Number.isFinite(s.player.duration)){s.edit={...edit};syncCreativeRange();}}, {once:true});
 if($('.creative-audio-art h2'))$('.creative-audio-art h2').textContent=audioTitle(item);
}
Kok.extend('editing','media-timeline.js:beforeTimelineMedia','setupCreativeMedia',beforeTimelineMedia=>async draft=>{const s=creative.session;await beforeTimelineMedia(draft);if(creative.session!==s||!s?.player)return;s.currentSourceId=s.item.id;s.clips=(draft?.clips||[]).filter(c=>c?.edit&&Number.isFinite(c.edit.start)&&Number.isFinite(c.edit.end)&&(s.kind==='video'||byId(c.id)?.kind===s.item.kind)).slice(0,50);s.clipHistory=[JSON.stringify(s.clips)];s.clipHistoryAt=0;s.selectedClip=-1;
 $('.creative-media-preview').insertAdjacentHTML('afterbegin',`<details class="creative-source-picker"><summary>素材</summary><select id="creative-source" aria-label="选择剪辑素材">${state.items.filter(i=>i.kind===s.item.kind).map(item=>`<option value="${item.id}" ${item.id===s.item.id?'selected':''} data-user-content>${esc(item.name)}</option>`).join('')}</select></details>`);
 $('.creative-media-preview').insertAdjacentHTML('beforeend',`<section class="creative-timeline"><header><b>时间线</b><span id="creative-clip-summary" data-user-content></span><button class="text-button" data-clip-add>加入片段</button><button class="text-button" data-clip-split>分割</button>${creativeButton('skipBack','撤销','data-clip-undo')}${creativeButton('skipForward','重做','data-clip-redo')}</header><div id="creative-clip-list"></div></section>`);
 if(s.kind==='video'){const label=document.createElement('label');label.className='form-label creative-caption-input';label.innerHTML='<span>字幕（当前片段）</span><textarea data-creative-param="caption" maxlength="2000" rows="2" aria-label="片段字幕"></textarea>';$('.creative-media-controls h3').after(label);label.querySelector('textarea').value=s.edit.caption||'';const stage=document.createElement('div');stage.className='creative-video-stage';s.player.before(stage);stage.append(s.player);stage.insertAdjacentHTML('beforeend','<div class="creative-caption-preview" data-user-content></div>');$('.creative-caption-preview').textContent=s.edit.caption||'';}
 const panel=$('.creative-media-controls'),advanced=document.createElement('details');advanced.className='creative-advanced';advanced.innerHTML='<summary>更多调整</summary>';const fades=panel.querySelectorAll('.creative-time-inputs')[1];if(fades)advanced.append(fades);const rotation=$('[data-creative-param="rotation"]')?.closest('.form-label'),mute=$('[data-creative-param="mute"]')?.closest('.creative-check');if(rotation)advanced.append(rotation);if(mute)advanced.append(mute);panel.insertBefore(advanced,$('#creative-format').closest('.form-label'));renderCreativeTimeline();I18n.localize(panel);I18n.localize($('.creative-timeline'));
 s.player.addEventListener('error',async()=>{try{if(!(await native('creativeMediaState')).sequenceAvailable)return;const id=s.currentSourceId,info=await native('probeCreativeMedia',{id}),duration=Number(info.format?.duration);if(creative.session===s&&s.currentSourceId===id&&duration>0){s.duration=duration;if(!s.edit.end)s.edit.end=duration;syncCreativeRange();$('#creative-status').textContent=I18n.text('可剪辑导出，当前格式无法内置预览。');}}catch{}});
 if(s.kind==='video'){
  const {setupVideoProject}=await import('./modules/video-project.mjs');
  if(creative.session!==s)return;
  setupVideoProject(s,draft);
  if(draft?.currentSourceId&&draft.currentSourceId!==s.item.id)await switchCreativeSource(draft.currentSourceId,draft.edit);
 }
});
document.addEventListener('change',event=>{const s=creative.session;if(event.target.id==='creative-source'&&s){s.selectedClip=-1;switchCreativeSource(event.target.value).then(renderCreativeTimeline).catch(fail);}});
document.addEventListener('click',async event=>{const button=event.target.closest('button'),s=creative.session;if(!button||!s?.clips)return;try{
 if(button.hasAttribute('data-clip-add')){if(s.clips.length>=50){toast('每个项目支持 1 至 50 个片段。');return;}if(s.edit.end<=s.edit.start){toast('结束时间必须晚于开始时间。',true);return;}s.clips.push({id:s.currentSourceId||s.item.id,edit:{...s.edit}});s.selectedClip=s.clips.length-1;commitClipHistory();renderCreativeTimeline();}
 if(button.hasAttribute('data-clip-select')){s.selectedClip=Number(button.dataset.clipSelect);const clip=s.clips[s.selectedClip];await switchCreativeSource(clip.id,clip.edit);renderCreativeTimeline();}
 if(button.hasAttribute('data-clip-delete')){s.clips.splice(Number(button.dataset.clipDelete),1);s.selectedClip=-1;commitClipHistory();renderCreativeTimeline();}
 if(button.hasAttribute('data-clip-split')){if(s.clips.length>=50){toast('每个项目支持 1 至 50 个片段。');return;}const at=s.player.currentTime;if(at<=s.edit.start+.05||at>=s.edit.end-.05){toast('请将播放位置放在选段中间。');return;}const parts=[{id:s.currentSourceId,edit:{...s.edit,end:at}},{id:s.currentSourceId,edit:{...s.edit,start:at}}];if(s.selectedClip>=0)s.clips.splice(s.selectedClip,1,...parts);else s.clips.push(...parts);s.selectedClip=-1;commitClipHistory();renderCreativeTimeline();}
 if(button.hasAttribute('data-clip-undo')||button.hasAttribute('data-clip-redo')){s.clipHistoryAt=Math.max(0,Math.min(s.clipHistory.length-1,s.clipHistoryAt+(button.hasAttribute('data-clip-undo')?-1:1)));s.clips=JSON.parse(s.clipHistory[s.clipHistoryAt]);s.selectedClip=-1;renderCreativeTimeline();}
 }catch(error){fail(error);}});
function updateSelectedClip(){const s=creative.session;if(!s?.clips)return;if(s.clips[s.selectedClip]?.id===s.currentSourceId){s.clips[s.selectedClip].edit={...s.edit};renderCreativeTimeline();}else if(!s.clips.length)s.onTimelineChange?.();}
document.addEventListener('input',event=>{if(event.target.matches('[data-creative-param],#creative-in-range,#creative-out-range'))updateSelectedClip();});
document.addEventListener('click',event=>{if(event.target.closest('[data-creative-mark]'))updateSelectedClip();});
document.addEventListener('dragstart',event=>{const clip=event.target.closest('[data-clip-index]');if(!clip)return;event.dataTransfer.setData('application/x-kok-clip',clip.dataset.clipIndex);event.dataTransfer.effectAllowed='move';});
document.addEventListener('dragover',event=>{if(event.target.closest('[data-clip-index]')&&event.dataTransfer.types.includes('application/x-kok-clip'))event.preventDefault();});
document.addEventListener('drop',event=>{const clip=event.target.closest('[data-clip-index]'),s=creative.session;if(!clip||!s?.clips||!event.dataTransfer.types.includes('application/x-kok-clip'))return;event.preventDefault();event.stopPropagation();const from=Number(event.dataTransfer.getData('application/x-kok-clip')),to=Number(clip.dataset.clipIndex);if(Number.isInteger(from)&&from>=0&&from<s.clips.length){const [row]=s.clips.splice(from,1);s.clips.splice(to,0,row);s.selectedClip=-1;commitClipHistory();renderCreativeTimeline();}});

document.addEventListener('input',event=>{if(event.target.dataset.creativeParam==='caption'&&$('.creative-caption-preview'))$('.creative-caption-preview').textContent=event.target.value;});
