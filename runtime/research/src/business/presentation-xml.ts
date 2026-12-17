// Presentation OOXML package builder, reader and in-place XML patcher.
// Keeps media/binary ZIP I/O in the thin native host while owning all XML parsing, validation and mutation.

import { designSlides, type Slide } from './slide-design.ts';
import { parseChartData } from './spreadsheet-xml.ts';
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
  getAttrNs,
  hasNsLocal,
  insertAfter,
  insertFirst,
  localName,
  parseXml,
  removeNode,
  serializeXml,
  setAttr,
  setTextValue,
  textValue,
  type XmlElement
} from './xml-tree.ts';

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const K = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function relPath(part: string): string {
  const idx = part.lastIndexOf('/');
  const folder = idx >= 0 ? part.slice(0, idx) : '';
  const file = idx >= 0 ? part.slice(idx + 1) : part;
  return (folder ? folder + '/_rels/' : '_rels/') + file + '.rels';
}

function fileNameOf(part: string): string {
  const idx = part.lastIndexOf('/');
  return idx >= 0 ? part.slice(idx + 1) : part;
}

function resolveRel(part: string, target: string | undefined, targetMode?: string): string | null {
  if (!target || targetMode === 'External') return null;
  try {
    const url = new URL(target, 'https://presentation.local/' + part);
    if (url.hostname !== 'presentation.local' || url.protocol !== 'https:') return null;
    return decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  } catch {
    return null;
  }
}

function numberAttr(el: XmlElement | undefined, name: string, fallback = 0): number {
  if (!el) return fallback;
  const raw = getAttr(el, name);
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function hexColor(el: XmlElement | undefined, colors: Record<string, string>, fallback = ''): string {
  if (!el) return fallback;
  const raw = descendantsAndSelf(
    el,
    e => hasNsLocal(e, A, 'srgbClr') || hasNsLocal(e, A, 'schemeClr') || hasNsLocal(e, A, 'sysClr')
  )[0];
  if (!raw) return fallback;
  let value = getAttr(raw, hasNsLocal(raw, A, 'sysClr') ? 'lastClr' : 'val') ?? '';
  if (hasNsLocal(raw, A, 'schemeClr')) {
    if (value === 'tx1') value = 'dk1';
    if (value === 'bg1') value = 'lt1';
    if (value === 'tx2') value = 'dk2';
    if (value === 'bg2') value = 'lt2';
    value = Object.prototype.hasOwnProperty.call(colors, value) ? colors[value] : fallback;
  }
  return /^[0-9A-Fa-f]{6}$/.test(value) ? value.toUpperCase() : fallback;
}

function extractPlainText(shape: XmlElement): string {
  return descendants(shape, e => hasNsLocal(e, A, 'p'))
    .map(p =>
      descendants(p, n => hasNsLocal(n, A, 't') || hasNsLocal(n, A, 'br'))
        .map(n => (hasNsLocal(n, A, 'br') ? '\n' : textValue(n)))
        .join('')
    )
    .join('\n');
}

function parseRelations(parts: Record<string, string>, part: string): Record<string, string> {
  const raw = parts[relPath(part)];
  const map: Record<string, string> = {};
  if (!raw) return map;
  const root = parseXml(raw);
  for (const el of childElements(root)) {
    const resolved = resolveRel(part, getAttr(el, 'Target'), getAttr(el, 'TargetMode'));
    const id = getAttr(el, 'Id') ?? '';
    if (resolved !== null) map[id] = resolved;
  }
  return map;
}

function makeElement(name: string, attrs: [string, string][] = [], children: XmlElement['children'] = []): XmlElement {
  const el: XmlElement = { kind: 'element', name, attrs, children };
  for (const c of children) {
    if (c.kind === 'element') c.parent = el;
  }
  return el;
}

function notesParagraphsXml(text: string): string {
  return text
    .split('\n')
    .map(line => `<a:p><a:r><a:t xml:space="preserve">${encodeXmlText(line)}</a:t></a:r></a:p>`)
    .join('');
}

function buildNotesXml(text: string): string {
  return (
    XML_DECL +
    `<p:notes xmlns:p="${P}" xmlns:a="${A}"><p:cSld><p:spTree>` +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>' +
    `<p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${notesParagraphsXml(text)}</p:txBody></p:sp>` +
    '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>'
  );
}

function emptyGroupTree(): string {
  return (
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
  );
}

export interface DeckFilePart {
  path: string;
  content: string;
}

export function buildDeckPackage(input: {
  slides?: (Slide & { notes?: string })[] | null;
  theme?: string;
}): { files?: DeckFilePart[]; error?: string; errorKind?: 'invalid_data' | 'format' } {
  const slides = input.slides;
  if (!Array.isArray(slides) || slides.length < 1 || slides.length > 20) {
    return { error: 'Agent 修改无效。', errorKind: 'invalid_data' };
  }
  const theme = typeof input.theme === 'string' ? input.theme : 'editorial';
  const designed = designSlides({
    slides: slides.map((row, index) => ({ row, page: index + 1, theme }))
  });
  if (designed.error || !designed.pages || designed.pages.length !== slides.length) {
    return { error: designed.error || 'Incomplete slide layout result.', errorKind: 'format' };
  }

  const files: DeckFilePart[] = [];
  let types =
    `<Types xmlns="${CT}">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>';
  let ids = '';
  let rels = `<Relationships xmlns="${K}"><Relationship Id="master" Type="${R}/slideMaster" Target="slideMasters/slideMaster1.xml"/>`;
  let noteCount = 0;

  for (let n = 0; n < slides.length; n++) {
    const i = n + 1;
    ids += `<p:sldId id="${255 + i}" r:id="s${i}"/>`;
    rels += `<Relationship Id="s${i}" Type="${R}/slide" Target="slides/slide${i}.xml"/>`;
    types += `<Override PartName="/ppt/slides/slide${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`;

    const slidePart = `ppt/slides/slide${i}.xml`;
    files.push({ path: slidePart, content: XML_DECL + designed.pages[n] });

    const noteText = slides[n]?.notes == null ? '' : String(slides[n].notes);
    let slideRels = `<Relationship Id="layout" Type="${R}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`;
    if (noteText.length > 0) {
      noteCount++;
      const notePart = `ppt/notesSlides/notesSlide${noteCount}.xml`;
      slideRels += `<Relationship Id="kokNotes" Type="${R}/notesSlide" Target="../notesSlides/notesSlide${noteCount}.xml"/>`;
      types += `<Override PartName="/${notePart}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`;
      files.push({
        path: relPath(notePart),
        content: XML_DECL + `<Relationships xmlns="${K}"><Relationship Id="slide" Type="${R}/slide" Target="../slides/slide${i}.xml"/></Relationships>`
      });
      files.push({ path: notePart, content: buildNotesXml(noteText) });
    }
    files.push({
      path: `ppt/slides/_rels/slide${i}.xml.rels`,
      content: XML_DECL + `<Relationships xmlns="${K}">${slideRels}</Relationships>`
    });
  }

  types += '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>';
  files.push({ path: '[Content_Types].xml', content: XML_DECL + types });
  files.push({
    path: '_rels/.rels',
    content: XML_DECL + `<Relationships xmlns="${K}"><Relationship Id="presentation" Type="${R}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`
  });
  files.push({
    path: 'ppt/presentation.xml',
    content:
      XML_DECL +
      `<p:presentation xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}">` +
      '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="master"/></p:sldMasterIdLst>' +
      `<p:sldIdLst>${ids}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`
  });
  files.push({ path: 'ppt/_rels/presentation.xml.rels', content: XML_DECL + rels + '</Relationships>' });
  files.push({
    path: 'ppt/slideMasters/slideMaster1.xml',
    content:
      XML_DECL +
      `<p:sldMaster xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}"><p:cSld><p:spTree>${emptyGroupTree()}</p:spTree></p:cSld>` +
      '<p:clrMap accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" bg1="lt1" bg2="lt2" folHlink="folHlink" hlink="hlink" tx1="dk1" tx2="dk2"/>' +
      '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="layout"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>'
  });
  files.push({
    path: 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    content:
      XML_DECL +
      `<Relationships xmlns="${K}"><Relationship Id="layout" Type="${R}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>` +
      `<Relationship Id="theme" Type="${R}/theme" Target="../theme/theme1.xml"/></Relationships>`
  });
  files.push({
    path: 'ppt/slideLayouts/slideLayout1.xml',
    content:
      XML_DECL +
      `<p:sldLayout xmlns:p="${P}" xmlns:a="${A}" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${emptyGroupTree()}</p:spTree></p:cSld>` +
      '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'
  });
  files.push({
    path: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    content:
      XML_DECL +
      `<Relationships xmlns="${K}"><Relationship Id="master" Type="${R}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`
  });

  const colorNames = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
  const colorValues = ['222222', 'FFFFFF', '444444', 'F2F2F2', '5E82B8', '6A9A85', 'D0A25E', '9C86B9', '7899A5', 'B87D82', '326DCE', '8658A5'];
  const colorsXml = colorNames.map((name, idx) => `<a:${name}><a:srgbClr val="${colorValues[idx]}"/></a:${name}>`).join('');
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = `<a:ln w="12700">${fill}<a:prstDash val="solid"/></a:ln>`;
  files.push({
    path: 'ppt/theme/theme1.xml',
    content:
      XML_DECL +
      `<a:theme xmlns:a="${A}" name="kok"><a:themeElements><a:clrScheme name="kok">${colorsXml}</a:clrScheme>` +
      '<a:fontScheme name="kok"><a:majorFont><a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Arial"/></a:majorFont>' +
      '<a:minorFont><a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Arial"/></a:minorFont></a:fontScheme>' +
      `<a:fmtScheme name="kok"><a:fillStyleLst>${fill}${fill}${fill}</a:fillStyleLst><a:lnStyleLst>${line}${line}${line}</a:lnStyleLst>` +
      '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
      `<a:bgFillStyleLst>${fill}${fill}${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`
  });

  return { files };
}

export interface ParsedPresentationShape {
  id: string;
  kind: string;
  text: string;
  fontFamily: string;
  color: string;
  fill: string;
  line: string;
  image: string;
  align: string;
  valign: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
  rotation: number;
  padX: number;
  padY: number;
  bold: boolean;
  italic: boolean;
  chart?: unknown;
}

export interface ParsedPresentationSlide {
  id: string;
  title: string;
  notes: string;
  background: string;
  shapes: ParsedPresentationShape[];
}

export interface ParsedPresentationDeck {
  name: string;
  width: number;
  height: number;
  unsupported: number;
  linked: boolean;
  slides: ParsedPresentationSlide[];
}

export interface ImageHydrationRef {
  slideIndex: number;
  shapeIndex: number;
  part: string;
  mime: string;
}

function imageMime(target: string): string {
  const dot = target.lastIndexOf('.');
  const ext = dot >= 0 ? target.slice(dot).toLowerCase() : '';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.bmp') return 'image/bmp';
  return '';
}

export function parsePresentationXml(input: {
  parts: Record<string, string>;
  entries: Record<string, number>;
  linked: boolean;
  images: boolean;
}): { deck?: ParsedPresentationDeck; imageRefs?: ImageHydrationRef[]; error?: string } {
  try {
    const { parts, entries, linked, images } = input;
    const presXml = parts['ppt/presentation.xml'];
    if (!presXml || !Object.prototype.hasOwnProperty.call(entries, '[Content_Types].xml')) {
      return { error: 'PPTX 文件结构无效。' };
    }
    const presentation = parseXml(presXml);
    const dimensions = firstChild(presentation, e => hasNsLocal(e, P, 'sldSz'));
    const width = numberAttr(dimensions, 'cx', 12192000) / 914400;
    const height = numberAttr(dimensions, 'cy', 6858000) / 914400;
    if (width < 1 || width > 60 || height < 1 || height > 60) {
      return { error: '幻灯片尺寸无效。' };
    }

    const deck: ParsedPresentationDeck = { name: '', width, height, unsupported: 0, linked, slides: [] };
    const imageRefs: ImageHydrationRef[] = [];

    const colors: Record<string, string> = { dk1: '000000', lt1: 'FFFFFF', accent1: '4472C4' };
    if (parts['ppt/theme/theme1.xml']) {
      const theme = parseXml(parts['ppt/theme/theme1.xml']);
      for (const scheme of descendants(theme, e => hasNsLocal(e, A, 'clrScheme'))) {
        for (const color of childElements(scheme)) {
          colors[localName(color.name)] = hexColor(color, colors, '222222');
        }
      }
    }

    const relations = parseRelations(parts, 'ppt/presentation.xml');
    const ids = descendants(presentation, e => hasNsLocal(e, P, 'sldId'));
    if (ids.length < 1 || ids.length > 100) {
      return { error: '轻量演示支持 1 至 100 张幻灯片。' };
    }

    let imageBytes = 0;
    let textCharacters = 0;

    for (let slideIdx = 0; slideIdx < ids.length; slideIdx++) {
      const row = ids[slideIdx];
      const rid = getAttrNs(row, R, 'id') ?? '';
      const source = relations[rid];
      if (!source || !parts[source]) return { error: 'PPTX 文件结构无效。' };
      const xml = parseXml(parts[source]);
      const links = parseRelations(parts, source);
      const slide: ParsedPresentationSlide = {
        id: 'slide-' + (getAttr(row, 'id') ?? ''),
        title: '',
        notes: '',
        background: hexColor(firstDescendant(xml, e => hasNsLocal(e, P, 'bgPr')), colors, 'FFFFFF'),
        shapes: []
      };

      const tree = firstDescendant(xml, e => hasNsLocal(e, P, 'spTree'));
      if (!tree) return { error: 'PPTX 文件结构无效。' };
      deck.unsupported +=
        descendants(xml, e => hasNsLocal(e, P, 'timing')).length +
        descendants(xml, e => hasNsLocal(e, P, 'transition')).length;

      const treeChildren = childElements(tree);
      if (treeChildren.length > 502) return { error: '幻灯片元素过多，请使用系统应用。' };
      deck.unsupported += treeChildren.filter(e => hasNsLocal(e, P, 'grpSp')).length;

      const elements = treeChildren.filter(e => hasNsLocal(e, P, 'sp') || hasNsLocal(e, P, 'pic'));
      let index = 0;
      for (const element of elements) {
        const shape: ParsedPresentationShape = {
          id: `${slide.id}-${index++}`,
          kind: 'text',
          text: '',
          fontFamily: 'Microsoft YaHei',
          color: '222222',
          fill: '',
          line: '',
          image: '',
          align: 'left',
          valign: 'top',
          x: 0,
          y: 0,
          w: 5,
          h: 1,
          fontSize: 24,
          rotation: 0,
          padX: 0,
          padY: 0,
          bold: false,
          italic: false
        };
        const transform = firstDescendant(element, e => hasNsLocal(e, A, 'xfrm'));
        const off = transform ? firstChild(transform, e => hasNsLocal(e, A, 'off')) : undefined;
        const ext = transform ? firstChild(transform, e => hasNsLocal(e, A, 'ext')) : undefined;
        const isTitle = descendants(element, e => hasNsLocal(e, P, 'ph')).some(e => {
          const t = getAttr(e, 'type') ?? '';
          return t === 'title' || t === 'ctrTitle';
        });
        shape.x = numberAttr(off, 'x', 548640) / 914400;
        shape.y = numberAttr(off, 'y', isTitle ? 365760 : 1645920) / 914400;
        shape.w = Math.min(60, Math.max(0.05, numberAttr(ext, 'cx', deck.width * 914400 - 1097280) / 914400));
        shape.h = Math.min(
          60,
          Math.max(0.05, numberAttr(ext, 'cy', isTitle ? 914400 : deck.height * 914400 - 2194560) / 914400)
        );
        shape.rotation = numberAttr(transform, 'rot', 0) / 60000;

        const properties = firstChild(element, e => hasNsLocal(e, P, 'spPr'));
        shape.fill = hexColor(properties ? firstChild(properties, e => hasNsLocal(e, A, 'solidFill')) : undefined, colors);
        shape.line = hexColor(properties ? firstChild(properties, e => hasNsLocal(e, A, 'ln')) : undefined, colors);
        const geometry = properties ? firstChild(properties, e => hasNsLocal(e, A, 'prstGeom')) : undefined;
        const prst = getAttr(geometry ?? properties ?? element, 'prst');
        if (geometry && prst === 'ellipse') shape.kind = 'ellipse';
        else if (geometry && prst === 'roundRect') shape.kind = 'roundRect';

        if (hasNsLocal(element, P, 'pic')) {
          shape.kind = 'image';
          const blip = firstDescendant(element, e => hasNsLocal(e, A, 'blip'));
          const embedId = blip ? getAttrNs(blip, R, 'embed') ?? '' : '';
          const target = links[embedId];
          if (!target) {
            deck.unsupported++;
            continue;
          }
          const entryLen = entries[target];
          const mime = imageMime(target);
          if (entryLen === undefined || entryLen > 8 * 1024 * 1024 || !mime) {
            deck.unsupported++;
            continue;
          }
          if (images) {
            imageBytes += entryLen;
            if (imageBytes > 20 * 1024 * 1024) return { error: 'PPTX 图片超过轻量预览限制。' };
            imageRefs.push({ slideIndex: slideIdx, shapeIndex: slide.shapes.length, part: target, mime });
          }
        } else {
          shape.text = extractPlainText(element);
          textCharacters += shape.text.length;
          if (shape.text.length > 50000 || textCharacters > 2000000) return { error: '幻灯片文字过长。' };
          const run = firstDescendant(element, e => hasNsLocal(e, A, 'rPr') || hasNsLocal(e, A, 'defRPr'));
          shape.fontSize = Math.max(6, Math.min(160, numberAttr(run, 'sz', isTitle ? 3200 : 2400) / 100));
          shape.bold = (run ? getAttr(run, 'b') : '') === '1';
          shape.italic = (run ? getAttr(run, 'i') : '') === '1';
          shape.color = hexColor(run, colors, '222222');
          const face = run
            ? firstChild(run, e => hasNsLocal(e, A, 'ea')) ?? firstChild(run, e => hasNsLocal(e, A, 'latin'))
            : undefined;
          shape.fontFamily = (face ? getAttr(face, 'typeface') : undefined) ?? 'Microsoft YaHei';
          if (shape.fontFamily.startsWith('+')) shape.fontFamily = 'Microsoft YaHei';
          const pPr = firstDescendant(element, e => hasNsLocal(e, A, 'pPr'));
          const alignment = pPr ? getAttr(pPr, 'algn') ?? '' : '';
          shape.align = alignment === 'ctr' ? 'center' : alignment === 'r' ? 'right' : 'left';
          const bodyPr = firstDescendant(element, e => hasNsLocal(e, A, 'bodyPr'));
          const anchor = bodyPr ? getAttr(bodyPr, 'anchor') ?? '' : '';
          shape.valign = anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top';
          shape.padX = Math.max(0, numberAttr(bodyPr, 'lIns', 0) / 914400);
          shape.padY = Math.max(0, numberAttr(bodyPr, 'tIns', 0) / 914400);
          if (isTitle) slide.title = shape.text;
        }
        slide.shapes.push(shape);
      }

      for (const frame of treeChildren.filter(e => hasNsLocal(e, P, 'graphicFrame'))) {
        let chart: unknown = null;
        try {
          const chartRef = firstDescendant(frame, e => hasNsLocal(e, C, 'chart'));
          const relId = chartRef ? getAttrNs(chartRef, R, 'id') : undefined;
          const chartPart = relId ? links[relId] : undefined;
          if (chartPart && parts[chartPart]) {
            const parsedChart = parseChartData({ xml: parts[chartPart] });
            if (parsedChart) chart = parsedChart;
          }
        } catch {
          chart = null;
        }
        if (!chart) {
          deck.unsupported++;
          continue;
        }
        if (!deck.linked) deck.unsupported++;
        const xfrm = firstChild(frame, e => hasNsLocal(e, P, 'xfrm'));
        const off = xfrm ? firstChild(xfrm, e => hasNsLocal(e, A, 'off')) : undefined;
        const ext = xfrm ? firstChild(xfrm, e => hasNsLocal(e, A, 'ext')) : undefined;
        const cNvPr = firstDescendant(frame, e => hasNsLocal(e, P, 'cNvPr'));
        slide.shapes.push({
          id: `${slide.id}-chart-${cNvPr ? getAttr(cNvPr, 'id') ?? '' : ''}`,
          kind: 'chart',
          text: '',
          fontFamily: 'Microsoft YaHei',
          color: '222222',
          fill: '',
          line: '',
          image: '',
          align: 'left',
          valign: 'top',
          x: numberAttr(off, 'x', 0) / 914400,
          y: numberAttr(off, 'y', 0) / 914400,
          w: numberAttr(ext, 'cx', 0) / 914400,
          h: numberAttr(ext, 'cy', 0) / 914400,
          fontSize: 24,
          rotation: 0,
          padX: 0,
          padY: 0,
          bold: false,
          italic: false,
          chart
        });
      }

      for (const notesPart of Object.values(links)) {
        if (!notesPart.startsWith('ppt/notesSlides/') || !notesPart.toLowerCase().endsWith('.xml')) continue;
        if (!parts[notesPart]) continue;
        const notesXml = parseXml(parts[notesPart]);
        slide.notes = descendants(notesXml, e => hasNsLocal(e, P, 'sp'))
          .filter(sp => descendants(sp, ph => hasNsLocal(ph, P, 'ph')).some(ph => getAttr(ph, 'type') === 'body'))
          .map(extractPlainText)
          .join('\n');
      }

      textCharacters += slide.notes.length;
      if (slide.notes.length > 50000 || textCharacters > 2000000) return { error: '幻灯片文字过长。' };
      if (!slide.title) {
        const firstText = slide.shapes.find(s => s.kind !== 'image' && s.text.trim().length > 0);
        slide.title = firstText ? firstText.text.split('\n')[0] : '';
      }
      deck.slides.push(slide);
    }

    return { deck, imageRefs };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'PPTX 文件结构无效。' };
  }
}

class EditError extends Error {
  kind: 'invalid_data' | 'invalid_operation' | 'format';
  constructor(message: string, kind: 'invalid_data' | 'invalid_operation' | 'format' = 'invalid_data') {
    super(message);
    this.kind = kind;
  }
}

function strVal(obj: Record<string, unknown> | undefined | null, key: string): string {
  if (!obj || obj[key] === undefined || obj[key] === null) return '';
  return String(obj[key]);
}

function setBounds(shape: XmlElement, edit: Record<string, unknown>): void {
  const properties = firstChild(shape, e => hasNsLocal(e, P, 'spPr'));
  if (!properties) throw new EditError('指定对象缺少可编辑的原生位置属性。');
  let transform = firstChild(properties, e => hasNsLocal(e, A, 'xfrm'));
  if (!transform) {
    transform = makeElement('a:xfrm');
    insertFirst(properties, transform);
  }
  let offset = firstChild(transform, e => hasNsLocal(e, A, 'off'));
  if (!offset) {
    offset = makeElement('a:off');
    insertFirst(transform, offset);
  }
  let extent = firstChild(transform, e => hasNsLocal(e, A, 'ext'));
  if (!extent) {
    extent = makeElement('a:ext');
    appendChild(transform, extent);
  }
  setAttr(offset, 'x', String(Math.round(Number(edit.x) * 914400)));
  setAttr(offset, 'y', String(Math.round(Number(edit.y) * 914400)));
  setAttr(extent, 'cx', String(Math.round(Number(edit.w) * 914400)));
  setAttr(extent, 'cy', String(Math.round(Number(edit.h) * 914400)));
}

function setFontSize(shape: XmlElement, size: number): void {
  if (!hasNsLocal(shape, P, 'sp') || !firstChild(shape, e => hasNsLocal(e, P, 'txBody'))) {
    throw new EditError('指定对象不支持文字字号修改。');
  }
  const value = String(Math.round(size * 100));
  for (const run of descendants(shape, n => hasNsLocal(n, A, 'r') || hasNsLocal(n, A, 'fld'))) {
    let props = firstChild(run, e => hasNsLocal(e, A, 'rPr'));
    if (!props) {
      props = makeElement('a:rPr');
      insertFirst(run, props);
    }
    setAttr(props, 'sz', value);
  }
  for (const props of descendants(shape, n => hasNsLocal(n, A, 'defRPr') || hasNsLocal(n, A, 'endParaRPr'))) {
    setAttr(props, 'sz', value);
  }
}

function setShapeText(shape: XmlElement, text: string): void {
  const body = firstChild(shape, e => hasNsLocal(e, P, 'txBody'));
  if (!body) throw new EditError('指定的元素不包含可编辑文字。');
  const paragraphs = childElements(body, e => hasNsLocal(e, A, 'p'));
  const first = paragraphs[0];
  const runPr = first ? firstDescendant(first, e => hasNsLocal(e, A, 'rPr')) : undefined;
  const pPr = first ? firstChild(first, e => hasNsLocal(e, A, 'pPr')) : undefined;
  for (const paragraph of paragraphs) removeNode(paragraph);
  for (const line of text.split('\n')) {
    const tEl = makeElement('a:t', [['xml:space', 'preserve']], line.length > 0 ? [{ kind: 'text', value: line }] : []);
    const rChildren: XmlElement['children'] = [];
    if (runPr) rChildren.push(cloneElement(runPr));
    rChildren.push(tEl);
    const rEl = makeElement('a:r', [], rChildren);
    const pChildren: XmlElement['children'] = [];
    if (pPr) pChildren.push(cloneElement(pPr));
    pChildren.push(rEl);
    appendChild(body, makeElement('a:p', [], pChildren));
  }
}

function replaceShapeText(shape: XmlElement, before: string, after: string): void {
  const text = extractPlainText(shape);
  const at = text.indexOf(before);
  if (at < 0 || text.indexOf(before, at + 1) >= 0) {
    throw new EditError('原文片段未找到或不唯一，请重新读取幻灯片。', 'invalid_operation');
  }
  if (!before.includes('\n') && !after.includes('\n') && descendants(shape, e => hasNsLocal(e, A, 'br')).length === 0) {
    let offset = 0;
    for (const paragraph of descendants(shape, e => hasNsLocal(e, A, 'p'))) {
      const runs = descendants(paragraph, e => hasNsLocal(e, A, 't'));
      const length = runs.reduce((sum, node) => sum + textValue(node).length, 0);
      if (at >= offset && at + before.length <= offset + length) {
        const local = at - offset;
        const end = local + before.length;
        let index = 0;
        let wrote = false;
        for (const node of runs) {
          const value = textValue(node);
          const from = index;
          const to = index + value.length;
          index = to;
          if (to <= local || from >= end) continue;
          const left = from < local ? value.slice(0, local - from) : '';
          const right = to > end ? value.slice(end - from) : '';
          setTextValue(node, left + (wrote ? '' : after) + right);
          wrote = true;
        }
        if (wrote) return;
      }
      offset += length + 1;
    }
  }
  setShapeText(shape, text.slice(0, at) + after + text.slice(at + before.length));
}

export function editPresentationXml(input: {
  parts: Record<string, string>;
  entries: Record<string, number>;
  linked: boolean;
  args: Record<string, unknown>;
}): { writes?: DeckFilePart[]; error?: string; errorKind?: 'invalid_data' | 'invalid_operation' | 'format' } {
  try {
    const initial = parsePresentationXml({
      parts: input.parts,
      entries: input.entries,
      linked: input.linked,
      images: false
    });
    if (initial.error || !initial.deck) {
      return { error: initial.error || 'PPTX 文件结构无效。', errorKind: 'invalid_data' };
    }
    const deck = initial.deck;
    const args = input.args || {};
    const edits = (Array.isArray(args.edits) ? args.edits : []) as Record<string, unknown>[];
    let theme = strVal(args, 'theme') || 'editorial';
    if (!Object.prototype.hasOwnProperty.call(args, 'theme')) {
      const bg = deck.slides[0]?.background ?? '';
      theme =
        bg === '111218'
          ? 'midnight'
          : bg === 'F7F5FF'
            ? 'violet'
            : bg === 'FFF9F0'
              ? 'editorial'
              : bg === 'F6F6F3'
                ? 'slate'
                : bg === 'F8FAFC'
                  ? 'ocean'
                  : 'paper';
    }

    const slideRequests = edits
      .filter(e => {
        const a = strVal(e, 'action');
        return a === 'insert_slide' || a === 'replace_slide';
      })
      .map(e => ({
        row: (e.slide ?? {}) as Slide,
        page: Math.trunc(Number(e.page)) + (strVal(e, 'action') === 'insert_slide' ? 1 : 0),
        theme,
        width: deck.width,
        height: deck.height
      }));

    const layoutQueue: string[] = [];
    if (slideRequests.length > 0) {
      const designed = designSlides({ slides: slideRequests });
      if (designed.error || !designed.pages || designed.pages.length !== slideRequests.length) {
        return { error: designed.error || 'Incomplete slide layout result.', errorKind: 'format' };
      }
      layoutQueue.push(...designed.pages);
    }

    const workParts: Record<string, string> = { ...input.parts };
    const workEntries: Record<string, number> = { ...input.entries };
    const dirty = new Set<string>();

    const writePart = (part: string, xml: string) => {
      const content = xml.startsWith('<?xml') ? xml : XML_DECL + xml;
      workParts[part] = content;
      workEntries[part] = Buffer.byteLength(content, 'utf8');
      dirty.add(part);
    };

    const readXmlPart = (part: string): XmlElement => {
      const raw = workParts[part];
      if (!raw) throw new EditError('PPTX 文件结构无效。');
      return parseXml(raw);
    };

    const readRelsEl = (part: string): XmlElement => {
      const rp = relPath(part);
      return workParts[rp] ? parseXml(workParts[rp]) : makeElement('Relationships', [['xmlns', K]]);
    };

    const ensureOverride = (part: string, contentType: string) => {
      const ct = readXmlPart('[Content_Types].xml');
      const exists = childElements(ct).some(e => getAttr(e, 'PartName') === '/' + part);
      if (!exists) {
        appendChild(
          ct,
          makeElement('Override', [
            ['PartName', '/' + part],
            ['ContentType', contentType]
          ])
        );
        writePart('[Content_Types].xml', serializeXml(ct));
      }
    };

    const setNotes = (slidePart: string, text: string) => {
      const links = readRelsEl(slidePart);
      const rel = childElements(links).find(e => (getAttr(e, 'Type') ?? '').endsWith('/notesSlide'));
      if (!rel && !text) return;
      if (!rel) {
        let n = 1;
        while (Object.prototype.hasOwnProperty.call(workEntries, `ppt/notesSlides/notesSlide${n}.xml`)) n++;
        const part = `ppt/notesSlides/notesSlide${n}.xml`;
        let id = 'kokNotes';
        while (childElements(links).some(e => getAttr(e, 'Id') === id)) id += 'x';
        appendChild(
          links,
          makeElement('Relationship', [
            ['Id', id],
            ['Type', `${R}/notesSlide`],
            ['Target', `../notesSlides/notesSlide${n}.xml`]
          ])
        );
        writePart(relPath(slidePart), serializeXml(links));
        writePart(
          relPath(part),
          XML_DECL +
            `<Relationships xmlns="${K}"><Relationship Id="slide" Type="${R}/slide" Target="../slides/${fileNameOf(slidePart)}"/></Relationships>`
        );
        ensureOverride(part, 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml');
        writePart(part, buildNotesXml(text));
      } else {
        const part = resolveRel(slidePart, getAttr(rel, 'Target'), getAttr(rel, 'TargetMode'));
        if (!part) throw new EditError('PPTX 文件结构无效。');
        const notesXml = readXmlPart(part);
        const body = descendants(notesXml, e => hasNsLocal(e, P, 'sp')).find(sp =>
          descendants(sp, ph => hasNsLocal(ph, P, 'ph')).some(ph => getAttr(ph, 'type') === 'body')
        );
        if (!body) throw new EditError('演讲备注结构无法编辑。');
        setShapeText(body, text);
        writePart(part, serializeXml(notesXml));
      }
    };

    const presentation = readXmlPart('ppt/presentation.xml');
    const order = firstChild(presentation, e => hasNsLocal(e, P, 'sldIdLst'));
    if (!order) throw new EditError('PPTX 文件结构无效。');
    const links = readRelsEl('ppt/presentation.xml');

    for (const edit of edits) {
      const action = strVal(edit, 'action');
      const rows = childElements(order, e => hasNsLocal(e, P, 'sldId'));
      const page = Math.trunc(Number(edit.page));

      if (action === 'insert_slide') {
        if (page < 0 || page > rows.length || rows.length >= 100) {
          throw new EditError('幻灯片页码超出范围。');
        }
        let n = 1;
        while (Object.prototype.hasOwnProperty.call(workEntries, `ppt/slides/slide${n}.xml`)) n++;
        const part = `ppt/slides/slide${n}.xml`;
        let rel = `kokSlide${n}`;
        const layout = Object.keys(workEntries).find(
          k => k.startsWith('ppt/slideLayouts/') && k.endsWith('.xml')
        );
        if (!layout) throw new EditError('演示文稿缺少可用于新页面的版式。');
        while (childElements(links).some(e => getAttr(e, 'Id') === rel)) rel += 'x';
        const maxId = rows.reduce((m, e) => Math.max(m, Number(getAttr(e, 'id') ?? 255)), 255);
        const row = makeElement('p:sldId', [
          ['id', String(maxId + 1)],
          ['r:id', rel]
        ]);
        if (page === 0) insertFirst(order, row);
        else insertAfter(rows[page - 1], row);
        appendChild(
          links,
          makeElement('Relationship', [
            ['Id', rel],
            ['Type', `${R}/slide`],
            ['Target', `slides/slide${n}.xml`]
          ])
        );
        writePart(relPath('ppt/presentation.xml'), serializeXml(links));
        writePart(part, layoutQueue.shift() ?? '');
        writePart(
          relPath(part),
          XML_DECL +
            `<Relationships xmlns="${K}"><Relationship Id="layout" Type="${R}/slideLayout" Target="../slideLayouts/${fileNameOf(layout)}"/></Relationships>`
        );
        ensureOverride(part, 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml');
        setNotes(part, strVal(edit.slide as Record<string, unknown>, 'notes'));
        continue;
      }

      if (page < 1 || page > rows.length) throw new EditError('幻灯片页码超出范围。');
      const current = rows[page - 1];
      const currentRid = getAttrNs(current, R, 'id') ?? '';
      const relEl = childElements(links).find(e => getAttr(e, 'Id') === currentRid);
      const source = relEl ? resolveRel('ppt/presentation.xml', getAttr(relEl, 'Target'), getAttr(relEl, 'TargetMode')) : null;
      if (!source) throw new EditError('PPTX 文件结构无效。');

      if (action === 'delete_slide') {
        if (rows.length <= 1) throw new EditError('演示文稿至少保留一页。');
        removeNode(current);
        continue;
      }
      if (action === 'move_slide') {
        const to = Math.trunc(Number(edit.to));
        if (to < 1 || to > rows.length || to === page) throw new EditError('幻灯片页码超出范围。');
        removeNode(current);
        if (to === 1) insertFirst(order, current);
        else {
          const remaining = childElements(order, e => hasNsLocal(e, P, 'sldId'));
          insertAfter(remaining[to - 2], current);
        }
        continue;
      }
      if (action === 'replace_slide') {
        writePart(source, layoutQueue.shift() ?? '');
        setNotes(source, strVal(edit.slide as Record<string, unknown>, 'notes'));
        continue;
      }
      if (action === 'notes') {
        setNotes(source, strVal(edit, 'new_text'));
        continue;
      }

      const xml = readXmlPart(source);
      const tree = firstDescendant(xml, e => hasNsLocal(e, P, 'spTree'));
      if (!tree) throw new EditError('PPTX 文件结构无效。');
      const shapes = childElements(tree, e => hasNsLocal(e, P, 'sp') || hasNsLocal(e, P, 'pic'));
      const prefix = `slide-${getAttr(current, 'id') ?? ''}-`;
      const shapeId = strVal(edit, 'shape_id');
      const suffix = shapeId.startsWith(prefix) ? shapeId.slice(prefix.length) : '';
      const index = /^\d+$/.test(suffix) ? Number.parseInt(suffix, 10) : -1;
      if (index < 0 || index >= shapes.length) {
        throw new EditError('指定的幻灯片元素已变化，请重新读取。');
      }
      if (action === 'bounds') {
        setBounds(shapes[index], edit);
      } else if (action === 'font_size') {
        setFontSize(shapes[index], Number(edit.font_size));
      } else {
        if (!hasNsLocal(shapes[index], P, 'sp')) throw new EditError('图片不支持文字替换。');
        replaceShapeText(shapes[index], strVal(edit, 'old_text'), strVal(edit, 'new_text'));
      }
      writePart(source, serializeXml(xml));
    }

    writePart('ppt/presentation.xml', serializeXml(presentation));
    writePart(relPath('ppt/presentation.xml'), serializeXml(links));

    const check = parsePresentationXml({
      parts: workParts,
      entries: workEntries,
      linked: input.linked,
      images: false
    });
    if (check.error) return { error: check.error, errorKind: 'invalid_data' };

    return {
      writes: [...dirty].map(path => ({ path, content: workParts[path] }))
    };
  } catch (err) {
    if (err instanceof EditError) return { error: err.message, errorKind: err.kind };
    return { error: err instanceof Error ? err.message : 'PPTX 文件结构无效。', errorKind: 'invalid_data' };
  }
}
