// Study prompts, subtitle video outline chunking/parsing, and 5-field cron schedule validation & evaluation.

export function buildStudyPrompt(input: { kind: string; english: boolean; count: number }) {
  const english = Boolean(input.english);
  const kind = String(input.kind ?? '');
  const count = Math.max(1, Math.trunc(Number(input.count) || 1));
  const base =
    kind === 'compare'
      ? `Compare ONLY the supplied selected files. Use three short sections with these headings: ${english ? 'Common ground, Differences, Evidence' : '共同点、差异、依据与待确认'}. Identify the file names for each claim, distinguish conflicting claims, and cite the exact supplied [S1] source IDs. Cover every selected file, grouping related files when necessary. Observe the per-file scope labels: compare the supplied readable text; do not speculate about missing sequels or insist that complete extracted text is sampled. If files are unrelated, say so rather than invent shared claims. Do not make a Markdown table.`
      : `Review ONLY the supplied highlights and personal notes. Use three short sections with these headings: ${english ? 'Source highlights, Personal thoughts, Open questions' : '原文划线、个人想法、待思考问题'}. Preserve the distinction between quoted source text, personal notes, and your own suggestions. Identify links between notes from different files where evidence supports them, and cite the supplied [S1] source IDs. Do not claim to have read the entire original document.`;
  const limit = english ? `${Math.min(900, 180 + count * 15)} words.` : `${Math.min(1800, 350 + count * 35)} Chinese characters.`;
  return {
    question: `${base} Use only the requested response language, including headings; no bilingual headings. Keep each section brief and avoid repeated quotes or generic caveats. Keep the answer under ${limit}`,
    subject: kind === 'compare' ? 'Selected file comparison' : 'Notes review',
    title: english ? (kind === 'compare' ? 'File comparison' : 'Notes review') : kind === 'compare' ? '多文件对比' : '笔记回顾'
  };
}

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

export interface OutlinePart {
  id: string;
  start: number;
  text: string;
}

function formatTimeSpan(seconds: number): string {
  const totalTicks = Math.round(seconds * 1000);
  const neg = totalTicks < 0;
  let rem = Math.abs(totalTicks);
  const days = Math.floor(rem / 86400000);
  rem %= 86400000;
  const hours = Math.floor(rem / 3600000);
  rem %= 3600000;
  const mins = Math.floor(rem / 60000);
  rem %= 60000;
  const secs = Math.floor(rem / 1000);
  const ms = rem % 1000;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const frac = ms > 0 ? `.${String(ms).padStart(3, '0')}0000` : '';
  return `${neg ? '-' : ''}${days > 0 ? `${days}.` : ''}${pad(hours)}:${pad(mins)}:${pad(secs)}${frac}`;
}

export function buildOutlineParts(input: {
  cues?: SubtitleCue[] | null;
}): { parts?: OutlinePart[]; sampled?: boolean; context?: string; prompt?: string; error?: string } {
  const cues = input.cues;
  if (!Array.isArray(cues) || cues.length === 0 || cues.length > 50000) {
    return { error: '字幕内容为空、过长或格式无效。' };
  }
  let totalText = 0;
  for (const c of cues) {
    if (
      !c ||
      typeof c.text !== 'string' ||
      c.text.length > 10000 ||
      !Number.isFinite(c.start) ||
      !Number.isFinite(c.end) ||
      c.start < 0 ||
      c.end <= c.start ||
      c.end > 31536000
    ) {
      return { error: '字幕内容为空、过长或格式无效。' };
    }
    totalText += c.text.length;
  }
  if (totalText > 2 * 1024 * 1024) return { error: '字幕内容为空、过长或格式无效。' };

  const ordered = [...cues].sort((a, b) => a.start - b.start);
  const first = ordered[0].start;
  const last = ordered.reduce((m, c) => Math.max(m, c.end), ordered[0].end);
  const span = Math.max(120, (last - first) / 16);

  const buckets = new Map<number, SubtitleCue[]>();
  for (const c of ordered) {
    const key = Math.min(15, Math.trunc((c.start - first) / span));
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(c);
  }

  let sampled = false;
  const parts: OutlinePart[] = [];
  for (const group of buckets.values()) {
    let text = group.map(c => c.text).join('\n');
    if (text.length > 1600) {
      const midStart = Math.max(600, Math.trunc(text.length / 2) - 250);
      text = `${text.slice(0, 600)}\n…\n${text.slice(midStart, midStart + 500)}\n…\n${text.slice(text.length - 500)}`;
      sampled = true;
    }
    parts.push({ id: `S${parts.length + 1}`, start: group[0].start, text });
  }
  const context = parts.map(p => `[${p.id}] [${formatTimeSpan(p.start)}]\n${p.text}`).join('\n\n');
  const prompt =
    'Return ONLY valid JSON with this schema: {"chapters":[{"sourceId":"S1","title":"short title","summary":"one brief sentence"}]}. Include exactly one chapter for EVERY supplied source ID, in source order. Each title is at most 20 words and each summary at most 45 words. Use the requested response language. Summarize the evidence in each segment without inventing events. Do not invent timestamps; the application assigns them.';
  return { parts, sampled, context, prompt };
}

export function parseVideoOutline(input: {
  answer: string;
  parts: OutlinePart[];
}): { chapters?: { start: number; title: string; summary: string }[]; error?: string } {
  try {
    let text = String(input.answer ?? '').trim();
    if (text.startsWith('```')) {
      const first = text.indexOf('\n');
      const last = text.lastIndexOf('```');
      if (first < 0 || last <= first) throw new Error('bad fence');
      text = text.slice(first + 1, last).trim();
    }
    const draft = JSON.parse(text) as { chapters?: { sourceId?: string; title?: string; summary?: string }[] };
    const parts = input.parts ?? [];
    if (!draft || !Array.isArray(draft.chapters) || draft.chapters.length !== parts.length) {
      throw new Error('count mismatch');
    }
    const chapters: { start: number; title: string; summary: string }[] = [];
    for (const part of parts) {
      const rows = draft.chapters.filter(r => r && r.sourceId === part.id);
      if (rows.length !== 1) throw new Error('missing sourceId');
      const row = rows[0];
      const title = typeof row.title === 'string' ? row.title : '';
      const summary = typeof row.summary === 'string' ? row.summary : '';
      if (!title.trim() || title.length > 100 || !summary.trim() || summary.length > 500) {
        throw new Error('invalid field');
      }
      chapters.push({ start: part.start, title: title.trim(), summary: summary.trim() });
    }
    return { chapters };
  } catch {
    return { error: '字幕目录格式无效，请重试。' };
  }
}

// ---- 5-field standard Cron (matching NCrontab semantics) ----

const MONTH_NAMES: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12
};
const DOW_NAMES: Record<string, number> = {
  SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6
};

function parseCronField(raw: string, min: number, max: number, names?: Record<string, number>): Set<number> {
  const out = new Set<number>();
  const parseAtom = (token: string): number => {
    const upper = token.toUpperCase();
    if (names && Object.prototype.hasOwnProperty.call(names, upper)) return names[upper];
    if (!/^\d+$/.test(token)) throw new Error(`Invalid cron token '${token}'`);
    const n = Number.parseInt(token, 10);
    if (n < min || n > max) throw new Error(`Value ${n} out of range [${min}, ${max}]`);
    return n;
  };

  for (const part of raw.split(',')) {
    if (!part) throw new Error('Empty cron field segment');
    const slashParts = part.split('/');
    if (slashParts.length > 2) throw new Error(`Invalid step '${part}'`);
    let step = 1;
    if (slashParts.length === 2) {
      if (!/^\d+$/.test(slashParts[1])) throw new Error(`Invalid step '${slashParts[1]}'`);
      step = Number.parseInt(slashParts[1], 10);
      if (step < 1) throw new Error(`Invalid step ${step}`);
    }
    const rangeExpr = slashParts[0];
    let start: number;
    let end: number;
    if (rangeExpr === '*') {
      start = min;
      end = max;
    } else if (rangeExpr.includes('-')) {
      const [a, b, extra] = rangeExpr.split('-');
      if (extra !== undefined || !a || !b) throw new Error(`Invalid range '${rangeExpr}'`);
      start = parseAtom(a);
      end = parseAtom(b);
      if (end < start) throw new Error(`Range end ${end} < start ${start}`);
    } else {
      start = parseAtom(rangeExpr);
      end = slashParts.length === 2 ? max : start;
    }
    for (let v = start; v <= end; v += step) out.add(v);
  }
  if (out.size === 0) throw new Error('Empty cron field');
  return out;
}

interface ParsedCron {
  minutes: Set<number>;
  hours: Set<number>;
  days: Set<number>;
  months: Set<number>;
  dows: Set<number>;
}

function parseCron(expr: string): ParsedCron {
  if (!expr || !expr.trim() || expr.length > 100 || /[\u0000-\u001f\u007f]/.test(expr)) {
    throw new Error('计划表达式无效。');
  }
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) throw new Error('计划表达式无效：Expected 5 fields.');
  try {
    return {
      minutes: parseCronField(fields[0], 0, 59),
      hours: parseCronField(fields[1], 0, 23),
      days: parseCronField(fields[2], 1, 31),
      months: parseCronField(fields[3], 1, 12, MONTH_NAMES),
      dows: parseCronField(fields[4], 0, 6, DOW_NAMES)
    };
  } catch (err) {
    throw new Error('计划表达式无效：' + (err instanceof Error ? err.message : 'invalid expression'));
  }
}

export interface LocalWallTime {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
  second?: number;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function nextCronOccurrence(cron: ParsedCron, after: LocalWallTime): LocalWallTime | null {
  // Start at after + 1 minute (truncated to minute, matching NCrontab.GetNextOccurrence)
  const dt = new Date(Date.UTC(after.year, after.month - 1, after.day, after.hour, after.minute + 1, 0, 0));
  const limitYear = after.year + 5;
  while (dt.getUTCFullYear() <= limitYear) {
    const year = dt.getUTCFullYear();
    const month = dt.getUTCMonth() + 1;
    if (!cron.months.has(month)) {
      dt.setUTCMonth(dt.getUTCMonth() + 1, 1);
      dt.setUTCHours(0, 0, 0, 0);
      continue;
    }
    const day = dt.getUTCDate();
    const dow = dt.getUTCDay();
    if (!cron.days.has(day) || !cron.dows.has(dow)) {
      if (day >= daysInMonth(year, month)) {
        dt.setUTCMonth(dt.getUTCMonth() + 1, 1);
      } else {
        dt.setUTCDate(day + 1);
      }
      dt.setUTCHours(0, 0, 0, 0);
      continue;
    }
    const hour = dt.getUTCHours();
    if (!cron.hours.has(hour)) {
      dt.setUTCHours(hour + 1, 0, 0, 0);
      continue;
    }
    const minute = dt.getUTCMinutes();
    if (!cron.minutes.has(minute)) {
      dt.setUTCMinutes(minute + 1, 0, 0);
      continue;
    }
    return { year, month, day, hour, minute, second: 0 };
  }
  return null;
}

function compareWall(a: LocalWallTime, b: LocalWallTime): number {
  const fields: (keyof LocalWallTime)[] = ['year', 'month', 'day', 'hour', 'minute', 'second'];
  for (const f of fields) {
    const av = a[f] ?? 0;
    const bv = b[f] ?? 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

const VALID_BUDGETS = new Set([6000, 14000, 24000, 48000, 64000]);
const VALID_SCOPES = new Set(['all', 'selected', 'collection']);
const VALID_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function validateSchedule(input: {
  schedule: {
    id?: string;
    goal?: string;
    cron?: string;
    budget?: number;
    requestLimit?: number;
    scope?: { mode?: string; collection?: string; ids?: string[] } | null;
  } | null;
  existingIds: string[];
  maxSchedules: number;
  maxRounds: number;
}): { ok: boolean; goal?: string; cron?: string; error?: string } {
  const s = input.schedule;
  if (!s) return { ok: false, error: '计划任务无效。' };
  const goal = String(s.goal ?? '').trim();
  if (goal.length < 1 || goal.length > 2000 || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(goal)) {
    return { ok: false, error: '计划目标需要 1-2000 个字符。' };
  }
  try {
    parseCron(String(s.cron ?? ''));
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '计划表达式无效。' };
  }
  if (!VALID_BUDGETS.has(Number(s.budget))) return { ok: false, error: '计划任务的上下文档位无效。' };
  const reqLimit = Number(s.requestLimit);
  if (!Number.isInteger(reqLimit) || reqLimit < 1 || reqLimit > input.maxRounds) {
    return { ok: false, error: '计划任务的请求上限无效。' };
  }
  const scope = s.scope ?? { mode: 'all', collection: '', ids: [] };
  if (!VALID_SCOPES.has(String(scope.mode ?? ''))) return { ok: false, error: '计划任务的资料范围无效。' };
  if (Array.isArray(scope.ids) && (scope.ids.length > 24 || scope.ids.some(id => !VALID_ID.test(String(id ?? ''))))) {
    return { ok: false, error: '计划任务的资料范围无效。' };
  }
  if (scope.mode === 'collection' && !String(scope.collection ?? '').trim()) {
    return { ok: false, error: '请选择计划任务的资料集合。' };
  }
  const id = String(s.id ?? '').trim();
  if (id && !VALID_ID.test(id)) return { ok: false, error: '计划任务 ID 无效。' };
  const existing = input.existingIds ?? [];
  if ((!id || !existing.includes(id)) && existing.length >= input.maxSchedules) {
    return { ok: false, error: `最多保存 ${input.maxSchedules} 个计划任务。` };
  }
  return { ok: true, goal, cron: String(s.cron ?? '').trim() };
}

export function evaluateSchedules(input: {
  schedules: {
    id: string;
    cron: string;
    enabled: boolean;
    lastRun?: LocalWallTime | null;
    created?: LocalWallTime | null;
  }[];
  now: LocalWallTime;
}): { nextRuns: Record<string, LocalWallTime | null>; dueId: string | null } {
  const nextRuns: Record<string, LocalWallTime | null> = {};
  let dueId: string | null = null;
  const now = input.now;

  for (const s of input.schedules ?? []) {
    if (!s || !s.enabled) {
      if (s?.id) nextRuns[s.id] = null;
      continue;
    }
    try {
      const cron = parseCron(s.cron);
      // NextRun semantics: if lastRun > now, compute after lastRun, else after now
      const nextAfter = s.lastRun && compareWall(s.lastRun, now) > 0 ? s.lastRun : now;
      nextRuns[s.id] = nextCronOccurrence(cron, nextAfter);

      // Due semantics: after = lastRun ?? created ?? now; due if next <= now
      if (dueId === null) {
        const dueAfter = s.lastRun ?? s.created ?? now;
        const dueNext = nextCronOccurrence(cron, dueAfter);
        if (dueNext && compareWall(dueNext, now) <= 0) dueId = s.id;
      }
    } catch {
      nextRuns[s.id] = null;
    }
  }
  return { nextRuns, dueId };
}
