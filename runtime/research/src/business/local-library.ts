// Pure query planning and summaries. The native library supplies scoped counts, never file contents.

const CollectionWords = ["这个分类","当前分类","该分类","此分类","本分类","这个类目","当前类目","this collection","current collection"];
const CountWords = ["统计","数一下","数数","算一下","数量","多少","几份","几个","几篇","几首","几张","几段","几本","几部","一共","总共","合计","共计","计数","count","how many","number of","tally"];
const ListWords = ["找出","列出","列举","罗列","显示","查看","筛选","过滤","找一下","列出来","清单","列表","有哪些","哪些","哪个","哪几","给我看","看看","list","show","find","display","filter","which","what are"];
const ImportWords = ["导入","添加","加入","收录","入库","上传","import","imported","add","added","upload","uploaded"];
const CollectionIntent = ["分类列表","有哪些分类","分类有哪些","哪些分类","每个分类","各分类","分类分布","分类统计","分类数量","分类总数","多少个分类","几个分类","全部分类","所有分类","category list","list categories","which categories","what categories","all categories","categories are there","each category"];
const TagIntent = ["有哪些标签","标签列表","标签有哪些","哪些标签","每个标签","各标签","标签分布","标签统计","标签数量","多少个标签","几个标签","所有标签","全部标签","标签云","tag list","list tags","which tags","all tags","tags are there","each tag"];
const KindIntent = ["各类","各类型","类型分布","文件类型","文件种类","类型统计","类型数量","按类型","每种","每一种","多少种","哪些类型","几种类型","资料库构成","库构成","kind distribution","file types","type breakdown","types of files","what kinds","which kinds","kinds of files","file type","library breakdown","library composition"];
const RejectZh = ["总结","概括","归纳","摘要","提炼","提取","分析","观点","看法","建议","推荐","规划","计划","整理","生成","制作","做一份","做一个","做成","写一份","写一个","撰写","编写","创建","新建","修改","改成","改为","重命名","删除","删掉","移除","移动","合并","拆分","翻译","润色","改写","续写","比较","对比","区别","差异","共同","异同","为什么","怎么","如何","讲什么","讲了什么","说了什么","主要内容","什么意思","主题","思路","教程","方案","步骤","分类建议","标签建议","帮我写","帮我做"];
const RejectEn = ["summar","analys","analyze","analysis","suggest","recommend","organiz","organis","clean up","tidy","rename","delete","remove","modify","translate","compar","difference","differences","common","insight","opinion","how to","explain","extract","outline","theme","idea","write","create","generate","draft","prepare","produce","compose","make a","make an","turn "];

const ZhDay = /(?:最近|近|过去|前)\s*([0-9]{1,3}|[一二两三四五六七八九十]{1,3})\s*[天日]/;
const ZhDayWithin = /([0-9]{1,3}|[一二两三四五六七八九十]{1,3})\s*[天日]\s*(?:内|以内|之内)/;
const EnDay = /\b(?:last|past|recent)\s+(\d{1,3})\s+days?\b/i;
const ZhWeek = /(?:最近|近|过去|这|本|上)\s*(?:一|1)?\s*个?\s*(?:周|星期|礼拜)/;
const EnWeek = /\b(?:last|past|this)\s+week\b/i;
const ZhMonth = /(?:最近|近|过去|这|本|上)\s*(?:一|1)?\s*个?\s*月/;
const EnMonth = /\b(?:last|past|this)\s+month\b/i;
const SizeZh = /(大于|超过|多于|至少|不小于|不低于|>=|≥|>)\s*([0-9]+(?:\.[0-9]+)?)\s*(TB|GB|MB|KB|兆字节|吉字节|千字节|字节|兆|吉|千|B|G|M|K)/i;
const SizeZhSuffix = /([0-9]+(?:\.[0-9]+)?)\s*(TB|GB|MB|KB|兆|吉|千|G|M|K|B)\s*(以上|或以上|及以上)/i;
const SizeEnAtLeast = /\b(at\s+least|no\s+less\s+than)\s+([0-9]+(?:\.[0-9]+)?)\s*(tb|gb|mb|kb|b)\b/i;
const SizeEn = /\b(larger|bigger|greater|more)\s+than\s+([0-9]+(?:\.[0-9]+)?)\s*(tb|gb|mb|kb|b)\b/i;
const SizeEnOver = /\b(over|above)\s+([0-9]+(?:\.[0-9]+)?)\s*(tb|gb|mb|kb|b)\b/i;
const TagHash = /[#＃]\s*([^\s#＃，,。;；、|「」“”"'（）()\[\]【】]{1,40})/;
const TagQuote = /标签\s*[:：]?\s*[「“"']([^」”"']{1,40})[」”"']/;
const TagMarked = /(?:标了|标记为|打了|带有|带)\s*[#＃]?\s*([^\s#＃，,。;；、]{1,40}?)\s*标签/;
const TagAfter = /标签\s*[:：]?\s*[「“"']?([^的\s，,。;；、」”"']{1,40})/;
const TagEn = /\b(?:tagged|tag)\s+["“]?([A-Za-z0-9_\-]{1,40})/i;

const kinds = [
  {kind:"video",zh:"视频",label:"video",words:["视频","影片","电影","录像","video","videos","movie","movies"]},
  {kind:"document",zh:"文档",label:"document",words:["文档","文稿","document","documents"]},
  {kind:"photo",zh:"图片",label:"photo",words:["图片","照片","相片","图像","photo","photos","picture","pictures","image","images"]},
  {kind:"music",zh:"音乐",label:"music track",words:["音乐","音频","歌曲","乐曲","music","audio","song","songs"]},
  {kind:"book",zh:"电子书",label:"book",words:["电子书","图书","书籍","小说","book","books","ebook","ebooks"]},
];
const formats = [
  {exts:["PDF"],zh:"PDF",label:"PDF",words:["pdf","pdfs"]},
  {exts:["PPTX","PPT"],zh:"演示文稿",label:"presentation",words:["pptx","ppt","powerpoint","演示文稿","幻灯片"]},
  {exts:["DOCX","DOC"],zh:"Word 文档",label:"Word document",words:["docx","doc","word","word文档"]},
  {exts:["XLSX","XLS","CSV"],zh:"表格",label:"spreadsheet",words:["xlsx","xls","excel","表格"]},
  {exts:["CSV"],zh:"CSV",label:"CSV",words:["csv"]},
  {exts:["TXT"],zh:"TXT",label:"TXT",words:["txt"]},
  {exts:["EPUB"],zh:"EPUB",label:"EPUB",words:["epub"]},
  {exts:["MD","MARKDOWN"],zh:"Markdown",label:"Markdown",words:["markdown"]},
  {exts:["HTML","HTM"],zh:"HTML",label:"HTML",words:["html","htm"]},
  {exts:["JSON"],zh:"JSON",label:"JSON",words:["json"]},
];

function has(text: string, words: string[]) {
  const lower = text.toLowerCase();
  return words.some(word => {
    if (/[^\x00-\x7f]/.test(word)) return lower.includes(word);
    for (let i = lower.indexOf(word); i >= 0; i = lower.indexOf(word, i + 1)) {
      const left = lower[i-1] ?? '', right = lower[i + word.length] ?? '';
      if (!/[\p{L}\p{Nd}]/u.test(left + right)) return true;
    }
    return false;
  });
}

function scopeText(scope: string, en: boolean) {
  const label = scope.trim();
  if (!en) return label || '整个资料库';
  if (label.startsWith('分类「') && label.endsWith('」')) return 'collection "' + label.slice(3, -1) + '"';
  if (label.startsWith('所选')) {
    const count = label.replace(/[^\p{Nd}]/gu, '');
    return count ? 'the ' + count + ' selected items' : 'the selected items';
  }
  return 'the entire library';
}

function findCollection(text: string, collections: string[]) {
  const lower = text.toLowerCase();
  for (const name of collections.filter(n => n?.trim()).sort((a,b) => b.length - a.length)) {
    const key = name.toLowerCase();
    for (let i = lower.indexOf(key); i >= 0; i = lower.indexOf(key, i + 1)) {
      const before = text.slice(0, i).trimEnd(), after = text.slice(i + name.length).trimStart();
      if (/(?:[「“"'《]|分类|类目)$/.test(before) || /^(?:[」”"'》]|分类|类目)/.test(after)) return name;
    }
  }
  return '';
}

function findTag(text: string) {
  for (const pattern of [TagQuote, TagHash, TagMarked, TagEn, TagAfter]) {
    const match = pattern.exec(text);
    if (!match) continue;
    let tag = match[1].trim().replace(/^[#＃「“"']+|[」”"'。，,]+$/g, '');
    for (const suffix of ['标签','资料','文件','相关','们']) if (tag.endsWith(suffix)) tag = tag.slice(0, -suffix.length);
    tag = tag.trim();
    if (tag && !'有哪些列表如下资料文件统计数量'.includes(tag) && !tag.startsWith('有')) return {tag, match};
  }
}

function dayNumber(value: string) {
  if (/^\d+$/.test(value)) return Number(value);
  let n = 0;
  for (const digit of value.replaceAll('两','二')) {
    n = digit === '十' ? (n || 1)*10 : n + '〇一二三四五六七八九'.indexOf(digit);
  }
  return n;
}

function timeWindow(text: string, en: boolean) {
  if (has(text, ['今天','today'])) return {days: 0, label: en ? 'today' : '今天'};
  if (has(text, ['昨天','yesterday'])) return {days: -1, label: en ? 'yesterday' : '昨天'};
  const label = (days: number) => en ? 'in the last ' + days + ' days' : '最近 ' + days + ' 天';
  for (const match of [ZhDay.exec(text) ?? ZhDayWithin.exec(text), EnDay.exec(text)]) {
    if (!match) continue;
    const days = dayNumber(match[1]);
    if (days > 0 && days <= 365) return {days, label: label(days), match};
  }
  if (ZhWeek.test(text) || EnWeek.test(text)) return {days: 7, label: label(7)};
  if (ZhMonth.test(text) || EnMonth.test(text)) return {days: 30, label: label(30)};
}

const powers = new Map([
  ['B',0], ['KB',1], ['K',1], ['千',1], ['千字节',1],
  ['M',2], ['MB',2], ['兆',2], ['兆字节',2], ['G',3], ['GB',3], ['吉',3], ['吉字节',3], ['TB',4]
]);
function sizeBound(text: string, en: boolean) {
  for (const pattern of [SizeZh,SizeZhSuffix,SizeEnAtLeast,SizeEn,SizeEnOver]) {
    const match = pattern.exec(text);
    if (!match) continue;
    const i = pattern === SizeZhSuffix ? 1 : 2;
    const original = match[i], unit = match[i+1].toUpperCase(), power = powers.get(unit);
    const num = Number(original);
    if (power == null || !(num > 0 && num <= 1e9)) continue;
    const bytes = Math.trunc(num * 1024**power);
    if (bytes > 9e18) continue;
    const inclusive = pattern === SizeZhSuffix || pattern === SizeEnAtLeast || ['至少','不小于','不低于'].includes(match[1]);
    const label = (en ? (inclusive ? 'at least ' : 'larger than ') : (inclusive ? '至少 ' : '大于 ')) + original + ' ' + unit;
    return {min: BigInt(bytes).toString(), inclusive, label, match};
  }
}

export function localQuery(input: {goal: string; scope: string; collections: string[]}) {
  const text = input.goal.trim(), en = !/[\u4e00-\u9fff]/.test(text);
  const scope = scopeText(input.scope, en);
  if (!text) return {reason: 'empty_goal'};
  if (/《[^》]+》|替换|修订|核对|算出|受影响|检查结果|\b(replace|revise|verify|calculate|affected)\b/i.test(text) ||
      has(text,RejectZh) || RejectEn.some(word => text.toLowerCase().includes(word))) return {scope,reason:'generative_or_write'};
  const base = {scope, en};
  if (has(text, CollectionIntent)) return {...base, kind:'collections'};
  if (has(text, TagIntent)) return {...base, kind:'tags'};
  if (has(text, KindIntent)) return {...base, kind:'kinds'};

  const collection = findCollection(text, input.collections);
  const relative = has(text, CollectionWords);
  if (!collection && relative && !input.scope.startsWith('分类')) return {scope,reason:'ambiguous_scope'};
  const found = findTag(text), tag = found?.tag ?? '';
  const time = timeWindow(text,en), size = sizeBound(text,en);
  const favorite = has(text,['收藏','favorite','favourite','starred','bookmarked']);
  // Mask consumed spans at their original offsets. A tag like #PDF is not an extension filter.
  let rest = text;
  function mask(index: number, length: number) {
    rest = rest.slice(0,index) + ' '.repeat(length) + rest.slice(index + length);
  }
  function maskAll(token: string) {
    if (!token) return;
    const key = token.toLowerCase(), lower = rest.toLowerCase();
    for (let i = lower.indexOf(key); i >= 0; i = lower.indexOf(key,i+key.length)) mask(i,token.length);
  }
  maskAll(collection);
  for (const match of [found?.match,time?.match,size?.match]) if (match) mask(match.index, match[0].length);
  if (time && !time.match) maskAll(time.label);
  const types = kinds.filter(t => has(rest,t.words)), extensions = formats.filter(f => has(rest,f.words));
  const targets = [...types,...extensions].map(t => en ? t.label : t.zh);
  if (!(targets.length || collection || relative || tag || favorite || time || size)) return {scope,reason:'no_explicit_constraint'};
  const kind = has(text, CountWords) ? 'count' : has(text, ListWords) || (time && has(text, ImportWords)) ? 'list' : '';
  if (!kind) return {scope,reason:'no_read_intent'};

  const noun = targets.join(en ? ' or ' : '、') || (en ? 'items' : '资料');
  const parts: string[] = [];
  const named = en ? 'collection "' + collection + '"' : '分类「' + collection + '」';
  if (collection && scope !== named) parts.push(en ? 'in ' + named : named + '中的');
  if (time) parts.push(en ? 'imported ' + time.label : time.label + '导入的');
  if (tag) parts.push(en ? 'tagged #' + tag : '标了 #' + tag + ' 标签的');
  if (favorite) parts.push(en ? 'favorited' : '已收藏的');
  if (size) parts.push(size.label + (en ? '' : '的'));
  const condition = en ? noun + (parts.length ? ' ' + parts.join(', ') : '') : parts.join('') + noun;
  return {...base, kind, condition, collection, tag, favorite, days:time?.days, minimum:size?.min, inclusive:size?.inclusive,
    kinds: types.map(t => t.kind), exts: extensions.flatMap(e => e.exts)};
}

interface LocalFacts {
  kind: 'count' | 'list' | 'collections' | 'tags' | 'kinds';
  scope: string; condition: string; goal: string; en: boolean;
  total: number; shown: number; uncategorized: number;
  groups: { name: string; count: number }[];
}

export function localAnswer({kind,scope,condition:cond,goal,en,total,shown,uncategorized,groups}: LocalFacts) {
  const stats: {label:string; value:string|number}[] = [];
  const stat = (label:string, value:string|number) => stats.push({label,value});
  let title: string, summary: string, truncated = false;
  let followup = en ? 'Count file kinds' : '统计各类文件数量';
  const top = groups[0];
  if (kind === 'collections') {
    title = en ? 'Collections' : '分类概览';
    for (const group of groups) stat(group.name,group.count);
    if (uncategorized) stat(en ? 'Uncategorized' : '未分类',uncategorized);
    if (!total && !uncategorized) summary = en?scope+" has no collections yet.":scope+"中还没有分类。";
    else summary = en?scope+" has "+total+" collections"+(top==null?"":"; \""+top.name+"\" is the largest with "+top.count+(top.count==1?" item":" items"))+"."+(uncategorized>0?" "+uncategorized+" more not categorized.":""):scope+"共有 "+total+" 个分类"+(top==null?"":"，「"+top.name+"」最多，共 "+top.count+" 份")+"。"+(uncategorized>0?"另有 "+uncategorized+" 份未分类。":"");
  } else if (kind === 'tags') {
    title = en ? 'Tags' : '标签概览';
    for (const group of groups) stat('#'+group.name,group.count);
    if (!total) summary = en?scope+" has no tags yet.":scope+"中还没有标签。";
    else summary = en?scope+" has "+total+" tags; #"+top.name+" is the most used ("+top.count+").":scope+"共有 "+total+" 个标签，「#"+top.name+"」最多，共 "+top.count+" 份。";
  } else if (kind === 'kinds') {
    title = en ? 'File kinds' : '类型分布';
    const parts: string[] = [];
    let other = total;
    for (const item of kinds) {
      const n = groups.find(g => g.name === item.kind)?.count;
      if (!n) continue;
      other -= n;
      const label = en ? item.label : item.zh;
      stat(label, n);
      parts.push(label+' '+n);
    }
    if (other) {
      stat(en ? 'Other' : '其他', other);
      parts.push((en ? 'other ' : '其他 ')+other);
    }
    summary = total==0?(en?scope+" has no items yet.":scope+"中还没有资料。"):(en?scope+" has "+total+(total==1?" item: ":" items: ")+parts.join(", ")+".":scope+"共 "+total+" 份资料："+parts.join("、")+"。");
    followup = en ? 'List collections with counts' : '有哪些分类，各自多少份资料';
  } else {
    const before = /^[A-Za-z0-9]/.test(cond) ? ' '+cond : cond;
    const after = /[A-Za-z0-9]$/.test(cond) ? cond+' ' : cond;
    stat(en ? 'Scope' : '范围', scope);
    stat(en ? 'Filter' : '条件', cond);
    stat(en ? 'Matches' : '匹配', total);
    if (kind === 'count') {
      title = en ? 'Local count' : '本地统计';
      summary = total==0?(en?"No matching "+cond+" in "+scope+".":scope+"中没有"+before+"。"):(en?"Found "+total+" "+cond+" in "+scope+".":scope+"中，"+after+"共 "+total+" 份。");
      followup = (en ? 'List ' : '列出') + before;
    } else {
      truncated = total > shown;
      if (truncated) stat(en ? 'Shown' : '显示',shown);
      title = en ? 'Local filter' : '本地筛选';
      summary = total==0?(en?"No matching "+cond+" in "+scope+".":scope+"中没有找到"+before+"。"):(en?"Found "+total+" "+cond+" in "+scope+"."+(truncated?" Showing the "+shown+" most recent.":""):scope+"中找到 "+total+" 份"+before+"。"+(truncated?"已显示最近添加的 "+shown+" 份。":""));
      followup = (en ? 'Count ' : '统计') + before;
    }
  }
  return {handled:true,kind,title,summary,total,truncated,scopeLabel:scope,stats,
    followups:[followup,(en ? 'Analyze with AI: ' : '用 AI 深入分析：') + goal]};
}

export interface LocalEntryInput {
  id: string;
  name?: string;
  kind?: string;
  ext?: string;
  collection?: string;
  added?: string;
  sizeStr: string;
  tags?: string[];
  favorite?: boolean;
}

export function planLocalTask(input: {
  goal: string;
  scope: string;
  collections: string[];
  entries: LocalEntryInput[];
  maxItems?: number;
  maxRows?: number;
}): Record<string, unknown> {
  const text = (input.goal ?? '').trim();
  const names = (input.collections ?? []).filter(n => n && n.trim() && text.toLowerCase().includes(n.toLowerCase()));
  const query = localQuery({ goal: text, scope: input.scope ?? '', collections: names }) as Record<string, unknown>;
  if (typeof query.reason === 'string' && query.reason.length > 0) {
    return { handled: false, reason: query.reason, scopeLabel: String(query.scope ?? ''), itemIds: [] };
  }

  const rows = input.entries ?? [];
  const kind = String(query.kind ?? '');
  const maxItems = input.maxItems ?? 20;
  const maxRows = input.maxRows ?? 20;
  let total = rows.length;
  let uncategorized = 0;
  let groups: Array<{ name: string; count: number }> = [];
  let itemIds: string[] = [];

  if (kind === 'count' || kind === 'list') {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    let sinceMs: number | null = null;
    let untilMs: number | null = null;
    const days = typeof query.days === 'number' ? query.days : null;
    if (days === 0) sinceMs = todayStart;
    else if (days === -1) {
      sinceMs = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
      untilMs = todayStart;
    } else if (days !== null) {
      sinceMs = now.getTime() - days * 86400000;
    }
    const minBytes = typeof query.minimum === 'string' ? BigInt(query.minimum) : null;
    const inclusive = Boolean(query.inclusive);
    const qKinds = Array.isArray(query.kinds) ? (query.kinds as string[]) : [];
    const qExts = Array.isArray(query.exts) ? (query.exts as string[]).map(x => x.toLowerCase()) : [];
    const qCol = typeof query.collection === 'string' ? query.collection : '';
    const qTag = typeof query.tag === 'string' ? query.tag.toLowerCase() : '';
    const qFav = Boolean(query.favorite);

    const matched: Array<{ id: string; name: string; addedMs: number }> = [];
    for (const e of rows) {
      if (qKinds.length > 0 && !qKinds.includes(e.kind ?? '')) continue;
      if (qExts.length > 0 && !qExts.includes((e.ext ?? '').toLowerCase())) continue;
      if (qCol.length > 0 && (e.collection ?? '') !== qCol) continue;
      if (qTag.length > 0 && !(e.tags ?? []).some(t => t.toLowerCase() === qTag)) continue;
      if (qFav && !e.favorite) continue;
      if (minBytes !== null) {
        const sz = BigInt(e.sizeStr || '0');
        if (inclusive ? sz < minBytes : sz <= minBytes) continue;
      }
      const addedMs = e.added ? Date.parse(e.added) : Number.NaN;
      if (sinceMs !== null) {
        if (!Number.isFinite(addedMs) || addedMs < sinceMs || (untilMs !== null && addedMs >= untilMs)) continue;
      }
      matched.push({ id: e.id, name: e.name ?? '', addedMs: Number.isFinite(addedMs) ? addedMs : -Infinity });
    }
    total = matched.length;
    if (kind === 'list') {
      matched.sort((a, b) => (b.addedMs !== a.addedMs ? b.addedMs - a.addedMs : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      itemIds = matched.slice(0, maxItems).map(x => x.id);
    }
  } else {
    const counts = new Map<string, number>();
    const bump = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1);
    if (kind === 'collections') {
      for (const e of rows) {
        if (!e.collection) uncategorized++;
        else bump(e.collection);
      }
    } else if (kind === 'tags') {
      for (const e of rows) {
        for (const t of e.tags ?? []) if (t && t.trim()) bump(t);
      }
    } else if (kind === 'kinds') {
      for (const e of rows) bump(e.kind ?? '');
    } else {
      throw new Error('Unknown local query.');
    }
    const sorted = Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    if (kind !== 'kinds') total = sorted.length;
    groups = kind === 'kinds' ? sorted : sorted.slice(0, maxRows);
  }

  const answer = localAnswer({
    kind,
    en: Boolean(query.en),
    condition: String(query.condition ?? ''),
    scope: String(query.scope ?? ''),
    goal: text,
    total,
    shown: itemIds.length,
    uncategorized,
    groups
  });
  return { ...answer, itemIds };
}

interface KnowledgeHitInput {
  itemId: string;
  name?: string;
  kind?: string;
  text?: string;
  agentLine?: string;
  entryName?: string;
  anchor?: { page?: number; chapter?: number; time?: number } | null;
}

function snippetText(raw: string | null | undefined, max: number): string {
  const text = raw ?? '';
  if (text.length <= max) return text;
  let length = max;
  const code = text.charCodeAt(length - 1);
  if (code >= 0xd800 && code <= 0xdbff) length--;
  return text.slice(0, length);
}

function snippetTime(raw: number | null | undefined): string {
  const seconds = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : 0;
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600) % 24;
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function snippetAnchor(hit: KnowledgeHitInput): string {
  const anchor = hit.anchor;
  if (!anchor) return '';
  if (hit.kind === 'subtitle' || hit.kind === 'ocr_frame') return 'time ' + snippetTime(anchor.time);
  if ((anchor.page ?? 0) > 0) return 'page ' + anchor.page;
  if (hit.kind === 'chapter' || hit.kind === 'slide') return 'chapter ' + (Math.max(0, anchor.chapter ?? 0) + 1);
  if ((anchor.time ?? 0) > 0) return 'time ' + snippetTime(anchor.time);
  if ((anchor.chapter ?? 0) > 0) return 'chapter ' + ((anchor.chapter ?? 0) + 1);
  return '';
}

export function formatKnowledgeSearch(input: { hits?: KnowledgeHitInput[]; notice?: string }): {
  text: string;
  ids: string[];
  references: Array<{
    id: string;
    fileId: string;
    label: string;
    excerpt: string;
    page: number | null;
    chapter: number | null;
    time: number | null;
  }>;
} {
  const hits = Array.isArray(input?.hits) ? input.hits : [];
  const counts = new Map<string, number>();
  const names = new Map<string, string>();
  for (const h of hits) {
    counts.set(h.itemId, (counts.get(h.itemId) ?? 0) + 1);
    if (!names.has(h.itemId)) names.set(h.itemId, h.entryName ?? h.itemId);
  }
  const references = hits.map((h, n) => ({
    id: 'S' + (n + 1),
    fileId: h.itemId,
    label: h.name ?? '',
    excerpt: snippetText(h.text, 240),
    page: h.anchor && h.anchor.page ? h.anchor.page : null,
    chapter: h.anchor != null && h.anchor.chapter != null ? h.anchor.chapter : null,
    time: h.kind === 'subtitle' && h.anchor != null ? Number(h.anchor.time ?? 0) : null
  }));
  const seen = new Map<string, number>();
  const lines: string[] = [];
  for (let n = 0; n < hits.length; n++) {
    const h = hits[n];
    const ordinal = (seen.get(h.itemId) ?? 0) + 1;
    seen.set(h.itemId, ordinal);
    const total = counts.get(h.itemId) ?? 1;
    const anchor = snippetAnchor(h);
    lines.push(
      `${h.agentLine ?? ''}\nMatch S${n + 1} (${h.kind ?? ''}${anchor === '' ? '' : ', ' + anchor})${total > 1 ? ` snippet ${ordinal}/${total}` : ''}: ${snippetText(h.text, 360)}`
    );
  }
  let text = hits.length === 0 ? 'No matching sources.' : lines.join('\n\n');
  const multi = Array.from(counts.entries()).filter(([, count]) => count > 1);
  if (multi.length > 0) {
    const summary = multi.slice(0, 6).map(([id, count]) => {
      const name = names.get(id) ?? id;
      return `${name.length > 40 ? name.slice(0, 40) : name} (${count} snippets)`;
    }).join(', ');
    text += '\nMore snippets: ' + summary + (multi.length > 6 ? ' …' : '');
  }
  if (input?.notice) text += '\n' + input.notice;
  return { text, ids: Array.from(counts.keys()), references };
}
