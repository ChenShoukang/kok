'use strict';
let speechJob=null,speechViewId=null,speechSettings=null,speechMediaInstalling=false,speechTimeline=null;
const speechPresets={groq:{endpoint:'https://api.groq.com/openai/v1',model:'whisper-large-v3-turbo',responseFormat:'verbose_json'},custom:{endpoint:'',model:'',responseFormat:'verbose_json'}};

Kok.extend('speech','speech.js:originalBeginTranslationView','beginTranslationView',originalBeginTranslationView=>function(item){originalBeginTranslationView(item);ensureSpeechButton(item);});
function ensureSpeechButton(item){if(!$('#speech-button'))$('.viewer-actions').insertAdjacentHTML('afterbegin',`<button class="button secondary hidden" id="speech-button" data-generate-subtitles title="生成字幕">${svg('document')}生成字幕</button>`);$('#speech-button').classList.toggle('hidden',item.kind!=='video'||!isSmartMode());speechViewId=item.id;}

Kok.extend('speech','speech.js:originalCleanupSpeech','cleanupFeatures',originalCleanupSpeech=>function(){if(speechJob){const id=speechJob.id;speechJob=null;native('cancelSpeech',{jobId:id}).catch(()=>{});}speechViewId=null;originalCleanupSpeech();});
function speechLanguageOptions(value){return[['auto','自动识别'],['zh','中文'],['en','English'],['ja','日本語'],['ko','한국어'],['fr','Français'],['de','Deutsch'],['es','Español']].map(([id,label])=>`<option value="${id}" ${value===id?'selected':''}>${label}</option>`).join('');}
async function showSpeechSettings(timeline=null){
 if(!isSmartMode()||(timeline?creative.session!==timeline:state.viewer?.kind!=='video'))return;
 speechSettings=await native('speechConfig');const c=speechSettings;
 if(timeline&&creative.session!==timeline)return;
 speechTimeline=timeline?{editor:timeline,revision:timeline.timelineRevision,result:null}:null;
 showSmall(`<div class="speech-title"><span class="speech-symbol" aria-hidden="true">${svg('document')}</span><div><h2>生成字幕</h2><p>从视频音轨识别，保留时间戳</p></div></div><form id="speech-form"><div class="speech-mode" role="group" aria-label="识别方式"><button type="button" data-speech-mode="local" aria-pressed="${c.mode==='local'}">本地识别<small>离线 · Whisper</small></button><button type="button" data-speech-mode="api" aria-pressed="${c.mode==='api'}">语音 API<small>独立语音模型</small></button></div><section data-speech-section="local" ${c.mode==='local'?'':'hidden'}><div class="speech-component-row"><div><b>Whisper</b><small id="speech-local-state" ${c.localReady?'data-user-content':'data-ui-content'}>${esc(c.localReady?c.modelName:I18n.text('尚未配置'))}</small></div><button class="button secondary" type="button" data-speech-install>安装组件</button></div><label class="form-label">本地模型<select id="speech-model-size"><option value="base">Base · 约 141 MiB</option><option value="tiny">Tiny · 约 74 MiB</option></select></label><details class="speech-advanced"><summary>使用已有组件</summary><div><button type="button" class="text-button" data-speech-file="engine">选择 Whisper 程序</button><button type="button" class="text-button" data-speech-file="model">选择 Whisper 模型</button></div></details></section><section data-speech-section="api" ${c.mode==='api'?'':'hidden'}><label class="form-label">服务<select id="speech-provider"><option value="groq">Groq · Whisper</option><option value="custom">自定义兼容接口</option></select></label><label class="form-label">API 地址<input id="speech-endpoint" type="url" value="${esc(c.endpoint)}" autocomplete="off" spellcheck="false"></label><div class="speech-fields"><label class="form-label">模型<input id="speech-model" value="${esc(c.model)}" autocomplete="off" spellcheck="false"></label><label class="form-label">响应格式<select id="speech-response"><option value="verbose_json">JSON · 时间戳</option><option value="srt">SRT</option></select></label></div><label class="form-label">语音 API 密钥<input id="speech-key" type="password" autocomplete="new-password" placeholder="${c.hasKey?'已保存，留空保留':'填写语音服务的密钥'}"></label><p class="speech-disclosure">开始后仅上传提取的音轨。DeepSeek 聊天密钥不会用于语音服务。</p></section><label class="form-label">音轨语言<select id="speech-language">${speechLanguageOptions(c.language)}</select></label><div class="speech-engine-row" id="speech-media-state"></div><div class="speech-job-progress hidden"><i></i></div><p id="speech-status" class="speech-status" role="status" aria-live="polite"></p><div class="speech-footer"><button class="text-button" type="button" data-speech-save>保存设置</button><button class="button secondary hidden" type="button" data-speech-stop>停止</button><button class="button primary" type="submit">开始生成</button></div></form>`);
 $('#small-dialog').classList.add('speech-dialog');$('#speech-provider').value=c.endpoint.includes('api.groq.com')?'groq':'custom';$('#speech-response').value=c.responseFormat;
 if(timeline){
  timeline.player.pause();
  timeline.timelinePlayer.pause();
  $('.speech-title h2').textContent='识别时间线字幕';
  $('.speech-title p').textContent='识别裁切、排序后的音轨，生成可应用到工程的字幕。';
  $('.speech-disclosure').textContent='使用语音 API 时，将发送时间线音轨到你配置的语音服务。';
 }
 $('#speech-provider').onchange=()=>{const preset=speechPresets[$('#speech-provider').value];$('#speech-endpoint').value=preset.endpoint;$('#speech-model').value=preset.model;$('#speech-response').value=preset.responseFormat;$('#speech-key').value='';$('#speech-key').placeholder=I18n.text('更换服务时请填写对应密钥');};
 $('#speech-form').onsubmit=event=>{event.preventDefault();generateSpeech().catch(speechFailure);};
 const engine=await native('creativeMediaState');if(!$('#speech-form'))return;$('#speech-media-state').innerHTML=engine.sequenceAvailable?'<span>媒体组件已就绪</span>':'<span>需要 FFmpeg / FFprobe 提取音轨</span><div><button type="button" class="text-button" data-speech-media>选择本地组件</button></div>';I18n.localize($('#small-dialog'));
}
function speechMode(){return $('[data-speech-mode][aria-pressed=true]')?.dataset.speechMode||'local';}
async function saveSpeechSettings(){const local=speechMode()==='local',c=await native('saveSpeechConfig',{mode:speechMode(),endpoint:local?speechSettings.endpoint:$('#speech-endpoint').value,model:local?speechSettings.model:$('#speech-model').value,responseFormat:$('#speech-response').value,apiKey:local?'':$('#speech-key').value,language:$('#speech-language').value});$('#speech-key').value='';speechSettings=c;return c;}
function speechFailure(error){if($('#speech-status'))$('#speech-status').textContent=I18n.text(error.message);else fail(error);}
function setSpeechBusy(busy){const form=$('#speech-form');if(!form)return;for(const el of form.querySelectorAll('input,select,button,summary')){if(el.matches('[data-speech-stop]'))continue;if(el.tagName==='SUMMARY')el.style.pointerEvents=busy?'none':'';else el.disabled=busy;}form.querySelector('[data-speech-stop]').classList.toggle('hidden',!busy);$('.speech-job-progress').classList.toggle('hidden',!busy);$('.speech-job-progress i').style.width='0%';}
async function runSpeechTask(action,args){if(speechJob)throw Error('请先停止当前字幕任务。');const job={id:uid(),itemId:args.id||state.viewer?.id,action};speechJob=job;setSpeechBusy(true);try{return await native(action,{...args,jobId:job.id});}finally{if(speechJob===job){speechJob=null;setSpeechBusy(false);}}}
async function installSpeech(){await saveSpeechSettings();$('#speech-status').textContent='正在安装语音组件…';const result=await runSpeechTask('installSpeech',{size:$('#speech-model-size').value});if(result.cancelled){$('#speech-status').textContent='已停止';return;}speechSettings=result;$('#speech-local-state').textContent=result.modelName;$('#speech-status').textContent='本地识别已就绪';}
async function generateSpeech(){
 const context=speechTimeline,timeline=context?.editor,item=timeline?.item||state.viewer;
 if(!item||item.kind!=='video')return;
 if(timeline&&creative.session!==timeline)throw Error('时间线已修改，请重新识别。');
 if(context){context.result=null;context.revision=timeline.timelineRevision;}
 await saveSpeechSettings();
 const status=$('#speech-status');
 if(!status||speechTimeline!==context)return;
 status.textContent=I18n.text('正在准备音轨…');
 const payload=timeline?{id:item.id,clips:creativeMediaPayload(timeline).clips}:{id:item.id};
 const result=await runSpeechTask(timeline?'generateTimelineSubtitles':'generateSubtitles',payload);
 if(!status.isConnected||speechTimeline!==context)return;
 if(result.cancelled){status.textContent=I18n.text('已停止');return;}
 if(timeline){
  if(creative.session!==timeline||timeline.timelineRevision!==context.revision)throw Error('时间线已修改，请重新识别。');
  context.result=result;
  status.innerHTML=`<span>时间线字幕已生成</span><p data-user-content>${esc(result.cues[0].text)}</p><div class="speech-result-actions"><button type="button" class="button secondary" data-speech-apply-timeline>用作工程字幕</button></div>`;
  I18n.localize(status);
  return;
 }
 if(state.viewer?.id!==item.id)return;
 let index=subtitleTracks.findIndex(track=>track.generated);if(index<0){index=subtitleTracks.length;subtitleTracks.push(result);}else subtitleTracks[index]=result;renderSubtitleOptions();$('#subtitle-select').value=String(index);setSubtitle(index);
 status.innerHTML='<span>字幕已生成并载入</span><div class="speech-result-actions"><button type="button" class="text-button" data-speech-export>导出 SRT</button><button type="button" class="text-button" data-speech-translate>翻译字幕</button></div>';$('#video-hint').textContent=I18n.text('字幕已生成并载入');I18n.localize($('#small-dialog'));
}
Kok.onMessage(event=>{if(event.data.eventName!=='speechProgress'||event.data.data.jobId!==speechJob?.id)return;const p=event.data.data,stage={engine:'正在下载识别程序',model:'正在下载语音模型',timeline:'正在拼接时间线音轨',extract:'正在提取音轨',recognize:'正在识别语音'};if($('#speech-status'))$('#speech-status').textContent=I18n.text(stage[p.stage]||'正在准备音轨…')+' · '+(p.total?p.completed+' / '+p.total+' · ':'')+Math.floor(p.percent)+'%';if($('.speech-job-progress i'))$('.speech-job-progress i').style.width=p.percent+'%';});
$('#small-dialog').addEventListener('close',()=>{if($('#small-dialog').open&&$('#speech-form'))return;if(speechJob){native('cancelSpeech',{jobId:speechJob.id}).catch(()=>{});speechJob=null;}speechTimeline=null;$('#small-dialog').classList.remove('speech-dialog');});
document.addEventListener('click',async event=>{const el=event.target.closest('button');if(!el)return;try{
 if(el.hasAttribute('data-generate-subtitles'))await showSpeechSettings();
 if(el.dataset.speechMode){for(const button of document.querySelectorAll('[data-speech-mode]'))button.setAttribute('aria-pressed',String(button===el));for(const section of document.querySelectorAll('[data-speech-section]'))section.hidden=section.dataset.speechSection!==el.dataset.speechMode;}
 if(el.hasAttribute('data-speech-save')){await saveSpeechSettings();$('#speech-status').textContent='语音设置已保存';}
 if(el.hasAttribute('data-speech-install'))await installSpeech();
 if(el.dataset.speechFile){speechSettings=await native('chooseSpeechFile',{kind:el.dataset.speechFile});$('#speech-local-state').textContent=speechSettings.modelName||speechSettings.engineName||I18n.text('尚未配置');}
 if(el.hasAttribute('data-speech-media')){await native('chooseCreativeEncoder');const state=await native('creativeMediaState');if(state.sequenceAvailable){$('#speech-media-state').innerHTML='<span>媒体组件已就绪</span>';I18n.localize($('#speech-media-state'));}}
 if(el.hasAttribute('data-speech-stop')&&speechJob){el.disabled=true;try{await native('cancelSpeech',{jobId:speechJob.id});}finally{el.disabled=false;}}
 if(el.hasAttribute('data-speech-export')){const track=subtitleTracks.find(t=>t.generated);if(track&&state.viewer)await native('saveTranslationArtifact',{id:state.viewer.id,format:'srt',text:track.cues.map((c,n)=>`${n+1}\n${subtitleTimestamp(c.start)} --> ${subtitleTimestamp(c.end)}\n${c.text}\n`).join('\n')});}
 if(el.hasAttribute('data-speech-apply-timeline')){
  const timeline=speechTimeline?.editor;
  if(!timeline||creative.session!==timeline||timeline.timelineRevision!==speechTimeline.revision||!speechTimeline.result)throw Error('时间线已修改，请重新识别。');
  timeline.video.subtitles=speechTimeline.result;
  timeline.onTimelineChange();
  renderVideoSubtitles(timeline);
  await closeSmall();
  if(creative.session===timeline)$('#creative-status').textContent=I18n.text('时间线字幕已应用。');
 }
 if(el.hasAttribute('data-speech-translate')){await closeSmall();showTranslationPanel();const c=await getAiConfig();$('#translation-language').value=translationLanguages.includes(c.language)?c.language:'简体中文';}
 }catch(error){speechFailure(error);}});
