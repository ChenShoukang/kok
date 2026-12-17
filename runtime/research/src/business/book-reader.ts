// EPUB, DOCX, and plain-text book reading + TOC extraction migrated from
// src/Library.cs (ReadBook) and src/BookNavigation.cs.
import {
  parseXml,
  localName,
  hasNsLocal,
  descendants,
  descendantsAndSelf,
  firstDescendant,
  firstChild,
  childElements,
  getAttr,
  getAttrNs,
  textValue,
  removeNode,
  type XmlNode,
  type XmlElement
} from './xml-tree.ts';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const DC_NS = 'http://purl.org/dc/elements/1.1/';
const UNSAFE_HTML = new Set(['script', 'style', 'iframe', 'object', 'head']);
const BLOCK_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'li', 'blockquote', 'pre']);
const NEST_GUARD = new Set(['p', 'li', 'blockquote', 'pre']);
const HEADING_TAGS = new Set(['h1', 'h2', 'h3']);

const HTML_ENTITIES: Record<string, string> = {
  nbsp: '\u00a0', mdash: '\u2014', ndash: '\u2013', hellip: '\u2026',
  ldquo: '\u201c', rdquo: '\u201d', lsquo: '\u2018', rsquo: '\u2019',
  laquo: '\u00ab', raquo: '\u00bb', copy: '\u00a9', reg: '\u00ae',
  trade: '\u2122', times: '\u00d7', divide: '\u00f7', bull: '\u2022',
  middot: '\u00b7', deg: '\u00b0', plusmn: '\u00b1', sect: '\u00a7',
  para: '\u00b6', euro: '\u20ac', pound: '\u00a3', yen: '\u00a5',
  cent: '\u00a2', brvbar: '\u00a6', shy: '\u00ad', macr: '\u00af',
  acute: '\u00b4', micro: '\u00b5', cedil: '\u00b8', iquest: '\u00bf',
  iexcl: '\u00a1', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009',
  zwnj: '\u200c', zwj: '\u200d', lrm: '\u200e', rlm: '\u200f'
};

export interface BookChapter {
  title: string;
  text: string;
  sourcePath: string;
  placeholder: boolean;
  generatedTitle: boolean;
}

export interface BookTocEntry {
  title: string;
  source: string;
  chapter: number;
  start: number;
  depth: number;
}

export interface ParsedBook {
  title: string;
  chapters: BookChapter[];
  toc: BookTocEntry[];
}

export interface ParseBookInput {
  ext: string;
  name: string;
  text?: string;
  parts?: Record<string, string>;
  chapterTexts?: Record<string, string> | null;
}

function stripDoctype(xml: string): string {
  // Matches .NET XmlReader DtdProcessing.Ignore: ignore DOCTYPE declarations without resolving entities.
  let out = xml;
  let idx = out.indexOf('<!DOCTYPE');
  while (idx >= 0) {
    let pos = idx + 9;
    let inBracket = false;
    let quote = '';
    while (pos < out.length) {
      const ch = out[pos];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '[') {
        inBracket = true;
      } else if (ch === ']') {
        inBracket = false;
      } else if (ch === '>' && !inBracket) {
        pos++;
        break;
      }
      pos++;
    }
    out = out.slice(0, idx) + out.slice(pos);
    idx = out.indexOf('<!DOCTYPE', idx);
  }
  return out;
}

function decodeHtmlEntities(xml: string): string {
  return xml.replace(/&([A-Za-z][A-Za-z0-9]+);/g, (full, name: string) => {
    if (name === 'amp' || name === 'lt' || name === 'gt' || name === 'quot' || name === 'apos') return full;
    return HTML_ENTITIES[name] ?? full;
  });
}

function parsePartXml(raw: string | undefined): XmlElement {
  if (raw === undefined || raw === null) throw new Error('文档结构不完整。');
  return parseXml(decodeHtmlEntities(stripDoctype(raw)));
}

function resolveRelativePath(baseFile: string, href: string): { path: string; fragment: string } {
  try {
    const uri = new URL(href || '', `https://book.local/${baseFile}`);
    if (uri.hostname !== 'book.local') return { path: '', fragment: '' };
    const path = decodeURIComponent(uri.pathname.replace(/^\/+/, ''));
    const fragment = decodeURIComponent(uri.hash.replace(/^#/, ''));
    return { path, fragment };
  } catch {
    return { path: '', fragment: '' };
  }
}

function addToc(
  book: ParsedBook,
  title: string,
  chapter: number,
  start: number,
  depth: number,
  source: string
) {
  const clean = (title ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length === 0 || clean.length > 240 || chapter < 0 || chapter >= book.chapters.length || book.toc.length >= 4000) {
    return;
  }
  const clampedStart = Math.max(0, Math.min(book.chapters[chapter].text.length, start));
  if (book.toc.some(t => t.chapter === chapter && t.start === clampedStart && t.title === clean)) return;
  book.toc.push({
    title: clean,
    chapter,
    start: clampedStart,
    depth: Math.min(6, Math.max(0, depth)),
    source
  });
}

function stripUnsafe(body: XmlElement) {
  const unsafe = descendants(body, el => UNSAFE_HTML.has(localName(el.name)));
  for (const el of unsafe) removeNode(el);
}

function hasGuardAncestor(el: XmlElement, body: XmlElement): boolean {
  let cursor = el.parent;
  while (cursor && cursor !== body) {
    if (NEST_GUARD.has(localName(cursor.name))) return true;
    cursor = cursor.parent;
  }
  return false;
}

function collectBlocks(body: XmlElement): { title: string; blocks: XmlElement[] } {
  const heading = firstDescendant(body, el => HEADING_TAGS.has(localName(el.name)));
  const title = heading ? textValue(heading).trim() : '';
  const blocks = descendants(
    body,
    el => BLOCK_TAGS.has(localName(el.name)) && !hasGuardAncestor(el, body) && textValue(el).trim().length > 0
  );
  if (blocks.length > 1 && textValue(blocks[0]).trim() === title) {
    blocks.shift();
  }
  return { title, blocks };
}

function collectDocumentOrder(node: XmlNode, out: Map<XmlNode, number>) {
  out.set(node, out.size);
  if (node.kind === 'element') {
    for (const child of node.children) collectDocumentOrder(child, out);
  }
}

function textLengthBefore(block: XmlElement, targetOrder: number, orderMap: Map<XmlNode, number>): number {
  let sum = 0;
  const walk = (n: XmlNode) => {
    const o = orderMap.get(n) ?? 0;
    if (n.kind === 'text') {
      if (o < targetOrder) sum += n.value.length;
      return;
    }
    if (n.kind === 'element') {
      for (const c of n.children) walk(c);
    }
  };
  walk(block);
  return sum;
}

function idAttrs(el: XmlElement): string[] {
  const out: string[] = [];
  for (const [k, v] of el.attrs) {
    if (localName(k) === 'id' && v) out.push(v);
  }
  return out;
}

function extractEpubAnchors(rawXml: string): Map<string, number> {
  const root = parsePartXml(rawXml);
  const body = firstDescendant(root, el => localName(el.name) === 'body') ?? root;
  stripUnsafe(body);
  const { blocks } = collectBlocks(body);
  if (blocks.length === 0) blocks.push(body);

  const orderMap = new Map<XmlNode, number>();
  collectDocumentOrder(body, orderMap);

  const offsets = new Map<string, number>();
  const positions = new Map<XmlElement, number>();
  let offset = 0;
  for (const block of blocks) {
    positions.set(block, offset);
    const fullText = textValue(block);
    const trimLead = fullText.length - fullText.trimStart().length;
    for (const el of descendantsAndSelf(block, e => idAttrs(e).length > 0)) {
      const before = textLengthBefore(block, orderMap.get(el) ?? 0, orderMap);
      for (const id of idAttrs(el)) {
        if (!offsets.has(id)) offsets.set(id, offset + Math.max(0, before - trimLead));
      }
    }
    let parent = block.parent;
    while (parent && parent !== body) {
      for (const id of idAttrs(parent)) {
        if (!offsets.has(id)) offsets.set(id, offset);
      }
      parent = parent.parent;
    }
    offset += fullText.trim().length + 2;
  }

  for (const el of descendantsAndSelf(body, e => idAttrs(e).length > 0)) {
    const elOrder = orderMap.get(el) ?? 0;
    const following = blocks.find(b => (orderMap.get(b) ?? 0) > elOrder);
    for (const id of idAttrs(el)) {
      if (!offsets.has(id)) offsets.set(id, following ? (positions.get(following) ?? 0) : Math.max(0, offset - 2));
    }
  }
  return offsets;
}

function parseEpub(book: ParsedBook, parts: Record<string, string>) {
  const container = parsePartXml(parts['META-INF/container.xml']);
  const rootfile = firstDescendant(container, el => localName(el.name) === 'rootfile');
  const opfPath = rootfile ? getAttr(rootfile, 'full-path') ?? '' : '';
  if (!opfPath || !(opfPath in parts)) throw new Error('文档结构不完整。');
  const pkg = parsePartXml(parts[opfPath]);

  const dcTitle = firstDescendant(pkg, el => hasNsLocal(el, DC_NS, 'title'));
  if (dcTitle && textValue(dcTitle)) book.title = textValue(dcTitle);

  const baseDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const manifest = new Map<string, XmlElement>();
  const allItems: XmlElement[] = [];
  for (const m of descendants(pkg, el => localName(el.name) === 'manifest')) {
    for (const item of childElements(m, el => localName(el.name) === 'item')) {
      allItems.push(item);
      const id = getAttr(item, 'id');
      if (id) manifest.set(id, item);
    }
  }

  for (const spine of descendants(pkg, el => localName(el.name) === 'spine')) {
    for (const ref of childElements(spine, el => localName(el.name) === 'itemref')) {
      const idref = getAttr(ref, 'idref') ?? '';
      const item = manifest.get(idref);
      if (!item) continue;
      const href = getAttr(item, 'href') ?? '';
      if (!href) continue;
      const { path } = resolveRelativePath(baseDir, href);
      if (!path || !(path in parts)) continue;
      if (book.chapters.length > 2000) throw new Error('电子书内容过大。');
      const root = parsePartXml(parts[path]);
      const body = firstDescendant(root, el => localName(el.name) === 'body') ?? root;
      stripUnsafe(body);
      const { title, blocks } = collectBlocks(body);
      const text = blocks.length > 0 ? blocks.map(b => textValue(b).trim()).join('\n\n') : textValue(body).trim();
      if (text.length > 0) {
        const gen = !title;
        book.chapters.push({
          sourcePath: path,
          generatedTitle: gen,
          title: gen ? `第 ${book.chapters.length + 1} 节` : title,
          text,
          placeholder: false
        });
      }
    }
  }

  try {
    const anchorCache = new Map<string, Map<string, number>>();
    const addLink = (docPath: string, href: string, title: string, depth: number, source: string) => {
      if (!href || !href.trim()) return;
      const { path, fragment } = resolveRelativePath(docPath, href);
      const chapter = book.chapters.findIndex(c => c.sourcePath === path);
      if (chapter < 0) return;
      let start = 0;
      if (fragment.length > 0) {
        let anchors = anchorCache.get(path);
        if (!anchors) {
          anchors = path in parts ? extractEpubAnchors(parts[path]) : new Map();
          anchorCache.set(path, anchors);
        }
        start = anchors.get(fragment) ?? 0;
      }
      addToc(book, title, chapter, start, depth, source);
    };

    const navItem = allItems.find(el => (getAttr(el, 'properties') ?? '').split(' ').includes('nav'));
    if (navItem) {
      try {
        const { path: navPath } = resolveRelativePath(opfPath, getAttr(navItem, 'href') ?? '');
        if (navPath && navPath in parts) {
          const navDoc = parsePartXml(parts[navPath]);
          const tocEl = firstDescendant(
            navDoc,
            el => localName(el.name) === 'nav' && el.attrs.some(([k, v]) => localName(k) === 'type' && v.split(' ').includes('toc'))
          );
          if (tocEl) {
            for (const link of descendants(tocEl, el => localName(el.name) === 'a')) {
              let liCount = 0;
              let cur = link.parent;
              while (cur) {
                if (localName(cur.name) === 'li') liCount++;
                cur = cur.parent;
              }
              addLink(navPath, getAttr(link, 'href') ?? '', textValue(link), Math.max(0, liCount - 1), 'epub-nav');
            }
          }
        }
      } catch {
        // Malformed nav falls back to NCX
      }
    }

    if (book.toc.length === 0) {
      const ncxItem = allItems.find(el => getAttr(el, 'media-type') === 'application/x-dtbncx+xml');
      if (ncxItem) {
        const { path: ncxPath } = resolveRelativePath(opfPath, getAttr(ncxItem, 'href') ?? '');
        if (ncxPath && ncxPath in parts) {
          const ncxDoc = parsePartXml(parts[ncxPath]);
          for (const point of descendants(ncxDoc, el => localName(el.name) === 'navPoint')) {
            const content = firstChild(point, el => localName(el.name) === 'content');
            const label = firstChild(point, el => localName(el.name) === 'navLabel');
            if (!content || !label) continue;
            let depth = 0;
            let cur = point.parent;
            while (cur) {
              if (localName(cur.name) === 'navPoint') depth++;
              cur = cur.parent;
            }
            addLink(ncxPath, getAttr(content, 'src') ?? '', textValue(label), depth, 'epub-ncx');
          }
        }
      }
    }
  } catch {
    book.toc = [];
  }
}

function parseDocx(book: ParsedBook, parts: Record<string, string>) {
  const docRoot = parsePartXml(parts['word/document.xml']);
  const paragraphs = descendants(docRoot, el => hasNsLocal(el, W_NS, 'p'));
  const paraTexts = paragraphs.map(p => descendants(p, el => hasNsLocal(el, W_NS, 't')).map(textValue).join(''));
  book.chapters.push({
    title: book.title,
    text: paraTexts.join('\n\n'),
    sourcePath: '',
    placeholder: false,
    generatedTitle: false
  });

  try {
    const styles = new Map<string, number>();
    if ('word/styles.xml' in parts) {
      const styleRoot = parsePartXml(parts['word/styles.xml']);
      const defs = descendants(styleRoot, el => hasNsLocal(el, W_NS, 'style'));
      for (const s of defs) {
        const id = getAttrNs(s, W_NS, 'styleId');
        if (!id) continue;
        const outline = firstDescendant(s, el => hasNsLocal(el, W_NS, 'outlineLvl'));
        const nameEl = firstChild(s, el => hasNsLocal(el, W_NS, 'name'));
        const name = nameEl ? getAttrNs(nameEl, W_NS, 'val') : undefined;
        const outlineVal = outline ? getAttrNs(outline, W_NS, 'val') : undefined;
        const lvl = outlineVal !== undefined ? Number.parseInt(outlineVal, 10) : NaN;
        const match = /^(?:heading|标题)\s*([1-6])$/i.exec(name ?? id);
        if (!Number.isNaN(lvl) && lvl >= 0 && lvl < 6) styles.set(id, lvl);
        else if (match) styles.set(id, Number.parseInt(match[1], 10) - 1);
      }
      for (let pass = 0; pass < 8; pass++) {
        for (const s of defs) {
          const id = getAttrNs(s, W_NS, 'styleId');
          const basedOn = firstChild(s, el => hasNsLocal(el, W_NS, 'basedOn'));
          const parent = basedOn ? getAttrNs(basedOn, W_NS, 'val') : undefined;
          if (id && !styles.has(id) && parent && styles.has(parent)) {
            styles.set(id, styles.get(parent)!);
          }
        }
      }
    }

    let offset = 0;
    for (let i = 0; i < paragraphs.length; i++) {
      const p = paragraphs[i];
      const text = paraTexts[i];
      const pPr = firstChild(p, el => hasNsLocal(el, W_NS, 'pPr'));
      const outline = pPr ? firstChild(pPr, el => hasNsLocal(el, W_NS, 'outlineLvl')) : undefined;
      const pStyle = pPr ? firstChild(pPr, el => hasNsLocal(el, W_NS, 'pStyle')) : undefined;
      const styleId = pStyle ? getAttrNs(pStyle, W_NS, 'val') : undefined;
      const outlineVal = outline ? getAttrNs(outline, W_NS, 'val') : undefined;
      const lvl = outlineVal !== undefined ? Number.parseInt(outlineVal, 10) : NaN;
      if (!Number.isNaN(lvl) && lvl >= 0 && lvl < 6) {
        addToc(book, text, 0, offset, lvl, 'word-outline');
      } else if (styleId && styles.has(styleId)) {
        addToc(book, text, 0, offset, styles.get(styleId)!, 'word-style');
      }
      offset += text.length + 2;
    }
  } catch {
    book.toc = [];
  }
}

function parsePlainText(book: ParsedBook, ext: string, rawText: string) {
  let remaining = rawText ?? '';
  const chunk = 16000;
  while (remaining.length > 0) {
    let end = Math.min(chunk, remaining.length);
    if (end < remaining.length) {
      const nl = remaining.indexOf('\n', end);
      if (nl >= 0 && nl < end + 4000) end = nl + 1;
    }
    const gen = book.chapters.length > 0;
    book.chapters.push({
      generatedTitle: gen,
      title: gen ? `第 ${book.chapters.length + 1} 节` : book.title,
      text: remaining.slice(0, end),
      sourcePath: '',
      placeholder: false
    });
    remaining = remaining.slice(end);
  }

  for (let ch = 0; ch < book.chapters.length; ch++) {
    const text = book.chapters[ch].text;
    const regex = /^([^\r\n]{1,100})\r?$/gm;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      const value = m[1].trim();
      const md = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(value);
      if (md && (ext === '.md' || ext === '.markdown')) {
        addToc(book, md[2], ch, m.index, md[1].length - 1, 'markdown');
        continue;
      }
      if (
        /^(?:第[零〇一二三四五六七八九十百千万两0-9０-９]{1,14}[章节卷回部篇集](?:\s|[：:、.．]|[^。！？!?]{0,60}$)|(?:chapter|part|book)\s+(?:\d+|[ivxlcdm]+)\b|序章$|序言$|前言$|引子$|后记$|尾声$)/i.test(
          value
        ) &&
        !/[。！？!?]$/.test(value)
      ) {
        addToc(book, value, ch, m.index, value.includes('卷') ? 0 : 1, 'text-heading');
      }
    }
  }
}

export function parseBookContent(input: ParseBookInput): { ok: boolean; book?: ParsedBook; error?: string } {
  try {
    const ext = (input.ext ?? '').toLowerCase();
    const book: ParsedBook = { title: input.name ?? '', chapters: [], toc: [] };
    if (ext === '.epub') {
      parseEpub(book, input.parts ?? {});
    } else if (ext === '.docx') {
      parseDocx(book, input.parts ?? {});
    } else {
      parsePlainText(book, ext, input.text ?? '');
    }

    if (book.chapters.length === 0) {
      book.chapters.push({
        title: input.name ?? '',
        placeholder: true,
        generatedTitle: false,
        sourcePath: '',
        text: '这个文件没有可读取的文字内容。扫描版文档需要先进行 OCR；加密电子书需要授权阅读器。'
      });
    }

    if (input.chapterTexts) {
      for (const [key, val] of Object.entries(input.chapterTexts)) {
        const idx = Number.parseInt(key, 10);
        if (String(idx) === key && idx >= 0 && idx < book.chapters.length) {
          book.chapters[idx].text = val;
        }
      }
    }

    if (book.toc.length === 0) {
      for (let n = 0; n < book.chapters.length; n++) {
        addToc(book, book.chapters[n].title, n, 0, 0, book.chapters[n].generatedTitle ? 'section' : 'spine');
      }
    }

    return { ok: true, book };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '文档结构不完整。' };
  }
}
