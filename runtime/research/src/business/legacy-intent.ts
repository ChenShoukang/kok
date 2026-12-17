// Pre-v0.17 journals carry explicit bounds and source ordinals. A bare length
// used to be a suggestion. Retain that behavior when resuming an older task.
import { parseCount, type PlanningInput } from './planning.ts';

type LegacyMessage = NonNullable<PlanningInput['legacy']>[number];
interface Bounds { min: number; max: number; unit: number }

const lengthPatterns = {
  cancel: /取消.{0,6}(?:字数|长度)|不限(?:制)?(?:字数|长度)|字数不限|长度不限|长度随意|不要(?:限制)?(?:字数|长度)|不需要(?:字数|长度)(?:限制|要求)?|不限制(?:字数|长度)|无字数要求|无长度要求|字数随意|篇幅随意|长度不限/gi,
  range: /(\d{1,6})\s*(?:-|–|—|~|～|到|至)\s*(\d{1,6})\s*(?:个)?\s*(字符|汉字|单词|chars?|characters?|words?|字)/gi,
  min: /(?:(?:不少于|不低于|至少|最少|不小于)\s*(\d{1,6})\s*(?:个)?\s*(字符|汉字|单词|chars?|characters?|words?|字))|(?:(\d{1,6})\s*(?:个)?\s*(字符|汉字|单词|chars?|characters?|words?|字)\s*(?:以上|起))/gi,
  max: /(?:(?:不超过|不得超过|不能超过|不要超过|不多于|至多|最多|(?<!不)少于|(?<!不)不足)\s*(\d{1,6})\s*(?:个)?\s*(字符|汉字|单词|chars?|characters?|words?|字))|(?:(\d{1,6})\s*(?:个)?\s*(字符|汉字|单词|chars?|characters?|words?|字)\s*(?:以内|以下|之内))/gi
};

function bounds(raw: string): Bounds | null {
  let index = -1, result: Bounds | null = null;
  for (const [kind, pattern] of Object.entries(lengthPatterns)) {
    for (const match of raw.matchAll(pattern)) {
      if (match.index < index) continue;
      if (kind === 'cancel') {
        result = { min: 0, max: 0, unit: 0 };
      } else {
        const range = kind === 'range';
        const a = Number(match[1] || match[3]), b = range ? Number(match[2]) : a;
        if (!a || !b) continue;
        const unit = range ? match[3] : match[2] || match[4];
        result = {
          min: kind === 'max' ? 0 : Math.min(a, b),
          max: kind === 'min' ? 0 : Math.max(a, b),
          unit: /字符|^char/i.test(unit) ? 2 : /单词|^word/i.test(unit) ? 3 : 1
        };
      }
      index = match.index;
    }
  }
  return result;
}

const formats = {
  DOCX: /(?<![A-Za-z])(?:docx|word)(?![A-Za-z])|word\s*文档|文档\s*(?:格式\s*)?(?:为|是)?\s*word|WORD\s*格式/gi,
  MD: /(?<![A-Za-z])(?:markdown|md)(?![A-Za-z])|markdown\s*格式/gi,
  TXT: /(?<![A-Za-z])txt(?![A-Za-z])|纯文本|plain\s*text/gi
};

function format(positive: string): string {
  let last = -1, value = '';
  for (const [name, pattern] of Object.entries(formats)) {
    const match = [...positive.matchAll(pattern)].at(-1);
    if (match && match.index > last) { last = match.index; value = name; }
  }
  return value;
}

const ordinals = 'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth twenty-first twenty-second twenty-third twenty-fourth'.split(' ');
const cardinals = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const exclusive = /(?<![A-Za-z])(?:只|仅|唯独|惟独|only|solely|exclusively)(?![A-Za-z])/i;
const all = /全部|所有|全部资料|所有来源|改为全部|使用全部|all\s+(?:the\s+)?(?:sources?|documents?|files?|materials?)|every\s+(?:source|document|file)/i;

function sources(raw: string, allowed: string[]): string[] | null {
  // Null means keep the previous scope. Only an explicit selection can narrow it.
  if (exclusive.test(raw)) {
    const ids = new Set<string>();
    const take = (n: number) => { if (allowed[n - 1]) ids.add(allowed[n - 1]); };
    for (const [, value] of raw.matchAll(/第\s*([0-9]{1,2}|[一二三四五六七八九十两]{1,3})\s*(?:份|个|篇|条|项|本|册|套)/g)) take(parseCount(value));
    for (const [, value] of raw.matchAll(/\bthe\s+([a-z]+(?:[- ][a-z]+)?)\s+(?:source|document|file|material|report|one)\b/gi)) {
      const token = value.toLowerCase().replace(' ', '-');
      take(Math.max(ordinals.indexOf(token), cardinals.indexOf(token)) + 1);
    }
    for (const [, value] of raw.matchAll(/\b(?:the\s+)?([0-9]{1,2})(?:st|nd|rd|th)\s+(?:source|document|file|material|report|one)\b/gi)) take(Number(value));
    if (ids.size && ids.size < allowed.length) return [...ids];
  }
  return all.test(raw) ? allowed : null;
}

export function legacyMessage(raw: string, positive: string, allowed: string[]): LegacyMessage {
  return { length: bounds(raw), format: format(positive), sources: sources(raw, allowed) };
}

// These lookups are used by the legacy single-message diagnostic interface.
// Active task planning uses the current reducer and never launches a worker for each field.
function requestedPages(positive: string): number {
  const target = positive
    .replace(/第\s*(?:[0-9]{1,3}|[一二三四五六七八九十两]{1,3})\s*(?:页|张|片)/gi, ' ')
    .replace(/(?:阅读|读取|查看|参考|翻到|读到|看|读|read|see|view|open)\s*(?:到|至)?\s*(?:\d{1,3}|[一二三四五六七八九十两]{1,3})\s*(?:页|张|片|pages?)/gi, ' ')
    .replace(/(?:页|张|片)\s*(?:的)?\s*(?:材料|资料|文档|原文|文件|内容)/gi, ' ');
  const last = [...target.matchAll(/(?<!\d)(\d{1,3})\s*(?:页|张|片)|(?:pages?|slides?)\s*[:：=]?\s*(\d{1,3})|(\d{1,3})\s*(?:pages?|slides?)|([一二三四五六七八九十两]{1,3})\s*(?:页|张|片)/gi)].at(-1);
  return last ? Math.min(100, parseCount(last[1] || last[2] || last[3] || last[4])) : 0;
}

function chatOnly(raw: string, positive: string): boolean {
  const chat = /(?:聊天|对话|会话)(?:里|中|内)?(?:直接)?(?:回复|回答|说明|给出|告诉|发)|直接(?:在)?(?:聊天|对话|会话)|(?:仅|只)(?:在)?(?:聊天|对话|会话)|(?:仅|只)回复|直接回复|回复即可|(?:reply|answer|respond)\s+(?:only\s+)?in\s+(?:the\s+)?(?:chat|conversation)|chat[- ]only|just\s+(?:reply|answer)|reply\s+directly|answer\s+directly/i.test(raw);
  const noFile = /(?:不要|不用|不需要|无需|无须|不必|别|勿)(?:再)?(?:创建|新建|生成|保存|输出|写|导出|做)(?:为|成|到)?(?:任何|一个|一份)?(?:新)?(?:的)?(?:文件|文档|报告|成果|成品)|(?:do\s+not|don['’]t|never|without|no\s+need\s+to)\s+(?:create|save|write|export|produce)\s+(?:a\s+|an\s+|any\s+)?(?:new\s+)?(?:file|document|report|artifact)|不需要(?:任何)?文件|不用文件|(?:no|without)\s+(?:new\s+)?(?:file|document|artifact)/i.test(raw);
  if (chat && noFile) return true;
  if ((!chat && !noFile) || /修改|改成|改为|替换|修订|编辑|改写|重写|润色|排版|删除|插入|创建|新建|保存|另存|导出|写入|更新|\breplace\b|\brevise\b|\bedit\b|\brewrite\b|\bremove\b|\bdelete\b|\binsert\b|\bupdate\b|\bcreate\b|\bsave\b|\bexport\b/i.test(positive)) return false;
  return chat || !/创建|新建|生成|制作|保存|导出|写|整理|汇总|输出|create|make|build|generate|save|export|write|draft|compose|produce/i.test(positive);
}

const PRES_TOKEN =
  '(?:(?<![A-Za-z])pptx?(?![A-Za-z])|(?<![A-Za-z])powerpoint(?![A-Za-z])|power\\s*point|(?<![A-Za-z])presentations?(?![A-Za-z])|(?<![A-Za-z])slides?(?![A-Za-z])|幻灯片|演示文稿|演示稿|课件|演示)';

const NEGATED_CLAUSE =
  /(?:不要|请勿|无需|无须|不必|不得|禁止|不再|避免|勿|不用|不需要|不做|不创建|不新建|不生成|不保存|不写|不加|不改|不删|别(?=[做创写用生保改加删重忘弄动提再出换描])|\bdo\s+not\b|\bdoes\s+not\b|\bdon['’]t\b|\bnever\b|\bwithout\b|\bno\s+need\s+to\b)[^。！？；;，,.\r\n]*?(?=而是|但是|但要|instead|\bbut\b|\bhowever\b|[。！？；;，,.\r\n]|$)/gi;

const PRESENTATION_NOUN =
  /(?<![A-Za-z])pptx?(?![A-Za-z])|(?<![A-Za-z])powerpoint(?![A-Za-z])|power\s*point|(?<![A-Za-z])presentations?(?![A-Za-z])|(?<![A-Za-z])slides?(?![A-Za-z])|幻灯|演示文稿|演示稿|课件|演示/i;

const NEGATED_PRESENTATION = new RegExp(
  `(?:不要|不用|不需要|无需|无须|不必|别|勿)(?:再)?(?:做|创建|新建|生成|制作|写|输出|整理|转|导出|弄|搞)(?:任何|一个|一份)?(?:新|另一|其他|别的)?(?:的)?[^。！？；;，,.\\r\\n]{0,12}?${PRES_TOKEN}` +
    `|(?:do\\s+not|don['’]t|never)\\s+(?:make|create|build|generate|write|produce|do)\\s+(?:a\\s+|an\\s+|any\\s+)?(?:new\\s+)?(?:(?<![A-Za-z])pptx?(?![A-Za-z])|(?<![A-Za-z])presentations?(?![A-Za-z])|(?<![A-Za-z])slides?(?![A-Za-z])|deck)` +
    `|without\\s+(?:creat(?:e|ing)|mak(?:e|ing)|build(?:ing)?|generat(?:e|ing)|writ(?:e|ing)|produc(?:e|ing)|do(?:ing)?)\\s+(?:a\\s+|an\\s+|any\\s+)?(?:new\\s+)?(?:(?<![A-Za-z])pptx?(?![A-Za-z])|(?<![A-Za-z])presentations?(?![A-Za-z])|(?<![A-Za-z])slides?(?![A-Za-z])|deck)`,
  'i'
);

const CANCEL_EDIT_MARKER =
  /先不要修改|先别修改|先不要改|先别改|暂时不要修改|暂时别改|暂不修改|暂缓修改|不要修改|别修改|不用修改|无需修改|不需要修改|不要改动|不用改|不改了|不要编辑|不用编辑|先不编辑|先分析|只分析|仅分析|只做分析|只要分析|只阅读|只读不写|分析即可|先不要动|先别动|暂时不要动/i;

export function positiveActions(text: string): string {
  if (!text || !text.trim()) return '';
  return text.replace(NEGATED_CLAUSE, ' ');
}

export function isPresentationIntent(text: string): boolean {
  if (!text || !text.trim()) return false;
  return PRESENTATION_NOUN.test(positiveActions(text));
}

export function legacyDiagnostic(raw: string, positive: string | undefined, allowed: string[]) {
  const safeRaw = String(raw ?? '');
  const pos = positive === undefined ? positiveActions(safeRaw) : String(positive ?? '');
  const { length, format, sources } = legacyMessage(safeRaw, pos, allowed);
  return {
    positive: pos,
    isPresentation: isPresentationIntent(safeRaw),
    negatesPresentation: NEGATED_PRESENTATION.test(safeRaw),
    cancelEditMarker: CANCEL_EDIT_MARKER.test(safeRaw),
    format,
    sources: sources ?? allowed,
    ...(length ?? { min: 0, max: 0, unit: 0 }),
    cancelled: length?.unit === 0,
    pages: requestedPages(pos),
    chat: chatOnly(safeRaw, pos)
  };
}
