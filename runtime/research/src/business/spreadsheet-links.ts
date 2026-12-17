// Pure spreadsheet link, project report, and spreadsheet tool formatting/validation rules
// migrated from src/SpreadsheetLinks.cs, src/ProjectSpreadsheetUpdates.cs, and src/SpreadsheetTools.cs.

const VALID_ID = /^[a-f0-9]{32}$/;
const RESERVED_WINDOWS_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;
const INVALID_FILENAME_CHARS = /[<>:"/\\|?*\x00-\x1f]/;
const SOURCE_RULES = new Set(['series', 'project', 'current']);
const LABEL_STYLES = new Set(['period', 'date', 'workbook']);

function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if ((code >= 0 && code <= 0x1f) || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

export interface ChartDataLike {
  type?: string;
  labels: string[];
  series: Array<{ name: string; values: number[] }>;
}

export interface DependencyLike {
  id: string;
  sourceItemId: string;
  sourceHash?: string;
  text?: string | null;
  chart?: ChartDataLike | null;
  anchor: { sheet: string; range: string };
}

export function formatBoundValue(dep: { text?: string | null; chart?: ChartDataLike | null }): string {
  if (!dep.chart) return dep.text ?? '';
  const data = dep.chart;
  return (data.labels ?? [])
    .map((label, i) => {
      const cols = (data.series ?? []).map(s => `${s.name} = ${formatCompactNumber(s.values[i])}`);
      return `${label}  ${cols.join(' · ')}`;
    })
    .join('\n');
}

function formatCompactNumber(n: number): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return String(n);
  return Object.is(n, -0) ? '0' : String(n);
}

export function buildLinkAfterText(input: {
  rows: Array<{ sourceName: string; sheet: string; range: string; text?: string | null; chart?: ChartDataLike | null }>;
}): { text: string } {
  const summary = (input.rows ?? [])
    .map(r => `${r.sourceName} · ${r.sheet}!${r.range}\n${formatBoundValue(r)}`)
    .join('\n');
  return { text: summary.length <= 18000 ? summary : `${summary.slice(0, 17999)}…` };
}

export function buildLinkChanges(input: {
  artifactId: string;
  artifactName: string;
  oldDependencies: DependencyLike[];
  resolvedById: Record<string, DependencyLike>;
}): {
  changes: Array<{
    artifactId: string;
    name: string;
    sheet: string;
    range: string;
    nextSheet: string;
    nextRange: string;
    before: string;
    after: string;
    changed: boolean;
    kind: string;
  }>;
} {
  const changes = [];
  for (const old of input.oldDependencies ?? []) {
    const current = input.resolvedById?.[old.id];
    if (!current) continue;
    const previous = formatBoundValue(old);
    const next = formatBoundValue(current);
    changes.push({
      artifactId: input.artifactId,
      name: input.artifactName,
      sheet: old.anchor.sheet,
      range: old.anchor.range,
      nextSheet: current.anchor.sheet,
      nextRange: current.anchor.range,
      before: previous,
      after: next,
      changed: previous !== next,
      kind: old.chart == null ? 'cell' : String(old.chart.type ?? 'chart')
    });
  }
  return { changes };
}

export function validateProjectReportSkill(input: {
  skill?: {
    name?: string | null;
    sourceRule?: string | null;
    series?: string | null;
    labelStyle?: string | null;
    prefix?: string | null;
  } | null;
}): { ok: boolean; error?: string } {
  const s = input.skill;
  if (
    !s ||
    !s.name ||
    !s.name.trim() ||
    !SOURCE_RULES.has(s.sourceRule ?? '') ||
    !LABEL_STYLES.has(s.labelStyle ?? '') ||
    s.series === null ||
    s.series === undefined ||
    s.prefix === null ||
    s.prefix === undefined ||
    hasControl(s.name) ||
    hasControl(s.series) ||
    hasControl(s.prefix) ||
    (s.sourceRule === 'series' && !s.series.trim())
  ) {
    return { ok: false, error: '周报技能设置无效。' };
  }
  return { ok: true };
}

export function computeReportFileName(input: { baseName: string; label: string }): { name: string } {
  const baseName = input.baseName ?? '';
  const label = input.label ?? '';
  const sanitized = Array.from(label)
    .map(ch => (INVALID_FILENAME_CHARS.test(ch) ? '-' : ch))
    .join('')
    .replace(/[ .]+$/, '');
  const suffix = ` · ${sanitized}`;
  let length = Math.min(baseName.length, 100 - suffix.length);
  if (length > 0) {
    const last = baseName.charCodeAt(length - 1);
    if (last >= 0xd800 && last <= 0xdbff) length--;
  }
  const prefix = baseName.slice(0, Math.max(0, length)).replace(/\s+$/, '');
  return { name: prefix + suffix };
}

export function validateProjectReportRebinds(input: {
  label?: string;
  rebind?: Array<{ id?: string; sheet?: string; range?: string } | null> | null;
}): {
  ok: boolean;
  errorType?: 'data' | 'format';
  error?: string;
  label?: string;
  overrides?: Record<string, { sheet: string; range: string }>;
} {
  const label = (input.label ?? '').trim();
  if (label.length === 0 || hasControl(label)) {
    return { ok: false, errorType: 'data', error: '请填写本期名称。' };
  }
  const overrides: Record<string, { sheet: string; range: string }> = {};
  for (const row of input.rebind ?? []) {
    if (!row || !row.id || Object.prototype.hasOwnProperty.call(overrides, row.id) || !row.sheet?.trim() || !row.range?.trim()) {
      return { ok: false, errorType: 'format', error: '请为每个要更改的引用位置填写工作表和选区。' };
    }
    overrides[row.id] = { sheet: row.sheet, range: row.range.trim().toUpperCase() };
  }
  return { ok: true, label, overrides };
}

export function buildProjectSpreadsheetState(input: {
  skill: unknown;
  skillRevision: string;
  links: Array<{ id: string; sourceItemId: string; itemName: string; itemExt: string; sheet: string; range: string; chart?: string | null }>;
  periods: Array<{ operationId: string; label: string; sourceId: string; files: Array<{ id: string; previousId: string }> }>;
  refs: Record<string, { id: string; name: string; format: string; available: boolean }>;
}): Record<string, unknown> {
  const ref = (id: string) => input.refs[id] ?? { id, name: '', format: '', available: false };
  const periods = input.periods ?? [];
  const delivered = new Set<string>();
  const archivedOrder: string[] = [];
  const archivedSeen = new Set<string>();
  const usedSourceOrder: string[] = [];
  const usedSourceSeen = new Set<string>();

  for (const p of periods) {
    if (!usedSourceSeen.has(p.sourceId)) {
      usedSourceSeen.add(p.sourceId);
      usedSourceOrder.push(p.sourceId);
    }
    for (const f of p.files ?? []) {
      delivered.add(f.id);
      if (f.previousId && !archivedSeen.has(f.previousId)) {
        archivedSeen.add(f.previousId);
        archivedOrder.push(f.previousId);
      }
    }
  }

  const groupOrder: string[] = [];
  const grouped = new Map<string, Array<{ id: string; name: string; ext: string; sheet: string; range: string; chart: string | null }>>();
  for (const link of input.links ?? []) {
    let bucket = grouped.get(link.sourceItemId);
    if (!bucket) {
      bucket = [];
      grouped.set(link.sourceItemId, bucket);
      groupOrder.push(link.sourceItemId);
    }
    bucket.push({
      id: link.id,
      name: link.itemName,
      ext: link.itemExt,
      sheet: link.sheet,
      range: link.range,
      chart: link.chart ?? null
    });
  }

  return {
    skill: input.skill ?? null,
    skillRevision: input.skillRevision,
    usedSourceIds: usedSourceOrder,
    sources: groupOrder.map(sourceId => ({
      file: ref(sourceId),
      bindings: grouped.get(sourceId) ?? []
    })),
    periods: periods.slice(0, 12).map(p => ({
      operationId: p.operationId,
      label: p.label,
      source: ref(p.sourceId),
      files: (p.files ?? []).map(f => ref(f.id))
    })),
    originals: archivedOrder.filter(id => !delivered.has(id)).map(ref)
  };
}

export function validateSpreadsheetName(input: { value?: string; format?: string }): {
  ok: boolean;
  name?: string;
  error?: string;
} {
  let name = (input.value ?? '').trim();
  const format = (input.format ?? '').trim();
  if (format && name.toLowerCase().endsWith(`.${format.toLowerCase()}`)) {
    name = name.slice(0, name.length - format.length - 1);
  }
  if (
    name.length < 1 ||
    name.length > 100 ||
    INVALID_FILENAME_CHARS.test(name) ||
    name.endsWith('.') ||
    name.endsWith(' ') ||
    RESERVED_WINDOWS_NAME.test(name)
  ) {
    return { ok: false, error: 'Enter a valid spreadsheet name of up to 100 characters.' };
  }
  return { ok: true, name };
}

export function formatSpreadsheetRead(input: {
  id: string;
  name: string;
  range: string;
  result: {
    sheet?: string;
    signature?: string;
    sheets?: unknown;
    rows?: Array<{ cells?: Array<{ address?: string; value?: unknown; formula?: unknown; error?: unknown }> }>;
  };
}): {
  sheet: string;
  text: string;
  label: string;
} {
  const sheet = String(input.result?.sheet ?? '');
  const cells: Array<{ cell: string; value: unknown; formula: unknown; error: unknown }> = [];
  for (const row of input.result?.rows ?? []) {
    for (const c of row?.cells ?? []) {
      if (c.value != null || c.formula != null || c.error != null) {
        cells.push({
          cell: String(c.address ?? ''),
          value: c.value ?? null,
          formula: c.formula ?? null,
          error: c.error ?? null
        });
      }
    }
  }
  const text = JSON.stringify({
    id: input.id,
    name: input.name,
    sheet,
    range: input.range,
    signature: input.result?.signature ?? null,
    sheets: input.result?.sheets ?? null,
    cells
  });
  return { sheet, text, label: `${input.name} · ${sheet}!${input.range}` };
}

export function formatSpreadsheetDiff(input: {
  sheet: string;
  before?: Array<{ address?: string; value?: unknown; formula?: unknown }>;
  after?: Array<{ address?: string; value?: unknown; formula?: unknown }>;
}): { beforeText: string; afterText: string } {
  const render = (rows?: Array<{ address?: string; value?: unknown; formula?: unknown }>) =>
    (rows ?? [])
      .map(cell => {
        const formula = cell.formula != null ? String(cell.formula) : '';
        let value = formula.length > 0 ? formula : JSON.stringify(cell.value ?? null);
        if (value.length > 512) value = `${value.slice(0, 512)}…`;
        return `${input.sheet}!${String(cell.address ?? '')} = ${value}`;
      })
      .join('\n');
  return { beforeText: render(input.before), afterText: render(input.after) };
}

export function validateSlideCharts(input: {
  slides?: Array<Record<string, unknown>> | null;
}): {
  ok: boolean;
  error?: string;
  charts?: Array<{ slideIndex: number; sourceItemId: string; chartType: string; sheet: string; range: string }>;
} {
  const charts: Array<{ slideIndex: number; sourceItemId: string; chartType: string; sheet: string; range: string }> = [];
  const slides = input.slides ?? [];
  for (let i = 0; i < slides.length; i++) {
    const slide = slides[i];
    const chart = slide && typeof slide.sheet_chart === 'object' && slide.sheet_chart !== null && !Array.isArray(slide.sheet_chart)
      ? (slide.sheet_chart as Record<string, unknown>)
      : null;
    if (!chart) continue;
    charts.push({
      slideIndex: i + 1,
      sourceItemId: String(chart.id ?? ''),
      chartType: String(chart.type ?? ''),
      sheet: String(chart.sheet ?? ''),
      range: String(chart.range ?? '').toUpperCase()
    });
  }
  if (charts.length > 6) {
    return { ok: false, error: 'Link up to six charts per presentation.' };
  }
  return { ok: true, charts };
}

export function validateValidId(id: string): boolean {
  return VALID_ID.test(id);
}
