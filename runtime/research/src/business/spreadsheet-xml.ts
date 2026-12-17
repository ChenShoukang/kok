import { randomBytes } from 'node:crypto';
import {
  cloneElement,
  childElements,
  descendants,
  firstChild,
  getAttr,
  getAttrLocal,
  hasNsLocal,
  localName,
  parseXml,
  prefixOf,
  replaceNodeWith,
  resolveNamespace,
  serializeXml,
  setAttr,
  setTextValue,
  textValue,
  type XmlElement
} from './xml-tree.ts';

const CHART_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const M_NS = 'urn:kok:artifact-manifest:v1';
const TEXT_EXTENSION_URI = '{468f21db-86fb-4fc6-b6bd-34d7d4b6ac93}';
const TEMPLATE_MARKER_HELP = '请在同一段文字中完整粘贴标记，例如 {{sheet:Sheet1!B4}}。';

const TOKEN_RE = /\{\{sheet:([a-f0-9]{32})!([^{}\r\n]{1,31})!([A-Z]{1,3}[1-9]\d{0,6})\}\}/gi;
const TEMPLATE_TOKEN_RE = /\{\{sheet:([^{}\r\n]{1,31})!([A-Z]{1,3}[1-9]\d{0,6})\}\}/gi;
const VALID_ID_RE = /^[a-f0-9]{32}$/;

export interface SpreadsheetChartSeries {
  name: string;
  values: number[];
}

export interface SpreadsheetChartData {
  type: string;
  labels: string[];
  series: SpreadsheetChartSeries[];
}

export interface SpreadsheetAnchor {
  sheet: string;
  range: string;
}

export interface SpreadsheetDependency {
  id: string;
  sourceItemId: string;
  sourceHash?: string | null;
  lastSyncedAt?: string | null;
  text?: string | null;
  workbookHash?: string | null;
  anchor: SpreadsheetAnchor;
  chart?: SpreadsheetChartData | null;
}

export interface SpreadsheetArtifactManifest {
  version: number;
  artifactId: string;
  kind: string;
  projectFile?: string;
  dependencies: SpreadsheetDependency[];
}

function newId(): string {
  return randomBytes(16).toString('hex');
}

function containsTokens(text: string | null | undefined): boolean {
  return typeof text === 'string' && text.toLowerCase().includes('{{sheet:');
}

function chartPoints(data: XmlElement | undefined): XmlElement[] {
  if (!data) return [];
  const pts = descendants(data, el => hasNsLocal(el, CHART_NS, 'pt'));
  pts.sort((a, b) => {
    const ai = Number.parseInt(getAttrLocal(a, 'idx') ?? '-1', 10);
    const bi = Number.parseInt(getAttrLocal(b, 'idx') ?? '-1', 10);
    return (Number.isNaN(ai) ? -1 : ai) - (Number.isNaN(bi) ? -1 : bi);
  });
  const values: XmlElement[] = [];
  for (const pt of pts) {
    const v = firstChild(pt, el => hasNsLocal(el, CHART_NS, 'v'));
    if (v) values.push(v);
  }
  return values;
}

export function parseChartDataFromRoot(root: XmlElement): SpreadsheetChartData | null {
  const plotAreas = descendants(root, el => hasNsLocal(el, CHART_NS, 'plotArea'));
  if (plotAreas.length !== 1) return null;
  const plotArea = plotAreas[0];
  const plots = childElements(
    plotArea,
    el => resolveNamespace(el, prefixOf(el.name)) === CHART_NS && localName(el.name).endsWith('Chart')
  );
  if (plots.length !== 1) return null;
  const plot = plots[0];
  const plotLocal = localName(plot.name);
  let type: string | null = null;
  if (plotLocal === 'barChart') {
    const barDir = firstChild(plot, el => hasNsLocal(el, CHART_NS, 'barDir'));
    if (barDir && getAttr(barDir, 'val') === 'col') type = 'column';
  } else if (plotLocal === 'lineChart') {
    type = 'line';
  } else if (plotLocal === 'pieChart') {
    type = 'pie';
  }
  if (!type) return null;

  const series: SpreadsheetChartSeries[] = [];
  let labels: string[] | null = null;
  for (const row of childElements(plot, el => hasNsLocal(el, CHART_NS, 'ser'))) {
    const catEl = firstChild(row, el => hasNsLocal(el, CHART_NS, 'cat'));
    const valEl = firstChild(row, el => hasNsLocal(el, CHART_NS, 'val'));
    const txEl = firstChild(row, el => hasNsLocal(el, CHART_NS, 'tx'));
    const categories = chartPoints(catEl).map(textValue);
    const valNodes = chartPoints(valEl);
    const txNodes = chartPoints(txEl);
    if (txNodes.length > 1) return null;
    const name = txNodes.length === 1 ? textValue(txNodes[0]) : '';
    if (
      categories.length < 1 ||
      categories.length > 30 ||
      categories.length !== valNodes.length ||
      series.length >= 4 ||
      (labels !== null && (labels.length !== categories.length || labels.some((l, i) => l !== categories[i])))
    ) {
      return null;
    }
    const numbers: number[] = [];
    for (const node of valNodes) {
      const raw = textValue(node).trim();
      if (!raw) return null;
      const num = Number(raw);
      if (!Number.isFinite(num)) return null;
      numbers.push(num);
    }
    labels = categories;
    series.push({ name, values: numbers });
  }
  if (type === 'pie') {
    if (series.length !== 1 || series[0].values.some(v => v < 0) || !series[0].values.some(v => v > 0)) {
      return null;
    }
  }
  return series.length === 0 || !labels ? null : { type, labels, series };
}

export function parseChartData(input: { xml: string }): SpreadsheetChartData | null {
  try {
    return parseChartDataFromRoot(parseXml(input.xml));
  } catch {
    return null;
  }
}

function sameChartData(a: SpreadsheetChartData | null, b: SpreadsheetChartData | null): boolean {
  if (!a || !b) return a === b;
  if (a.type !== b.type || a.labels.length !== b.labels.length || a.series.length !== b.series.length) return false;
  for (let i = 0; i < a.labels.length; i++) if (a.labels[i] !== b.labels[i]) return false;
  for (let i = 0; i < a.series.length; i++) {
    const sa = a.series[i];
    const sb = b.series[i];
    if (sa.name !== sb.name || sa.values.length !== sb.values.length) return false;
    for (let j = 0; j < sa.values.length; j++) if (sa.values[j] !== sb.values[j]) return false;
  }
  return true;
}

export function refreshChartXml(input: {
  xml: string;
  before: SpreadsheetChartData;
  after?: SpreadsheetChartData | null;
}): { changed: boolean; xml?: string } {
  const root = parseXml(input.xml);
  const current = parseChartDataFromRoot(root);
  if (!sameChartData(current, input.before)) return { changed: true };
  if (!input.after) return { changed: false };

  const rows = descendants(root, el => hasNsLocal(el, CHART_NS, 'ser'));
  if (rows.length !== input.after.series.length) return { changed: true };
  for (let i = 0; i < rows.length; i++) {
    const txNodes = chartPoints(firstChild(rows[i], el => hasNsLocal(el, CHART_NS, 'tx')));
    if (txNodes.length !== 1) return { changed: true };
    setTextValue(txNodes[0], input.after.series[i].name);
    const categories = chartPoints(firstChild(rows[i], el => hasNsLocal(el, CHART_NS, 'cat')));
    const values = chartPoints(firstChild(rows[i], el => hasNsLocal(el, CHART_NS, 'val')));
    if (categories.length !== input.after.labels.length || values.length !== input.after.series[i].values.length) {
      return { changed: true };
    }
    for (let n = 0; n < values.length; n++) {
      setTextValue(categories[n], input.after.labels[n]);
      setTextValue(values[n], String(input.after.series[i].values[n]));
    }
  }
  return { changed: false, xml: serializeXml(root, true) };
}

export function validateArtifactManifest(input: {
  json: string;
  document: boolean;
}): { valid: boolean; manifest?: SpreadsheetArtifactManifest } {
  let manifest: SpreadsheetArtifactManifest;
  try {
    manifest = JSON.parse(input.json);
  } catch {
    return { valid: false };
  }
  if (
    !manifest ||
    typeof manifest !== 'object' ||
    manifest.version !== 1 ||
    manifest.kind !== (input.document ? 'document' : 'presentation') ||
    typeof manifest.artifactId !== 'string' ||
    !VALID_ID_RE.test(manifest.artifactId) ||
    !Array.isArray(manifest.dependencies) ||
    manifest.dependencies.length < 1 ||
    manifest.dependencies.length > 64
  ) {
    return { valid: false };
  }
  const seen = new Set<string>();
  for (const d of manifest.dependencies) {
    if (
      !d ||
      typeof d.id !== 'string' ||
      !VALID_ID_RE.test(d.id) ||
      seen.has(d.id) ||
      typeof d.sourceItemId !== 'string' ||
      !VALID_ID_RE.test(d.sourceItemId) ||
      !d.anchor ||
      typeof d.anchor.sheet !== 'string' ||
      !d.anchor.sheet.trim() ||
      typeof d.anchor.range !== 'string' ||
      !d.anchor.range.trim() ||
      (d.chart == null && d.text == null)
    ) {
      return { valid: false };
    }
    seen.add(d.id);
  }
  return { valid: true, manifest };
}

function textRun(template: XmlElement, nsUri: string, text: string): XmlElement {
  const run = cloneElement(template);
  run.parent = template.parent;
  const t = firstChild(run, el => hasNsLocal(el, nsUri, 't'));
  if (!t) throw new Error('Run is missing text element');
  setTextValue(t, text);
  setAttr(t, 'xml:space', 'preserve');
  return run;
}

function joinTemplateRunGroup(runs: XmlElement[], nsUri: string): void {
  if (runs.length < 2) return;
  const text = runs.map(run => textValue(firstChild(run, el => hasNsLocal(el, nsUri, 't'))!)).join('');
  if (!containsTokens(text)) return;
  TEMPLATE_TOKEN_RE.lastIndex = 0;
  if (containsTokens(text.replace(TEMPLATE_TOKEN_RE, ''))) {
    throw new Error(TEMPLATE_MARKER_HELP);
  }
  TEMPLATE_TOKEN_RE.lastIndex = 0;
  const matches = [...text.matchAll(TEMPLATE_TOKEN_RE)];
  let offset = 0;
  let next = 0;
  for (const run of runs) {
    const t = firstChild(run, el => hasNsLocal(el, nsUri, 't'))!;
    const end = offset + textValue(t).length;
    let cursor = offset;
    const pieces: XmlElement[] = [];
    while (next < matches.length && matches[next].index! < end) {
      const marker = matches[next];
      const idx = marker.index!;
      if (cursor < idx) pieces.push(textRun(run, nsUri, text.slice(cursor, idx)));
      if (idx >= offset) pieces.push(textRun(run, nsUri, marker[0]));
      cursor = idx + marker[0].length;
      if (cursor > end) break;
      next++;
    }
    if (cursor !== offset) {
      if (cursor < end) pieces.push(textRun(run, nsUri, text.slice(cursor, end)));
      replaceNodeWith(run, pieces);
    }
    offset = end;
  }
}

function joinTemplateMarkers(root: XmlElement, nsUri: string): void {
  const parents: XmlElement[] = [];
  const seen = new Set<XmlElement>();
  for (const run of descendants(root, el => hasNsLocal(el, nsUri, 'r'))) {
    if (run.parent && !seen.has(run.parent)) {
      seen.add(run.parent);
      parents.push(run.parent);
    }
  }
  for (const parent of parents) {
    const group: XmlElement[] = [];
    for (const child of childElements(parent)) {
      const value = hasNsLocal(child, nsUri, 'r') ? firstChild(child, el => hasNsLocal(el, nsUri, 't')) : undefined;
      if (value && childElements(child).every(el => el === value || hasNsLocal(el, nsUri, 'rPr'))) {
        group.push(child);
      } else if (hasNsLocal(child, nsUri, 'pPr') || hasNsLocal(child, W_NS, 'proofErr')) {
        continue;
      } else {
        joinTemplateRunGroup(group, nsUri);
        group.length = 0;
      }
    }
    joinTemplateRunGroup(group, nsUri);
  }
}

function findTokenSlots(
  root: XmlElement,
  document: boolean,
  templateSourceId: string | null
): { run: XmlElement; segments: string[]; bindings: SpreadsheetDependency[] }[] {
  const nsUri = document ? W_NS : A_NS;
  if (templateSourceId) joinTemplateMarkers(root, nsUri);
  const pattern = templateSourceId ? TEMPLATE_TOKEN_RE : TOKEN_RE;
  const slots: { run: XmlElement; segments: string[]; bindings: SpreadsheetDependency[] }[] = [];

  for (const node of descendants(root, el => hasNsLocal(el, nsUri, 't'))) {
    const text = textValue(node);
    if (!containsTokens(text)) continue;
    pattern.lastIndex = 0;
    const matches = [...text.matchAll(pattern)];
    pattern.lastIndex = 0;
    const stripped = text.replace(pattern, '');
    const parent = node.parent;
    if (
      matches.length === 0 ||
      containsTokens(stripped) ||
      !parent ||
      !hasNsLocal(parent, nsUri, 'r') ||
      childElements(parent).some(el => el !== node && !hasNsLocal(el, nsUri, 'rPr'))
    ) {
      throw new Error(
        templateSourceId
          ? TEMPLATE_MARKER_HELP
          : 'Use an intact spreadsheet reference such as {{sheet:itemId!Sheet1!B4}}.'
      );
    }
    const segments: string[] = [];
    const bindings: SpreadsheetDependency[] = [];
    let offset = 0;
    for (const match of matches) {
      const idx = match.index!;
      segments.push(text.slice(offset, idx));
      offset = idx + match[0].length;
      const sheetGroup = templateSourceId ? 1 : 2;
      bindings.push({
        id: newId(),
        sourceItemId: templateSourceId ?? match[1].toLowerCase(),
        anchor: {
          sheet: match[sheetGroup],
          range: match[sheetGroup + 1].toUpperCase()
        }
      });
    }
    segments.push(text.slice(offset));
    slots.push({ run: parent, segments, bindings });
  }
  return slots;
}

export function extractArtifactTokens(input: {
  document: boolean;
  templateSourceId?: string | null;
  pages: { part: string; xml: string }[];
}): {
  error?: string;
  pages?: { part: string; xml: string }[];
  dependencies?: SpreadsheetDependency[];
} {
  try {
    const templateSourceId = input.templateSourceId || null;
    const dependencies: SpreadsheetDependency[] = [];
    const normalizedPages: { part: string; xml: string }[] = [];
    for (const page of input.pages) {
      const root = parseXml(page.xml);
      const slots = findTokenSlots(root, input.document, templateSourceId);
      for (const slot of slots) dependencies.push(...slot.bindings);
      normalizedPages.push({ part: page.part, xml: templateSourceId ? serializeXml(root, true) : page.xml });
    }
    return { pages: normalizedPages, dependencies };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Invalid spreadsheet marker.' };
  }
}

function linkedRun(template: XmlElement, document: boolean, binding: SpreadsheetDependency): XmlElement {
  const nsUri = document ? W_NS : A_NS;
  const run = textRun(template, nsUri, binding.text ?? '');
  if (document) {
    const pfx = prefixOf(template.name) || 'w';
    const tag: XmlElement = { kind: 'element', name: `${pfx}:tag`, attrs: [[`${pfx}:val`, binding.id]], children: [] };
    const textElem: XmlElement = { kind: 'element', name: `${pfx}:text`, attrs: [], children: [] };
    const sdtPr: XmlElement = { kind: 'element', name: `${pfx}:sdtPr`, attrs: [], children: [tag, textElem] };
    tag.parent = sdtPr;
    textElem.parent = sdtPr;
    const sdtContent: XmlElement = { kind: 'element', name: `${pfx}:sdtContent`, attrs: [], children: [run] };
    run.parent = sdtContent;
    const sdt: XmlElement = { kind: 'element', name: `${pfx}:sdt`, attrs: [], children: [sdtPr, sdtContent] };
    sdtPr.parent = sdt;
    sdtContent.parent = sdt;
    return sdt;
  }

  const pfx = prefixOf(template.name) || 'a';
  let props = firstChild(run, el => hasNsLocal(el, A_NS, 'rPr'));
  if (!props) {
    props = { kind: 'element', name: `${pfx}:rPr`, attrs: [], children: [], parent: run };
    run.children.unshift(props);
  }
  let extLst = firstChild(props, el => hasNsLocal(el, A_NS, 'extLst'));
  if (!extLst) {
    extLst = { kind: 'element', name: `${pfx}:extLst`, attrs: [], children: [], parent: props };
    props.children.push(extLst);
  }
  const cell: XmlElement = {
    kind: 'element',
    name: 'cell',
    attrs: [['xmlns', M_NS], ['id', binding.id]],
    children: []
  };
  const ext: XmlElement = {
    kind: 'element',
    name: `${pfx}:ext`,
    attrs: [['uri', TEXT_EXTENSION_URI]],
    children: [cell],
    parent: extLst
  };
  cell.parent = ext;
  extLst.children.push(ext);
  return run;
}

export function compileArtifactPages(input: {
  document: boolean;
  templateSourceId?: string | null;
  pages: { part: string; xml: string }[];
  bindings: SpreadsheetDependency[];
}): { error?: string; dirtyPages?: { part: string; xml: string }[] } {
  try {
    const templateSourceId = input.templateSourceId || null;
    const dirtyPages: { part: string; xml: string }[] = [];
    let cursor = 0;
    for (const page of input.pages) {
      const root = parseXml(page.xml);
      const slots = findTokenSlots(root, input.document, templateSourceId);
      if (slots.length === 0) continue;
      for (const slot of slots) {
        const replacement: XmlElement[] = [];
        for (let i = 0; i < slot.segments.length; i++) {
          if (slot.segments[i].length > 0) {
            replacement.push(textRun(slot.run, input.document ? W_NS : A_NS, slot.segments[i]));
          }
          if (i < slot.bindings.length) {
            const resolved = input.bindings[cursor++];
            if (!resolved) throw new Error('Resolved spreadsheet binding count mismatch.');
            replacement.push(linkedRun(slot.run, input.document, resolved));
          }
        }
        replaceNodeWith(slot.run, replacement);
      }
      dirtyPages.push({ part: page.part, xml: serializeXml(root, true) });
    }
    return { dirtyPages };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Failed to compile spreadsheet bindings.' };
  }
}

function boundTextNodes(roots: XmlElement[], document: boolean, id: string): XmlElement[] {
  const out: XmlElement[] = [];
  if (document) {
    for (const root of roots) {
      for (const sdt of descendants(root, el => hasNsLocal(el, W_NS, 'sdt'))) {
        const sdtPr = firstChild(sdt, el => hasNsLocal(el, W_NS, 'sdtPr'));
        const tag = sdtPr ? firstChild(sdtPr, el => hasNsLocal(el, W_NS, 'tag')) : undefined;
        if (!tag || getAttrLocal(tag, 'val') !== id) continue;
        const content = firstChild(sdt, el => hasNsLocal(el, W_NS, 'sdtContent'));
        if (content) out.push(...descendants(content, el => hasNsLocal(el, W_NS, 't')));
      }
    }
    return out;
  }
  for (const root of roots) {
    for (const run of descendants(root, el => hasNsLocal(el, A_NS, 'r'))) {
      const props = firstChild(run, el => hasNsLocal(el, A_NS, 'rPr'));
      if (!props) continue;
      const hasCell = descendants(props, el => hasNsLocal(el, M_NS, 'cell')).some(
        cell => getAttr(cell, 'id') === id
      );
      if (!hasCell) continue;
      const t = firstChild(run, el => hasNsLocal(el, A_NS, 't'));
      if (t) out.push(t);
    }
  }
  return out;
}

export function refreshArtifactText(input: {
  document: boolean;
  sourceId: string;
  dependencies: SpreadsheetDependency[];
  resolved: Record<string, SpreadsheetDependency>;
  pages: { part: string; xml: string }[];
}): {
  changed: boolean;
  dirtyPages?: { part: string; xml: string }[];
} {
  const parsed = input.pages.map(p => ({ part: p.part, root: parseXml(p.xml) }));
  const roots = parsed.map(p => p.root);
  const dirtyRoots = new Set<XmlElement>();

  for (const dep of input.dependencies) {
    if (dep.sourceItemId !== input.sourceId || dep.chart != null) continue;
    const current = input.resolved[dep.id];
    if (!current) return { changed: true };
    const targets = boundTextNodes(roots, input.document, dep.id);
    if (targets.length !== 1 || textValue(targets[0]) !== (dep.text ?? '')) {
      return { changed: true };
    }
    if (textValue(targets[0]) !== (current.text ?? '')) {
      setTextValue(targets[0], current.text ?? '');
      let top: XmlElement = targets[0];
      while (top.parent) top = top.parent;
      dirtyRoots.add(top);
    }
  }

  const dirtyPages: { part: string; xml: string }[] = [];
  for (const entry of parsed) {
    if (dirtyRoots.has(entry.root)) {
      dirtyPages.push({ part: entry.part, xml: serializeXml(entry.root, true) });
    }
  }
  return { changed: false, dirtyPages };
}
