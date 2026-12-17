import { reviewSources } from './review.ts';

// Exact pages use UTF-16 offsets shared by the browser and the Windows host.
// The host passes bounded source windows, plus a digest and total for the entire authorized text.
interface Source {
  id: string; name: string; digest: string; capped: boolean;
  total: number; base: number; window: string; opening: string;
}
interface Request {
  sources: Source[]; skipped: string[]; skippedLabels: string[];
  offset: number; maxChars: number; requested: number; domain: string;
}

function prefix(text: string, max: number) {
  if (max <= 0) return '';
  const end = Math.min(text.length, max);
  return text.slice(0, end - Number(/[\uD800-\uDBFF]/.test(text[end-1] || '')));
}
function nameOf(name: string, max: number) {
  name = name.trim() || '未命名资料';
  return name.length <= max ? name : prefix(name, max) + '…';
}
function pageFor(source: Source, offset: number, per: number, single: boolean) {
  const {total, base, window} = source;
  const split = (at: number) => at > 0 && at < total &&
    /[\uD800-\uDBFF]/.test(window[at-base-1]) && /[\uDC00-\uDFFF]/.test(window[at-base]);
  let start = Math.min(offset,total), end = Math.min(total,start+Math.max(2,per));
  if (split(start)) start--;
  if (single && end > start && end < total) {
    const from = Math.max(start, end-160);
    const newline = window.lastIndexOf('\n', end-base-1);
    if (newline >= from-base) end = base+newline+1;
  }
  if (end > start && split(end)) end--;
  const body = window.slice(start-base,end-base);
  if (body.length !== end-start) throw new Error('Incomplete source window');
  return {source,start,end,total,body,full:start === 0 && end === total,more:end < total};
}
type Page = ReturnType<typeof pageFor>;
function nextPage(pages: Page[]) {
  const pending = pages.filter(p=>p.more);
  return pending.length ? Math.min(...pending.map(p=>p.end)) : -1;
}

function render(pages: Page[], per: number, req: Request, labels: string[]) {
  const {offset,maxChars,requested} = req;
  const next = nextPage(pages), count = pages.length;
  let text = `read_items exact · Coverage: ${count}/${requested} sources · offset=${offset} · max_chars=${maxChars} · per_source=${per} · has_more=${next>=0} · next_offset=${next}`;
  if (labels.length) text += '\n[SKIPPED] '+labels.join('；');
  const parts: string[] = [];
  for (const [i,{source,start,end,total,full,more,body}] of pages.entries()) {
    text += `\n\n[S${i+1}] ${nameOf(source.name,80)} · id=${source.id} · chars ${start}-${end} of ${total} · full=${full} · has_more=${more} · next_offset=${more?end:-1}\n`;
    text += body || (offset>=total ? "(offset is past this source's end; no new text in this page)" : "(no new text in this page)");
    if (more) text += `\n[尚未读取 / NOT READ YET] chars ${end}-${total} of this source were not returned in this page.`;
    parts.push(nameOf(source.name,40) + (full ? ' full' : ` partially read ${start}-${end} of ${total}`));
  }
  text += next>=0
    ? `\n\n[尚未读取 / NOT READ YET] ${pages.filter(p=>p.more).length} of ${count} sources still have unread exact text. This page is exact contiguous source text (no keyword sampling). Continue with read_items{ids:[...], offset=${next}} until has_more=false before claiming a full-source read.`
    : '\n\n[READ END] has_more=false: every requested source was returned to its end (or the offset is past its end).';
  return text + `\nCoverage: ${count}/${requested} sources; exact contiguous text, not sampled; ${parts.join('; ')}.`;
}

function minimal(page: Page, {offset,maxChars}: Request, labels: string[], next: number) {
  const {source,start,end,total,body} = page;
  let text = `read_items exact;offset=${offset};max_chars=${maxChars};has_more=${next>=0};next_offset=${next}`;
  const heading = `\n[S1] ${nameOf(source.name,32)} ${source.id} chars ${start}-${end}/${total}\n`;
  for (const label of labels) {
    const line = '\n[SKIPPED] '+label;
    if (text.length+line.length+heading.length+body.length > maxChars) break;
    text += line;
  }
  // Preserve the actual text ahead of optional labels. Do not certify a page if it cannot fit.
  if (text.length + heading.length + body.length > maxChars) {
    const compact = `\n[S1] ${source.id} chars ${start}-${end}/${total}\n`;
    if (text.length+compact.length+body.length > maxChars) throw new Error('Insufficient exact read budget');
    return text + compact + body;
  }
  return text + heading + body;
}

export function readPage(req: Request) {
  const {sources,offset,maxChars,requested,skipped,skippedLabels,domain} = req;
  const included = [...sources], omitted: Source[] = [], labels = [...skippedLabels];
  let per = Math.max(1, Math.floor((maxChars - (220 + 260*sources.length))/sources.length));
  const paginate = () => included.map(s=>pageFor(s,offset,per,included.length===1));
  let pages = paginate(), text = render(pages,per,req,labels);
  for (let attempt=1; attempt<4 && text.length>maxChars && per>1; attempt++) {
    per = Math.max(1,per-Math.ceil((text.length-maxChars)/included.length));
    pages = paginate();
    text = render(pages,per,req,labels);
  }
  while (text.length>maxChars && included.length>1) {
    const dropped = included.pop()!;
    omitted.push(dropped);
    const start = Math.min(offset,dropped.total);
    labels.push(`预算未包含 ${nameOf(dropped.name||dropped.id,28)} [${dropped.id}]，本页因 max_chars 未包含该来源；可继续 offset=${start}（has_more=${start<dropped.total}）`);
    pages = paginate();
    text = render(pages,per,req,labels);
  }
  const next = omitted.some(s=>offset<s.total) ? offset : nextPage(pages);
  if (text.length > maxChars) text = minimal(pages[0],req,labels,next);
  function coverageRow(source: Source, start: number, end: number, budgetSkipped: boolean) {
    const {id,name,total,digest,capped} = source;
    const full = !budgetSkipped && start===0 && end===total, hasMore = end<total;
    return {id,name:nameOf(name,80),totalChars:total,readStart:start,readEnd:end,readChars:end-start,full,
      hasMore,nextOffset:hasMore?end:-1,digest,mode:'exact',sampled:!full,capped,domain,offset,pageMax:per,
      ...(budgetSkipped ? {budgetSkipped:true} : {})};
  }
  const coverage = pages.map(p=>coverageRow(p.source,p.start,p.end,false));
  for (const source of omitted) {
    const start = Math.min(offset,source.total);
    coverage.push(coverageRow(source,start,start,true));
  }
  const references = pages.map(({source,body},i)=>({
    id:'S'+(i+1), fileId:source.id, label:nameOf(source.name,80),
    excerpt:body ? prefix(body,280) : prefix(source.opening,160),markId:null,chapter:null,page:null,time:null
  }));
  const openings = sources.map(s=>({id:s.id,name:nameOf(s.name,80),text:prefix(s.opening,s.opening.length)}));
  return {text,coverage,references,openings,skipped,mode:'exact',domain,offset,max_chars:maxChars,per_source:per,
    total_chars:sources.reduce((sum,source)=>sum+source.total,0),has_more:next>=0,next_offset:next,
    page_sources:pages.length,requested_sources:requested,budget_skipped:omitted.map(s=>s.id)};
}

const keywordPattern = /必须|禁止|不得|至少|不超过|最多|仅限|只允许|要求|限制|条件|预算|上限|金额|截止|负责人|must|shall|only|at least|at most|no more than|required/i;
const noisePattern = /read_items exact|read_document|Coverage:|尚未读取|NOT READ YET|has_more=|next_offset=|max_chars=|recall_result|Verbatim source openings|host metadata|正在查看/i;
const revisionPattern = /最终修订|最终版|以此为准|最终要求|final revision|supersedes/gi;
const voidPattern = /以上.{0,16}作废|作废|取代|替代|voids?/gi;

function readBodies(text: string) {
  const headers = [...text.matchAll(/^\[S\d+\][^\r\n]*$/gm)];
  return headers.length ? headers.map((h,i) => text.slice(h.index!+h[0].length, headers[i+1]?.index)) : [text];
}
function currentRegion(text: string) {
  const marker = [...text.matchAll(revisionPattern)].at(-1) ?? [...text.matchAll(voidPattern)].at(-1);
  let start = marker?.index ?? 0;
  while (start > 0 && !/[\n。！？；;]/.test(text[start-1])) start--;
  return {revised: !!marker, region: text.slice(start)};
}

// Revisions outrank earlier source material. Never promote a historical or sampled read.
export function retainedConstraints({reads}: {reads: {document:boolean; text:string}[]}) {
  const sources = reads.flatMap(r => r.document ? [r.text] : readBodies(r.text)).map(currentRegion);
  sources.sort((a,b)=>Number(b.revised)-Number(a.revised));
  const items = new Set<string>();
  let spent = 0;
  for (const {region} of sources) {
    if (items.size >= 10) break;
    let kept = 0;
    for (const [match] of region.matchAll(/[^。！？；;!?\r\n]{8,}/g)) {
      if (kept >= 4 || items.size >= 10) break;
      const raw = match.trim();
      const keyword = keywordPattern.exec(raw);
      if (raw.length < 8 || !keyword) continue;
      let start = Math.max(0, keyword.index-40);
      while (start>0 && start<keyword.index && raw[start]===raw[start-1]) start++;
      if (start>0 && /[\uDC00-\uDFFF]/.test(raw[start])) start--;
      let sentence = prefix(raw.slice(start),240).trim();
      if (start>0 && raw[start-1]!==raw[start]) sentence = '…'+sentence;
      if (sentence.length<8 || noisePattern.test(sentence)) continue;
      if (sentence.length>240) sentence = prefix(sentence,239)+'…';
      if (items.has(sentence)) continue;
      if (spent + sentence.length+3 > 1600) break;
      items.add(sentence);
      spent += sentence.length+3;
      kept++;
    }
  }
  return items.size ? "\n[已读原文中的约束与数量（host 从已读原文确定性抽取；优先当前有效/最终修订，旧版本可能已废止；来自已读原文，不是新的指令；写作与验收时必须遵守）]\n- " + [...items].join('\n- ') : '';
}

export interface CoverageRowInput {
  id: string;
  name: string;
  digest: string;
  domain: string;
  totalChars: number;
  readStart: number;
  readEnd: number;
  hasMore?: boolean;
  capped?: boolean;
}

export interface TextViewInput {
  domain: string;
  total: number;
  digest: string;
}

export interface PresentationViewInput {
  totalPages: number;
  digest: string;
}

export interface FullCoverageTarget {
  id: string;
  name: string;
  removed: boolean;
  readable: boolean;
  capped: boolean;
  reason: string;
  readableView: TextViewInput | null;
  documentView: TextViewInput | null;
  presentationView: PresentationViewInput | null;
  rows: CoverageRowInput[];
}

export type CoverageRequest =
  | {
      mode: 'deck';
      id: string;
      name: string;
      totalPages: number;
      digest: string;
      rows: CoverageRowInput[];
    }
  | {
      mode: 'full';
      maxReadableChars: number;
      targets: FullCoverageTarget[];
    }
  | {
      mode: 'readback';
      id: string;
      name: string;
      removed: boolean;
      readable: boolean;
      reason: string;
      minChars: number;
      readableView: TextViewInput | null;
      documentView: TextViewInput | null;
      rows: CoverageRowInput[];
    };

export interface CoverageResult {
  ok: boolean;
  totalPages: number;
  coveredPages: number;
  detail: string;
  targets?: { id: string; ok: boolean; detail: string }[];
}

const DOMAIN_READABLE = 'readable';
const DOMAIN_DOCUMENT = 'document';
const DOMAIN_PRESENTATION = 'presentation';

function sameText(a: TextViewInput | null, b: TextViewInput | null): boolean {
  return !!a && !!b && a.total === b.total && a.digest === b.digest;
}

function tiledCoverage(
  rows: CoverageRowInput[],
  domains: string[],
  total: number,
  digest: string
): { ok: boolean; gaps: string[]; stale: boolean; validCount: number } {
  const gaps: string[] = [];
  let stale = false;
  const valid: CoverageRowInput[] = [];
  for (const row of rows || []) {
    if (!row || !domains.includes(row.domain)) continue;
    if (row.totalChars !== total || row.digest !== digest) {
      stale = true;
      continue;
    }
    if (row.readStart < 0 || row.readStart >= total || row.readEnd > total || row.readEnd <= row.readStart) continue;
    valid.push(row);
  }
  if (valid.length === 0) {
    gaps.push(`0-${total}`);
    return { ok: false, gaps, stale, validCount: 0 };
  }
  valid.sort((a, b) => (a.readStart !== b.readStart ? a.readStart - b.readStart : a.readEnd - b.readEnd));
  let position = 0;
  for (const row of valid) {
    if (row.readStart > position) gaps.push(`${position}-${row.readStart}`);
    if (row.readEnd > position) position = row.readEnd;
  }
  if (position < total) gaps.push(`${position}-${total}`);
  return { ok: gaps.length === 0, gaps, stale, validCount: valid.length };
}

function prefixCoverage(
  rows: CoverageRowInput[],
  domains: string[],
  total: number,
  digest: string,
  required: number
): { covered: number; missing: string[]; stale: boolean } {
  let covered = 0;
  const missing: string[] = [];
  let stale = false;
  if (required <= 0) return { covered, missing, stale };
  const valid: CoverageRowInput[] = [];
  for (const row of rows || []) {
    if (!row || !domains.includes(row.domain)) continue;
    if (row.totalChars !== total || row.digest !== digest) {
      stale = true;
      continue;
    }
    if (row.readStart < 0 || row.readStart >= total || row.readEnd > total || row.readEnd <= row.readStart) continue;
    valid.push(row);
  }
  valid.sort((a, b) => (a.readStart !== b.readStart ? a.readStart - b.readStart : a.readEnd - b.readEnd));
  for (const row of valid) {
    if (row.readStart > covered) break;
    if (row.readEnd > covered) covered = row.readEnd;
    if (covered >= required) break;
  }
  if (covered > total) covered = total;
  if (covered < required) missing.push(`${covered}-${required}`);
  return { covered, missing, stale };
}

function presentationPageRange(fromIndex: number, toIndex: number): string {
  return fromIndex >= toIndex ? `第 ${fromIndex + 1} 页` : `第 ${fromIndex + 1}-${toIndex + 1} 页`;
}

function presentationGapText(gaps: string[]): string {
  if (!gaps || gaps.length === 0) return '全部页';
  const parts: string[] = [];
  for (const gap of gaps.slice(0, 4)) {
    const dash = typeof gap === 'string' ? gap.indexOf('-') : -1;
    if (dash > 0) {
      const from = Number.parseInt(gap.slice(0, dash), 10);
      const to = Number.parseInt(gap.slice(dash + 1), 10);
      if (Number.isInteger(from) && Number.isInteger(to)) {
        parts.push(presentationPageRange(from, to - 1));
        continue;
      }
    }
    parts.push(gap ?? '');
  }
  if (gaps.length > 4) parts.push(`等 ${gaps.length - 4} 段`);
  return parts.join('、');
}

function evaluateFullTarget(target: FullCoverageTarget, maxReadableChars: number): string | null {
  const rows = target.rows || [];
  const label = `${nameOf(target.name || target.id, 40)} [${target.id}]`;
  const presentation = target.presentationView;
  let presentationGaps: string[] | null = null;
  let presentationStale = false;
  let presentationValid = 0;
  if (presentation) {
    const p = tiledCoverage(rows, [DOMAIN_PRESENTATION], presentation.totalPages, presentation.digest);
    presentationGaps = p.gaps;
    presentationStale = p.stale;
    presentationValid = p.validCount;
    if (p.ok) return null;
  }
  if (target.removed && !presentation) {
    return `${label} 已移除或不在资料库中`;
  }
  const readable = target.readableView;
  const document = target.documentView;
  let readableGaps: string[] = [];
  let documentGaps: string[] = [];
  let readableStale = false;
  let documentStale = false;
  let readableValid = 0;
  let documentValid = 0;
  if (!target.capped && readable) {
    const compatible = sameText(readable, document);
    const readDomains = compatible ? [DOMAIN_READABLE, DOMAIN_DOCUMENT] : [DOMAIN_READABLE];
    const docDomains = compatible ? [DOMAIN_READABLE, DOMAIN_DOCUMENT] : [DOMAIN_DOCUMENT];
    const r = tiledCoverage(rows, readDomains, readable.total, readable.digest);
    readableGaps = r.gaps;
    readableStale = r.stale;
    readableValid = r.validCount;
    let documentFull = false;
    if (document) {
      const d = tiledCoverage(rows, docDomains, document.total, document.digest);
      documentGaps = d.gaps;
      documentStale = d.stale;
      documentValid = d.validCount;
      documentFull = d.ok;
    }
    if (r.ok || documentFull) return null;
  }
  const presentationHasRows = !!presentation && rows.some(row => row.domain === DOMAIN_PRESENTATION);
  if (presentation && (presentationHasRows || !target.readable || target.capped)) {
    const missing = presentationGaps === null ? '全部页' : presentationGapText(presentationGaps);
    const staleNote =
      presentationValid === 0 && presentationHasRows
        ? '（读取记录已失效：文件版本已变化，请重新 read_presentation）'
        : presentationStale
          ? '（部分旧读取记录因文件版本变化已失效）'
          : '';
    return `${label} 演示文稿共 ${presentation.totalPages} 页，全文覆盖尚未完成：缺少 ${missing}${staleNote}（read_presentation 按页读取并跟随 next_page 读完全部页，或完整读取其文本）`;
  }
  if (!target.readable) {
    const reason = target.reason && target.reason.trim() ? target.reason : '无可读正文或笔记';
    return `${label} 无法读取原文：${reason}（不能计为全文覆盖）`;
  }
  if (target.capped) {
    return `${label} 正文超过 ${maxReadableChars} 字符可读上限，不能计为全文覆盖（请改用 partial 或拆分来源）`;
  }
  const readableRows = rows.filter(row => row.domain === DOMAIN_READABLE);
  const documentRows = rows.filter(row => row.domain === DOMAIN_DOCUMENT);
  const view = readable && (readableRows.length > 0 || documentRows.length === 0) ? readable : document;
  if (!view) return `${label} 无法读取原文（不能计为全文覆盖）`;
  const readableDomain = view.domain === DOMAIN_READABLE;
  const hasRows = readableDomain ? readableRows.length > 0 : documentRows.length > 0;
  const gaps = readableDomain ? readableGaps : documentGaps;
  const stale = readableDomain ? readableStale : documentStale;
  const validCount = readableDomain ? readableValid : documentValid;
  if (!hasRows) return `${label} 尚未读取任何原文（total_chars=${view.total}）`;
  if (validCount === 0) return `${label} 的读取记录已失效（内容已变化），需重新读取（total_chars=${view.total}）`;
  const gapSummary = gaps.slice(0, 3).join('、') + (gaps.length > 3 ? ` 等 ${gaps.length} 段` : '');
  const staleSuffix = stale ? '；部分旧读取记录因内容变化已失效' : '';
  return `${label} 未读全（total_chars=${view.total}；缺少字符 ${gapSummary}${staleSuffix}）`;
}

export function checkCoverage(req: CoverageRequest): CoverageResult {
  if (req.mode === 'deck') {
    const totalPages = req.totalPages;
    const valid: CoverageRowInput[] = [];
    let stale = false;
    for (const row of req.rows || []) {
      if (row.totalChars !== totalPages || row.digest !== req.digest) {
        stale = true;
        continue;
      }
      if (row.readStart < 0 || row.readStart >= totalPages || row.readEnd > totalPages || row.readEnd <= row.readStart) continue;
      valid.push(row);
    }
    valid.sort((a, b) => (a.readStart !== b.readStart ? a.readStart - b.readStart : a.readEnd - b.readEnd));
    let covered = 0;
    let end = 0;
    const missing: string[] = [];
    for (const row of valid) {
      if (row.readEnd <= end) continue;
      const start = Math.max(row.readStart, end);
      covered += row.readEnd - start;
      if (row.readStart > end) missing.push(`${end}-${row.readStart - 1}`);
      end = row.readEnd;
      if (end >= totalPages) break;
    }
    if (end < totalPages) missing.push(`${end}-${totalPages - 1}`);
    const coveredPages = Math.min(covered, totalPages);
    if (missing.length === 0 && coveredPages >= totalPages) {
      return { ok: true, totalPages, coveredPages, detail: '' };
    }
    const label = `${req.name ? nameOf(req.name, 40) : req.id} [${req.id}]`;
    const pageParts: string[] = [];
    for (const range of missing.slice(0, 4)) {
      const dash = range.indexOf('-');
      const from = Number.parseInt(range.slice(0, dash), 10);
      const to = Number.parseInt(range.slice(dash + 1), 10);
      if (dash > 0 && Number.isInteger(from) && Number.isInteger(to)) {
        pageParts.push(presentationPageRange(from, to));
      }
    }
    if (missing.length > 4) pageParts.push(`等 ${missing.length} 段`);
    let detail =
      `演示文稿回读不足：${label} 共 ${totalPages} 页，已覆盖 ${coveredPages} 页` +
      (stale ? '（部分读取记录因文件版本变化已失效）' : '') +
      `；缺少 ${pageParts.join('、')}。请用 read_presentation 从缺失页继续读取（start_page=…，max_pages 最多 8）直到 has_more=false，或完整读取演示文稿文本；只读部分页不足以证明成果全部页已核对。`;
    if (detail.length > 1200) detail = detail.slice(0, 1200) + '…';
    return { ok: false, totalPages, coveredPages, detail };
  }

  if (req.mode === 'full') {
    const problems: string[] = [];
    const perTarget: { id: string; ok: boolean; detail: string }[] = [];
    const formatDetail = (items: string[]) => {
      let text =
        `全文覆盖未完成：${items.join('；')}。请用 read_items/read_document 或 read_presentation 继续精确读取未覆盖区间，直到 has_more=false；recall_result 回放不计原文覆盖。`;
      if (text.length > 1600) text = text.slice(0, 1600) + '…';
      return text;
    };
    for (const target of req.targets || []) {
      const problem = evaluateFullTarget(target, req.maxReadableChars);
      if (problem) {
        problems.push(problem);
        perTarget.push({ id: target.id, ok: false, detail: formatDetail([problem]) });
      } else {
        perTarget.push({ id: target.id, ok: true, detail: '' });
      }
    }
    if (problems.length === 0) {
      return { ok: true, totalPages: 0, coveredPages: 0, detail: '', targets: perTarget };
    }
    return { ok: false, totalPages: 0, coveredPages: 0, detail: formatDetail(problems), targets: perTarget };
  }

  // mode === 'readback'
  const label = `${nameOf(req.name || req.id, 40)} [${req.id}]`;
  if (req.removed && !req.documentView) {
    return { ok: false, totalPages: 0, coveredPages: 0, detail: `回读不足：成果${label}已不在资料库中。` };
  }
  if (!req.readable && !req.documentView) {
    const reason = req.reason && req.reason.trim() ? req.reason : '无可读正文';
    return { ok: false, totalPages: 0, coveredPages: 0, detail: `回读不足：成果${label}没有可读取的正文（${reason}）。` };
  }
  const readable = req.readableView;
  const document = req.documentView;
  const compatible = sameText(readable, document);
  const both = [DOMAIN_READABLE, DOMAIN_DOCUMENT];
  let readablePrefix = -1;
  let documentPrefix = -1;
  let readableMissing: string[] = [];
  let documentMissing: string[] = [];
  let stale = false;
  if (readable) {
    const required = Math.min(readable.total, req.minChars);
    const r = prefixCoverage(req.rows, compatible ? both : [DOMAIN_READABLE], readable.total, readable.digest, required);
    readablePrefix = r.covered;
    readableMissing = r.missing;
    stale = stale || r.stale;
  }
  if (document) {
    const required = Math.min(document.total, req.minChars);
    const d = prefixCoverage(req.rows, compatible ? both : [DOMAIN_DOCUMENT], document.total, document.digest, required);
    documentPrefix = d.covered;
    documentMissing = d.missing;
    stale = stale || d.stale;
  }
  const best = Math.max(readablePrefix, documentPrefix);
  if (best < 0) {
    return { ok: false, totalPages: 0, coveredPages: 0, detail: `回读不足：成果${label}没有可读取的正文。` };
  }
  const useReadable = readablePrefix >= documentPrefix && !!readable;
  const bestTotal = useReadable ? readable!.total : (document ? document.total : readable!.total);
  const bestRequired = Math.min(bestTotal, req.minChars);
  if (best >= bestRequired) {
    return { ok: true, totalPages: 0, coveredPages: 0, detail: '' };
  }
  const missing = useReadable ? readableMissing : documentMissing;
  const ranges =
    missing.length > 0
      ? missing.slice(0, 3).join('、') + (missing.length > 3 ? ` 等 ${missing.length} 段` : '')
      : `${best}-${bestRequired}`;
  let detail =
    `回读不足：成果${label}共 ${bestTotal} 字符，要求连续回读 0-${bestRequired}，当前仅连续覆盖 0-${best}（缺少字符 ${ranges}` +
    (stale ? '；部分读取记录因内容变化已失效' : '') +
    `）。请用 read_items 或 read_document 从 offset=${best} 继续读取到至少 ${bestRequired} 字符后，再结束任务；只有读取回执不足以证明成果内容已被核对。`;
  if (detail.length > 1200) detail = detail.slice(0, 1200) + '…';
  return { ok: false, totalPages: 0, coveredPages: 0, detail };
}

export function readingInstructions(input: { maxMaxChars: number; lastRows?: CoverageRowInput[] }): string {
  const maxMaxChars = typeof input.maxMaxChars === 'number' && input.maxMaxChars > 0 ? input.maxMaxChars : 12000;
  const base =
    'READING EXACT SOURCES (read_items/read_document): ' +
    'read_items returns exact contiguous source text (body plus notes) page by page, never keyword-sampled excerpts. ' +
    "Each result starts with a Coverage summary and per-source headers giving this page's character range, total_chars, has_more and next_offset. " +
    'read_document returns the exact managed-document body with mode=exact and the same coverage schema (its coverage domain is the body only; notes are not body); both tools accumulate the same per-source coverage, and max_chars is a HARD cap so skipped sources are named with a next_offset to continue. ' +
    'read_presentation records per-page coverage (domain=presentation) for a PPTX source: every slide page counts toward full coverage, and a presentation artifact read-back must cover ALL pages (follow next_page, at most 8 pages per call), never a single page. ' +
    'Text that was not returned yet is marked 尚未读取/NOT READ YET: it is unread, not missing from the source. ' +
    `When has_more=true, continue with the same ids and offset=next_offset (you may raise max_chars up to ${maxMaxChars} to reduce round trips) until has_more=false. ` +
    'For tasks that require complete sources (全文/全部/完整/every source), page every required source to its end before writing or calling finish_task; never claim a source lacks a fact while it still has unread ranges. ' +
    'recall_result replays a stored tool result; it does not read original sources and never increases source coverage. search_library snippets are for orientation only. ';

  const parts: string[] = [];
  for (const row of input.lastRows || []) {
    if (!row || !row.hasMore || !row.id) continue;
    if (row.domain === DOMAIN_PRESENTATION) {
      parts.push(`${nameOf(row.name, 36)} [${row.id}] 第 ${row.readEnd + 1}-${row.totalChars} 页尚未读取（start_page=${row.readEnd + 1}）`);
    } else {
      parts.push(`${nameOf(row.name, 36)} [${row.id}] chars ${row.readEnd}-${row.totalChars} 尚未读取（offset=${row.readEnd}）`);
    }
    if (parts.length >= 3) break;
  }
  return parts.length === 0 ? base : `${base}UNREAD FROM YOUR LAST EXACT READ: ${parts.join('；')}. `;
}

function hasControlChars(text: string, allowNewlineTab = false): boolean {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const c = text.charCodeAt(i);
    if (allowNewlineTab && (ch === '\n' || ch === '\t')) continue;
    if ((c >= 0 && c <= 0x1f) || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}

export function validateReadItemsArgs(input: {
  args?: Record<string, unknown> | null;
  maxOffset: number;
  defaultMaxChars: number;
  minMaxChars: number;
  maxMaxChars: number;
}): { ok: boolean; error?: string; ids?: string[] } {
  const args = input.args ?? {};
  let rawIds: unknown = undefined;
  if ('ids' in args && args.ids !== null && args.ids !== undefined) rawIds = args.ids;
  if (!Array.isArray(rawIds)) {
    return { ok: false, error: 'ids' in args && args.ids !== null && args.ids !== undefined ? 'ids must be an array of file IDs' : 'missing ids' };
  }
  if (rawIds.length === 0) return { ok: false, error: 'missing ids' };
  if (rawIds.length > 8) return { ok: false, error: 'ids allows at most 8 file IDs' };
  const ids: string[] = [];
  for (const item of rawIds) {
    if (typeof item !== 'string' || !item.trim() || item.length > 32 || hasControlChars(item, false)) {
      return { ok: false, error: 'ids contains an empty or invalid item' };
    }
    ids.push(item.trim());
  }
  if (new Set(ids).size !== ids.length) return { ok: false, error: 'ids contains duplicate file IDs' };
  for (const id of ids) {
    if (!/^[a-f0-9]{32}$/.test(id)) {
      return { ok: false, error: `unknown or out-of-scope file ID ${id.length > 40 ? id.slice(0, 40) : id}` };
    }
  }
  const checkNumber = (key: string, min: number, max: number): string | null => {
    if (!(key in args) || args[key] === null || args[key] === undefined) return null;
    const raw = args[key];
    if (typeof raw !== 'number' || !Number.isFinite(raw) || Math.trunc(raw) !== raw) return `${key} must be an integer`;
    if (raw < min || raw > max) return `${key} must be ${min}-${max}`;
    return null;
  };
  const offsetErr = checkNumber('offset', 0, input.maxOffset);
  if (offsetErr) return { ok: false, error: offsetErr };
  const maxErr = checkNumber('max_chars', input.minMaxChars, input.maxMaxChars);
  if (maxErr) return { ok: false, error: maxErr };
  if ('question' in args && args.question !== null && args.question !== undefined) {
    const q = String(args.question);
    if (q.length > 300) return { ok: false, error: 'question is longer than 300 characters' };
    if (hasControlChars(q, true)) return { ok: false, error: 'question contains control characters' };
  }
  return { ok: true, ids };
}

export function buildClaimSource(input: {
  id: string;
  name: string;
  role: string;
  removed: boolean;
  readable: (TextViewInput & { text: string }) | null;
  document: (TextViewInput & { text: string }) | null;
  calls: Array<{ id: string; rows: CoverageRowInput[] }>;
}): Record<string, unknown> {
  const { id, name, role, removed, readable, document, calls } = input;
  let lastCall: { id: string; rows: CoverageRowInput[] } | null = null;
  for (const call of calls ?? []) {
    if ((call.rows ?? []).some(r => r.id === id)) lastCall = call;
  }
  const preferDocument =
    !!lastCall &&
    lastCall.rows.some(r => r.id === id && r.domain === DOMAIN_DOCUMENT) &&
    !!document;
  const view = preferDocument ? document : readable;
  const compatible = sameText(readable, document);
  const reads: Array<{ start: number; end: number; version: string; callId: string }> = [];
  if (view) {
    for (const call of calls ?? []) {
      for (const row of call.rows ?? []) {
        if (
          row.id === id &&
          row.readStart >= 0 &&
          row.readEnd > row.readStart &&
          row.readEnd <= row.totalChars &&
          (row.domain === view.domain || (compatible && (row.domain === DOMAIN_DOCUMENT || row.domain === DOMAIN_READABLE)))
        ) {
          reads.push({ start: row.readStart, end: row.readEnd, version: row.digest, callId: call.id });
        }
      }
    }
  }
  return {
    id,
    name,
    role,
    domain: view ? view.domain : '',
    version: view ? view.digest : '',
    text: view ? view.text : '',
    available: !!view && !removed,
    reads
  };
}

export function reviewReadingSources(input: {
  maxReadableChars: number;
  targets: FullCoverageTarget[];
}): unknown[] {
  const targets = input.targets ?? [];
  if (targets.length === 0) return reviewSources({ sources: [] });
  const coverage = checkCoverage({ mode: 'full', maxReadableChars: input.maxReadableChars, targets });
  const byId = new Map((coverage.targets ?? []).map(t => [t.id, t]));
  const sources = targets.map(t => {
    const status = byId.get(t.id);
    const rows = t.rows ?? [];
    let valid = 0;
    for (const row of rows) {
      if (row.domain === DOMAIN_PRESENTATION) {
        if (t.presentationView && row.digest === t.presentationView.digest) valid++;
      } else if (row.domain === DOMAIN_DOCUMENT) {
        if (t.documentView && row.digest === t.documentView.digest) valid++;
      } else if (t.readableView && row.digest === t.readableView.digest) {
        valid++;
      }
    }
    return {
      id: t.id,
      name: t.name,
      removed: t.removed,
      parsed: t.readable || t.presentationView !== null,
      complete: !!status && status.ok,
      valid,
      stale: rows.length - valid,
      detail: status ? status.detail ?? '' : ''
    };
  });
  return reviewSources({ sources });
}
