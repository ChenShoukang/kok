// Structured DOCX/EPUB translation extraction, tag validation, text replacement and bilingual layout builder.
// Keeps ZIP/file I/O and SHA-256 signature calculation in the thin native host.

import {
  appendChild,
  childElements,
  cloneElement,
  descendants,
  descendantsAndSelf,
  encodeXmlText,
  firstChild,
  firstDescendant,
  getAttr,
  getAttrLocal,
  hasNsLocal,
  localName,
  parseXml,
  removeNode,
  serializeXml,
  setAttr,
  textValue,
  type XmlElement,
  type XmlNode,
  type XmlText
} from './xml-tree.ts';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const CONTAINER_NS = 'urn:oasis:names:tc:opendocument:xmlns:container';
const OPF_NS = 'http://www.idpf.org/2007/opf';
const EPUB_BLOCK_NAMES = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'pre', 'td', 'th', 'div'
]);
const EPUB_SKIP_ANCESTORS = new Set(['script', 'style', 'head']);

export function splitTranslationText(text: string): string[] {
  const normalized = (text ?? '').replace(/\r\n/g, '\n');
  const parts: string[] = [];
  for (let offset = 0; offset < normalized.length; ) {
    let length = Math.min(1800, normalized.length - offset);
    if (offset + length < normalized.length) {
      const slice = normalized.slice(offset, offset + length);
      const edgeRel = slice.lastIndexOf('\n');
      if (edgeRel > Math.floor(length / 3)) length = edgeRel + 1;
      const lastCode = normalized.charCodeAt(offset + length - 1);
      if (lastCode >= 0xd800 && lastCode <= 0xdbff) length--;
    }
    parts.push(normalized.slice(offset, offset + length));
    offset += length;
  }
  return parts;
}

function escapeTagText(value: string): string {
  return encodeXmlText(value).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

export function validateTranslationPart(input: {
  source: string;
  translated: string;
}): { values?: Record<string, string>; error?: string } {
  try {
    const source = String(input.source ?? '');
    const translated = String(input.translated ?? '');
    if (source.length > 1024 * 1024 || translated.length > 1024 * 1024) {
      return { error: '译文的格式标记不完整，请重试该段翻译。' };
    }
    const before = parseXml(`<kok>${source}</kok>`);
    const after = parseXml(`<kok>${translated}</kok>`);
    const expected = childElements(before).map(e => localName(e.name));
    const expectedSet = new Set(expected);
    for (const node of after.children) {
      if (node.kind === 'text' && node.value.trim().length > 0) {
        return { error: '译文的格式标记不完整，请重试该段翻译。' };
      }
    }
    const afterEls = childElements(after);
    if (afterEls.length !== expected.length) {
      return { error: '译文的格式标记不完整，请重试该段翻译。' };
    }
    const values: Record<string, string> = {};
    for (const el of afterEls) {
      const name = localName(el.name);
      if (!expectedSet.has(name) || !name.startsWith('kok-r-')) {
        return { error: '译文的格式标记不完整，请重试该段翻译。' };
      }
      const slotStr = name.slice(6);
      if (!/^\d+$/.test(slotStr) || Object.prototype.hasOwnProperty.call(values, slotStr)) {
        return { error: '译文的格式标记不完整，请重试该段翻译。' };
      }
      if (childElements(el).length > 0) {
        return { error: '译文的格式标记不完整，请重试该段翻译。' };
      }
      values[slotStr] = textValue(el);
    }
    return { values };
  } catch {
    return { error: '译文的格式标记不完整，请重试该段翻译。' };
  }
}

interface PreparedSlot {
  textNode: XmlText;
  chunk: string;
}

interface PreparedState {
  format: string;
  parts: string[];
  displayParts: string[];
  sections: number[];
  documents: Map<string, XmlElement>;
  texts: PreparedSlot[];
}

function collectTextNodes(el: XmlElement, skipAncestors?: Set<string>): XmlText[] {
  const out: XmlText[] = [];
  const walk = (node: XmlElement) => {
    for (const c of node.children) {
      if (c.kind === 'text') {
        out.push(c);
      } else if (c.kind === 'element') {
        if (skipAncestors && skipAncestors.has(localName(c.name))) continue;
        walk(c);
      }
    }
  };
  walk(el);
  return out;
}

function nearestAncestor(el: XmlElement, predicate: (a: XmlElement) => boolean): XmlElement | undefined {
  let cur = el.parent;
  while (cur) {
    if (predicate(cur)) return cur;
    cur = cur.parent;
  }
  return undefined;
}

function addBlock(state: PreparedState, sourceNodes: XmlText[], section: number): void {
  const nodes = sourceNodes.filter(t => t.value.trim().length > 0);
  if (nodes.length === 0) return;
  let slots: number[] = [];
  let model = '';
  let display = '';
  const flush = () => {
    if (slots.length === 0) return;
    state.parts.push(model);
    state.displayParts.push(display);
    state.sections.push(section);
    slots = [];
    model = '';
    display = '';
  };
  for (const node of nodes) {
    for (const chunk of splitTranslationText(node.value)) {
      const slot = state.texts.length;
      state.texts.push({ textNode: node, chunk });
      const tagged = `<kok-r-${slot}>${escapeTagText(chunk)}</kok-r-${slot}>`;
      if (tagged.length > 6000) throw new Error('单段文档内容过大。');
      if (model.length + tagged.length > 2600) flush();
      model += tagged;
      display += chunk;
      slots.push(slot);
    }
  }
  flush();
}

function resolveBookHref(baseDir: string, href: string): string | null {
  try {
    const uri = new URL(href, 'https://book.local/' + baseDir);
    if (uri.hostname !== 'book.local') return null;
    return decodeURIComponent(uri.pathname.replace(/^\/+/, ''));
  } catch {
    return null;
  }
}

function buildPreparedState(format: string, xmlEntries: Record<string, string>): PreparedState {
  const state: PreparedState = {
    format,
    parts: [],
    displayParts: [],
    sections: [],
    documents: new Map(),
    texts: []
  };

  if (format === 'docx') {
    const raw = xmlEntries['word/document.xml'];
    if (!raw) throw new Error('文档内容过大或不完整。');
    const doc = parseXml(raw);
    state.documents.set('word/document.xml', doc);
    for (const p of descendants(doc, e => hasNsLocal(e, W, 'p'))) {
      const tNodes = descendants(p, e => hasNsLocal(e, W, 't'))
        .filter(t => nearestAncestor(t, a => hasNsLocal(a, W, 'p')) === p)
        .flatMap(t => t.children.filter((n): n is XmlText => n.kind === 'text'));
      addBlock(state, tNodes, 0);
    }
  } else if (format === 'epub') {
    const containerRaw = xmlEntries['META-INF/container.xml'];
    if (!containerRaw) throw new Error('文档内容过大或不完整。');
    const container = parseXml(containerRaw);
    const rootfile = firstDescendant(container, e => hasNsLocal(e, CONTAINER_NS, 'rootfile'));
    const opf = rootfile ? getAttr(rootfile, 'full-path') : undefined;
    if (!opf || !xmlEntries[opf]) throw new Error('文档内容过大或不完整。');
    const pkg = parseXml(xmlEntries[opf]);
    const baseDir = opf.includes('/') ? opf.slice(0, opf.lastIndexOf('/') + 1) : '';
    const manifest = new Map<string, XmlElement>();
    for (const item of descendants(pkg, e => hasNsLocal(e, OPF_NS, 'item'))) {
      const id = getAttr(item, 'id');
      if (id !== undefined) manifest.set(id, item);
    }
    let section = 0;
    for (const spine of descendants(pkg, e => hasNsLocal(e, OPF_NS, 'spine'))) {
      for (const itemref of childElements(spine, e => hasNsLocal(e, OPF_NS, 'itemref'))) {
        const idref = getAttr(itemref, 'idref');
        const item = idref ? manifest.get(idref) : undefined;
        if (!item) continue;
        const href = getAttr(item, 'href');
        if (!href) continue;
        const name = resolveBookHref(baseDir, href);
        if (!name || state.documents.has(name)) continue;
        const docRaw = xmlEntries[name];
        if (!docRaw) throw new Error('文档内容过大或不完整。');
        const doc = parseXml(docRaw);
        const body = firstDescendant(doc, e => localName(e.name) === 'body');
        if (!body) continue;
        state.documents.set(name, doc);

        const blocks = descendants(body, e => EPUB_BLOCK_NAMES.has(localName(e.name))).filter(
          e => !descendants(e, d => EPUB_BLOCK_NAMES.has(localName(d.name))).length
        );
        if (blocks.length === 0) blocks.push(body);
        const before = state.parts.length;
        for (const block of blocks) {
          addBlock(state, collectTextNodes(block, EPUB_SKIP_ANCESTORS), section);
        }
        if (state.parts.length > before) section++;
      }
    }
  } else {
    throw new Error('原格式翻译支持 DOCX / EPUB。');
  }

  const totalChars = state.parts.reduce((sum, p) => sum + p.length, 0);
  if (state.parts.length === 0 || state.parts.length > 20000 || totalChars > 2000000) {
    throw new Error('翻译内容为空或过大，请按章节或页面翻译。');
  }
  return state;
}

export function prepareTranslationDocument(input: {
  format: string;
  xmlEntries: Record<string, string>;
}): { parts?: string[]; displayParts?: string[]; sections?: number[]; error?: string } {
  try {
    const state = buildPreparedState(input.format, input.xmlEntries || {});
    return { parts: state.parts, displayParts: state.displayParts, sections: state.sections };
  } catch (err) {
    return { error: err instanceof Error ? err.message : '文档内容过大或不完整。' };
  }
}

function makeEl(name: string, attrs: [string, string][] = [], children: XmlNode[] = []): XmlElement {
  const el: XmlElement = { kind: 'element', name, attrs, children };
  for (const c of children) {
    if (c.kind === 'element') c.parent = el;
  }
  return el;
}

function cloneNode(node: XmlNode): XmlNode {
  if (node.kind === 'element') return cloneElement(node);
  if (node.kind === 'text') return { kind: 'text', value: node.value };
  return { kind: 'raw', raw: node.raw };
}

function rewriteEpubIds(right: XmlElement): void {
  const map = new Map<string, string>();
  for (const el of descendantsAndSelf(right, () => true)) {
    for (const pair of el.attrs) {
      if (localName(pair[0]) === 'id') {
        const next = 'kok-translated-' + pair[1];
        map.set(pair[1], next);
        pair[1] = next;
      }
    }
  }
  for (const el of descendantsAndSelf(right, () => true)) {
    for (const pair of el.attrs) {
      if (localName(pair[0]) === 'href' && pair[1].startsWith('#')) {
        const mapped = map.get(pair[1].slice(1));
        if (mapped !== undefined) pair[1] = '#' + mapped;
      }
    }
  }
}

function rewriteWordIds(document: XmlElement): void {
  const table = firstDescendant(document, e => hasNsLocal(e, W, 'tbl'));
  if (!table) return;
  let last = 1000;
  for (const el of descendants(document, () => true)) {
    for (const [k, v] of el.attrs) {
      if (localName(k) === 'id' && /^-?\d+$/.test(v)) {
        const num = Number.parseInt(v, 10);
        if (num >= last && num < 2147483647) last = num + 1;
      }
    }
  }
  const cells = childElements(table, e => hasNsLocal(e, W, 'tr'))
    .map(row => childElements(row, e => hasNsLocal(e, W, 'tc'))[1])
    .filter((c): c is XmlElement => Boolean(c));
  const bookmarks = new Map<string, string>();

  for (const cell of cells) {
    for (const start of descendants(cell, e => hasNsLocal(e, W, 'bookmarkStart'))) {
      const idAttr = start.attrs.find(([k]) => localName(k) === 'id');
      if (idAttr) {
        const old = idAttr[1];
        idAttr[1] = String(last++);
        bookmarks.set(old, idAttr[1]);
      }
      const nameAttr = start.attrs.find(([k]) => localName(k) === 'name');
      if (nameAttr) nameAttr[1] = 'kok_tr_' + last;
    }
  }
  for (const cell of cells) {
    for (const end of descendants(cell, e => hasNsLocal(e, W, 'bookmarkEnd'))) {
      const idAttr = end.attrs.find(([k]) => localName(k) === 'id');
      if (idAttr) {
        const mapped = bookmarks.get(idAttr[1]);
        if (mapped !== undefined) idAttr[1] = mapped;
      }
    }
    for (const el of descendants(cell, e => localName(e.name) === 'docPr' || hasNsLocal(e, W, 'id'))) {
      const idAttr = el.attrs.find(([k]) => k === 'id');
      if (idAttr) {
        idAttr[1] = String(last++);
      } else {
        const valAttr = el.attrs.find(([k]) => localName(k) === 'val');
        if (valAttr) valAttr[1] = String(last++);
      }
    }
    const comments = descendants(cell, e => {
      const ln = localName(e.name);
      return ln === 'commentRangeStart' || ln === 'commentRangeEnd' || ln === 'commentReference';
    });
    for (const c of comments) removeNode(c);
  }
}

export function exportTranslationDocument(input: {
  format: string;
  xmlEntries: Record<string, string>;
  indices: number[];
  translated: string[];
  bilingual: boolean;
}): { updatedEntries?: Record<string, string>; error?: string } {
  try {
    const state = buildPreparedState(input.format, input.xmlEntries || {});
    const { indices, translated, bilingual } = input;
    if (
      !Array.isArray(indices) ||
      !Array.isArray(translated) ||
      indices.length === 0 ||
      indices.length !== translated.length ||
      new Set(indices).size !== indices.length ||
      indices.some(i => !Number.isInteger(i) || i < 0 || i >= state.parts.length) ||
      translated.reduce((sum, t) => sum + String(t ?? '').length, 0) > 16 * 1024 * 1024
    ) {
      return { error: '译文与原文件不匹配。' };
    }

    const originals = new Map<string, XmlElement>();
    for (const [k, v] of state.documents.entries()) {
      originals.set(k, cloneElement(v));
    }

    const values = new Map<number, string>();
    for (let n = 0; n < indices.length; n++) {
      const validated = validateTranslationPart({
        source: state.parts[indices[n]],
        translated: translated[n]
      });
      if (validated.error || !validated.values) {
        return { error: validated.error || '译文的格式标记不完整，请重试该段翻译。' };
      }
      for (const [slotKey, text] of Object.entries(validated.values)) {
        values.set(Number(slotKey), text);
      }
    }

    // Group slots by exact XmlText node identity and write concatenated translated chunks back.
    const grouped = new Map<XmlText, { index: number; chunk: string }[]>();
    for (let index = 0; index < state.texts.length; index++) {
      const entry = state.texts[index];
      let list = grouped.get(entry.textNode);
      if (!list) {
        list = [];
        grouped.set(entry.textNode, list);
      }
      list.push({ index, chunk: entry.chunk });
    }
    for (const [node, items] of grouped.entries()) {
      node.value = items.map(item => (values.has(item.index) ? values.get(item.index)! : item.chunk)).join('');
    }

    if (bilingual) {
      for (const [name, doc] of state.documents.entries()) {
        const original = originals.get(name)!;
        if (state.format === 'docx') {
          const body = firstChild(doc, e => hasNsLocal(e, W, 'body'));
          const sourceBody = firstChild(original, e => hasNsLocal(e, W, 'body'));
          if (!body || !sourceBody) throw new Error('文档内容过大或不完整。');
          const a = childElements(sourceBody, e => !hasNsLocal(e, W, 'sectPr'));
          const b = childElements(body, e => !hasNsLocal(e, W, 'sectPr'));
          const table = makeEl('w:tbl', [], [
            makeEl('w:tblPr', [], [
              makeEl('w:tblW', [['w:w', '21000'], ['w:type', 'dxa']]),
              makeEl('w:tblLayout', [['w:type', 'fixed']])
            ]),
            makeEl('w:tblGrid', [], [
              makeEl('w:gridCol', [['w:w', '10500']]),
              makeEl('w:gridCol', [['w:w', '10500']])
            ])
          ]);
          for (let n = 0; n < b.length; n++) {
            const row = makeEl('w:tr');
            for (const element of [a[n], b[n]]) {
              const cellChildren: XmlNode[] = [
                makeEl('w:tcPr', [], [makeEl('w:tcW', [['w:w', '10500'], ['w:type', 'dxa']])]),
                cloneElement(element)
              ];
              if (!hasNsLocal(element, W, 'p')) cellChildren.push(makeEl('w:p'));
              appendChild(row, makeEl('w:tc', [], cellChildren));
            }
            appendChild(table, row);
          }
          const origSect = firstChild(body, e => hasNsLocal(e, W, 'sectPr'));
          const section = origSect ? cloneElement(origSect) : makeEl('w:sectPr');
          section.parent = body;
          for (const el of childElements(section, e => hasNsLocal(e, W, 'cols') || hasNsLocal(e, W, 'pgSz'))) {
            removeNode(el);
          }
          appendChild(section, makeEl('w:pgSz', [['w:w', '23812'], ['w:h', '16838'], ['w:orient', 'landscape']]));
          table.parent = body;
          section.parent = body;
          body.children = [table, section];
          rewriteWordIds(doc);
        } else {
          const body = firstDescendant(doc, e => localName(e.name) === 'body');
          const oldBody = firstDescendant(original, e => localName(e.name) === 'body');
          if (!body || !oldBody) throw new Error('文档内容过大或不完整。');
          const left = makeEl('section', [['class', 'kok-original']], oldBody.children.map(cloneNode));
          const right = makeEl('section', [['class', 'kok-translated']], body.children.map(cloneNode));
          rewriteEpubIds(right);
          const wrapper = makeEl('div', [['class', 'kok-bilingual']], [left, right]);
          wrapper.parent = body;
          body.children = [wrapper];
          const head = firstDescendant(doc, e => localName(e.name) === 'head');
          if (head) {
            appendChild(
              head,
              makeEl('style', [], [
                {
                  kind: 'text',
                  value:
                    '.kok-bilingual{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:2em;}.kok-bilingual>section{min-width:0;overflow-wrap:anywhere;}.kok-translated{border-left:1px solid #8885;padding-left:1.5em;}'
                }
              ])
            );
          }
        }
      }
    }

    const updatedEntries: Record<string, string> = {};
    for (const [name, doc] of state.documents.entries()) {
      updatedEntries[name] = serializeXml(doc, true);
    }
    return { updatedEntries };
  } catch (err) {
    return { error: err instanceof Error ? err.message : '译文与原文件不匹配。' };
  }
}

// Keep getAttrLocal/setAttr imported cleanly if needed in future extensions
void getAttrLocal;
void setAttr;
