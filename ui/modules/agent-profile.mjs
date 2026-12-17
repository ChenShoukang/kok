import {memoryHeading} from './agent-marks.mjs';
import {openPersonal} from './agent-personal.mjs';
import {personalDeliveryPreference} from './project-preferences.mjs';

const tr=(zh,en)=>I18n.language==='en'?en:zh;
export const PROFILE_STYLE_TITLE='协作风格';
export const PROFILE_USER_TITLE='个人画像';

const PRESETS=[
 {
  id:'pragmatic',
  name:['简明执行','Direct & Practical'],
  summary:['结论先行、少寒暄，改稿保留原排版','Lead with answers, minimal fluff, preserve layout'],
  style:[
   '结论先行，用简洁要点列出改动与依据，少寒暄。遇到未给出的数字或事实标注「待确认」，不自行编造；修改已有文件时只改目标位置，保留原排版与人工备注。',
   'Lead with conclusions and concise bullets showing edits and sources. Mark missing figures or facts as TBD instead of guessing; edit only requested passages while preserving layout and manual notes.'
  ],
  user:[
   '日常处理文档、表格与资料整理，重视准确、可核对与少返工，优先提供可直接复核和落地的版本。',
   'Works daily with documents, spreadsheets and notes; values accuracy, verifiable citations and ready-to-review deliverables.'
  ],
  delivery:[
   '默认优先 DOCX 或 Markdown，结构清晰、重点前置；涉及数据变动时同步说明来源与变化点。',
   'Prefer DOCX or Markdown with clear structure and key takeaways first; list source references and changed figures.'
  ]
 },
 {
  id:'rigorous',
  name:['严谨审校','Rigorous Review'],
  summary:['逐条标出处，区分事实、推论与待核实','Cite every claim; separate facts, inferences and gaps'],
  style:[
   '严格区分原文事实、推论与待核实项，关键结论附来源位置（段落、页码或单元格）。数字、日期与口径必须交叉核对，宁可标注缺口也不猜测补全。',
   'Strictly separate source facts, inferences and unverified gaps with exact citations (paragraph, page or cell). Cross-check numbers and dates; never fabricate missing details.'
  ],
  user:[
   '常处理研读报告、评审材料、合规或学术资料，对引用准确度、证据链与逻辑严密性要求高。',
   'Handles research, compliance and review materials where exact citations, evidence chains and precision matter.'
  ],
  delivery:[
   '保留完整来源标注与待确认清单，修改前先列明影响范围和风险点，不省略边界条件与限制说明。',
   'Keep full citations and an open-questions list; outline scope, risks and limits before applying revisions.'
  ]
 },
 {
  id:'executive',
  name:['汇报演示','Executive & Slides'],
  summary:['一页一结论，先对齐结构再成稿','One takeaway per section; align structure first'],
  style:[
   '面向汇报对象组织表达，每段或每页聚焦一个核心结论；先对齐大纲与重点取舍，再生成或修订成品，避免堆砌原始细节。',
   'Write for decision-makers with one core takeaway per section or slide; align structure and priorities before drafting instead of dumping raw details.'
  ],
  user:[
   '常做客户周报、项目复盘、方案文档与 PPT 演示，关注版面层次、可读性与对外表达得体。',
   'Prepares client updates, project reviews, proposals and slide decks; cares about hierarchy, clarity and polish.'
  ],
  delivery:[
   '文档控制篇幅并突出结论、进展、风险与下一步；PPT 保持每页信息克制、标题即观点。',
   'Keep documents concise with conclusions, progress, risks and next steps; give each slide a single clear headline.'
  ]
 },
 {
  id:'engineering',
  name:['技术开发','Engineering & Code'],
  summary:['直击根因、最小改动、附验证命令与结果','Root-cause focus, minimal diffs, real verification'],
  style:[
   '直接定位根因与最小改动，先检查现有代码与测试再提出修改；回答中写明改动文件、验证命令、实际退出码和边界影响，不做无依据的猜测。',
   'Go straight to root causes and minimal diffs after inspecting existing code and tests; report changed files, verification commands, exit codes and edge cases.'
  ],
  user:[
   '主要在本地工作区做代码排错、重构与自动化验证，偏好确定性结果、清晰 diff 与低侵入改动。',
   'Works in local code workspaces on debugging, refactoring and automated tests; prefers deterministic checks and low-risk diffs.'
  ],
  delivery:[
   '技术说明附具体路径、复现步骤与验证结果；改动保持最小作用域，不顺手修改无关代码。',
   'Include exact paths, reproduction steps and test outputs; keep changes tightly scoped without touching unrelated code.'
  ]
 }
];

const QUICK_RULES=[
 {id:'lead',label:['结论先行','Lead with answers'],rule:['结论先行，先说核心结果再列依据。','Lead with the core conclusion before supporting details.']},
 {id:'tbd',label:['未知标待确认','Mark gaps TBD'],rule:['未给出的数字或事实标注「待确认」，不自行补全。','Mark missing numbers or facts as TBD instead of guessing.']},
 {id:'layout',label:['保留原排版','Keep layout'],rule:['修改已有文件时保留原排版与人工备注。','Preserve existing layout and manual notes when editing files.']},
 {id:'terms',label:['保留专业术语原文','Keep key terms'],rule:['关键专业术语首次出现时保留英文原文。','Keep original English terminology on first mention.']}
];

let profileBadge={loaded:false,configured:false,active:false};

function pick(pair){return I18n.language==='en'?pair[1]:pair[0];}

async function loadProfileRecords(){
 const rows=(await native('agentMemoryList')).map(row=>row.record).filter(r=>r.kind==='habit');
 const style=rows.find(r=>r.title===PROFILE_STYLE_TITLE)||null;
 const user=rows.find(r=>r.title===PROFILE_USER_TITLE)||null;
 const otherHabits=rows.filter(r=>r!==style&&r!==user);
 const delivery=personalDeliveryPreference();
 return {style,user,otherHabits,delivery};
}

export function profileStatus(){return profileBadge;}

export async function refreshProfileStatus(){
 if(!AgentUi?.available?.()||state.isPrivate){profileBadge={loaded:true,configured:false,active:false};return profileBadge;}
 try{
  const {style,user,delivery}=await loadProfileRecords();
  const configured=Boolean(style||user||delivery);
  const active=Boolean((style||user)&&AgentUi.state.useMemory||delivery);
  const changed=profileBadge.configured!==configured||profileBadge.active!==active;
  profileBadge={loaded:true,configured,active};
  if(changed&&state.route==='agent')AgentUi.render({scroll:false});
 }catch{}
 return profileBadge;
}

function buildPreview(styleText,userText,deliveryText,useMemory){
 const parts=[];
 if(styleText)parts.push('['+tr('协作风格','Style')+']\n'+styleText);
 if(userText)parts.push('['+tr('个人画像','Profile')+']\n'+userText);
 if(deliveryText)parts.push('['+tr('默认交付约定','Delivery defaults')+']\n'+deliveryText);
 if(!parts.length)return tr('尚未填写个人档案内容。选择一个预设或填写下方内容即可生效。','No profile text yet. Pick a preset or fill in any section below.');
 const statusNote=(styleText||userText)&&!useMemory
  ?tr('（注意：当前未勾选「开启长期记忆」，协作风格与个人画像暂不发送给模型；默认交付约定仍会用于新项目。）','(Note: Memory is off, so Style & Profile will stay paused until enabled; Delivery defaults still apply to new projects.)')+'\n\n'
  :'';
 return statusNote+parts.join('\n\n');
}

function syncRuleChips(form){
 const text=form.elements.style.value;
 for(const chip of form.querySelectorAll('[data-profile-rule]')){
  const rule=QUICK_RULES.find(r=>r.id===chip.dataset.profileRule);
  const on=Boolean(rule&&(text.includes(rule.rule[0])||text.includes(rule.rule[1])));
  chip.setAttribute('aria-pressed',String(on));
 }
}

function detectPreset(styleText,userText){
 for(const preset of PRESETS){
  if((styleText===preset.style[0]||styleText===preset.style[1])&&(userText===preset.user[0]||userText===preset.user[1]))return preset.id;
 }
 return '';
}

export async function openProfile(){
 if(!AgentUi?.available?.()||state.isPrivate)return;
 const session=AgentUi.state.sessionId;
 const data=await loadProfileRecords();
 if(!AgentUi.available()||session!==AgentUi.state.sessionId)return;
 const hasSaved=Boolean(data.style||data.user||data.delivery);
 const activePreset=detectPreset(data.style?.text||'',data.user?.text||'');
 const enableChecked=AgentUi.state.useMemory||!hasSaved;
 const heading=memoryHeading(tr('个人档案','Personal profile'));
 showSmall(
  heading+
  `<p class="dialog-description">${tr('像设定专属工作搭档一样配置风格与背景。记录加密保存在本机，可随时切换预设、自由编辑或清空；请勿填写密码与敏感密钥。','Configure your assistant’s style and your work context like a personal working brief. Stored encrypted locally and editable or clearable anytime; never include passwords or keys.')}</p>`+
  `<form id="agent-profile-form" class="agent-platform-form agent-profile-form">`+
   `<section class="agent-profile-presets" aria-label="${esc(tr('场景预设','Presets'))}">`+
    `<div class="agent-profile-section-head"><b>${tr('场景预设','Presets')}</b><small>${tr('一键填充草稿，点保存后生效','Fill editable draft; applies on save')}</small></div>`+
    `<div class="agent-profile-preset-grid">${PRESETS.map(p=>`<button type="button" class="agent-profile-preset" data-profile-preset="${p.id}" aria-pressed="${p.id===activePreset}"><strong>${esc(pick(p.name))}</strong><span>${esc(pick(p.summary))}</span></button>`).join('')}</div>`+
   `</section>`+
   `<label class="form-label"><span class="agent-profile-label-row"><span>${tr('协作风格（回复方式与边界）','Collaboration style (tone & boundaries)')}</span><small data-profile-count="style"></small></span>`+
    `<textarea name="style" rows="3" maxlength="240" placeholder="${esc(tr('例如：结论先行、附来源依据、未知数字标待确认、修改保留原排版…','e.g., Lead with conclusions, cite sources, mark unknown figures TBD, preserve layout…'))}">${esc(data.style?.text||'')}</textarea>`+
    `<div class="agent-profile-chips" role="group" aria-label="${esc(tr('常用风格规则','Quick style rules'))}">${QUICK_RULES.map(r=>`<button type="button" class="agent-profile-chip" data-profile-rule="${r.id}" aria-pressed="false">+ ${esc(pick(r.label))}</button>`).join('')}</div>`+
   `</label>`+
   `<label class="form-label"><span class="agent-profile-label-row"><span>${tr('个人画像（角色、常见任务与受众）','User profile (role, typical work & audience)')}</span><small data-profile-count="user"></small></span>`+
    `<textarea name="user" rows="3" maxlength="240" placeholder="${esc(tr('例如：产品/研发/研究者，常做周报与表格核对，面向管理层或客户…','e.g., Role, typical tasks, target audience and terminology preferences…'))}">${esc(data.user?.text||'')}</textarea>`+
   `</label>`+
   `<label class="form-label"><span class="agent-profile-label-row"><span>${tr('默认交付约定（文档、PPT 与项目默认规则）','Default delivery conventions (docs, slides & projects)')}</span><small data-profile-count="delivery"></small></span>`+
    `<textarea name="delivery" rows="3" maxlength="1000" placeholder="${esc(tr('例如：优先 DOCX/Markdown、标题即观点、保留待确认清单…（项目内单独约定优先）','e.g., Prefer DOCX/Markdown, crisp headlines, keep open questions… (project rules override)'))}">${esc(data.delivery)}</textarea>`+
   `</label>`+
   `<label class="agent-platform-option"><input type="checkbox" name="useMemory" ${enableChecked?'checked':''}><span><b>${tr('在新任务中启用个人档案（开启长期记忆）','Apply profile in new tasks (enable memory)')}</b><small>${tr('协作风格与个人画像通过加密工作习惯跨会话生效；随时可在顶部或此处关闭。','Style and profile take effect across sessions via encrypted work preferences and can be paused anytime.')}</small></span></label>`+
   `<details class="agent-profile-preview"><summary>${tr('查看生效提示预览','Preview effective prompt')}</summary><pre data-profile-preview data-user-content></pre></details>`+
   `<p class="agent-profile-error" data-profile-error role="alert"></p>`+
   `<div class="document-form-actions agent-profile-actions">`+
    `<button type="button" class="text-button" data-profile-personal>${tr('工作习惯与技能','Preferences & skills')}</button>`+
    (hasSaved?`<button type="button" class="text-button" data-profile-clear>${tr('清空档案','Clear profile')}</button>`:'')+
    `<span class="agent-profile-spacer"></span>`+
    `<button type="button" class="text-button" data-close-small>${I18n.text('取消')}</button>`+
    `<button type="submit" class="button primary">${tr('保存档案','Save profile')}</button>`+
   `</div>`+
  `</form>`
 );
 const form=$('#agent-profile-form');
 const preview=form.querySelector('[data-profile-preview]');
 const errorBox=form.querySelector('[data-profile-error]');
 const updateMeta=()=>{
  const s=form.elements.style.value.trim(),u=form.elements.user.value.trim(),d=form.elements.delivery.value.trim();
  form.querySelector('[data-profile-count="style"]').textContent=form.elements.style.value.length+' / 240';
  form.querySelector('[data-profile-count="user"]').textContent=form.elements.user.value.length+' / 240';
  form.querySelector('[data-profile-count="delivery"]').textContent=form.elements.delivery.value.length+' / 1000';
  preview.textContent=buildPreview(s,u,d,form.elements.useMemory.checked);
  const matched=detectPreset(s,u);
  for(const btn of form.querySelectorAll('[data-profile-preset]'))btn.setAttribute('aria-pressed',String(btn.dataset.profilePreset===matched));
  syncRuleChips(form);
 };
 updateMeta();
 for(const field of [form.elements.style,form.elements.user,form.elements.delivery,form.elements.useMemory]){
  field.addEventListener('input',updateMeta);
  field.addEventListener('change',updateMeta);
 }
 for(const btn of form.querySelectorAll('[data-profile-preset]')){
  btn.onclick=()=>{
   const preset=PRESETS.find(p=>p.id===btn.dataset.profilePreset);
   if(!preset)return;
   form.elements.style.value=pick(preset.style);
   form.elements.user.value=pick(preset.user);
   form.elements.delivery.value=pick(preset.delivery);
   form.elements.useMemory.checked=true;
   errorBox.textContent='';
   updateMeta();
  };
 }
 for(const chip of form.querySelectorAll('[data-profile-rule]')){
  chip.onclick=()=>{
   const rule=QUICK_RULES.find(r=>r.id===chip.dataset.profileRule);
   if(!rule)return;
   const text=pick(rule.rule);
   let current=form.elements.style.value.trim();
   const existing=rule.rule.find(variant=>current.includes(variant));
   if(existing){
    current=current.replace(existing,'').replace(/\s{2,}/g,' ').trim();
   }else{
    const joined=current?(current+(current.endsWith('。')||current.endsWith('.')?' ':' ')+text):text;
    if(joined.length>240){
     errorBox.textContent=tr('协作风格最多 240 字，请精简后再添加规则。','Style is limited to 240 characters. Shorten it before adding another rule.');
     return;
    }
    current=joined;
   }
   errorBox.textContent='';
   form.elements.style.value=current;
   updateMeta();
  };
 }
 form.querySelector('[data-profile-personal]').onclick=()=>openPersonal().catch(fail);
 const clearBtn=form.querySelector('[data-profile-clear]');
 if(clearBtn){
  clearBtn.onclick=async()=>{
   if(clearBtn.dataset.armed!=='1'){
    clearBtn.dataset.armed='1';
    clearBtn.textContent=tr('确认清空档案','Confirm clear');
    return;
   }
   clearBtn.disabled=true;
   try{
    if(data.style)await native('agentMemoryDelete',{id:data.style.id,revision:data.style.revision});
    if(data.user)await native('agentMemoryDelete',{id:data.user.id,revision:data.user.revision});
    if(data.delivery)await setting({projectDeliveryPreference:''});
    await refreshProfileStatus();
    await closeSmall();
    AgentUi.render({scroll:false});
    toast(tr('已清空个人档案','Personal profile cleared'));
   }catch(error){
    clearBtn.disabled=false;
    errorBox.textContent=error.message;
   }
  };
 }
 form.onsubmit=async event=>{
  event.preventDefault();
  const submit=form.querySelector('[type=submit]');
  submit.disabled=true;
  errorBox.textContent='';
  try{
   const styleText=form.elements.style.value.trim();
   const userText=form.elements.user.value.trim();
   const deliveryText=form.elements.delivery.value.trim();
   const useMemory=form.elements.useMemory.checked;
   const neededNew=(styleText&&!data.style?1:0)+(userText&&!data.user?1:0);
   const existingCount=data.otherHabits.length+(data.style?1:0)+(data.user?1:0)-(data.style&&!styleText?1:0)-(data.user&&!userText?1:0);
   if(existingCount+neededNew>6){
    throw Error(tr('工作习惯最多保留 6 条，请先在「工作习惯与技能」中合并或删除后再保存档案。','At most 6 work preferences are allowed. Merge or remove one in Preferences & skills first.'));
   }
   if(styleText){
    await native('agentMemorySave',{record:{id:data.style?.id||'',title:PROFILE_STYLE_TITLE,text:styleText,kind:'habit',ids:[]},expected:data.style?.revision||''});
   }else if(data.style){
    await native('agentMemoryDelete',{id:data.style.id,revision:data.style.revision});
   }
   if(userText){
    await native('agentMemorySave',{record:{id:data.user?.id||'',title:PROFILE_USER_TITLE,text:userText,kind:'habit',ids:[]},expected:data.user?.revision||''});
   }else if(data.user){
    await native('agentMemoryDelete',{id:data.user.id,revision:data.user.revision});
   }
   if(deliveryText!==data.delivery){
    await setting({projectDeliveryPreference:deliveryText});
   }
   if(!AgentUi.available()||session!==AgentUi.state.sessionId)return;
   if(AgentUi.state.useMemory!==useMemory){
    AgentUi.state.useMemory=useMemory;
    await AgentUi.save();
   }
   await refreshProfileStatus();
   await closeSmall();
   AgentUi.render({scroll:false});
   toast(tr('已保存个人档案','Personal profile saved'));
  }catch(error){
   submit.disabled=false;
   errorBox.textContent=error.message;
  }
 };
}
