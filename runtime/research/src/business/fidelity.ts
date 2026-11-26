import { rangeCovered, type EvidenceSource } from './evidence.ts';

type Location = { line?: number; page?: number; shapeId?: string };
export type FidelityRow = Location & { text: string };
export type FidelityBasis = { sourceId: string; sourceName: string; sourceVersion: string; quote: string; line: number; readCallIds: string[] };
export type FidelityIssue = Location & { message: string; basis: FidelityBasis };

type CoveredSpan = { text: string; basis: FidelityBasis };
type SequenceStep = { step: string; basis: FidelityBasis };
type Restriction = { target: string; stems: string[]; basis: FidelityBasis };

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const sequenceConnectors = /(?:先|首先|第一步[：: ]*)\s*[^、，,；;。！？\s]{2,14}(?:\s*[、，,]\s*(?:再|然后|接着|其次|后|最后|最终|第[二三四五六七八九十\d]+步[：: ]*)\s*[^、，,；;。！？\s]{2,14})+/gu;
const sequenceEnumerated = /([^。！？；;：:\r\n]{2,14}(?:\s*[、，,]\s*[^。！？；;：:\r\n]{2,14}){1,5})\s*(?:分(?:为)?\s*)?[二两三四五六七八九十\d]+\s*(?:步|个?步骤|个?阶段|个?环节)/gu;
const connectorLead = /^(?:先|首先|再|然后|接着|其次|后|最后|最终|第[一二三四五六七八九十\d]+步[：: ]*)/u;
const enumeratedLead = /^(?:(?:工作|流程|过程|任务|活动|作业|执行|操作)?(?:分为?|包括|按|依次为|依次进行|顺序为|顺序固定为)|共)/u;
const lightVerb = /^(?:做|进行|开展)(?=.{2,})/u;

const stageUncertain = /未(?:确认|记载|说明|给出|定|完成|进入|开始|到|达|明确)|尚未|待确认|待核实|待定|不等于|不是|并非|不能(?:认定|推断|视为|写成|当作)|不得(?:认定|推断|视为|写成|当作)|不要|禁止|是否|还是|若|如果|假设|建议|拟|核实|核对|(?:请|需|须|应|要)\s*(?:说明|写明|注明|标注|记录|标明|明确)|完成情况|进展情况|进度(?:未知|未明|待核|待确认)|不作推定/u;
const stagePrefixGuard = /(?:未|尚|不|非|在|若|如|如果|是否|待|后再|完成后再|通过后再)\s*$/u;
const stageSuffixGuard = /^\s*(?:后|之前|以前|前|时|情况|与否|状态|好)/u;

const restrictionPattern = /(?:禁止|严禁|不得|不要|勿|切勿|不)\s*(?:登记|记录|收集|采集|填写|留存|公开|披露|抄录)\s*([^。！？；;\r\n，,]{2,20})/u;
const headingLine = /^(?:#{1,6}\s+|(?:第[一二三四五六七八九十百\d]+[章节]|[一二三四五六七八九十百]+[、.．]|[（(][一二三四五六七八九十百\d]+[）)]|\d+(?:\.\d+)*[.．、]\s+)\S)/u;
const suggestionIntro = /以下[^。！？\r\n]{0,16}(?:为|属)[^。！？\r\n]{0,8}(?:拟定)?建议|具体工作项为本报告建议|为本报告建议[，,]尚待确认/u;
const restrictionContextCue = /记录限制|登记限制|记录红线|隐私|禁止(?:登记|记录|收集|采集|填写|公开)|不得(?:登记|记录|收集|采集|填写|公开)|不收集|不登记|不记录/u;
const ruleHedge = /建议|拟定|供参考|仅供参考|示例|待确认|待定|待核实|未规定|未明确|未涉及|未说明|尚待|另行确认|请示|核定后|确认后再|如与.{0,12}冲突|不提供细则|是否/u;

const fieldWhitelist = /(?:可(?:登记|记录|采集|收集)|登记|记录|采集|收集)\s*(?:范围|字段|信息|内容|项目)\s*(?:仅?限于|只限于|限于|仅限|只限|仅包括|只包括|只能(?:填写|登记|记录|采集|收集))|(?:登记表?|记录表?|台账)\s*(?:仅限|只限|只能|仅可|只可)\s*(?:填写|登记|记录|采集|收集|保留)/u;
const groundedWhitelist = /(?:可(?:登记|记录|采集|收集)|登记|记录|采集|收集)\s*(?:范围|字段|信息|内容|项目)\s*(?:仅?限于|只限于|限于|仅限|只限|仅包括|只包括)|(?:仅限|只限|只能|允许)\s*(?:填写|登记|记录|采集|收集)/u;
const collateralPolicy = /(?:(抵押|押证|扣留|暂扣|收押|留置|押金|担保|罚款|追责|处分|问责)[^。！？；;\r\n，,]{0,16}(?:应予拒绝|一律拒绝|须拒绝|必须拒绝|予以拒绝|不得|禁止|须|必须|应|一律)|(?:应予拒绝|一律拒绝|须拒绝|必须拒绝|予以拒绝|不得|禁止|须|必须|一律)\s*[^。！？；;\r\n，,]{0,12}(抵押|押证|扣留|暂扣|收押|留置|押金|担保|罚款|追责|处分|问责))/u;
const verificationPolicy = /(?:身份|证件|原件)\s*(?:核验|查验|核对|验证)\s*(?:只做|仅做|须|必须|一律|应当?|仅限|只能)|(?:须|必须|一律|只做|仅做|只能)\s*(?:当面|现场)?\s*(?:核验|查验|查验原件|核验证件)/u;
const disposalPolicy = /(?:登记|记录|台账|信息|资料|表格|纸面材料|隐私)\s*[^。！？；;\r\n，,]{0,12}(?:须|必须|一律|应当?|仅限)\s*(?:每日|当日|定时|限期|统一)?\s*(销毁|粉碎|加密|加锁|专人保管|封存|报批|备案|留存\d+)/u;

function coveredSourceSpans(sources: EvidenceSource[], splitPattern: RegExp): CoveredSpan[] {
  const spans: CoveredSpan[] = [];
  for (const source of sources) {
    if (!source.available || source.role === 'artifact') continue;
    const reads = source.reads.filter(row => row.version === source.version).sort((a, b) => a.start - b.start);
    if (!reads.length) continue;
    let offset = 0, lineNumber = 0;
    for (const line of source.text.split('\n')) {
      lineNumber++;
      for (const part of line.matchAll(splitPattern)) {
        const text = part[0], start = offset + part.index, end = start + text.length;
        if (!rangeCovered(start, end, reads)) continue;
        spans.push({ text, basis: {
          sourceId: source.id, sourceName: source.name, sourceVersion: source.version,
          quote: text.trim().slice(0, 160), line: lineNumber,
          readCallIds: [...new Set(reads.filter(row => row.start < end && row.end > start).map(row => row.callId))]
        } });
      }
      offset += line.length + 1;
    }
  }
  return spans;
}

function coveredText(sources: EvidenceSource[]): string {
  const chunks: string[] = [];
  for (const source of sources) {
    if (!source.available || source.role === 'artifact') continue;
    const reads = source.reads.filter(row => row.version === source.version).sort((a, b) => a.start - b.start);
    for (const row of reads) {
      const start = Math.max(0, row.start), end = Math.min(source.text.length, row.end);
      if (end > start) chunks.push(source.text.slice(start, end));
    }
  }
  return chunks.join('\n');
}

function extractSteps(sources: EvidenceSource[]): SequenceStep[] {
  const results: SequenceStep[] = [];
  const seen = new Set<string>();
  const record = (raw: string, basis: FidelityBasis) => {
    const clean = raw.trim().replace(/^[「“"]|[」”"]$/g, '');
    if (clean.length < 2 || clean.length > 14) return;
    const variants = [clean];
    const stripped = clean.replace(lightVerb, '');
    if (stripped !== clean && stripped.length >= 2) variants.push(stripped);
    for (const step of variants) {
      if (seen.has(step)) continue;
      seen.add(step);
      results.push({ step, basis });
    }
  };
  for (const span of coveredSourceSpans(sources, /[^。！？；;\r\n]+/gu)) {
    for (const match of span.text.matchAll(sequenceConnectors)) {
      const parts = match[0].split(/[、，,]+/u).map(item => item.trim().replace(connectorLead, '').trim());
      for (const item of parts) record(item, span.basis);
    }
    for (const match of span.text.matchAll(sequenceEnumerated)) {
      const parts = match[1].split(/[、，,]+/u).map((item, index) => {
        const trimmed = item.trim();
        return index === 0 ? trimmed.replace(enumeratedLead, '').trim() : trimmed;
      });
      for (const item of parts) record(item, span.basis);
    }
  }
  return results;
}

function isStageAssertion(clause: string, step: string): boolean {
  if (!clause.includes(step) || stageUncertain.test(clause)) return false;
  const quoted = '(?:「|“|")?' + escapeRegex(step) + '(?:」|”|")?';
  const patterns = [
    new RegExp('(?:现阶段|当前|目前|现在|本班|现场)\\s*(?:进度\\s*)?(?:已(?:经)?\\s*)?(?:处于|处在|停在|停留在|进入|推进到|进展到|达到|到达|到|位于|正处于|正在)\\s*' + quoted + '(?:\\s*(?:阶段|环节|步骤))?', 'u'),
    new RegExp('进度\\s*(?:已(?:经)?\\s*)?(?:停在|停留在|到达|达到|到|进入|推进到|处于|处在|位于|为)\\s*' + quoted + '(?:\\s*(?:阶段|环节|步骤))?', 'u'),
  ];
  if (step.length >= 3) {
    patterns.push(new RegExp('(?:已经|已)\\s*(?:到|到达|达到|进入|推进到|处于|完成|做完)\\s*' + quoted + '(?:\\s*(?:阶段|环节|步骤))?', 'u'));
  } else {
    patterns.push(new RegExp('(?:已经|已)\\s*(?:完成|做完)\\s*' + quoted, 'u'));
    patterns.push(new RegExp('(?:已经|已|正)\\s*(?:到|到达|达到|进入|推进到|处于|处在)\\s*' + quoted + '\\s*(?:阶段|环节|步骤)', 'u'));
  }
  for (const pattern of patterns) {
    const match = pattern.exec(clause);
    if (!match) continue;
    const before = clause.slice(0, match.index), after = clause.slice(match.index + match[0].length);
    if (stagePrefixGuard.test(before) || stageSuffixGuard.test(after)) continue;
    return true;
  }
  return false;
}

export function reviewStageProgress(rows: FidelityRow[], sources: EvidenceSource[], userInstructions: string[]): FidelityIssue[] {
  const steps = extractSteps(sources);
  if (!steps.length) return [];
  const sourceClauses = coveredSourceSpans(sources, /[^。！？；;\r\n，,（）()]+/gu).map(span => span.text);
  const userClauses = userInstructions.flatMap(text => [...text.matchAll(/[^。！？；;\r\n，,（）()]+/gu)].map(m => m[0]));
  const unconfirmed = steps.filter(({ step }) =>
    !sourceClauses.some(clause => isStageAssertion(clause, step)) &&
    !userClauses.some(clause => isStageAssertion(clause, step))
  );
  if (!unconfirmed.length) return [];
  const issues: FidelityIssue[] = [];
  for (const row of rows) {
    for (const part of row.text.matchAll(/[^。！？；;\r\n，,（）()]+/gu)) {
      const clause = part[0].trim();
      if (!clause) continue;
      const hit = unconfirmed.find(({ step }) => isStageAssertion(clause, step));
      if (!hit) continue;
      issues.push({ line: row.line, page: row.page, shapeId: row.shapeId, basis: hit.basis,
        message: '进度阶段说法「' + clause.slice(0, 150) + '」需要核对。已读原文《' + hit.basis.sourceName +
          '》第 ' + hit.basis.line + ' 行为「' + hit.basis.quote + '」。这段原文只给出作业顺序或阶段划分，未说明当前已推进到该阶段。请保留原顺序表述，或读取明确记录当前进度的原文。' });
      if (issues.length === 8) return issues;
    }
  }
  return issues;
}

function restrictionStems(target: string): string[] {
  const clean = target.trim().replace(/[。！？；;，,、\s]+$/u, '');
  const stems = new Set<string>();
  if (clean.length >= 2) stems.add(clean);
  const afterDe = clean.includes('的') ? clean.slice(clean.lastIndexOf('的') + 1) : clean;
  if (afterDe.length >= 2) stems.add(afterDe);
  for (const token of ['证件', '姓氏', '住址', '手机', '邮箱', '单位', '地址', '电话', '身份']) {
    if (clean.includes(token)) stems.add(token);
  }
  return [...stems];
}

function extractRestrictions(sources: EvidenceSource[]): Restriction[] {
  const found: Restriction[] = [];
  for (const span of coveredSourceSpans(sources, /[^。！？；;\r\n，,]+/gu)) {
    const match = restrictionPattern.exec(span.text);
    if (!match) continue;
    const target = match[1].trim();
    if (target.length < 2) continue;
    found.push({ target, stems: restrictionStems(target), basis: span.basis });
  }
  return found;
}

export function reviewRestrictionExpansion(rows: FidelityRow[], sources: EvidenceSource[], userInstructions: string[]): FidelityIssue[] {
  const restrictions = extractRestrictions(sources);
  if (!restrictions.length) return [];
  const grounded = coveredText(sources) + '\n' + userInstructions.join('\n');
  const allStems = [...new Set(restrictions.flatMap(item => item.stems))];
  const mentionsRestriction = (text: string) => restrictionContextCue.test(text) || allStems.some(stem => text.includes(stem));
  const slideHasRestriction = new Set<number>();
  for (const row of rows) if (row.page && mentionsRestriction(row.text)) slideHasRestriction.add(row.page);

  const issues: FidelityIssue[] = [];
  let inSuggestionBlock = false;
  let sectionRestriction = false;
  let recentRestrictionLines = 0;

  for (const row of rows) {
    const trimmed = row.text.trim();
    if (!row.page) {
      if (headingLine.test(trimmed)) {
        inSuggestionBlock = false;
        sectionRestriction = mentionsRestriction(trimmed);
        recentRestrictionLines = sectionRestriction ? 3 : 0;
      } else {
        if (suggestionIntro.test(trimmed)) inSuggestionBlock = true;
        if (mentionsRestriction(trimmed)) recentRestrictionLines = 3;
        else if (recentRestrictionLines > 0) recentRestrictionLines--;
      }
    }
    if (inSuggestionBlock) continue;
    const inContext = row.page ? slideHasRestriction.has(row.page) : (sectionRestriction || recentRestrictionLines > 0 || mentionsRestriction(trimmed));

    for (const part of row.text.matchAll(/[^。！？；;\r\n，,]+/gu)) {
      const clause = part[0].trim();
      if (!clause || ruleHedge.test(clause)) continue;

      let violation = false;
      if (fieldWhitelist.test(clause) && !groundedWhitelist.test(grounded)) {
        violation = true;
      } else if (inContext) {
        const collateral = collateralPolicy.exec(clause);
        const collateralWord = collateral?.[1] || collateral?.[2] || '';
        if (collateralWord && !grounded.includes(collateralWord)) {
          violation = true;
        } else if (verificationPolicy.test(clause) && !/核验|查验|验证|当面确认/u.test(grounded)) {
          violation = true;
        } else {
          const disposal = disposalPolicy.exec(clause);
          const disposalWord = disposal?.[1]?.replace(/\d+$/, '') || '';
          if (disposalWord && !grounded.includes(disposalWord)) violation = true;
        }
      }
      if (!violation) continue;

      const matched = restrictions.find(item => item.stems.some(stem => row.text.includes(stem))) ?? restrictions[0];
      issues.push({ line: row.line, page: row.page, shapeId: row.shapeId, basis: matched.basis,
        message: '管理规定说法「' + clause.slice(0, 150) + '」超出资料限制。已读原文《' + matched.basis.sourceName +
          '》第 ' + matched.basis.line + ' 行只写了「' + matched.basis.quote + '」，未规定该项额外管理要求或可记录字段范围。请删去未授权的规定，或改标为待确认/建议，或读取明确载明该规定的原文。' });
      if (issues.length === 8) return issues;
    }
  }
  return issues;
}
