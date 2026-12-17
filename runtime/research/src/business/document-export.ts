import { randomUUID } from 'node:crypto';

export interface ExportDocumentInput {
  text: string;
  title?: string;
  format: string;
  columns?: number;
  bookId?: string;
  modified?: string;
}

export interface ExportDocumentFile {
  path: string;
  content: string;
  store?: boolean;
}

export interface ExportDocumentResult {
  files: ExportDocumentFile[];
  error?: string;
}

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const H_NS = 'http://www.w3.org/1999/xhtml';
const OPF_NS = 'http://www.idpf.org/2007/opf';
const DC_NS = 'http://purl.org/dc/elements/1.1/';
const EPUB_NS = 'http://www.idpf.org/2007/ops';

const INLINE_PATTERN = /\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*/g;
const HEADING_PATTERN = /^(#{1,4})\s+(.+)$/;
const ORDERED_PATTERN = /^(\s*)(\d+)\.\s+(.+)$/;
const BULLET_PATTERN = /^(\s*)[-*+]\s+(.+)$/;
const TASK_PATTERN = /^\[( |x|X)\]\s+(.+)$/;
const RULE_PATTERN = /^\s*([-*_])\1{2,}\s*$/;
const TABLE_SEP_PATTERN = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/;

const MAX_TEXT_LENGTH = 16 * 1024 * 1024;

function escText(value: string): string {
  return value.replace(/[&<>]/g, ch => (ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : '&gt;'));
}

function escAttr(value: string): string {
  return value.replace(/[&<>"]/g, ch =>
    ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : '&quot;'
  );
}

function docxRun(
  text: string,
  bold = false,
  italic = false,
  code = false,
  color: string | null = null,
  sizeHalfPt: number | null = null
): string {
  let rpr = '';
  if (code) rpr += '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="Microsoft YaHei"/>';
  if (bold) rpr += '<w:b/>';
  if (italic) rpr += '<w:i/>';
  if (color !== null) rpr += `<w:color w:val="${escAttr(color)}"/>`;
  if (sizeHalfPt !== null) {
    rpr += `<w:sz w:val="${sizeHalfPt}"/><w:szCs w:val="${sizeHalfPt}"/>`;
  }
  if (code) rpr += '<w:shd w:val="clear" w:color="auto" w:fill="F1F3F5"/>';
  const rprXml = rpr ? `<w:rPr>${rpr}</w:rPr>` : '';
  return `<w:r>${rprXml}<w:t xml:space="preserve">${escText(text ?? '')}</w:t></w:r>`;
}

function renderInlineDocx(
  line: string,
  forceBold = false,
  baseColor: string | null = null,
  baseSize: number | null = null
): string {
  if (!line) return '';
  let out = '';
  let at = 0;
  INLINE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_PATTERN.exec(line)) !== null) {
    if (match.index > at) {
      out += docxRun(line.slice(at, match.index), forceBold, false, false, baseColor, baseSize);
    }
    if (match[1] !== undefined) {
      out += docxRun(match[1], forceBold, false, false, baseColor ?? '1D4ED8', baseSize);
    } else if (match[3] !== undefined) {
      out += docxRun(
        ' ' + match[3] + ' ',
        forceBold,
        false,
        true,
        baseColor ?? '1E293B',
        baseSize !== null ? Math.max(16, baseSize - 2) : 20
      );
    } else if (match[4] !== undefined) {
      out += docxRun(match[4], true, false, false, baseColor, baseSize);
    } else if (match[5] !== undefined) {
      out += docxRun(match[5], forceBold, true, false, baseColor, baseSize);
    }
    at = match.index + match[0].length;
  }
  if (at < line.length) {
    out += docxRun(line.slice(at), forceBold, false, false, baseColor, baseSize);
  }
  return out;
}

function splitTableRow(line: string): string[] {
  let trimmed = (line ?? '').trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map(cell => cell.trim());
}

function tableAlignments(separatorLine: string, cols: number): string[] {
  const cells = splitTableRow(separatorLine);
  const aligns: string[] = [];
  for (let i = 0; i < cols; i++) {
    const c = i < cells.length ? cells[i].trim() : '';
    if (c.startsWith(':') && c.endsWith(':')) aligns.push('center');
    else if (c.endsWith(':')) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

function buildDocxTable(headers: string[], aligns: string[], rows: string[][]): string {
  const cols = Math.max(1, headers.length);
  const totalWidth = 9026; // A4 printable width (11906 - 2*1440)
  const colWidth = Math.trunc(totalWidth / cols);
  let grid = '';
  for (let i = 0; i < cols; i++) grid += `<w:gridCol w:w="${colWidth}"/>`;

  const buildRow = (cells: string[], isHeader: boolean, rowIndex: number): string => {
    const fill = isHeader ? '1E242D' : rowIndex % 2 === 1 ? 'F7F8FA' : 'FFFFFF';
    const textColor = isHeader ? 'FFFFFF' : '1F2937';
    let tr = `<w:tr><w:trPr>${isHeader ? '<w:tblHeader/>' : ''}<w:cantSplit/></w:trPr>`;
    for (let c = 0; c < cols; c++) {
      const val = c < cells.length ? cells[c] : '';
      const align = c < aligns.length ? aligns[c] : 'left';
      const jc = align !== 'left' ? `<w:jc w:val="${align}"/>` : '';
      const runs = renderInlineDocx(val, isHeader, textColor, isHeader ? 20 : 19);
      tr +=
        `<w:tc><w:tcPr><w:tcW w:w="${colWidth}" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${fill}"/><w:vAlign w:val="center"/></w:tcPr>` +
        `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="280" w:lineRule="auto"/>${jc}</w:pPr>${runs}</w:p></w:tc>`;
    }
    return tr + '</w:tr>';
  };

  let body = buildRow(headers, true, 0);
  for (let r = 0; r < rows.length; r++) body += buildRow(rows[r], false, r);
  return (
    '<w:tbl><w:tblPr>' +
    `<w:tblW w:w="${totalWidth}" w:type="dxa"/><w:tblLayout w:type="fixed"/>` +
    '<w:tblBorders>' +
    '<w:top w:val="single" w:sz="8" w:color="1E242D"/>' +
    '<w:bottom w:val="single" w:sz="8" w:color="1E242D"/>' +
    '<w:insideH w:val="single" w:sz="4" w:color="E2E6EC"/>' +
    '<w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/>' +
    '</w:tblBorders>' +
    '<w:tblCellMar><w:top w:w="110" w:type="dxa"/><w:bottom w:w="110" w:type="dxa"/><w:left w:w="140" w:type="dxa"/><w:right w:w="140" w:type="dxa"/></w:tblCellMar>' +
    `</w:tblPr><w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl>`
  );
}

function buildCallout(quoteLines: string[]): string {
  let content = '';
  for (let i = 0; i < quoteLines.length; i++) {
    if (i > 0) content += '<w:r><w:br/></w:r>';
    content += renderInlineDocx(quoteLines[i], false, '1E293B', 21);
  }
  return (
    '<w:p><w:pPr>' +
    '<w:pBdr><w:left w:val="single" w:sz="24" w:space="12" w:color="1D4ED8"/></w:pBdr>' +
    '<w:shd w:val="clear" w:color="auto" w:fill="F4F6FA"/>' +
    '<w:ind w:left="240" w:right="180"/>' +
    '<w:spacing w:before="140" w:after="180" w:line="340" w:lineRule="auto"/>' +
    `</w:pPr>${content}</w:p>`
  );
}

function buildCodeBlock(codeLines: string[]): string {
  let content = '';
  for (let i = 0; i < codeLines.length; i++) {
    if (i > 0) content += '<w:r><w:br/></w:r>';
    content += docxRun(codeLines[i], false, false, true, '1E293B', 18);
  }
  return (
    '<w:p><w:pPr>' +
    '<w:pBdr>' +
    '<w:top w:val="single" w:sz="4" w:space="6" w:color="E2E8F0"/>' +
    '<w:bottom w:val="single" w:sz="4" w:space="6" w:color="E2E8F0"/>' +
    '<w:left w:val="single" w:sz="4" w:space="10" w:color="E2E8F0"/>' +
    '<w:right w:val="single" w:sz="4" w:space="10" w:color="E2E8F0"/>' +
    '</w:pBdr>' +
    '<w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/>' +
    '<w:ind w:left="120" w:right="120"/>' +
    '<w:spacing w:before="120" w:after="160" w:line="260" w:lineRule="auto"/>' +
    `</w:pPr>${content}</w:p>`
  );
}

function buildRule(): string {
  return (
    '<w:p><w:pPr><w:keepNext/>' +
    '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="D8DEE6"/></w:pBdr>' +
    '<w:spacing w:before="120" w:after="160"/></w:pPr></w:p>'
  );
}

function buildDocxBlocks(text: string): string {
  const blocks: string[] = [];
  const lines = (text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.trimStart().startsWith('```')) {
      i++;
      const code: string[] = [];
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) {
        code.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      if (code.length > 0) blocks.push(buildCodeBlock(code));
      continue;
    }
    if (RULE_PATTERN.test(line)) {
      blocks.push(buildRule());
      i++;
      continue;
    }
    if (line.trimStart().startsWith('>')) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith('>')) {
        quote.push(lines[i].trimStart().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(buildCallout(quote));
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP_PATTERN.test(lines[i + 1])) {
      const headers = splitTableRow(line);
      const aligns = tableAlignments(lines[i + 1], headers.length);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push(buildDocxTable(headers, aligns, rows));
      blocks.push('<w:p><w:pPr><w:spacing w:before="0" w:after="100"/></w:pPr></w:p>');
      continue;
    }
    const heading = HEADING_PATTERN.exec(line);
    if (heading) {
      const level = heading[1].length;
      blocks.push(
        `<w:p><w:pPr><w:pStyle w:val="Heading${level}"/></w:pPr>${renderInlineDocx(heading[2].trim())}</w:p>`
      );
      i++;
      continue;
    }
    const ordered = ORDERED_PATTERN.exec(line);
    if (ordered) {
      const depth = Math.min(3, Math.trunc(ordered[1].length / 2));
      const left = 360 + depth * 280;
      blocks.push(
        `<w:p><w:pPr><w:pStyle w:val="Normal"/><w:ind w:left="${left}" w:hanging="280"/><w:spacing w:before="20" w:after="80" w:line="320" w:lineRule="auto"/></w:pPr>` +
          docxRun(ordered[2] + '. ', true, false, false, '1D4ED8', 21) +
          renderInlineDocx(ordered[3].trim()) +
          '</w:p>'
      );
      i++;
      continue;
    }
    const bullet = BULLET_PATTERN.exec(line);
    if (bullet) {
      const depth = Math.min(3, Math.trunc(bullet[1].length / 2));
      const left = 360 + depth * 280;
      let bodyText = bullet[2].trim();
      let marker = depth === 0 ? '▪  ' : '◦  ';
      const task = TASK_PATTERN.exec(bodyText);
      if (task) {
        marker = task[1] !== ' ' ? '☑  ' : '☐  ';
        bodyText = task[2].trim();
      }
      blocks.push(
        `<w:p><w:pPr><w:pStyle w:val="Normal"/><w:ind w:left="${left}" w:hanging="240"/><w:spacing w:before="20" w:after="80" w:line="320" w:lineRule="auto"/></w:pPr>` +
          docxRun(marker, false, false, false, '1D4ED8', 20) +
          renderInlineDocx(bodyText) +
          '</w:p>'
      );
      i++;
      continue;
    }
    blocks.push(`<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr>${renderInlineDocx(line)}</w:p>`);
    i++;
  }
  if (blocks.length === 0) blocks.push('<w:p/>');
  return blocks.join('');
}

function buildStylesXml(): string {
  return (
    `<?xml version="1.0" encoding="utf-8" standalone="yes"?>` +
    `<w:styles xmlns:w="${W_NS}">` +
    '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="Segoe UI" w:hAnsi="Segoe UI" w:eastAsia="Microsoft YaHei"/>' +
    '<w:color w:val="1F2937"/><w:sz w:val="21"/><w:szCs w:val="21"/>' +
    '</w:rPr></w:rPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:styleId="Normal" w:default="1"><w:name w:val="Normal"/><w:pPr><w:widowControl/><w:spacing w:before="0" w:after="120" w:line="320" w:lineRule="auto"/></w:pPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="8" w:color="181817"/></w:pBdr><w:spacing w:before="200" w:after="220" w:line="290" w:lineRule="auto"/></w:pPr><w:rPr><w:b/><w:color w:val="111827"/><w:sz w:val="42"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:keepNext/><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="1D4ED8"/></w:pBdr><w:spacing w:before="260" w:after="120" w:line="280" w:lineRule="auto"/></w:pPr><w:rPr><w:b/><w:color w:val="0F172A"/><w:sz w:val="30"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:keepNext/><w:spacing w:before="220" w:after="100" w:line="280" w:lineRule="auto"/></w:pPr><w:rPr><w:b/><w:color w:val="1E293B"/><w:sz w:val="25"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="80" w:line="280" w:lineRule="auto"/></w:pPr><w:rPr><w:b/><w:color w:val="475569"/><w:sz w:val="22"/></w:rPr></w:style>' +
    '</w:styles>'
  );
}

function buildHeaderXml(title: string): string {
  const safeTitle = title && title.trim() ? title : '';
  return (
    `<?xml version="1.0" encoding="utf-8" standalone="yes"?>` +
    `<w:hdr xmlns:w="${W_NS}"><w:p><w:pPr><w:jc w:val="right"/>` +
    '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="E2E8F0"/></w:pBdr></w:pPr>' +
    docxRun(safeTitle, false, false, false, '94A3B8', 17) +
    '</w:p></w:hdr>'
  );
}

function buildFooterXml(): string {
  return (
    `<?xml version="1.0" encoding="utf-8" standalone="yes"?>` +
    `<w:ftr xmlns:w="${W_NS}"><w:p><w:pPr><w:jc w:val="center"/>` +
    '<w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="E2E8F0"/></w:pBdr></w:pPr>' +
    docxRun('第 ', false, false, false, '94A3B8', 17) +
    '<w:fldSimple w:instr="PAGE"/>' +
    docxRun(' 页 / 共 ', false, false, false, '94A3B8', 17) +
    '<w:fldSimple w:instr="NUMPAGES"/>' +
    docxRun(' 页', false, false, false, '94A3B8', 17) +
    '</w:p></w:ftr>'
  );
}

function htmlParagraph(tag: string, text: string): string {
  const raw = text ?? '';
  let out = '';
  let at = 0;
  INLINE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_PATTERN.exec(raw)) !== null) {
    if (match.index > at) out += escText(raw.slice(at, match.index));
    if (match[1] !== undefined) out += `<span>${escText(match[1])}</span>`;
    else if (match[3] !== undefined) out += `<code>${escText(match[3])}</code>`;
    else if (match[4] !== undefined) out += `<strong>${escText(match[4])}</strong>`;
    else if (match[5] !== undefined) out += `<em>${escText(match[5])}</em>`;
    at = match.index + match[0].length;
  }
  if (at < raw.length) out += escText(raw.slice(at));
  return `<${tag}>${out}</${tag}>`;
}

export function exportDocument(input: ExportDocumentInput): ExportDocumentResult {
  const text = input?.text;
  const title = typeof input?.title === 'string' ? input.title : '';
  const format = typeof input?.format === 'string' ? input.format : '';
  const columns = typeof input?.columns === 'number' ? input.columns : 1;

  if (typeof text !== 'string' || text.length > MAX_TEXT_LENGTH || columns < 1 || columns > 2 || !Number.isInteger(columns)) {
    return { files: [], error: '编辑正文过大。' };
  }

  if (format === 'docx') {
    const blocks = buildDocxBlocks(text);
    const sectPr =
      '<w:sectPr>' +
      '<w:headerReference w:type="default" r:id="rId2"/>' +
      '<w:footerReference w:type="default" r:id="rId3"/>' +
      '<w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="1360" w:bottom="1360" w:left="1440" w:right="1440" w:header="680" w:footer="680"/>' +
      `<w:cols w:num="${columns}" w:space="720"/>` +
      '</w:sectPr>';
    const documentXml =
      `<?xml version="1.0" encoding="utf-8" standalone="yes"?>` +
      `<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>${blocks}${sectPr}</w:body></w:document>`;

    return {
      files: [
        {
          path: '[Content_Types].xml',
          content:
            '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>'
        },
        {
          path: '_rels/.rels',
          content:
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
        },
        {
          path: 'word/_rels/document.xml.rels',
          content:
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>'
        },
        { path: 'word/document.xml', content: documentXml },
        { path: 'word/styles.xml', content: buildStylesXml() },
        { path: 'word/header1.xml', content: buildHeaderXml(title) },
        { path: 'word/footer1.xml', content: buildFooterXml() }
      ]
    };
  }

  if (format === 'epub') {
    const bookId = typeof input.bookId === 'string' && input.bookId ? input.bookId : randomUUID();
    const modified =
      typeof input.modified === 'string' && input.modified
        ? input.modified
        : new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const escapedTitle = escText(title);
    const opfXml =
      `<?xml version="1.0" encoding="utf-8" standalone="yes"?>` +
      `<package xmlns="${OPF_NS}" version="3.0" unique-identifier="bookid">` +
      `<metadata xmlns:dc="${DC_NS}">` +
      `<dc:identifier id="bookid">urn:uuid:${escText(bookId)}</dc:identifier>` +
      `<dc:title>${escapedTitle}</dc:title>` +
      '<dc:language>zh-CN</dc:language>' +
      `<meta property="dcterms:modified">${escText(modified)}</meta>` +
      '</metadata>' +
      '<manifest>' +
      '<item id="chapter" href="content.xhtml" media-type="application/xhtml+xml"/>' +
      '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
      '</manifest>' +
      '<spine><itemref idref="chapter"/></spine>' +
      '</package>';

    const bodyParts: string[] = [];
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    for (let idx = 0; idx < lines.length; idx++) {
      const original = lines[idx];
      if (!original.trim()) continue;
      if (original.includes('|') && idx + 1 < lines.length && TABLE_SEP_PATTERN.test(lines[idx + 1])) {
        const headers = splitTableRow(original);
        idx += 2;
        const tbodyRows: string[] = [];
        while (idx < lines.length && lines[idx].includes('|') && lines[idx].trim()) {
          tbodyRows.push(`<tr>${splitTableRow(lines[idx]).map(c => `<td>${escText(c)}</td>`).join('')}</tr>`);
          idx++;
        }
        idx--;
        bodyParts.push(
          `<table><thead><tr>${headers.map(h => `<th>${escText(h)}</th>`).join('')}</tr></thead><tbody>${tbodyRows.join('')}</tbody></table>`
        );
        continue;
      }
      if (original.trimStart().startsWith('>')) {
        bodyParts.push(htmlParagraph('blockquote', original.trimStart().replace(/^>\s?/, '')));
        continue;
      }
      const heading = HEADING_PATTERN.exec(original);
      bodyParts.push(
        htmlParagraph(heading ? 'h' + heading[1].length : 'p', heading ? heading[2] : original)
      );
    }

    const contentXhtml =
      `<?xml version="1.0" encoding="utf-8" standalone="yes"?>` +
      `<html xmlns="${H_NS}"><head><title>${escapedTitle}</title>` +
      '<style>body{font-family:sans-serif;line-height:1.8;margin:6%;color:#1f2937;}h1,h2,h3,h4{line-height:1.35;color:#111827;}blockquote{border-left:3px solid #1d4ed8;padding:8px 14px;background:#f4f6fa;margin:12px 0;}table{width:100%;border-collapse:collapse;margin:14px 0;}th,td{border-bottom:1px solid #e2e8f0;padding:8px;text-align:left;}th{background:#1e242d;color:#fff;}</style>' +
      `</head><body>${bodyParts.join('')}</body></html>`;

    const navXhtml =
      `<?xml version="1.0" encoding="utf-8" standalone="yes"?>` +
      `<html xmlns="${H_NS}" xmlns:epub="${EPUB_NS}"><head><title>${escapedTitle}</title></head>` +
      `<body><nav epub:type="toc"><ol><li><a href="content.xhtml">${escapedTitle}</a></li></ol></nav></body></html>`;

    return {
      files: [
        { path: 'mimetype', content: 'application/epub+zip', store: true },
        {
          path: 'META-INF/container.xml',
          content:
            '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
        },
        { path: 'OEBPS/content.opf', content: opfXml },
        { path: 'OEBPS/content.xhtml', content: contentXhtml },
        { path: 'OEBPS/nav.xhtml', content: navXhtml }
      ]
    };
  }

  return { files: [], error: '请选择支持的导出格式。' };
}
