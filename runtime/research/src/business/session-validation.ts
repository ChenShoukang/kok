// Session entry/file validation & metadata extraction migrated from src/AgentSessions.cs.
// DPAPI Seal/Open and atomic file IO stay in C#; all schema, limit and leaf logic runs here.

const VALID_ID = /^[a-f0-9]{32}$/;
const MAX_ENTRIES = 4096;
const MAX_MESSAGE_TEXT = 24000;
const MAX_TITLE = 64;
const MAX_ARTIFACT_NAME = 200;

const CORRUPT = 'Agent 会话无法读取，原记录已保留。';
const MISSING_ENTRY = '找不到会话条目。';
const TOO_LONG = '消息内容过长，请缩短后重试。';
const TITLE_TOO_LONG = '会话标题过长，请缩短后重试。';
const SPACE = 'Agent 会话记录空间不足，请新建会话继续。';

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function textVal(obj: Record<string, unknown> | null | undefined, key: string): string | null {
  if (!obj || !(key in obj) || obj[key] === null || obj[key] === undefined) return null;
  const v = obj[key];
  return typeof v === 'string' ? v : String(v);
}

export function normalizeAndValidateEntryData(input: {
  type: string;
  data: Record<string, unknown> | null;
  read: boolean;
}): { ok: boolean; error?: string; normalizeAgentRole?: boolean; clearFirstKept?: boolean } {
  const { type, read } = input;
  if (!input.data || !isRecord(input.data)) {
    if (read) return { ok: false, error: CORRUPT };
    return { ok: true };
  }
  const data = input.data;
  const normalizeAgentRole = !read && type === 'message' && textVal(data, 'role') === 'agent';
  const clearFirstKept =
    !read && type === 'compaction' && 'firstKeptEntryId' in data && String(data.firstKeptEntryId ?? '') === '';

  if (type === 'message') {
    const role = normalizeAgentRole ? 'assistant' : textVal(data, 'role');
    const text = textVal(data, 'text');
    if (role !== 'user' && role !== 'assistant') return { ok: false, error: read ? CORRUPT : '会话消息无效。' };
    if (text === null) return { ok: false, error: read ? CORRUPT : '会话消息无效。' };
    if (text.length > MAX_MESSAGE_TEXT) return { ok: false, error: read ? CORRUPT : TOO_LONG };
  } else if (type === 'label') {
    const targetId = textVal(data, 'targetId');
    if (!targetId || !VALID_ID.test(targetId)) return { ok: false, error: read ? CORRUPT : '会话标签无效。' };
    const label = textVal(data, 'label');
    if (label === null || label.length > MAX_TITLE) {
      return { ok: false, error: read ? CORRUPT : '会话标签过长，请缩短后重试。' };
    }
  } else if (type === 'session_info') {
    const title = textVal(data, 'title');
    if (title === null || title.length > MAX_TITLE) return { ok: false, error: read ? CORRUPT : TITLE_TOO_LONG };
  } else if (type === 'leaf') {
    const entryId = textVal(data, 'entryId');
    if (!entryId || !VALID_ID.test(entryId)) return { ok: false, error: read ? CORRUPT : MISSING_ENTRY };
  } else if (type === 'compaction') {
    const summary = textVal(data, 'summary');
    if (summary === null) return { ok: false, error: read ? CORRUPT : '会话压缩记录无效。' };
    const firstKept = clearFirstKept ? null : textVal(data, 'firstKeptEntryId');
    if (firstKept && !VALID_ID.test(firstKept)) return { ok: false, error: read ? CORRUPT : '会话压缩记录无效。' };
  } else if (type === 'artifact') {
    if (!read) {
      const itemId = textVal(data, 'itemId');
      const taskId = textVal(data, 'taskId');
      if (!itemId || !VALID_ID.test(itemId) || !taskId || !VALID_ID.test(taskId)) {
        return { ok: false, error: '会话成果无效。' };
      }
      const name = textVal(data, 'name');
      if (name !== null && name.length > MAX_ARTIFACT_NAME) return { ok: false, error: '会话成果无效。' };
    }
  }
  return { ok: true, normalizeAgentRole, clearFirstKept };
}

export interface ParsedSessionEntry {
  type: string;
  id: string;
  parentId: string | null;
  created: string;
  data: Record<string, unknown>;
}

function parseRawEntry(raw: unknown): ParsedSessionEntry | null {
  if (!isRecord(raw)) return null;
  const type = textVal(raw, 'type');
  const id = textVal(raw, 'id');
  const parentId = textVal(raw, 'parentId');
  const created = textVal(raw, 'created');
  const data = isRecord(raw.data) ? raw.data : null;
  if (!type || type === 'session' || !id || !VALID_ID.test(id) || (parentId !== null && !VALID_ID.test(parentId)) || created === null || !data) {
    return null;
  }
  const validated = normalizeAndValidateEntryData({ type, data, read: true });
  if (!validated.ok) return null;
  return { type, id, parentId, created, data };
}

export function validateSessionFile(input: {
  id: string;
  mode: 'read' | 'append' | 'meta';
  rows: unknown[];
  fallbackUpdated?: string;
  bytes?: number;
}): {
  ok: boolean;
  error?: string;
  header?: Record<string, unknown>;
  entries?: ParsedSessionEntry[];
  leafId?: string | null;
  meta?: {
    id: string;
    title: string;
    created: string | null;
    updated: string;
    leafId: string | null;
    entries: number;
    bytes: number;
  };
} {
  const rows = input.rows ?? [];
  if (rows.length === 0 || rows.length - 1 > MAX_ENTRIES) {
    return { ok: false, error: input.mode === 'append' && rows.length - 1 > MAX_ENTRIES ? SPACE : CORRUPT };
  }
  const header = isRecord(rows[0]) ? rows[0] : null;
  if (!header || textVal(header, 'type') !== 'session' || textVal(header, 'id') !== input.id) {
    return { ok: false, error: CORRUPT };
  }

  if (input.mode === 'append') {
    if (rows.length - 1 >= MAX_ENTRIES) return { ok: false, error: SPACE };
    if (rows.length > 1 && !parseRawEntry(rows[rows.length - 1])) return { ok: false, error: CORRUPT };
    return { ok: true };
  }

  if (input.mode === 'meta') {
    let updated = textVal(header, 'created');
    let leafId: string | null = null;
    let fallback: string | null = null;
    for (let n = rows.length - 1; n >= 1; n--) {
      const entry = parseRawEntry(rows[n]);
      if (!entry) return { ok: false, error: CORRUPT };
      if (n === rows.length - 1) updated = entry.created ?? updated;
      if (entry.type === 'leaf') {
        leafId = textVal(entry.data, 'entryId');
        break;
      }
      if (fallback === null && (entry.type === 'message' || entry.type === 'tool')) fallback = entry.id;
    }
    return {
      ok: true,
      meta: {
        id: input.id,
        title: textVal(header, 'title') ?? '',
        created: textVal(header, 'created'),
        updated: updated ?? input.fallbackUpdated ?? '',
        leafId: leafId ?? fallback,
        entries: rows.length - 1,
        bytes: input.bytes ?? 0
      }
    };
  }

  // Full read mode
  const title = textVal(header, 'title');
  const version = Number(header.version);
  if (title === null || !Number.isInteger(version) || version !== 1) return { ok: false, error: CORRUPT };

  const entries: ParsedSessionEntry[] = [];
  const ids = new Set<string>([input.id]);
  for (let n = 1; n < rows.length; n++) {
    const entry = parseRawEntry(rows[n]);
    if (!entry || ids.has(entry.id)) return { ok: false, error: CORRUPT };
    ids.add(entry.id);
    entries.push(entry);
  }

  let leafId: string | null = null;
  let fallback: string | null = null;
  for (let n = entries.length - 1; n >= 0; n--) {
    const entry = entries[n];
    if (entry.type === 'leaf') {
      leafId = textVal(entry.data, 'entryId');
      break;
    }
    if (fallback === null && (entry.type === 'message' || entry.type === 'tool')) fallback = entry.id;
  }

  return { ok: true, header, entries, leafId: leafId ?? fallback };
}
