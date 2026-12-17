// Hybrid semantic + lexical memory RRF ranking, vector cache validation, and deduplication
// migrated from src/AgentMemorySemantic.cs.

const VALID_ID = /^[a-f0-9]{32}$/;

export interface MemoryVectorRow {
  revision?: string;
  values?: number[];
}

export function validateMemoryVectors(input: {
  key: string;
  data?: { key?: string; items?: MemoryVectorRow[] } | null;
}): { valid: boolean; matchedKey: boolean } {
  const data = input.data;
  if (!data || !Array.isArray(data.items) || data.items.length > 128) return { valid: false, matchedKey: false };
  for (const v of data.items) {
    if (
      !v ||
      !VALID_ID.test(v.revision ?? '') ||
      !Array.isArray(v.values) ||
      v.values.length < 2 ||
      v.values.length > 16384 ||
      v.values.some(x => typeof x !== 'number' || !Number.isFinite(x))
    ) {
      return { valid: false, matchedKey: false };
    }
  }
  return { valid: true, matchedKey: data.key === input.key };
}

export function rankHybridMemories(input: {
  fresh: Array<{ id: string; revision: string }>;
  vectors: Array<{ revision: string; values: number[] }>;
  queryVector: number[];
  lexicalIds: string[];
  minimumSimilarity: number;
  limit: number;
}): { ids: string[] } {
  const byRev = new Map((input.vectors ?? []).map(v => [v.revision, v.values]));
  const q = input.queryVector ?? [];
  const scored: Array<{ id: string; score: number }> = [];
  for (const r of input.fresh ?? []) {
    const v = byRev.get(r.revision);
    if (!v) continue;
    let dot = 0;
    const len = Math.min(v.length, q.length);
    for (let i = 0; i < len; i++) dot += v[i] * q[i];
    if (dot >= input.minimumSimilarity) scored.push({ id: r.id, score: dot });
  }
  scored.sort((a, b) => b.score - a.score);
  const semantic = scored.slice(0, Math.max(input.limit, 8));
  if (semantic.length === 0) return { ids: input.lexicalIds ?? [] };

  const scores = new Map<string, number>();
  let pos = 0;
  for (const id of input.lexicalIds ?? []) scores.set(id, 1 / (60 + ++pos));
  pos = 0;
  for (const row of semantic) {
    scores.set(row.id, (scores.get(row.id) ?? 0) + 1 / (60 + ++pos));
  }
  const freshSet = new Set((input.fresh ?? []).map(r => r.id));
  const cap = Math.max(1, Math.min(5, input.limit));
  const ids = Array.from(scores.entries())
    .filter(([id]) => freshSet.has(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, cap)
    .map(([id]) => id);
  return { ids };
}

function normalizeMemoryText(text: string): string {
  let out = '';
  for (const ch of (text ?? '').toLowerCase()) {
    const code = ch.charCodeAt(0);
    if ((code >= 0x4e00 && code <= 0x9fff) || /[\p{L}\p{N}]/u.test(ch)) out += ch;
  }
  return out;
}

export function isNearDuplicateMemory(input: { left?: string; right?: string }): { duplicate: boolean } {
  const a = normalizeMemoryText(input.left ?? '');
  const b = normalizeMemoryText(input.right ?? '');
  return { duplicate: a.length >= 8 && a === b };
}

const SKILL_TOPICS = [
  '表格', '工作簿', '公式', '单元格', '汇总', '合同', '会议', '纪要', '预算', '发票', '报价',
  '翻译', '字幕', '视频', '海报', '演示文稿', '幻灯片', '图表', '排版', '网页', '检索', '核对',
  '提取', '分析', '整理', '修改', '导出', 'workbook', 'spreadsheet', 'invoice', 'budget',
  'presentation', 'slides', 'caption', 'poster', 'translate', 'summarize'
];

const SECRET_RE = /sk-(?:proj-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|BEGIN .*PRIVATE KEY/i;

function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c >= 0 && c <= 0x1f) || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}

export function buildMemorySkillIndex(input: {
  items: Array<{ kind?: string; id: string; title: string; revision: string; text?: string }>;
}): { rows: Array<{ kind: string; id: string; title: string; revision: string; description: string }> } {
  const rows = (input.items ?? [])
    .filter(r => r.kind === 'skill')
    .map(r => {
      const lower = (r.text ?? '').toLowerCase();
      const desc = SKILL_TOPICS.filter(term => lower.includes(term.toLowerCase())).slice(0, 10).join(' ');
      return { kind: r.kind!, id: r.id, title: r.title, revision: r.revision, description: desc };
    });
  return { rows };
}

export function searchLexicalMemories(input: {
  query?: string;
  items: Array<{ id: string; title: string; text: string; updated: string }>;
  limit: number;
}): { ids: string[] } {
  const q = (input.query ?? '').toLowerCase();
  const termSet = new Set<string>();
  const re = /[a-z0-9]{2,}|[\u3400-\u9fff]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q)) !== null) {
    const val = m[0];
    const hasNonAscii = /[^\x00-\x7f]/.test(val);
    if (hasNonAscii && val.length > 2) {
      for (let i = 0; i < val.length - 1; i++) {
        termSet.add(val.slice(i, i + 2));
        if (termSet.size >= 80) break;
      }
    } else {
      termSet.add(val);
    }
    if (termSet.size >= 80) break;
  }
  const terms = Array.from(termSet).slice(0, 80);
  const scored = (input.items ?? [])
    .map(r => {
      const hay = `${r.title} ${r.text}`.toLowerCase();
      let score = 0;
      for (const t of terms) if (hay.includes(t)) score++;
      return { id: r.id, updated: r.updated ?? '', score };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0));
  const cap = Math.max(1, Math.min(5, input.limit || 3));
  return { ids: scored.slice(0, cap).map(x => x.id) };
}

function sameIdSet(a: string[], b: string[]): boolean {
  const sa = new Set((a ?? []).filter(Boolean));
  const sb = new Set((b ?? []).filter(Boolean));
  if (sa.size !== sb.size) return false;
  for (const x of sa) if (!sb.has(x)) return false;
  return true;
}

export function validateMemorySave(input: {
  proposed: { kind?: string; id?: string; title?: string; text?: string; ids?: string[] } | null;
  existing: Array<{ kind?: string; id: string; title: string; text: string; revision: string; ids: string[] }>;
  expected?: string;
  allSourcesExist: boolean;
}): {
  ok: boolean;
  conflict?: boolean;
  error?: string;
  targetId?: string;
  title?: string;
  text?: string;
} {
  const p = input.proposed;
  const items = input.existing ?? [];
  const expected = input.expected ?? '';
  if (
    !p ||
    !p.title || !p.title.trim() || p.title.length > 100 ||
    !p.text || !p.text.trim() || p.text.length > 2000 ||
    !Array.isArray(p.ids) || p.ids.length > 8 ||
    p.ids.some(id => !VALID_ID.test(id ?? '')) ||
    !input.allSourcesExist ||
    SECRET_RE.test(`${p.title} ${p.text}`)
  ) {
    return { ok: false, error: '记忆内容无效，请勿保存密钥或密码。' };
  }

  let before = items.find(r => r.id === p.id) ?? null;
  if ((before ? before.revision : '') !== expected) {
    return { ok: false, conflict: true, error: '记忆已被修改，请重新打开后再操作。' };
  }
  if (before && (before.kind ?? '') !== (p.kind ?? '')) {
    return { ok: false, conflict: true, error: '记忆已被修改，请重新打开后再操作。' };
  }

  let title = p.title;
  let text = p.text;
  const kind = p.kind ?? '';
  if (kind.length > 0) {
    title = title.trim();
    text = text.trim();
    if (
      (kind !== 'habit' && kind !== 'skill') ||
      p.ids.length !== 0 ||
      title.length > 40 ||
      hasControl(title) ||
      title.includes('「') || title.includes('」') ||
      text.length > (kind === 'habit' ? 240 : 700)
    ) {
      return { ok: false, error: '记忆内容无效，请勿保存密钥或密码。' };
    }
    if (items.some(r => r !== before && (r.kind ?? '') === kind && r.title.toLowerCase() === title.toLowerCase())) {
      return { ok: false, error: '名称已存在，请改名或编辑已有记录。' };
    }
    if (!before && kind === 'habit' && items.filter(r => r.kind === 'habit').length >= 6) {
      return { ok: false, error: '最多保留六条工作习惯，请先合并或删除。' };
    }
  } else if (!before && expected.length === 0) {
    const target = items.find(
      r =>
        !(r.kind ?? '') &&
        r.id !== p.id &&
        sameIdSet(r.ids, p.ids!) &&
        isNearDuplicateMemory({ left: r.text, right: text }).duplicate
    );
    if (target) before = target;
  }

  if (!before && items.length >= 128) {
    return { ok: false, error: '长期记忆最多保存 128 条，请先整理记录。' };
  }
  return { ok: true, targetId: before ? before.id : '', title, text };
}
