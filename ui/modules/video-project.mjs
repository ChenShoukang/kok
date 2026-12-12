function closeVideoTimelinePreview(s) {
 const id=s.timelinePreviewId;
 if(!id)return;
 s.timelinePreviewId=null;
 s.timelinePlayer.pause();
 s.timelinePlayer.removeAttribute('src');
 s.timelinePlayer.load();
 s.timelinePlayer.hidden=true;
 s.player.hidden=false;
 s.sourceControls.forEach(control=>{control.hidden=false;});
 s.captionOverlay.hidden=false;
 s.exitTimelinePreview.hidden=true;
 native('releaseVideoPreview',{id}).catch(()=>{});
}

function showVideoCue(s) {
 const cue=s.video.subtitles?.cues[s.cueSelect.selectedIndex];
 s.cueText.value=cue?.text||'';
 s.cueTime.textContent=cue?`${cue.start.toFixed(3)} – ${cue.end.toFixed(3)} s`:'';
}

function renderVideoSubtitles(s) {
 const track=s.video.subtitles;
 s.subtitleName.textContent=track?.name||'';
 s.cueEditor.hidden=!track;
 s.removeSubtitles.hidden=!track;
 s.exportSubtitles.hidden=!track;
 s.cueSelect.replaceChildren(...(track?.cues||[]).map((cue,index)=>new Option(
  `${index+1} · ${cue.text.split('\n')[0].slice(0,72)}`,String(index))));
 showVideoCue(s);
}

function videoRenderStatus(label,render) {
 return I18n.text(label)+(render?' · '+I18n.text('重编码片段')+' '+render.encodedClips.length+' · '+I18n.text('复用片段')+' '+render.reusedClips.length:'');
}

export async function openSavedVideoProject(id,cue) {
 await refresh();
 await openCreativeEditor(id);
 const s=creative.session;
 if(s?.item.id===id&&s.cueSelect?.options[cue-1]){
  s.cueSelect.selectedIndex=cue-1;
  showVideoCue(s);
 }
}

async function openAgentVideoSubtitle(s,generate=false,delivery=null) {
 if(!AgentUi.available())throw Error(I18n.text('请在设置中配置 Agent。'));
 if(AgentUi.state.job||AgentUi.state.inputFlight)throw Error(I18n.text('请先结束当前 Agent 任务。'));
 const cue=s.cueSelect.selectedIndex+1;
 if(!generate&&cue<1)return;
 let prompt=generate?I18n.text('请识别剪辑后的音轨，生成时间线字幕并保存到当前视频工程。')
  :I18n.text('请修改视频工程的字幕条目')+' #'+cue+' · '+s.cueTime.textContent;
 if(delivery){
  const {language,format}=delivery;
  if(!language&&!format)throw Error(I18n.text('请选择目标语言或交付格式。'));
  const requests=[];
  if(language)requests.push(I18n.text('翻译工程字幕')+' ('+language+')');
  if(format)requests.push(I18n.text(format==='srt'?'导出外挂 SRT':'导出烧录字幕的 MP4'));
  prompt=requests.join(' · ');
 }
 await closeCreative();
 await AgentUi.newSession();
 AgentUi.open({ids:[s.item.id],prompt,replaceContext:true,videoProject:{id:s.item.id,name:s.item.name,generate,...delivery}});
}

async function previewVideoTimeline(s) {
 if(s.job) {
  if(s.previewPending)await native('cancelMediaEdit',{jobId:s.job});
  return;
 }
 closeVideoTimelinePreview(s);
 s.player.pause();
 s.previewing=false;
 const version=s.timelineRevision;
 const status=$('#creative-status');
 s.job=uid();
 s.previewPending=true;
 s.timelineButton.textContent=I18n.text('取消预览');
 $('[data-creative-export]').disabled=true;
 status.textContent=I18n.text('正在渲染时间线预览…');
 try {
  s.exportPromise=native('previewVideoEdit',{...creativeMediaPayload(s),jobId:s.job});
  const result=await s.exportPromise;
  if(result.cancelled) {
   status.textContent=I18n.text('预览已取消。');
  } else if(creative.session!==s||s.closing||version!==s.timelineRevision) {
   await native('releaseVideoPreview',{id:result.id});
   status.textContent=I18n.text('时间线已修改，请重新预览。');
  } else {
   s.timelinePreviewId=result.id;
   s.player.hidden=true;
   s.sourceControls.forEach(control=>{control.hidden=true;});
   s.captionOverlay.hidden=true;
   s.exitTimelinePreview.hidden=false;
   s.timelinePlayer.hidden=false;
   s.timelinePlayer.src=`https://media.kok.local/video-preview/${encodeURIComponent(result.id)}`;
   status.textContent=videoRenderStatus('时间线预览已就绪。',result.render);
  }
 } finally {
  s.job=null;
  s.previewPending=false;
  s.exportPromise=null;
  s.timelineButton.textContent=I18n.text('预览时间线');
  if(creative.session===s)$('[data-creative-export]').disabled=false;
 }
}

export function setupVideoProject(s,draft) {
 s.video={resolution:draft?.video?.resolution||(draft?'source':'1080p'),subtitles:draft?.video?.subtitles||null};
 s.closeTimelinePreview=()=>closeVideoTimelinePreview(s);
 s.renderSubtitles=()=>renderVideoSubtitles(s);
 s.videoRenderStatus=videoRenderStatus;
 s.timelineRevision=0;
 s.onTimelineChange=()=>{
  s.timelineRevision++;
  if(s.timelinePreviewId) {
   closeVideoTimelinePreview(s);
   $('#creative-status').textContent=I18n.text('时间线已修改，请重新预览。');
  }
 };

 const panel=$('.creative-media-controls');
 $('#creative-format').closest('.form-label').insertAdjacentHTML('beforebegin',`
  <label class="form-label">输出分辨率<select id="creative-video-resolution"><option value="1080p">1080p (1920 × 1080)</option><option value="source">跟随素材</option></select></label>
  <details class="creative-project-subtitles" ${s.video.subtitles?'open':''}>
   <summary>时间线字幕</summary>
   <div class="creative-subtitle-actions">
    <button type="button" class="text-button" data-video-srt-import>导入 SRT</button>
    ${isSmartMode()&&Kok.enabled('speech')&&Kok.enabled('ai')?'<button type="button" class="text-button" data-video-speech>识别字幕</button>':''}
    ${isSmartMode()&&Kok.enabled('speech')&&Kok.enabled('ai')&&Kok.enabled('agent')?'<button type="button" class="text-button" data-video-agent-generate>让 Agent 生成字幕</button>':''}
    <button type="button" class="text-button" data-video-srt-export hidden>导出 SRT</button>
    <button type="button" class="text-button" data-video-srt-remove hidden>移除字幕</button>
   </div>
   <small data-video-srt-name data-user-content></small>
   <div data-video-cues hidden>
    <label class="form-label">字幕条目<select data-video-cue data-user-content></select></label>
    <small data-video-cue-time data-user-content></small>
    <label class="form-label">字幕文字<textarea data-video-cue-text rows="3" maxlength="2000"></textarea></label>
    ${isSmartMode()&&Kok.enabled('agent')?`<button type="button" class="text-button" data-video-cue-agent>让 Agent 改字幕</button>
    <details data-video-delivery><summary>翻译与交付</summary>
     ${Kok.enabled('translation')?'<label class="form-label">翻译目标语言（选填）<input type="text" data-video-language maxlength="80"></label>':''}
     <label class="form-label">交付格式<select data-video-format><option value="srt">外挂 SRT</option><option value="mp4">烧录字幕的 MP4</option><option value="">仅保存工程字幕</option></select></label>
     <button type="button" class="text-button" data-video-agent-deliver>交给 Agent</button>
    </details>`:''}
   </div>
  </details>`);
 $('.creative-video-stage').insertAdjacentHTML('beforeend','<video id="creative-timeline-player" controls playsinline preload="metadata" aria-label="时间线预览" hidden></video>');
 $('#creative-clip-summary').insertAdjacentHTML('afterend',`<button type="button" class="text-button" data-video-timeline-preview>预览时间线</button>
  <button type="button" class="text-button" data-video-source-preview hidden>返回素材</button>`);
 Object.assign(s,{
  cueSelect:panel.querySelector('[data-video-cue]'),cueText:panel.querySelector('[data-video-cue-text]'),
  cueTime:panel.querySelector('[data-video-cue-time]'),cueEditor:panel.querySelector('[data-video-cues]'),
  subtitleName:panel.querySelector('[data-video-srt-name]'),removeSubtitles:panel.querySelector('[data-video-srt-remove]'),
  exportSubtitles:panel.querySelector('[data-video-srt-export]'),
  timelinePlayer:$('#creative-timeline-player'),timelineButton:$('[data-video-timeline-preview]'),
  exitTimelinePreview:$('[data-video-source-preview]'),captionOverlay:$('.creative-caption-preview'),
  sourceControls:[...document.querySelectorAll('.creative-wave-wrap,.creative-range-input,.creative-preview-actions')]
 });
 const importButton=panel.querySelector('[data-video-srt-import]');
 importButton.addEventListener('click',async()=>{
  importButton.disabled=true;
  try {
   const track=await native('chooseVideoSubtitles',{id:s.item.id});
   if(track.cancelled||creative.session!==s)return;
   s.video.subtitles=track;
   s.onTimelineChange();
   renderVideoSubtitles(s);
  } catch(error){fail(error);} finally {importButton.disabled=false;}
 });
 s.removeSubtitles.addEventListener('click',()=>{
  s.video.subtitles=null;
  s.onTimelineChange();
  renderVideoSubtitles(s);
 });
 panel.querySelector('[data-video-speech]')?.addEventListener('click',()=>showSpeechSettings(s).catch(fail));
 panel.querySelector('[data-video-cue-agent]')?.addEventListener('click',()=>openAgentVideoSubtitle(s).catch(fail));
 panel.querySelector('[data-video-agent-generate]')?.addEventListener('click',()=>openAgentVideoSubtitle(s,true).catch(fail));
 panel.querySelector('[data-video-agent-deliver]')?.addEventListener('click',()=>openAgentVideoSubtitle(s,false,{
  language:panel.querySelector('[data-video-language]')?.value.trim()||'',format:panel.querySelector('[data-video-format]').value
 }).catch(fail));
 s.exportSubtitles.addEventListener('click',async()=>{
  s.exportSubtitles.disabled=true;
  try{
   const result=await native('exportVideoSubtitles',creativeMediaPayload(s));
   if(result.saved)toast('时间线字幕已导出。');
  }catch(error){fail(error);}finally{s.exportSubtitles.disabled=false;}
 });
 s.cueSelect.addEventListener('change',()=>showVideoCue(s));
 s.cueText.addEventListener('input',()=>{
  const option=s.cueSelect.options[s.cueSelect.selectedIndex];
  const cue=s.video.subtitles.cues[Number(option.value)];
  cue.text=s.cueText.value;
  option.textContent=`${Number(option.value)+1} · ${cue.text.split('\n')[0].slice(0,72)}`;
  s.onTimelineChange();
 });
 const resolution=$('#creative-video-resolution');
 resolution.value=s.video.resolution;
 resolution.addEventListener('change',()=>{s.video.resolution=resolution.value;s.onTimelineChange();});
 s.timelineButton.addEventListener('click',()=>previewVideoTimeline(s).catch(error=>{
  if(creative.session===s)$('#creative-status').textContent=I18n.text(error.message);
  fail(error);
 }));
 s.exitTimelinePreview.addEventListener('click',()=>{
  closeVideoTimelinePreview(s);
  $('#creative-status').textContent='';
 });
 s.timelinePlayer.addEventListener('error',()=>{
  if(s.timelinePreviewId)$('#creative-status').textContent=I18n.text('此音频或视频无法在当前内核中预览。');
 });
 $('[data-creative-save]').textContent=I18n.text('保存工程');
 renderVideoSubtitles(s);
}
