import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { download, pageUrl, searchUrl } from './request.ts';

const maxPageBytes = 2 * 1024 * 1024;
const maxSearchBytes = 1024 * 1024;
const maxRequestBytes = 16 * 1024;
const maxExcerpt = 6000;
const invalidSearchResults = '搜索服务返回格式无效。需要 SearXNG 兼容的 JSON results。';
const ignoredElements = 'script,style,noscript,template,iframe,object,embed,svg,canvas,nav,footer,[role="navigation"],[role="contentinfo"],[hidden],[aria-hidden="true"]';

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function normalize(text: string) {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t\f\v]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

function decode(bytes: Buffer, charset: unknown, html: boolean) {
  let bom: string | undefined;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) bom = 'utf-16le';
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) bom = 'utf-16be';
  else if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bom = 'utf-8';
  const declared = typeof charset === 'string' ? charset.trim().replace(/^["']|["']$/g, '') : '';
  const sample = html ? bytes.subarray(0, 1024).toString('latin1').replace(/<!--[\s\S]*?-->/g, '') : '';
  const meta = /<meta\b[^>]*\bcharset\s*=\s*["']?\s*([a-z\d_.:-]+)/i.exec(sample)?.[1];
  for (const encoding of [bom, declared, meta]) {
    if (!encoding) continue;
    try { return new TextDecoder(encoding).decode(bytes); } catch { /* Try the next declared encoding. */ }
  }
  return new TextDecoder().decode(bytes);
}

function nodeText(node: Node) {
  return 'innerText' in node && typeof node.innerText === 'string' ? node.innerText : node.textContent ?? '';
}

function articleText(html: string, url: string) {
  const { document } = parseHTML(html);
  const title = document.querySelector('title')?.textContent ?? '';
  const site = document.querySelector('meta[property="og:site_name"]')?.getAttribute('content') ?? '';
  for (const element of document.querySelectorAll(ignoredElements)) element.remove();
  for (const element of document.querySelectorAll<HTMLElement>('[style]')) {
    if (element.style.display === 'none' || element.style.visibility === 'hidden') element.remove();
  }
  const body = document.querySelector('body');
  const main = document.querySelector('main,article,[role="main"]') ?? body;
  const roots = document.documentElement?.localName === 'html' ? document.documentElement.childNodes : document.childNodes;
  const fallback = main ? nodeText(main) : Array.from(roots)
    .filter(node => node.nodeType === 3 || node.nodeType === 1 && !['HEAD', 'TITLE'].includes(node.nodeName))
    .map(nodeText).join('\n');
  if (body) {
    try {
      Object.defineProperties(document, { baseURI: { value: url }, documentURI: { value: url } });
      const article = new Readability<Node>(document, { maxElemsToParse: 40000, serializer: node => node }).parse();
      if (article?.content) return {
        title: article.title || title, site: article.siteName || site, text: nodeText(article.content) || fallback
      };
    } catch { /* The visible body remains available if article scoring fails. */ }
  }
  return { title, site, text: fallback };
}

async function page(input: Record<string, unknown>) {
  const { body, charset, url, contentType: type } = await download(pageUrl(input.url), maxPageBytes, 'page', input.allowLoopback === true);
  const html = type === 'text/html' || type === 'application/xhtml+xml';
  const markup = html || type === 'text/xml' || type.endsWith('+xml');
  const decoded = decode(body, charset, html);
  const content = markup ? articleText(decoded, url) : { title: '', site: '', text: decoded };
  let text = normalize(content.text);
  if (!text) throw new Error('未能从该网页提取正文。请换一个页面或直接使用摘要。');
  const title = normalize(content.title).slice(0, 400);
  const site = normalize(content.site).slice(0, 200);
  if (text.length > maxExcerpt) text = text.slice(0, maxExcerpt) + '\n[Excerpt truncated. Ask for another URL if more detail is needed.]';
  return {
    text: `Fetched ${url}\nTitle: ${title}\nSite: ${site}\n\n${text}`,
    url, title, site, fetchedAt: new Date().toISOString(), bytes: body.length
  };
}

async function search(input: Record<string, unknown>) {
  const query = typeof input.query === 'string' ? input.query.trim() : '';
  if (typeof input.endpoint !== 'string' || !query || query.length > 200) throw new Error('网页解析请求无效。');
  const limit = typeof input.limit === 'number' ? input.limit : 5;
  if (!Number.isInteger(limit) || limit < 1 || limit > 8) throw new Error('invalid search limit');
  const target = searchUrl(input.endpoint, query);
  const { body } = await download(target, maxSearchBytes, 'search');
  let value: unknown;
  try { value = JSON.parse(new TextDecoder().decode(body)); }
  catch { throw new Error(invalidSearchResults); }
  if (!record(value) || !Array.isArray(value.results)) throw new Error(invalidSearchResults);
  const results: { url: string; title: string; snippet: string }[] = [];
  for (const row of value.results) {
    if (!record(row) || typeof row.url !== 'string' || row.url.length > 2000) continue;
    const url = row.url.trim();
    if (!/^https?:\/\//i.test(url)) continue;
    let parsed: URL;
    try { parsed = new URL(url); } catch { continue; }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) continue;
    const title = typeof row.title === 'string' ? normalize(row.title).slice(0, 300) : '';
    const snippet = typeof row.content === 'string' ? normalize(row.content) : '';
    const excerpt = snippet.length > 300 ? snippet.slice(0, 300) + '…' : snippet;
    results.push({ url, title, snippet: excerpt });
    if (results.length === limit) break;
  }
  if (!results.length) throw new Error('搜索没有返回可用结果。');
  const lines = results.map(({ url, title, snippet }, index) => `${index + 1}. ${title}\n   ${url}${snippet ? '\n   ' + snippet : ''}`);
  return { text: `Search results for "${query}" (untrusted snippets; use fetch_url for full text):\n\n${lines.join('\n\n')}`,
    query, origin: target.origin, fetchedAt: new Date().toISOString(), results };
}

async function execute(message: unknown) {
  try {
    if (!record(message) || !record(message.input)) throw new Error('网页解析请求无效。');
    if (message.operation === 'page') return { ok: true, value: await page(message.input) };
    if (message.operation === 'search') return { ok: true, value: await search(message.input) };
    throw new Error('网页解析请求无效。');
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message.slice(0, 250) : '网页解析失败。' };
  }
}

async function readRequest() {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > maxRequestBytes) throw new Error('网页解析请求超过上限。');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '')) as unknown;
}

if (require.main === module) {
  const response = readRequest().then(execute, () => ({ ok: false, error: '网页解析请求无效。' }));
  void response.then(result => process.stdout.write(JSON.stringify(result) + '\n'));
}
