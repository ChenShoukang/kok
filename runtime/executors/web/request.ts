import { lookup } from 'node:dns/promises';
import { request as requestHttp, type IncomingMessage } from 'node:http';
import { request as requestHttps } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { pipeline } from 'node:stream/promises';
import { getCACertificates } from 'node:tls';
import { createGunzip, createInflate } from 'node:zlib';

const redirects = new Set([301, 302, 303, 307, 308]);
const maxRedirects = 3;
const maxAddressLength = 2000;
const loopback = new BlockList();
loopback.addSubnet('127.0.0.0', 8);
loopback.addAddress('::1', 'ipv6');

const reserved = new BlockList();
const reservedIpv4: [string, number][] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]
];
for (const [address, prefix] of reservedIpv4) reserved.addSubnet(address, prefix);
const reservedIpv6: [string, number][] = [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]
];
for (const [address, prefix] of reservedIpv6) reserved.addSubnet(address, prefix, 'ipv6');
const publicIpv6 = new BlockList();
publicIpv6.addSubnet('2000::', 3, 'ipv6');

function validAddress(address: string, local: boolean) {
  const family = isIP(address);
  if (!family) return false;
  const type = family === 4 ? 'ipv4' : 'ipv6';
  if (local) return loopback.check(address, type);
  return !reserved.check(address, type) && (family === 4 || publicIpv6.check(address, 'ipv6'));
}

function webUrl(raw: string, base?: URL) {
  const value = raw.trim();
  const invalid = () => new Error('请输入有效的公开 http(s) 地址。');
  if (!value || value.length > maxAddressLength || /[\\\u0000-\u001f\u007f]/.test(value) ||
      (!base && !/^https?:\/\//i.test(value))) throw invalid();
  let url: URL;
  try { url = new URL(value, base); } catch { throw invalid(); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw invalid();
  url.hash = '';
  if (url.href.length > maxAddressLength) throw invalid();
  return url;
}

function hostname(url: URL) {
  return url.hostname.replace(/^\[|\]$/g, '');
}

async function open(url: URL, local: boolean, signal: AbortSignal) {
  const host = hostname(url), family = isIP(host);
  if (!local && (host === 'localhost' || validAddress(host, true)))
    throw new Error('出于安全考虑，不能读取本机或内网地址。');
  if (!local && url.protocol !== 'https:') throw new Error('读取外部网页需要使用 HTTPS 地址。');

  const addresses = family ? [{ address: host, family }] : await lookup(host, { all: true })
    .catch(() => { throw new Error('无法解析该网页域名。'); });
  signal.throwIfAborted();
  if (!addresses.length) throw new Error('无法解析该网页域名。');
  if (addresses.some(row => !validAddress(row.address, local)))
    throw new Error('出于安全考虑，不能读取内网或保留地址。');

  // Connect using the checked DNS answers. Keep the original hostname for HTTP and TLS identity.
  const checkedLookup: LookupFunction = (_host, options, done) => {
    if (options.all) done(null, addresses);
    else done(null, addresses[0].address, addresses[0].family);
  };
  const options = { agent: false as const, signal, lookup: checkedLookup, headers: {
    'User-Agent': 'kok-agent/0.9.1 (+https://github.com/ChenShoukang/kok)',
    Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.1',
    'Accept-Encoding': 'gzip, deflate'
  } };
  return new Promise<IncomingMessage>((resolve, reject) => {
    const request = url.protocol === 'https:'
      ? requestHttps(url, { ...options, rejectUnauthorized: true,
        ca: [...getCACertificates('default'), ...getCACertificates('system')] }, resolve)
      : requestHttp(url, options, resolve);
    request.once('error', reject);
    request.end();
  }).catch(() => { throw new Error('无法连接该网页，请检查地址与网络。'); });
}

async function readBody(response: IncomingMessage, limit: number, signal: AbortSignal) {
  const encoding = response.headers['content-encoding']?.trim().toLowerCase();
  let decoder;
  if (encoding === 'gzip') decoder = createGunzip();
  else if (encoding === 'deflate') decoder = createInflate();
  else if (encoding && encoding !== 'identity') throw new Error('网页使用了不支持的内容编码。');
  const overflow = () => new Error(`网页内容超过 ${limit / (1024 * 1024)} MB 限制。`);
  if (!decoder && Number(response.headers['content-length']) > limit) throw overflow();
  const chunks: Buffer[] = [];
  let size = 0;
  const collect = async (source: AsyncIterable<Buffer>) => {
    for await (const chunk of source) {
      size += chunk.length;
      if (size > limit) throw overflow();
      chunks.push(chunk);
    }
  };
  if (decoder) await pipeline(response, decoder, collect, { signal });
  else await pipeline(response, collect, { signal });
  return Buffer.concat(chunks, size);
}

export async function download(first: URL, limit: number, mode: 'page' | 'search', allowLoopback = false) {
  const local = (mode === 'search' || allowLoopback) &&
    (hostname(first) === 'localhost' || validAddress(hostname(first), true));
  const signal = AbortSignal.timeout(20_000);
  let url = first;
  try {
    for (let hop = 0; ; hop++) {
      if ((mode === 'search' || local) && url.origin !== first.origin)
        throw new Error('网页重定向超出已确认的来源。');
      const response = await open(url, local, signal);
      try {
        const status = response.statusCode ?? 0;
        if (redirects.has(status)) {
          if (hop >= maxRedirects) throw new Error('网页重定向次数过多。');
          if (!response.headers.location) throw new Error('网页重定向缺少目标地址。');
          url = webUrl(response.headers.location, url);
          continue;
        }
        if (status < 200 || status >= 300) throw new Error(`网页返回 HTTP ${status}。`);
        const header = response.headers['content-type'] ?? '';
        const media = header.split(';', 1)[0].trim().toLowerCase();
        if (!media.startsWith('text/') && !media.endsWith('+xml') && media !== 'application/json')
          throw new Error(`只支持文本、HTML 或 JSON 网页，当前类型为 ${media || '未知'}。`);
        const charset = /;\s*charset\s*=\s*([^;]+)/i.exec(header)?.[1]?.trim() ?? '';
        return { url: url.href, contentType: media, charset, body: await readBody(response, limit, signal) };
      } finally {
        response.destroy();
      }
    }
  } catch (error) {
    if (signal.aborted) throw new Error('读取网页超时。');
    throw error;
  }
}

export function pageUrl(value: unknown) {
  return webUrl(typeof value === 'string' ? value : '');
}

export function searchUrl(endpoint: string, query: string) {
  const [template] = endpoint.split('#', 1);
  const configured = webUrl(template.replaceAll('{query}', 'kok'));
  const target = webUrl(template.replaceAll('{query}', encodeURIComponent(query)));
  if (target.origin !== configured.origin) throw new Error('搜索词不能更改配置的搜索服务来源。');
  if (!template.includes('{query}')) target.searchParams.set('q', query);
  if (!target.searchParams.has('format')) target.searchParams.set('format', 'json');
  if (target.href.length > maxAddressLength) throw new Error('搜索请求地址过长。');
  return target;
}
