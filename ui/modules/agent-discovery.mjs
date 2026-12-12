// Local ranking over names and descriptions. No chat history or document contents.
const normal=value=>String(value||'').normalize('NFKC').toLowerCase()
 .replace(/校对|检查|核实|核查|核验|复核/g,'核对').replace(/合约/g,'合同')
 .replace(/幻灯片|演示文稿|powerpoint|pptx/g,' ppt ').replace(/汇总|归纳|summarize/g,'总结')
 .replace(/工作簿|电子表格|excel|xlsx|spreadsheet|workbook/g,'表格')
 .replace(/会议记录/g,'会议纪要').replace(/预算表|budget/g,'预算').replace(/invoice/g,'发票')
 .replace(/presentation|slides/g,' ppt ').replace(/caption[s]?/g,'字幕').replace(/poster/g,'海报');
const generic=new Set('帮我 请你 这份 本次 一下 这个 这些 处理 所选 当前 文件 文档 资料 做个 根据 完成 任务 使用 按照 生成 进行 一个 需要 今天 这次 下次 技能 内容 可以 结果 the and for this with please from make file document'.split(' '));
const actions=new Set('核对 总结 整理 分析 对比 修改 更新 制作 提取 调整 清理 统计 识别 翻译 编写 check review edit summarize compare update'.split(' '));
function terms(text){
 const words=new Set();
 for(const part of normal(text).match(/[\p{Script=Han}]+|[a-z][a-z0-9]{2,}/gu)||[]){
  if(/^[a-z]/.test(part))words.add(part);
  else for(let i=1;i<part.length;i++)words.add(part.slice(i-1,i+1));
 }
 for(const stop of generic)words.delete(stop);
 return words;
}

export function discoverSkill(goal,catalog){
 const request=normal(goal),query=terms(request);
 if(!query.size||/不要|别(?:用|改|动|执行|调用)|不使用|不用|无需|禁止|不执行|不调用|只(?:看|读|解释|预览)|什么是|有哪些技能|解释一下|查看技能|请列出技能|[?？]$|\b(?:don['’]t|without|never|explain|what is|do not|read[ -]only|preview only)\b/i.test(request))return null;
 const ranked=[];
 for(const item of catalog){
  if(item.disabled)continue;
  const title=normal(item.title||item.name),keys=terms(title),description=terms(item.description);
  const common=[...keys].filter(term=>query.has(term));
  const extra=[...description].filter(term=>!keys.has(term)&&query.has(term));
  const overlap=[...common,...extra];
  const specific=overlap.filter(term=>!actions.has(term));
  if(!specific.length)continue;
  const exact=title.length>=2&&request.includes(title)&&keys.size>0;
  // A generic action, a bare topic or one incidental bigram is not an invocation.
  if(!exact&&(!common.length&&(extra.length<3||specific.length<2)||overlap.length<2))continue;
  const score=(exact?8:0)+common.length*2+Math.min(extra.length,4)+common.length/Math.max(1,keys.size);
  ranked.push({item,score});
 }
 ranked.sort((a,b)=>b.score-a.score);
 if(!ranked.length||ranked[1]&&ranked[0].score-ranked[1].score<1)return null;
 return ranked[0].item;
}
