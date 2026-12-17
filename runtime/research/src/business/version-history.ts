// Version history milestone selection, label validation, and web-table capture validation
// migrated from src/VersionHistory.cs and src/WorkbookCapture.cs.

const VALID_ID = /^[a-f0-9]{32}$/;

function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c >= 0 && c <= 0x1f) || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}

export interface VersionOpInput {
  id: string;
  created: string;
  title: string;
  source: string;
  state: string;
  available: boolean;
  label: string;
}

export function projectVersionList(input: {
  currentModified: string;
  currentAvailable: boolean;
  chronological: VersionOpInput[];
  maxEntries: number;
}): { rows: Record<string, unknown>[] } {
  const rows: Record<string, unknown>[] = [
    {
      operationId: 'current',
      created: input.currentModified ?? '',
      title: '当前版本',
      source: '',
      state: '',
      current: true,
      available: input.currentAvailable,
      label: ''
    }
  ];
  const chrono = input.chronological ?? [];
  const reversed = [...chrono].reverse();
  const prioritized = [...reversed]
    .map((op, idx) => ({ op, idx, labeled: op.label.length > 0 ? 1 : 0 }))
    .sort((a, b) => b.labeled - a.labeled || a.idx - b.idx)
    .slice(0, input.maxEntries || 100);
  const selected = new Set(prioritized.map(x => x.op.id));

  for (let n = chrono.length - 1; n >= 0; n--) {
    const op = chrono[n];
    if (!selected.has(op.id)) continue;
    rows.push({
      operationId: op.id,
      created: op.created ?? '',
      title: op.title ?? '',
      source: op.source ?? '',
      state: op.state ?? '',
      current: false,
      available: op.available,
      label: op.label ?? ''
    });
  }
  return { rows };
}

export function filterVersionLabels(input: {
  rows: Array<{ itemId?: string; operationId?: string; label?: string; created?: string } | null> | null;
}): { rows: Array<{ itemId: string; operationId: string; label: string; created: string }> } {
  const out: Array<{ itemId: string; operationId: string; label: string; created: string }> = [];
  for (const row of input.rows ?? []) {
    if (
      !row ||
      !VALID_ID.test(row.itemId ?? '') ||
      !VALID_ID.test(row.operationId ?? '') ||
      !row.label ||
      row.label.length > 64 ||
      hasControl(row.label)
    ) {
      continue;
    }
    out.push({
      itemId: row.itemId!,
      operationId: row.operationId!,
      label: row.label,
      created: row.created ?? ''
    });
  }
  return { rows: out };
}

export function validateWebTableCapture(input: {
  url?: string;
  text?: string;
  imageBase64?: string;
  table?: unknown;
}): { ok: boolean; error?: string; normalizedUrl?: string; rows?: string[][] } {
  let uri: URL;
  try {
    uri = new URL(input.url ?? '');
  } catch {
    return { ok: false, error: 'A web table capture requires one HTTP or HTTPS page.' };
  }
  if (
    (uri.protocol !== 'http:' && uri.protocol !== 'https:') ||
    uri.username ||
    uri.password ||
    (input.text ?? '') !== '' ||
    (input.imageBase64 ?? '') !== ''
  ) {
    return { ok: false, error: 'A web table capture requires one HTTP or HTTPS page.' };
  }
  const normalizedUrl = `${uri.origin}${uri.pathname}`;
  const raw = input.table;
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'The web table exceeds the supported row or column limit.' };
  }
  const width = raw.length > 0 && Array.isArray(raw[0]) ? raw[0].length : 0;
  if (raw.length < 1 || raw.length > 500 || width < 1 || width > 64) {
    return { ok: false, error: 'The web table exceeds the supported row or column limit.' };
  }
  const rows: string[][] = [];
  let textLength = 0;
  for (const row of raw) {
    if (!Array.isArray(row) || row.length !== width) {
      return { ok: false, error: 'The table rows must have the same width.' };
    }
    const cleanRow: string[] = [];
    for (const cell of row) {
      if (typeof cell !== 'string' || cell.length > 2000) {
        return { ok: false, error: 'A table cell exceeds the text limit.' };
      }
      textLength += cell.length;
      if (textLength > 180000) return { ok: false, error: 'The table exceeds the text limit.' };
      cleanRow.push(cell);
    }
    rows.push(cleanRow);
  }
  if (textLength === 0) return { ok: false, error: 'The web table is empty.' };
  return { ok: true, normalizedUrl, rows };
}
