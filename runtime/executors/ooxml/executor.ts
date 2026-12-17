// Unified OOXML Zip + XML executor (ooxml.cjs) handling PPTX/DOCX/EPUB packages directly in Node.
// Replaces C# ZipArchive + XElement boilerplate across Presentations, AgentSlides,
// AgentPresentationXml, SpreadsheetArtifactXml, SpreadsheetChartXml, TranslationDocuments,
// TextDocumentExport, and EPUB/DOCX Library.ReadBook.
import fs from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { ZipPackage } from './zip.ts';
import {
  parseXml,
  serializeXml,
  localName,
  hasNsLocal,
  descendants,
  firstDescendant,
  childElements,
  getAttr,
  getAttrNs,
  setAttr,
  textValue,
  appendChild,
  type XmlElement
} from '../../research/src/business/xml-tree.ts';
import {
  buildDeckPackage,
  parsePresentationXml,
  editPresentationXml
} from '../../research/src/business/presentation-xml.ts';
import {
  validateArtifactManifest,
  extractArtifactTokens,
  compileArtifactPages,
  refreshArtifactText,
  refreshChartXml,
  type SpreadsheetChartData,
  type SpreadsheetDependency
} from '../../research/src/business/spreadsheet-xml.ts';
import { exportDocument } from '../../research/src/business/document-export.ts';
import {
  prepareTranslationDocument,
  exportTranslationDocument
} from '../../research/src/business/translation-documents.ts';
import { parseBookContent } from '../../research/src/business/book-reader.ts';

const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const K_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const C_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const CT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const M_NS = 'urn:kok:artifact-manifest:v1';

const MANIFEST_NAME = 'customXml/kok-artifact.xml';
const DOCUMENT_PART = 'word/document.xml';
const PRESENTATION_PART = 'ppt/presentation.xml';
const PACKAGE_LIMIT = 32 * 1024 * 1024;
const CHART_REL_TYPE = `${R_NS}/chart`;
const PKG_REL_TYPE = `${R_NS}/package`;
const TEMPLATE_SLIDE = 'ppt/slides/slide1.xml';

class TypedError extends Error {
  readonly kind: string;
  constructor(kind: string, message: string) {
    super(message);
    this.kind = kind;
  }
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function uuid32(): string {
  return randomBytes(16).toString('hex');
}

function checkPackageLimits(zip: ZipPackage) {
  if (zip.entryCount() > 6000 || zip.totalUncompressedSize() > 128 * 1024 * 1024) {
    throw new Error('Office package exceeds the local binding limit.');
  }
}

function relPath(part: string): string {
  const slash = part.lastIndexOf('/');
  return slash < 0 ? `_rels/${part}.rels` : `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
}

function readXmlPart(zip: ZipPackage, part: string): XmlElement {
  const text = zip.readText(part);
  if (text === null) throw new Error('PPTX 文件结构无效。');
  return parseXml(text);
}

function writeXmlPart(zip: ZipPackage, part: string, el: XmlElement) {
  zip.writeText(part, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${serializeXml(el)}`);
}

function readRelationships(zip: ZipPackage, part: string): XmlElement {
  const rp = relPath(part);
  if (!zip.has(rp)) {
    return { kind: 'element', name: 'Relationships', attrs: [['xmlns', K_NS]], children: [] };
  }
  return readXmlPart(zip, rp);
}

function resolveRel(sourcePart: string, rel: XmlElement | undefined): string {
  if (!rel || getAttr(rel, 'TargetMode') === 'External') throw new Error('PPTX 文件结构无效。');
  const target = getAttr(rel, 'Target') ?? '';
  const base = new URL(sourcePart, 'https://presentation.local/');
  const resolved = new URL(target, base);
  if (resolved.hostname !== 'presentation.local' || resolved.protocol !== 'https:') {
    throw new Error('PPTX 文件结构无效。');
  }
  return decodeURIComponent(resolved.pathname.replace(/^\/+/, ''));
}

function ensureOverride(zip: ZipPackage, part: string, contentType: string) {
  const types = readXmlPart(zip, '[Content_Types].xml');
  const partName = part.startsWith('/') ? part : `/${part}`;
  const exists = childElements(types, el => hasNsLocal(el, CT_NS, 'Override')).some(
    el => getAttr(el, 'PartName') === partName
  );
  if (exists) return;
  appendChild(types, {
    kind: 'element',
    name: 'Override',
    attrs: [
      ['PartName', partName],
      ['ContentType', contentType]
    ],
    children: []
  });
  writeXmlPart(zip, '[Content_Types].xml', types);
}

function findManifestPart(zip: ZipPackage, document: boolean): { part: string; xml: XmlElement } | null {
  if (zip.has(MANIFEST_NAME)) {
    const xml = readXmlPart(zip, MANIFEST_NAME);
    if (hasNsLocal(xml, M_NS, 'artifactManifest')) return { part: MANIFEST_NAME, xml };
  }
  const main = document ? DOCUMENT_PART : PRESENTATION_PART;
  const rels = readRelationships(zip, main);
  const links = childElements(rels, el => localName(el.name) === 'Relationship')
    .filter(el => getAttr(el, 'Type') === `${R_NS}/customXml` && getAttr(el, 'TargetMode') !== 'External')
    .slice(0, 32);
  for (const link of links) {
    try {
      const part = resolveRel(main, link);
      if (!part.startsWith('customXml/') || !zip.has(part) || zip.uncompressedSize(part) > 2 * 1024 * 1024) continue;
      const xml = readXmlPart(zip, part);
      if (hasNsLocal(xml, M_NS, 'artifactManifest')) return { part, xml };
    } catch {
      // ignore unrelated malformed customXml parts
    }
  }
  return null;
}

function readManifestFromZip(zip: ZipPackage, document: boolean): Record<string, unknown> | null {
  const found = findManifestPart(zip, document);
  if (!found) return null;
  const reply = validateArtifactManifest({ json: textValue(found.xml), document });
  if (!reply.valid || !reply.manifest) throw new Error('Invalid spreadsheet binding manifest.');
  return { ...reply.manifest, projectFile: found.part };
}

function writeManifestToZip(zip: ZipPackage, manifest: Record<string, unknown>) {
  const part = String(manifest.projectFile || MANIFEST_NAME);
  const exists = zip.has(part);
  const xml: XmlElement = {
    kind: 'element',
    name: 'artifactManifest',
    attrs: [['xmlns', M_NS]],
    children: [{ kind: 'text', value: JSON.stringify(manifest) }]
  };
  writeXmlPart(zip, part, xml);
  if (exists) return;
  const main = manifest.kind === 'document' ? DOCUMENT_PART : PRESENTATION_PART;
  const rels = readRelationships(zip, main);
  let id = 'kokSpreadsheetManifest';
  while (childElements(rels, () => true).some(el => getAttr(el, 'Id') === id)) id += 'x';
  appendChild(rels, {
    kind: 'element',
    name: 'Relationship',
    attrs: [
      ['Id', id],
      ['Type', `${R_NS}/customXml`],
      ['Target', `/${part}`]
    ],
    children: []
  });
  writeXmlPart(zip, relPath(main), rels);
  ensureOverride(zip, part, 'application/xml');
}

function textParts(zip: ZipPackage, document: boolean): string[] {
  if (document) return [DOCUMENT_PART];
  return zip
    .names()
    .filter(p => /^ppt\/(slides\/slide|notesSlides\/notesSlide)[^/]+\.xml$/.test(p))
    .sort();
}

function readPages(zip: ZipPackage, document: boolean): Array<{ part: string; xml: string }> {
  return textParts(zip, document).map(part => {
    const text = zip.readText(part);
    if (text === null) throw new Error('PPTX 文件结构无效。');
    return { part, xml: text };
  });
}

function relatedPart(zip: ZipPackage, part: string, id: string | undefined, relType: string): string {
  const rels = readRelationships(zip, part);
  const matches = childElements(rels, el => localName(el.name) === 'Relationship').filter(
    el => getAttr(el, 'Id') === id && getAttr(el, 'Type') === relType
  );
  if (matches.length !== 1) throw new Error('PPTX 文件结构无效。');
  return resolveRel(part, matches[0]);
}

function chartPartFromFrame(zip: ZipPackage, frame: XmlElement, slidePart: string): string | null {
  const charts = descendants(frame, el => hasNsLocal(el, C_NS, 'chart'));
  if (charts.length !== 1) return null;
  const rId = getAttrNs(charts[0], R_NS, 'id') ?? getAttr(charts[0], 'r:id');
  return relatedPart(zip, slidePart, rId, CHART_REL_TYPE);
}

function extractNativeChart(nativeChartBytes: Buffer): {
  frame: XmlElement;
  chartXml: XmlElement;
  dataId: string;
  worksheet: Buffer;
} {
  const input = new ZipPackage(nativeChartBytes);
  const templateSlide = readXmlPart(input, TEMPLATE_SLIDE);
  const frames = descendants(templateSlide, el => hasNsLocal(el, P_NS, 'graphicFrame'));
  if (frames.length !== 1) throw new Error('Invalid generated native chart package.');
  const frame = frames[0];
  const originalChart = chartPartFromFrame(input, frame, TEMPLATE_SLIDE);
  if (!originalChart) throw new Error('Invalid generated native chart package.');
  const chartXml = readXmlPart(input, originalChart);
  const extData = childElements(chartXml, el => hasNsLocal(el, C_NS, 'externalData'))[0];
  const dataId = extData ? getAttrNs(extData, R_NS, 'id') ?? getAttr(extData, 'r:id') ?? '' : '';
  const wbPart = relatedPart(input, originalChart, dataId, PKG_REL_TYPE);
  const worksheet = input.readBytes(wbPart);
  if (!worksheet || worksheet.length > 2 * 1024 * 1024) throw new Error('Chart workbook is unavailable.');
  return { frame, chartXml, dataId, worksheet };
}

function addEmbeddedChart(
  zip: ZipPackage,
  slidePart: string,
  bindingId: string,
  nativeChartBytes: Buffer
): string {
  const part = `ppt/charts/kok-${bindingId}.xml`;
  const workbook = `ppt/embeddings/kok-${bindingId}.xlsx`;
  const { frame, chartXml, dataId, worksheet } = extractNativeChart(nativeChartBytes);
  const slide = readXmlPart(zip, slidePart);
  const tree = firstDescendant(slide, el => hasNsLocal(el, P_NS, 'spTree'));
  if (!tree) throw new Error('PPTX 文件结构无效。');

  let maxId = 0;
  for (const cNvPr of descendants(tree, el => hasNsLocal(el, P_NS, 'cNvPr'))) {
    const n = Number.parseInt(getAttr(cNvPr, 'id') ?? '', 10);
    if (Number.isFinite(n) && n > maxId) maxId = n;
  }
  const identity = firstDescendant(frame, el => hasNsLocal(el, P_NS, 'cNvPr'));
  if (identity) {
    setAttr(identity, 'id', String(maxId + 1));
    setAttr(identity, 'name', `kok-linked-chart-${bindingId}`);
  }
  const rel = `kokChart${bindingId}`;
  const chartRef = firstDescendant(frame, el => hasNsLocal(el, C_NS, 'chart'));
  if (chartRef) {
    const existingRAttr = chartRef.attrs.find(([k]) => localName(k) === 'id');
    setAttr(chartRef, existingRAttr ? existingRAttr[0] : 'r:id', rel);
  }
  appendChild(tree, frame);
  writeXmlPart(zip, slidePart, slide);

  const slideRels = readRelationships(zip, slidePart);
  appendChild(slideRels, {
    kind: 'element',
    name: 'Relationship',
    attrs: [
      ['Id', rel],
      ['Type', CHART_REL_TYPE],
      ['Target', `/${part}`]
    ],
    children: []
  });
  writeXmlPart(zip, relPath(slidePart), slideRels);

  writeXmlPart(zip, part, chartXml);
  writeXmlPart(zip, relPath(part), {
    kind: 'element',
    name: 'Relationships',
    attrs: [['xmlns', K_NS]],
    children: [
      {
        kind: 'element',
        name: 'Relationship',
        attrs: [
          ['Id', dataId],
          ['Type', PKG_REL_TYPE],
          ['Target', `/${workbook}`]
        ],
        children: []
      }
    ]
  });
  zip.writeBytes(workbook, worksheet);
  ensureOverride(zip, part, 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml');
  ensureOverride(zip, workbook, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return sha256Hex(worksheet);
}

function findChartPartForDep(zip: ZipPackage, bindingId: string): string | null {
  const targetName = `kok-linked-chart-${bindingId}`;
  const matches: string[] = [];
  for (const slidePart of textParts(zip, false)) {
    const slide = readXmlPart(zip, slidePart);
    for (const frame of descendants(slide, el => hasNsLocal(el, P_NS, 'graphicFrame'))) {
      const hit = descendants(frame, el => hasNsLocal(el, P_NS, 'cNvPr')).some(n => getAttr(n, 'name') === targetName);
      if (!hit) continue;
      const chartPart = chartPartFromFrame(zip, frame, slidePart);
      if (chartPart) matches.push(chartPart);
    }
  }
  return matches.length === 1 ? matches[0] : null;
}

function refreshEmbeddedChart(
  zip: ZipPackage,
  chartPart: string,
  expectedWorkbookHash: string,
  before: SpreadsheetChartData,
  after: SpreadsheetChartData,
  replacementChartBytes: Buffer | null
): string {
  const chartXml = readXmlPart(zip, chartPart);
  const extData = childElements(chartXml, el => hasNsLocal(el, C_NS, 'externalData'))[0];
  if (!extData) throw new TypedError('conflict', '关联内容已修改，请重新检查绑定和当前值。');
  const rId = getAttrNs(extData, R_NS, 'id') ?? getAttr(extData, 'r:id');
  const wbPart = relatedPart(zip, chartPart, rId, PKG_REL_TYPE);
  const currentWorkbook = zip.readBytes(wbPart);
  if (!currentWorkbook || currentWorkbook.length > 2 * 1024 * 1024 || sha256Hex(currentWorkbook) !== expectedWorkbookHash) {
    throw new TypedError('conflict', '关联内容已修改，请重新检查绑定和当前值。');
  }

  const refreshed = refreshChartXml({
    xml: zip.readText(chartPart)!,
    before,
    after: replacementChartBytes ? after : null
  });
  if (refreshed.changed) throw new TypedError('conflict', '关联内容已修改，请重新检查绑定和当前值。');
  if (!replacementChartBytes) return expectedWorkbookHash;

  const { worksheet } = extractNativeChart(replacementChartBytes);
  zip.writeText(chartPart, refreshed.xml!);
  zip.writeBytes(wbPart, worksheet);
  return sha256Hex(worksheet);
}

function collectPresentationXmlParts(zip: ZipPackage): {
  parts: Record<string, string>;
  entries: Record<string, number>;
} {
  if (zip.entryCount() > 6000 || zip.totalUncompressedSize() > 128 * 1024 * 1024 || zip.has('ppt/vbaProject.bin')) {
    throw new Error('PPTX 结构超过轻量预览限制。');
  }
  const entries: Record<string, number> = {};
  const parts: Record<string, string> = {};
  for (const name of zip.names()) {
    const size = zip.uncompressedSize(name);
    entries[name] = size;
    const isXmlPart =
      name === '[Content_Types].xml' ||
      (name.startsWith('ppt/') && (name.toLowerCase().endsWith('.xml') || name.toLowerCase().endsWith('.rels')));
    if (!isXmlPart) continue;
    if (size > 2 * 1024 * 1024) throw new Error('幻灯片 XML 超过轻量预览限制。');
    const text = zip.readText(name);
    if (text !== null) parts[name] = text;
  }
  return { parts, entries };
}

function readTranslationArchiveXml(file: string): {
  format: 'docx' | 'epub';
  signature: string;
  buf: Buffer;
  xmlEntries: Record<string, string>;
} {
  const stat = fs.statSync(file);
  if (stat.size > 64 * 1024 * 1024) throw new Error('原格式翻译支持 64 MiB 以内的 DOCX / EPUB。');
  const dot = file.lastIndexOf('.');
  const format = (dot >= 0 ? file.slice(dot + 1) : '').toLowerCase();
  if (format !== 'docx' && format !== 'epub') throw new Error('原格式翻译支持 DOCX / EPUB。');
  const buf = fs.readFileSync(file);
  const signature = sha256Hex(buf);
  const zip = new ZipPackage(buf);
  if (zip.entryCount() > 20000 || zip.totalUncompressedSize() > 128 * 1024 * 1024) {
    throw new Error('文档内容过大或不完整。');
  }
  const xmlEntries: Record<string, string> = {};
  for (const name of zip.names()) {
    const low = name.toLowerCase();
    const take =
      format === 'docx'
        ? name === 'word/document.xml'
        : name === 'META-INF/container.xml' ||
          low.endsWith('.opf') ||
          low.endsWith('.xhtml') ||
          low.endsWith('.html') ||
          low.endsWith('.htm') ||
          low.endsWith('.xml');
    if (!take) continue;
    if (zip.uncompressedSize(name) > 32 * 1024 * 1024) throw new Error('文档内容过大或不完整。');
    const t = zip.readText(name);
    if (t !== null) xmlEntries[name] = t;
  }
  return { format, signature, buf, xmlEntries };
}

function handle(op: string, input: Record<string, unknown>): unknown {
  switch (op) {
    case 'build_deck': {
      const pkg = buildDeckPackage(input as Parameters<typeof buildDeckPackage>[0]);
      if (pkg.error || !pkg.files) throw new TypedError(pkg.errorKind || 'error', pkg.error || 'PPTX 生成失败。');
      const zip = new ZipPackage();
      for (const entry of pkg.files) zip.writeText(entry.path, entry.content);
      return { base64: zip.toBuffer().toString('base64') };
    }
    case 'export_document_zip': {
      const format = String(input.format ?? 'docx').toLowerCase();
      const exported = exportDocument({
        format,
        text: String(input.text ?? ''),
        title: String(input.title ?? ''),
        columns: typeof input.columns === 'number' ? input.columns : 1
      });
      if (exported.error || !exported.files) throw new Error(exported.error || 'Document export failed.');
      const zip = new ZipPackage();
      for (const entry of exported.files) zip.writeText(entry.path, entry.content);
      return { base64: zip.toBuffer(format === 'epub').toString('base64') };
    }
    case 'read_presentation': {
      const images = Boolean(input.images);
      const buf = input.file ? fs.readFileSync(String(input.file)) : Buffer.from(String(input.base64 ?? ''), 'base64');
      if (buf.length > PACKAGE_LIMIT) throw new Error('PPTX 超过 32 MB，请使用系统应用。');
      const zip = new ZipPackage(buf);
      const { parts, entries } = collectPresentationXmlParts(zip);
      const linked = findManifestPart(zip, false) !== null;
      const reply = parsePresentationXml({ parts, entries, linked, images });
      if (reply.error || !reply.deck) throw new Error(reply.error || 'PPTX 文件结构无效。');
      if (images && reply.imageRefs) {
        for (const ref of reply.imageRefs) {
          const bytes = zip.readBytes(ref.part);
          if (!bytes) continue;
          reply.deck.slides[ref.slideIndex].shapes[ref.shapeIndex].image = `data:${ref.mime};base64,${bytes.toString('base64')}`;
        }
      }
      return { deck: reply.deck };
    }
    case 'edit_presentation': {
      const original = Buffer.from(String(input.base64 ?? ''), 'base64');
      const zip = new ZipPackage(original);
      const { parts, entries } = collectPresentationXmlParts(zip);
      const linked = findManifestPart(zip, false) !== null;
      const reply = editPresentationXml({
        parts,
        entries,
        linked,
        args: (input.args as Record<string, unknown>) ?? {}
      });
      if (reply.error) {
        throw new TypedError(reply.errorKind || 'error', reply.error);
      }
      for (const w of reply.writes ?? []) zip.writeText(w.path, w.content);
      return { base64: zip.toBuffer().toString('base64') };
    }
    case 'read_manifest': {
      const document = Boolean(input.document);
      const buf = input.file ? fs.readFileSync(String(input.file)) : Buffer.from(String(input.base64 ?? ''), 'base64');
      if (buf.length > PACKAGE_LIMIT) return { manifest: null };
      const zip = new ZipPackage(buf);
      return { manifest: readManifestFromZip(zip, document) };
    }
    case 'extract_tokens': {
      const document = Boolean(input.document);
      const templateSourceId = typeof input.templateSourceId === 'string' ? input.templateSourceId : undefined;
      const buf = Buffer.from(String(input.base64 ?? ''), 'base64');
      const zip = new ZipPackage(buf);
      checkPackageLimits(zip);
      if (templateSourceId && (zip.has(MANIFEST_NAME) || findManifestPart(zip, document) !== null)) {
        throw new TypedError('format', '此模板已有表格绑定，请从项目的交付流程更新。');
      }
      const pages = readPages(zip, document);
      const extracted = extractArtifactTokens({ document, templateSourceId, pages });
      if (extracted.error) throw new TypedError('format', extracted.error);
      return { dependencies: extracted.dependencies ?? [], pages: extracted.pages ?? [] };
    }
    case 'compile_artifact': {
      const document = Boolean(input.document);
      const templateSourceId = typeof input.templateSourceId === 'string' ? input.templateSourceId : undefined;
      const buf = Buffer.from(String(input.base64 ?? ''), 'base64');
      const zip = new ZipPackage(buf);
      checkPackageLimits(zip);
      const textDeps = (input.textDependencies as SpreadsheetDependency[]) ?? [];
      const pages = (input.pages as Array<{ part: string; xml: string }>) ?? [];
      if (textDeps.length > 0) {
        const compiled = compileArtifactPages({ document, templateSourceId, pages, bindings: textDeps });
        if (compiled.error) throw new TypedError('format', compiled.error);
        for (const p of compiled.dirtyPages ?? []) zip.writeText(p.part, p.xml);
      }
      const charts =
        (input.charts as Array<{ slideIndex: number; dependency: SpreadsheetDependency; nativeChartBase64: string }>) ?? [];
      for (const ch of charts) {
        const slidePart = `ppt/slides/slide${ch.slideIndex}.xml`;
        ch.dependency.workbookHash = addEmbeddedChart(
          zip,
          slidePart,
          ch.dependency.id,
          Buffer.from(ch.nativeChartBase64, 'base64')
        );
      }
      const manifest = {
        version: 1,
        artifactId: uuid32(),
        projectFile: MANIFEST_NAME,
        kind: document ? 'document' : 'presentation',
        dependencies: [...textDeps, ...charts.map(c => c.dependency)]
      };
      writeManifestToZip(zip, manifest);
      return { base64: zip.toBuffer().toString('base64'), manifest };
    }
    case 'refresh_artifact': {
      const document = Boolean(input.document);
      const sourceId = String(input.sourceId ?? '');
      const fork = Boolean(input.fork);
      const dryRun = Boolean(input.dryRun);
      const resolved = (input.resolved as Record<string, SpreadsheetDependency>) ?? {};
      const chartBuffers = (input.chartBase64ById as Record<string, string>) ?? {};
      const buf = Buffer.from(String(input.base64 ?? ''), 'base64');
      const zip = new ZipPackage(buf);
      checkPackageLimits(zip);
      const manifest = readManifestFromZip(zip, document) as {
        artifactId: string;
        projectFile: string;
        kind: string;
        dependencies: SpreadsheetDependency[];
      } | null;
      if (!manifest) throw new TypedError('conflict', '关联内容已修改，请重新检查绑定和当前值。');
      const pages = readPages(zip, document);
      const textRefresh = refreshArtifactText({
        document,
        sourceId,
        dependencies: manifest.dependencies,
        resolved,
        pages
      });
      if (textRefresh.changed) throw new TypedError('conflict', '关联内容已修改，请重新检查绑定和当前值。');

      for (const dep of manifest.dependencies.filter(r => r.sourceItemId === sourceId)) {
        const current = resolved[dep.id];
        if (!current) throw new TypedError('conflict', '关联内容已修改，请重新检查绑定和当前值。');
        if (!dep.chart) {
          dep.text = current.text;
        } else {
          const chartPart = findChartPartForDep(zip, dep.id);
          if (!chartPart) throw new TypedError('conflict', '关联内容已修改，请重新检查绑定和当前值。');
          const changed = JSON.stringify(dep.chart) !== JSON.stringify(current.chart);
          const nextBytes = !dryRun && changed && chartBuffers[dep.id] ? Buffer.from(chartBuffers[dep.id], 'base64') : null;
          dep.workbookHash = refreshEmbeddedChart(zip, chartPart, dep.workbookHash ?? '', dep.chart, current.chart!, nextBytes);
          dep.chart = current.chart;
        }
        dep.sourceItemId = current.sourceItemId;
        dep.sourceHash = current.sourceHash;
        dep.anchor = current.anchor;
        dep.lastSyncedAt = current.lastSyncedAt;
      }
      if (dryRun) return { ok: true };
      if (fork) manifest.artifactId = uuid32();
      for (const p of textRefresh.dirtyPages ?? []) zip.writeText(p.part, p.xml);
      writeManifestToZip(zip, manifest);
      return { base64: zip.toBuffer().toString('base64') };
    }
    case 'prepare_translation': {
      const { format, signature, xmlEntries } = readTranslationArchiveXml(String(input.file ?? ''));
      const reply = prepareTranslationDocument({ format, xmlEntries });
      if (reply.error || !reply.parts) throw new Error(reply.error || '文档内容过大或不完整。');
      return {
        format,
        signature,
        parts: reply.parts,
        displayParts: reply.displayParts ?? [],
        sections: reply.sections ?? []
      };
    }
    case 'export_translation': {
      const file = String(input.file ?? '');
      const expectedSig = String(input.signature ?? '');
      const { format, signature, buf, xmlEntries } = readTranslationArchiveXml(file);
      if (signature !== expectedSig) throw new Error('原文件已改变，请重新翻译后导出。');
      const reply = exportTranslationDocument({
        format,
        xmlEntries,
        indices: (input.indices as number[]) ?? [],
        translated: (input.translated as string[]) ?? [],
        bilingual: Boolean(input.bilingual)
      });
      if (reply.error || !reply.updatedEntries) throw new Error(reply.error || '译文与原文件不匹配。');
      const zip = new ZipPackage(buf);
      for (const [k, v] of Object.entries(reply.updatedEntries)) zip.writeText(k, v);
      return { base64: zip.toBuffer(format === 'epub').toString('base64') };
    }
    case 'read_book_zip': {
      const file = String(input.file ?? '');
      const ext = String(input.ext ?? '').toLowerCase();
      const name = String(input.name ?? '');
      const chapterTexts = (input.chapterTexts as Record<string, string> | null) ?? null;
      const zip = new ZipPackage(fs.readFileSync(file));
      const parts: Record<string, string> = {};
      if (ext === '.epub') {
        const container = zip.readText('META-INF/container.xml');
        if (container === null) throw new Error('文档结构不完整。');
        parts['META-INF/container.xml'] = container;
        let total = 0;
        const allowed = new Set(['.xml', '.opf', '.ncx', '.xhtml', '.html', '.htm']);
        for (const entryName of zip.names()) {
          if (entryName === 'META-INF/container.xml' || entryName.endsWith('/')) continue;
          const dot = entryName.lastIndexOf('.');
          const pExt = dot >= 0 ? entryName.slice(dot).toLowerCase() : '';
          if (!allowed.has(pExt)) continue;
          const size = zip.uncompressedSize(entryName);
          if (size > 24 * 1024 * 1024) throw new Error('文档章节过大。');
          total += size;
          if (total > 48 * 1024 * 1024 || Object.keys(parts).length > 2050) throw new Error('电子书内容过大。');
          const t = zip.readText(entryName);
          if (t !== null) parts[entryName] = t;
        }
      } else if (ext === '.docx') {
        const docSize = zip.uncompressedSize('word/document.xml');
        if (docSize < 0) throw new Error('文档结构不完整。');
        if (docSize > 24 * 1024 * 1024) throw new Error('文档章节过大。');
        parts['word/document.xml'] = zip.readText('word/document.xml')!;
        if (zip.has('word/styles.xml') && zip.uncompressedSize('word/styles.xml') <= 24 * 1024 * 1024) {
          parts['word/styles.xml'] = zip.readText('word/styles.xml')!;
        }
      }
      const parsed = parseBookContent({ ext, name, parts, chapterTexts });
      if (!parsed.ok || !parsed.book) throw new Error(parsed.error || '文档结构不完整。');
      return { book: parsed.book };
    }
    case 'check_static_pptx': {
      const file = String(input.file ?? '');
      const zip = new ZipPackage(fs.readFileSync(file));
      for (const entryName of zip.names()) {
        const lower = entryName.toLowerCase();
        if (lower.includes('vbaproject') || lower.includes('activex/') || lower.includes('embeddings/') || lower.endsWith('.bin')) {
          throw new Error('渲染不支持含宏、ActiveX 或嵌入对象的 PPTX。');
        }
        if (!lower.endsWith('.rels')) continue;
        const xml = zip.readText(entryName);
        if (!xml) continue;
        const doc = parseXml(xml);
        for (const rel of descendants(doc, () => true)) {
          if (getAttr(rel, 'TargetMode') === 'External' && !(getAttr(rel, 'Type') ?? '').endsWith('/hyperlink')) {
            throw new Error('渲染不支持会自动加载外部资源的 PPTX。');
          }
        }
      }
      return { ok: true };
    }
    default:
      throw new Error(`Unknown ooxml operation: ${op}`);
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.once('line', line => {
  try {
    const req = JSON.parse(line.replace(/^\uFEFF/, '')) as { operation?: string; input?: Record<string, unknown> };
    if (typeof req.operation !== 'string' || !req.input) throw new Error('Invalid ooxml request');
    const value = handle(req.operation, req.input);
    process.stdout.write(JSON.stringify({ ok: true, value }) + '\n', () => process.exit(0));
  } catch (error) {
    const kind = error instanceof TypedError ? error.kind : 'error';
    process.stdout.write(
      JSON.stringify({
        ok: false,
        kind,
        error: error instanceof Error ? error.message : 'OOXML 执行失败。'
      }) + '\n',
      () => process.exit(0)
    );
  }
});
