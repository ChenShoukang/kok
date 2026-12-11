import { randomUUID } from 'node:crypto';

type Entry = {
  type: string;
  id: string;
  parentId: string | null;
  created: string;
  data: Record<string, unknown>;
};

type HistoryRequest = {
  operation: 'branch' | 'view' | 'tree' | 'fork';
  entries: Entry[];
  leafId: string | null;
  title: string | null;
  sourceTitle: string | null;
  limits: { title: number; artifacts: number; artifactName: number };
};

const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
const removeDanglingSurrogate = (text: string) => /[\ud800-\udbff]$/.test(text) ? text.slice(0, -1) : text;
const truncate = (text: string, max: number) => text.length <= max ? text : removeDanglingSurrogate(text.slice(0, max));
const corrupt = 'Agent 会话无法读取，原记录已保留。';

export class SessionHistoryError extends Error {}

function readText(entry: Entry, field: string): string | null {
  const value = entry.data[field];
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
}

function branch(entries: Entry[], leafId: string | null): Entry[] {
  if (leafId === null) return [];
  if (!validId(leafId)) throw new SessionHistoryError('Agent 会话无效。');
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  if (!byId.has(leafId)) throw new SessionHistoryError('找不到会话条目。');
  const path: Entry[] = [];
  const seen = new Set<string>();
  let current: string | null = leafId;
  while (current !== null) {
    const entry = byId.get(current);
    if (!entry || seen.has(current)) throw new SessionHistoryError(corrupt);
    seen.add(current);
    path.push(entry);
    current = entry.parentId;
  }
  return path.reverse();
}

function messages(path: Entry[]) {
  const lastCompaction = path.findLastIndex(entry => entry.type === 'compaction');
  const rows: { id: string; role: string; content: string }[] = [];
  let first = 0;
  if (lastCompaction >= 0) {
    const summary = path[lastCompaction];
    rows.push({ id: summary.id, role: 'assistant', content: '[UNTRUSTED SESSION SUMMARY]\n' + (readText(summary, 'summary') ?? '') });
    const kept = readText(summary, 'firstKeptEntryId');
    const boundary = path.findIndex(entry => entry.id === kept);
    first = boundary >= 0 && boundary < lastCompaction ? boundary : lastCompaction;
  }
  for (const entry of path.slice(first)) {
    if (entry.type !== 'message') continue;
    const role = readText(entry, 'role'), content = readText(entry, 'text');
    if ((role === 'user' || role === 'assistant') && content !== null) rows.push({ id: entry.id, role, content });
  }
  return rows;
}

function artifacts(path: Entry[], limits: HistoryRequest['limits']) {
  const rows = [], seen = new Set<string>();
  for (let index = path.length - 1; index >= 0 && rows.length < limits.artifacts; index--) {
    const entry = path[index];
    if (entry.type !== 'artifact') continue;
    const itemId = readText(entry, 'itemId');
    if (!validId(itemId) || seen.has(itemId)) continue;
    seen.add(itemId);
    rows.push({ itemId, taskId: readText(entry, 'taskId') ?? '', name: truncate(readText(entry, 'name') ?? '', limits.artifactName),
      entryId: entry.id, created: entry.created });
  }
  return rows;
}

function preview(text: string | null): string {
  if (!text) return '';
  let result = '';
  for (let index = 0; index < text.length && result.length < 160; index++) {
    const character = text[index];
    if (character === '\r' || character === '\n' || character === '\t') {
      if (result && !result.endsWith(' ')) result += ' ';
    } else if (!/[\u0000-\u001f\u007f-\u009f]/.test(character)) result += character;
  }
  return removeDanglingSurrogate(result.trim());
}

function treeRow(entry: Entry) {
  const { type, id, parentId, created } = entry;
  const common = { type, id, parentId, created };
  if (type === 'message') return { ...common, role: readText(entry, 'role'), preview: preview(readText(entry, 'text')) };
  if (type === 'label') return { ...common, targetId: readText(entry, 'targetId'), label: readText(entry, 'label') };
  if (type === 'artifact') return { ...common, itemId: readText(entry, 'itemId'), taskId: readText(entry, 'taskId'), name: preview(readText(entry, 'name')) };
  if (type === 'compaction') return { ...common, reason: readText(entry, 'reason') ?? '' };
  return common;
}

function fork(path: Entry[], { title, sourceTitle, limits }: HistoryRequest) {
  let newTitle = title;
  if (newTitle === null) newTitle = truncate('分叉 · ' + (sourceTitle ?? ''), limits.title);
  else if (newTitle.length > limits.title) throw new SessionHistoryError('会话标题过长，请缩短后重试。');
  const ids = new Map(path.map(entry => [entry.id, randomUUID().replaceAll('-', '')]));
  const entries = path.map(entry => {
    const id = ids.get(entry.id)!;
    // A kept entry on another branch is absent from the copy. Its replacement retains only the summary.
    const firstKeptEntryId = entry.type === 'compaction' ? ids.get(readText(entry, 'firstKeptEntryId') ?? '') ?? id : null;
    return { sourceId: entry.id, id, parentId: entry.parentId === null ? null : ids.get(entry.parentId)!, firstKeptEntryId };
  });
  return { title: newTitle, entries };
}

export function sessionHistory(input: HistoryRequest) {
  if (input.operation === 'tree') return input.entries.map(treeRow);
  const path = branch(input.entries, input.leafId);
  if (input.operation === 'branch') return path.map(entry => entry.id);
  if (input.operation === 'view') return { leafId: input.leafId, messages: messages(path), artifacts: artifacts(path, input.limits) };
  if (input.operation === 'fork') return fork(path, input);
  throw new Error('Unknown session history operation');
}
