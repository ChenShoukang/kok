// Escape source content before adding any formatting or revision marks.
export function agentRichText(value,{document:isDoc=false}={}){
 const inline=text=>esc(text).replace(/`([^`\n]+)`/g,'<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>').replace(/\*([^*\n]+)\*/g,'<em>$1</em>');
 const splitRow=line=>{let s=line.trim();if(s.startsWith('|'))s=s.slice(1);if(s.endsWith('|'))s=s.slice(0,-1);return s.split('|').map(c=>c.trim());};
 const isTableSep=line=>/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(line||'');
 const lines=String(value||'').replace(/\r\n?/g,'\n').split('\n');
 let result='',code=null,list='',quote=[];
 const closeList=()=>{if(list){result+=`</${list}>`;list='';}};
 const closeQuote=()=>{if(quote.length){result+='<blockquote>'+quote.map(q=>'<p>'+inline(q)+'</p>').join('')+'</blockquote>';quote=[];}};
 for(let i=0;i<lines.length;i++){
  const line=lines[i];
  if(/^\s*```/.test(line)){closeList();closeQuote();if(code===null)code=[];else{result+='<pre><code>'+esc(code.join('\n'))+'</code></pre>';code=null;}continue;}
  if(code!==null){code.push(line);continue;}
  if(/^\s*([-*_])\1{2,}\s*$/.test(line)){closeList();closeQuote();result+='<hr>';continue;}
  if(/^\s*>/.test(line)){closeList();quote.push(line.replace(/^\s*>\s?/,''));continue;}
  closeQuote();
  if(line.includes('|')&&i+1<lines.length&&isTableSep(lines[i+1])){
   closeList();
   const headers=splitRow(line),seps=splitRow(lines[i+1]);
   const aligns=headers.map((_,idx)=>{const c=(seps[idx]||'').trim();return c.startsWith(':')&&c.endsWith(':')?'center':c.endsWith(':')?'right':'left';});
   i+=2;
   const rows=[];
   while(i<lines.length&&lines[i].includes('|')&&lines[i].trim()){rows.push(splitRow(lines[i]));i++;}
   i--;
   result+='<div class="agent-table-wrap"><table><thead><tr>'+headers.map((h,idx)=>`<th style="text-align:${aligns[idx]}">${inline(h)}</th>`).join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+headers.map((_,idx)=>`<td style="text-align:${aligns[idx]}">${inline(r[idx]||'')}</td>`).join('')+'</tr>').join('')+'</tbody></table></div>';
   continue;
  }
  const ordered=/^\s*\d+\.\s+(.+)$/.exec(line);
  if(ordered){if(list!=='ol'){closeList();result+='<ol>';list='ol';}result+='<li>'+inline(ordered[1])+'</li>';continue;}
  const bullet=/^\s*[-*+]\s+(.+)$/.exec(line);
  if(bullet){if(list!=='ul'){closeList();result+='<ul>';list='ul';}const task=/^\[( |x|X)\]\s+(.+)$/.exec(bullet[1]);result+=task?`<li class="agent-task-item" data-checked="${task[1]!==' '}">${task[1]!==' '?'☑ ':'☐ '}${inline(task[2])}</li>`:'<li>'+inline(bullet[1])+'</li>';continue;}
  closeList();
  const heading=/^(#{1,4})\s+(.+)$/.exec(line);
  if(heading){const level=heading[1].length;result+=isDoc?`<h${level}>${inline(heading[2])}</h${level}>`:`<h3 class="md-h${level}">${inline(heading[2])}</h3>`;continue;}
  result+=line.trim()?'<p>'+inline(line)+'</p>':'<div class="agent-paragraph-gap"></div>';
 }
 closeList();closeQuote();if(code!==null)result+='<pre><code>'+esc(code.join('\n'))+'</code></pre>';return result;
}

function agentWordDiffPair(before,after){
 let p=0,maxP=Math.min(before.length,after.length);
 while(p<maxP&&before[p]===after[p])p++;
 let s=0,maxS=Math.min(before.length-p,after.length-p);
 while(s<maxS&&before[before.length-1-s]===after[after.length-1-s])s++;
 const pre=before.slice(0,p),suf=s?before.slice(before.length-s):'';
 const midB=before.slice(p,before.length-s),midA=after.slice(p,after.length-s);
 return {
  beforeHtml:esc(pre)+(midB?`<del class="diff-del">${esc(midB)}</del>`:'')+esc(suf),
  afterHtml:esc(pre)+(midA?`<ins class="diff-ins">${esc(midA)}</ins>`:'')+esc(suf)
 };
}
export function agentInlineDiff(beforeText,afterText,open=false){
 const a=String(beforeText||'').replace(/\r\n?/g,'\n').split('\n');
 const b=String(afterText||'').replace(/\r\n?/g,'\n').split('\n');
 let start=0;while(start<a.length&&start<b.length&&a[start]===b[start])start++;
 let endA=a.length,endB=b.length;while(endA>start&&endB>start&&a[endA-1]===b[endB-1]){endA--;endB--;}
 const midA=a.slice(start,endA),midB=b.slice(start,endB);
 let added=0,removed=0;
 const rows=[];
 if(start>0)rows.push(...a.slice(Math.max(0,start-1),start).map(t=>({type:'same',html:esc(t)})));
 if(midA.length===1&&midB.length===1){
  const pair=agentWordDiffPair(midA[0],midB[0]);
  rows.push({type:'del',html:pair.beforeHtml},{type:'add',html:pair.afterHtml});
  removed=1;added=1;
 }else{
  const pairCount=Math.min(midA.length,midB.length);
  for(let i=0;i<midA.length;i++){
   if(i<pairCount&&midA[i]&&midB[i]){const pair=agentWordDiffPair(midA[i],midB[i]);rows.push({type:'del',html:pair.beforeHtml});}
   else rows.push({type:'del',html:`<del class="diff-del">${esc(midA[i])}</del>`});
   removed++;
  }
  for(let i=0;i<midB.length;i++){
   if(i<pairCount&&midA[i]&&midB[i]){const pair=agentWordDiffPair(midA[i],midB[i]);rows.push({type:'add',html:pair.afterHtml});}
   else rows.push({type:'add',html:`<ins class="diff-ins">${esc(midB[i])}</ins>`});
   added++;
  }
 }
 if(endA<a.length)rows.push(...a.slice(endA,Math.min(a.length,endA+1)).map(t=>({type:'same',html:esc(t)})));
 const summary=`+${added} / -${removed}`;
 const body=rows.slice(0,40).map(r=>`<div class="agent-diff-line is-${r.type}"><span class="agent-diff-sign">${r.type==='add'?'+':r.type==='del'?'−':' '}</span><span data-user-content>${r.html||' '}</span></div>`).join('');
 return `<details class="agent-diff" ${open?'open':''}><summary><span>${I18n.text('查看修改前后')}</span><small class="agent-diff-stat">${summary}</small></summary><div class="agent-diff-unified">${body}</div></details>`;
}
