// Lightweight, deterministic XML 1.0 tree parser and serializer for OOXML parts.
// Preserves element order, namespaces, attributes, comments, CDATA and exact text whitespace.

export interface XmlElement {
  kind: 'element';
  name: string; // qualified name as written (e.g. "w:r", "c:plotArea", "Relationships")
  attrs: [string, string][];
  children: XmlNode[];
  parent?: XmlElement;
}

export interface XmlText {
  kind: 'text';
  value: string;
}

export interface XmlRaw {
  kind: 'raw'; // comment, CDATA, processing instruction
  raw: string;
}

export type XmlNode = XmlElement | XmlText | XmlRaw;

export function localName(name: string): string {
  const idx = name.indexOf(':');
  return idx >= 0 ? name.slice(idx + 1) : name;
}

export function prefixOf(name: string): string {
  const idx = name.indexOf(':');
  return idx >= 0 ? name.slice(0, idx) : '';
}

export function decodeXml(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, entity: string) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    const code = entity.startsWith('#x')
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : `&${entity};`;
  });
}

export function encodeXmlText(text: string): string {
  return text.replace(/[&<>]/g, ch => (ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : '&gt;'));
}

export function encodeXmlAttr(text: string): string {
  return text.replace(/[&<>"]/g, ch =>
    ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : '&quot;'
  );
}

export function parseXml(source: string): XmlElement {
  const s = source.replace(/^\uFEFF/, '');
  let pos = 0;
  const len = s.length;
  const stack: XmlElement[] = [];
  let root: XmlElement | null = null;

  const append = (node: XmlNode) => {
    const top = stack[stack.length - 1];
    if (top) {
      if (node.kind === 'element') node.parent = top;
      top.children.push(node);
    } else if (node.kind === 'element') {
      if (root) throw new Error('Multiple XML root elements');
      root = node;
    }
  };

  while (pos < len) {
    const lt = s.indexOf('<', pos);
    if (lt < 0) {
      if (stack.length > 0 && pos < len) {
        append({ kind: 'text', value: decodeXml(s.slice(pos)) });
      }
      break;
    }
    if (lt > pos && stack.length > 0) {
      append({ kind: 'text', value: decodeXml(s.slice(pos, lt)) });
    }
    pos = lt;

    if (s.startsWith('<!--', pos)) {
      const end = s.indexOf('-->', pos + 4);
      if (end < 0) throw new Error('Unterminated XML comment');
      if (stack.length > 0) append({ kind: 'raw', raw: s.slice(pos, end + 3) });
      pos = end + 3;
      continue;
    }
    if (s.startsWith('<![CDATA[', pos)) {
      const end = s.indexOf(']]>', pos + 9);
      if (end < 0) throw new Error('Unterminated XML CDATA');
      if (stack.length > 0) append({ kind: 'text', value: s.slice(pos + 9, end) });
      pos = end + 3;
      continue;
    }
    if (s.startsWith('<?', pos)) {
      const end = s.indexOf('?>', pos + 2);
      if (end < 0) throw new Error('Unterminated XML processing instruction');
      if (stack.length > 0) append({ kind: 'raw', raw: s.slice(pos, end + 2) });
      pos = end + 2;
      continue;
    }
    if (s.startsWith('<!', pos)) {
      throw new Error('XML DTD declarations are prohibited');
    }
    if (s.startsWith('</', pos)) {
      const gt = s.indexOf('>', pos + 2);
      if (gt < 0) throw new Error('Unterminated XML closing tag');
      const closeName = s.slice(pos + 2, gt).trim();
      const top = stack.pop();
      if (!top || top.name !== closeName) {
        throw new Error(`Mismatched XML closing tag </${closeName}>`);
      }
      pos = gt + 1;
      continue;
    }

    // Opening tag
    pos++; // skip '<'
    const nameStart = pos;
    while (pos < len && !/[\s/>]/.test(s[pos])) pos++;
    const tagName = s.slice(nameStart, pos);
    if (!tagName) throw new Error('Empty XML tag name');

    const attrs: [string, string][] = [];
    let selfClosing = false;
    while (pos < len) {
      while (pos < len && /\s/.test(s[pos])) pos++;
      if (s[pos] === '/' && s[pos + 1] === '>') {
        selfClosing = true;
        pos += 2;
        break;
      }
      if (s[pos] === '>') {
        pos++;
        break;
      }
      const attrStart = pos;
      while (pos < len && !/[\s=/>]/.test(s[pos])) pos++;
      const attrName = s.slice(attrStart, pos);
      if (!attrName) throw new Error('Invalid XML attribute');
      while (pos < len && /\s/.test(s[pos])) pos++;
      if (s[pos] !== '=') throw new Error(`Expected '=' after attribute ${attrName}`);
      pos++;
      while (pos < len && /\s/.test(s[pos])) pos++;
      const quote = s[pos];
      if (quote !== '"' && quote !== "'") throw new Error(`Expected quote for attribute ${attrName}`);
      pos++;
      const valStart = pos;
      const valEnd = s.indexOf(quote, pos);
      if (valEnd < 0) throw new Error(`Unterminated attribute ${attrName}`);
      attrs.push([attrName, decodeXml(s.slice(valStart, valEnd))]);
      pos = valEnd + 1;
    }

    const elem: XmlElement = { kind: 'element', name: tagName, attrs, children: [] };
    append(elem);
    if (!selfClosing) stack.push(elem);
  }

  if (stack.length > 0 || !root) throw new Error('Incomplete XML document');
  return root;
}

export function serializeXml(el: XmlElement, declaration = true): string {
  const render = (node: XmlNode): string => {
    if (node.kind === 'text') return encodeXmlText(node.value);
    if (node.kind === 'raw') return node.raw;
    let out = '<' + node.name;
    for (const [k, v] of node.attrs) out += ` ${k}="${encodeXmlAttr(v)}"`;
    if (node.children.length === 0) return out + '/>';
    out += '>';
    for (const child of node.children) out += render(child);
    return out + `</${node.name}>`;
  };
  return (declaration ? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' : '') + render(el);
}

export function cloneElement(el: XmlElement): XmlElement {
  const copy: XmlElement = {
    kind: 'element',
    name: el.name,
    attrs: el.attrs.map(([k, v]) => [k, v]),
    children: []
  };
  for (const child of el.children) {
    if (child.kind === 'element') {
      const cloned = cloneElement(child);
      cloned.parent = copy;
      copy.children.push(cloned);
    } else if (child.kind === 'text') {
      copy.children.push({ kind: 'text', value: child.value });
    } else {
      copy.children.push({ kind: 'raw', raw: child.raw });
    }
  }
  return copy;
}

export function getAttr(el: XmlElement, name: string): string | undefined {
  for (const [k, v] of el.attrs) {
    if (k === name) return v;
  }
  return undefined;
}

export function getAttrLocal(el: XmlElement, local: string): string | undefined {
  for (const [k, v] of el.attrs) {
    if (localName(k) === local) return v;
  }
  return undefined;
}

export function getAttrNs(el: XmlElement, nsUri: string, local: string): string | undefined {
  for (const [k, v] of el.attrs) {
    if (localName(k) !== local) continue;
    const prefix = prefixOf(k);
    if (!prefix) continue;
    if (resolveNamespace(el, prefix) === nsUri) return v;
  }
  return undefined;
}

export function setAttr(el: XmlElement, name: string, value: string): void {
  for (let i = 0; i < el.attrs.length; i++) {
    if (el.attrs[i][0] === name) {
      el.attrs[i][1] = value;
      return;
    }
  }
  el.attrs.push([name, value]);
}

export function childElements(el: XmlElement, predicate?: (c: XmlElement) => boolean): XmlElement[] {
  const out: XmlElement[] = [];
  for (const c of el.children) {
    if (c.kind === 'element' && (!predicate || predicate(c))) out.push(c);
  }
  return out;
}

export function firstChild(el: XmlElement, predicate: (c: XmlElement) => boolean): XmlElement | undefined {
  for (const c of el.children) {
    if (c.kind === 'element' && predicate(c)) return c;
  }
  return undefined;
}

export function descendants(el: XmlElement, predicate: (c: XmlElement) => boolean): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (node: XmlElement) => {
    for (const c of node.children) {
      if (c.kind === 'element') {
        if (predicate(c)) out.push(c);
        walk(c);
      }
    }
  };
  walk(el);
  return out;
}

export function textValue(el: XmlElement): string {
  let out = '';
  const walk = (node: XmlElement) => {
    for (const c of node.children) {
      if (c.kind === 'text') out += c.value;
      else if (c.kind === 'element') walk(c);
    }
  };
  walk(el);
  return out;
}

export function setTextValue(el: XmlElement, value: string): void {
  el.children = value.length > 0 ? [{ kind: 'text', value }] : [];
}

export function resolveNamespace(el: XmlElement, targetPrefix: string): string | undefined {
  let cur: XmlElement | undefined = el;
  const attrName = targetPrefix ? `xmlns:${targetPrefix}` : 'xmlns';
  while (cur) {
    const val = getAttr(cur, attrName);
    if (val !== undefined) return val;
    cur = cur.parent;
  }
  return undefined;
}

export function hasNsLocal(el: XmlElement, nsUri: string, local: string): boolean {
  if (localName(el.name) !== local) return false;
  return resolveNamespace(el, prefixOf(el.name)) === nsUri;
}

export function replaceNodeWith(target: XmlElement, replacements: XmlElement[]): void {
  const parent = target.parent;
  if (!parent) throw new Error('Cannot replace detached XML node');
  const idx = parent.children.indexOf(target);
  if (idx < 0) throw new Error('Target node not found in parent');
  for (const r of replacements) r.parent = parent;
  parent.children.splice(idx, 1, ...replacements);
  target.parent = undefined;
}

export function removeNode(target: XmlElement): void {
  const parent = target.parent;
  if (!parent) return;
  const idx = parent.children.indexOf(target);
  if (idx >= 0) parent.children.splice(idx, 1);
  target.parent = undefined;
}

export function insertFirst(parent: XmlElement, child: XmlElement): void {
  child.parent = parent;
  parent.children.unshift(child);
}

export function appendChild(parent: XmlElement, child: XmlNode): void {
  if (child.kind === 'element') child.parent = parent;
  parent.children.push(child);
}

export function insertAfter(anchor: XmlElement, child: XmlElement): void {
  const parent = anchor.parent;
  if (!parent) throw new Error('Cannot insert after detached XML node');
  const idx = parent.children.indexOf(anchor);
  if (idx < 0) throw new Error('Anchor node not found in parent');
  child.parent = parent;
  parent.children.splice(idx + 1, 0, child);
}

export function firstDescendant(el: XmlElement, predicate: (c: XmlElement) => boolean): XmlElement | undefined {
  for (const c of el.children) {
    if (c.kind === 'element') {
      if (predicate(c)) return c;
      const found = firstDescendant(c, predicate);
      if (found) return found;
    }
  }
  return undefined;
}

export function descendantsAndSelf(el: XmlElement, predicate: (c: XmlElement) => boolean): XmlElement[] {
  const out: XmlElement[] = [];
  if (predicate(el)) out.push(el);
  for (const d of descendants(el, predicate)) out.push(d);
  return out;
}
