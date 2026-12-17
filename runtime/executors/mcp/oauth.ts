// OAuth 2.1 authorization-code + PKCE, device code and token refresh executor for remote MCP servers.
// Implements RFC 9728, RFC 8414, RFC 7591 and loopback callback in Node; DPAPI sealing stays in C#.

import http from 'node:http';
import crypto from 'node:crypto';
import { createInterface } from 'node:readline';

class OAuthError extends Error {
  kind: string;
  constructor(kind: string, message: string) {
    super(message);
    this.kind = kind;
  }
}

interface TokenPayload {
  access_token: string;
  refresh_token: string;
  token_type: string;
  scope: string;
  resource: string;
  client_id: string;
  client_secret: string;
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint: string;
  expires_at: number;
}

const CALLBACK_TIMEOUT_MS = 300_000;
const REQUEST_TIMEOUT_MS = 20_000;
const CALLBACK_HTML =
  '<html><meta charset="utf-8"><body style="font-family:Segoe UI;padding:40px"><h2>kok MCP 登录</h2><p>可以关闭此页面并返回 kok。</p></body></html>';

function emit(payload: unknown): Promise<void> {
  return new Promise(resolve => {
    process.stdout.write(JSON.stringify(payload) + '\n', () => resolve());
  });
}

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h === '::1' || h === '127.0.0.1' || h.startsWith('127.');
}

function validateEndpoint(value: string, field: string, forResource = false): URL {
  const raw = String(value ?? '').trim();
  let url: URL;
  try {
    if (!raw || raw.length > 2000) throw new Error('length');
    url = new URL(raw);
  } catch {
    throw new OAuthError(
      forResource ? 'mcp_config' : 'mcp_oauth',
      forResource
        ? '远程 MCP 需要 HTTPS 地址；本机服务可使用 http://localhost 或 127.0.0.1。'
        : `OAuth ${field} 必须是 HTTPS 地址（本机回环可用 HTTP）。`
    );
  }
  const okScheme = url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname));
  if (
    !okScheme ||
    url.username ||
    url.password ||
    url.hash ||
    (forResource && (url.search || url.pathname.length > 500))
  ) {
    throw new OAuthError(
      forResource ? 'mcp_config' : 'mcp_oauth',
      forResource
        ? '远程 MCP 需要 HTTPS 地址；本机服务可使用 http://localhost 或 127.0.0.1。'
        : `OAuth ${field} 必须是 HTTPS 地址（本机回环可用 HTTP）。`
    );
  }
  return url;
}

function strField(obj: Record<string, unknown> | null | undefined, key: string): string {
  const v = obj?.[key];
  return v === undefined || v === null ? '' : String(v);
}

function strList(obj: Record<string, unknown> | null | undefined, key: string): string[] {
  const v = obj?.[key];
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string' && x.length > 0);
}

function randomBase64Url(bytes: number): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

function pkceChallenge(verifier: string): string {
  return crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

async function fetchJson(
  url: string,
  init: RequestInit,
  opts: {
    timeoutMsg: string;
    connectMsg: string;
    sizeMsg: string;
    invalidMsg: string;
    maxBytes: number;
    statusKind?: string;
    statusMsg: (status: number) => string;
    allowNonOk?: boolean;
  }
): Promise<{ status: number; ok: boolean; json: Record<string, unknown> }> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new OAuthError('mcp_oauth_timeout', opts.timeoutMsg);
    }
    throw new OAuthError('mcp_oauth', opts.connectMsg);
  }
  const text = await response.text();
  if (!opts.allowNonOk && !response.ok) {
    throw new OAuthError(opts.statusKind ?? 'mcp_oauth', opts.statusMsg(response.status));
  }
  if (text.length > opts.maxBytes) throw new OAuthError('mcp_oauth', opts.sizeMsg);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new OAuthError('mcp_oauth', opts.invalidMsg);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new OAuthError('mcp_oauth', opts.invalidMsg);
  }
  return { status: response.status, ok: response.ok, json: parsed as Record<string, unknown> };
}

async function jsonGet(url: string): Promise<Record<string, unknown>> {
  validateEndpoint(url, 'metadata');
  const { json } = await fetchJson(
    url,
    { method: 'GET', headers: { Accept: 'application/json' } },
    {
      timeoutMsg: '获取 OAuth 元数据超时。',
      connectMsg: '无法连接 OAuth 元数据端点。',
      sizeMsg: 'OAuth 元数据响应过大。',
      invalidMsg: 'OAuth 元数据响应无效。',
      maxBytes: 256 * 1024,
      statusMsg: s => `OAuth 元数据端点返回 HTTP ${s}。`
    }
  );
  return json;
}

async function discoverProtectedResource(resource: URL): Promise<Record<string, unknown>> {
  const suffix = resource.pathname === '/' ? '' : resource.pathname.replace(/\/+$/, '');
  const candidates = [...new Set([
    `${resource.origin}/.well-known/oauth-protected-resource${suffix}`,
    `${resource.origin}/.well-known/oauth-protected-resource`
  ])];
  let last: OAuthError | null = null;
  for (const candidate of candidates) {
    try {
      return await jsonGet(candidate);
    } catch (err) {
      if (err instanceof OAuthError) last = err;
      else throw err;
    }
  }
  throw last ?? new OAuthError('mcp_oauth', 'MCP 服务没有公布 OAuth 受保护资源元数据。');
}

async function discoverAuthServer(issuer: string): Promise<Record<string, unknown>> {
  const base = issuer.replace(/\/+$/, '');
  const candidates = [
    `${base}/.well-known/oauth-authorization-server`,
    `${base}/.well-known/openid-configuration`
  ];
  let last: OAuthError | null = null;
  for (const candidate of candidates) {
    try {
      validateEndpoint(candidate, 'authorization server metadata');
      return await jsonGet(candidate);
    } catch (err) {
      if (err instanceof OAuthError) last = err;
      else throw err;
    }
  }
  throw last ?? new OAuthError('mcp_oauth', '无法获取 OAuth 授权服务器元数据。');
}

async function registerClient(
  registrationEndpoint: string,
  redirectUri: string | null
): Promise<{ clientId: string; clientSecret: string }> {
  const body: Record<string, unknown> = {
    client_name: 'kok',
    grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    application_type: 'native'
  };
  if (redirectUri) body.redirect_uris = [redirectUri];
  const { json } = await fetchJson(
    registrationEndpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body)
    },
    {
      timeoutMsg: '无法连接 OAuth 客户端注册端点。',
      connectMsg: '无法连接 OAuth 客户端注册端点。',
      sizeMsg: 'OAuth 注册响应过大。',
      invalidMsg: 'OAuth 注册响应无效。',
      maxBytes: 1024 * 1024,
      statusMsg: s => `OAuth 动态客户端注册被拒绝（HTTP ${s}）。`
    }
  );
  const clientId = strField(json, 'client_id');
  const clientSecret = strField(json, 'client_secret');
  if (clientId.length > 500 || clientSecret.length > 2000) {
    throw new OAuthError('mcp_oauth', 'OAuth 客户端信息无效。');
  }
  return { clientId, clientSecret };
}

function basicAuthHeader(clientId: string, clientSecret: string): Record<string, string> {
  if (!clientSecret) return {};
  return { Authorization: 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64') };
}

async function tokenRequest(template: TokenPayload, form: URLSearchParams): Promise<TokenPayload> {
  const { json } = await fetchJson(
    template.token_endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        ...basicAuthHeader(template.client_id, template.client_secret)
      },
      body: form.toString()
    },
    {
      timeoutMsg: 'OAuth 令牌请求超时。',
      connectMsg: '无法连接 OAuth 令牌端点。',
      sizeMsg: 'OAuth 令牌响应过大。',
      invalidMsg: 'OAuth 令牌响应无效。',
      maxBytes: 1024 * 1024,
      statusKind: 'mcp_auth',
      statusMsg: s => `OAuth 令牌请求被拒绝（HTTP ${s}）。`
    }
  );
  const access = strField(json, 'access_token');
  if (!access || access.length > 8192) {
    throw new OAuthError('mcp_oauth', 'OAuth 授权服务器没有返回访问令牌。');
  }
  let expiresAt = 0;
  const rawExp = Number.parseInt(strField(json, 'expires_in'), 10);
  if (Number.isFinite(rawExp) && rawExp > 0 && rawExp < 86400 * 365) {
    expiresAt = Math.floor(Date.now() / 1000) + rawExp;
  }
  return {
    access_token: access,
    refresh_token: strField(json, 'refresh_token'),
    token_type: strField(json, 'token_type') || 'Bearer',
    scope: strField(json, 'scope'),
    resource: template.resource,
    client_id: template.client_id,
    client_secret: template.client_secret,
    issuer: template.issuer,
    authorization_endpoint: template.authorization_endpoint,
    token_endpoint: template.token_endpoint,
    registration_endpoint: template.registration_endpoint,
    expires_at: expiresAt
  };
}

async function runAuthCodeFlow(serverUrl: string): Promise<void> {
  const resource = validateEndpoint(serverUrl, 'resource', true);
  const protectedResource = await discoverProtectedResource(resource);
  const issuer = strList(protectedResource, 'authorization_servers')[0] ?? '';
  if (!issuer) throw new OAuthError('mcp_oauth', 'MCP 服务没有公布 OAuth 授权服务器。');
  const metadata = await discoverAuthServer(issuer);
  const authorize = strField(metadata, 'authorization_endpoint');
  const tokenEndpoint = strField(metadata, 'token_endpoint');
  const registration = strField(metadata, 'registration_endpoint');
  validateEndpoint(authorize, 'authorization_endpoint');
  validateEndpoint(tokenEndpoint, 'token_endpoint');
  if (!registration) {
    throw new OAuthError('mcp_oauth', 'MCP 授权服务器不支持动态客户端注册，0.9.2 暂不支持此服务器。');
  }
  validateEndpoint(registration, 'registration_endpoint');
  const methods = metadata.code_challenge_methods_supported;
  if (Array.isArray(methods) && !methods.includes('S256')) {
    throw new OAuthError('mcp_oauth', 'MCP 授权服务器不支持 PKCE S256。');
  }

  let callbackResolve!: (reqUrl: string) => void;
  const callbackPromise = new Promise<string>(resolve => {
    callbackResolve = resolve;
  });
  let handled = false;
  const server = http.createServer((req, res) => {
    const reqUrl = req.url ?? '/';
    const body = Buffer.from(CALLBACK_HTML, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': String(body.length),
      Connection: 'close'
    });
    res.end(body);
    if (!handled) {
      handled = true;
      callbackResolve(reqUrl);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  try {
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new OAuthError('mcp_oauth', '无法启动本机回调端口。');
    const redirectUri = `http://127.0.0.1:${addr.port}/callback`;
    const { clientId, clientSecret } = await registerClient(registration, redirectUri);
    if (!clientId) throw new OAuthError('mcp_oauth', 'MCP OAuth 客户端注册失败。');

    const state = randomBase64Url(24);
    const verifier = randomBase64Url(48);
    const challenge = pkceChallenge(verifier);
    const scope = strList(protectedResource, 'scopes_supported').join(' ');

    const authUrl = new URL(authorize);
    const params: [string, string][] = [
      ['response_type', 'code'],
      ['client_id', clientId],
      ['redirect_uri', redirectUri]
    ];
    if (scope) params.push(['scope', scope]);
    params.push(
      ['code_challenge', challenge],
      ['code_challenge_method', 'S256'],
      ['state', state],
      ['resource', resource.href]
    );
    authUrl.search = params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

    await emit({ ok: true, authorizeUrl: authUrl.href, redirectUri, state });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const reqUrl = await Promise.race([
      callbackPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new OAuthError('mcp_oauth_timeout', 'OAuth 登录等待超时，请重试。')),
          CALLBACK_TIMEOUT_MS
        );
      })
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });

    server.close();
    const parsed = new URL(reqUrl.startsWith('/') ? reqUrl : '/', 'http://127.0.0.1');
    const cbError = parsed.searchParams.get('error');
    const cbState = parsed.searchParams.get('state');
    const cbCode = parsed.searchParams.get('code');
    if (cbError !== null || parsed.pathname !== '/callback') {
      throw new OAuthError('mcp_auth', 'OAuth 登录被拒绝或已取消。');
    }
    if (cbState !== state) {
      throw new OAuthError('mcp_auth', 'OAuth 回调 state 不匹配，登录已取消。');
    }
    if (!cbCode || cbCode.length > 8192) {
      throw new OAuthError('mcp_auth', 'OAuth 回调缺少授权码。');
    }

    const template: TokenPayload = {
      access_token: '',
      refresh_token: '',
      token_type: 'Bearer',
      scope: '',
      resource: resource.href,
      client_id: clientId,
      client_secret: clientSecret,
      issuer: strField(metadata, 'issuer'),
      authorization_endpoint: authorize,
      token_endpoint: tokenEndpoint,
      registration_endpoint: registration,
      expires_at: 0
    };
    const form = new URLSearchParams();
    form.set('grant_type', 'authorization_code');
    form.set('code', cbCode);
    form.set('redirect_uri', redirectUri);
    form.set('code_verifier', verifier);
    form.set('resource', resource.href);
    if (!clientSecret) form.set('client_id', clientId);

    const token = await tokenRequest(template, form);
    await emit({ ok: true, token });
  } finally {
    try {
      server.close();
    } catch {
      // ignore close errors
    }
  }
}

async function runDeviceFlow(serverUrl: string): Promise<void> {
  const resource = validateEndpoint(serverUrl, 'resource', true);
  const protectedResource = await discoverProtectedResource(resource);
  const issuer = strList(protectedResource, 'authorization_servers')[0] ?? '';
  if (!issuer) throw new OAuthError('mcp_oauth', 'MCP 服务没有公布 OAuth 授权服务器。');
  const metadata = await discoverAuthServer(issuer);
  const deviceEndpoint = strField(metadata, 'device_authorization_endpoint');
  const tokenEndpoint = strField(metadata, 'token_endpoint');
  const registration = strField(metadata, 'registration_endpoint');
  if (!deviceEndpoint) throw new OAuthError('mcp_oauth', 'MCP 授权服务器不支持 OAuth 设备码登录。');
  validateEndpoint(deviceEndpoint, 'device_authorization_endpoint');
  validateEndpoint(tokenEndpoint, 'token_endpoint');
  if (!registration) {
    throw new OAuthError('mcp_oauth', 'MCP 授权服务器不支持动态客户端注册，0.9.3 暂不支持此服务器。');
  }
  validateEndpoint(registration, 'registration_endpoint');
  const { clientId, clientSecret } = await registerClient(registration, null);
  if (!clientId) throw new OAuthError('mcp_oauth', 'MCP OAuth 客户端注册失败。');

  const scope = strList(protectedResource, 'scopes_supported').join(' ');
  const deviceForm = new URLSearchParams();
  deviceForm.set('client_id', clientId);
  deviceForm.set('resource', resource.href);
  if (scope) deviceForm.set('scope', scope);
  const { json: response } = await fetchJson(
    deviceEndpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: deviceForm.toString()
    },
    {
      timeoutMsg: 'OAuth 设备授权请求超时。',
      connectMsg: '无法连接 OAuth 设备授权端点。',
      sizeMsg: 'OAuth 设备授权响应过大。',
      invalidMsg: 'OAuth 设备授权响应无效。',
      maxBytes: 1024 * 1024,
      statusMsg: s => `OAuth 设备授权请求被拒绝（HTTP ${s}）。`
    }
  );
  const deviceCode = strField(response, 'device_code');
  const userCode = strField(response, 'user_code');
  const verificationUri = strField(response, 'verification_uri');
  const verificationUriComplete = strField(response, 'verification_uri_complete');
  if (!deviceCode || deviceCode.length > 8192 || !userCode || userCode.length > 200 || !verificationUri) {
    throw new OAuthError('mcp_oauth', 'OAuth 设备授权响应无效。');
  }
  validateEndpoint(verificationUri, 'verification_uri');
  let expiresIn = Number.parseInt(strField(response, 'expires_in'), 10);
  if (!Number.isFinite(expiresIn)) expiresIn = 600;
  let interval = Number.parseInt(strField(response, 'interval'), 10);
  if (!Number.isFinite(interval)) interval = 5;
  expiresIn = Math.max(30, Math.min(expiresIn, 3600));
  interval = Math.max(1, Math.min(interval, 60));

  await emit({ ok: true, userCode, verificationUri, verificationUriComplete, expiresIn });

  const deadline = Math.floor(Date.now() / 1000) + expiresIn;
  while (Math.floor(Date.now() / 1000) < deadline) {
    await new Promise(resolve => setTimeout(resolve, interval * 1000));
    const pollForm = new URLSearchParams();
    pollForm.set('grant_type', 'urn:ietf:params:oauth:grant-type:device_code');
    pollForm.set('device_code', deviceCode);
    pollForm.set('client_id', clientId);
    pollForm.set('resource', resource.href);
    const { ok, json } = await fetchJson(
      tokenEndpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          ...basicAuthHeader(clientId, clientSecret)
        },
        body: pollForm.toString()
      },
      {
        timeoutMsg: 'OAuth 设备码请求超时。',
        connectMsg: '无法连接 OAuth 令牌端点。',
        sizeMsg: 'OAuth 令牌响应过大。',
        invalidMsg: 'OAuth 设备码响应无效。',
        maxBytes: 1024 * 1024,
        statusMsg: () => '',
        allowNonOk: true
      }
    );
    if (ok) {
      const access = strField(json, 'access_token');
      if (access && access.length <= 8192) {
        let expiresAt = 0;
        const sec = Number.parseInt(strField(json, 'expires_in'), 10);
        if (Number.isFinite(sec) && sec > 0 && sec < 86400 * 365) expiresAt = Math.floor(Date.now() / 1000) + sec;
        const token: TokenPayload = {
          access_token: access,
          refresh_token: strField(json, 'refresh_token'),
          token_type: strField(json, 'token_type') || 'Bearer',
          scope: strField(json, 'scope'),
          resource: resource.href,
          client_id: clientId,
          client_secret: clientSecret,
          issuer: strField(metadata, 'issuer'),
          authorization_endpoint: strField(metadata, 'authorization_endpoint'),
          token_endpoint: tokenEndpoint,
          registration_endpoint: registration,
          expires_at: expiresAt
        };
        await emit({ ok: true, token });
        return;
      }
    }
    const errCode = ok ? 'invalid_response' : strField(json, 'error');
    if (errCode === 'authorization_pending') continue;
    if (errCode === 'slow_down') {
      interval = Math.min(60, interval + 5);
      continue;
    }
    if (errCode === 'access_denied') throw new OAuthError('mcp_auth', 'OAuth 设备码登录被拒绝。');
    if (errCode === 'expired_token') break;
    if (errCode) throw new OAuthError('mcp_oauth', 'OAuth 设备码登录失败：' + errCode);
  }
  throw new OAuthError('mcp_oauth_timeout', 'OAuth 设备码登录已过期，请重试。');
}

async function runRefresh(token: TokenPayload): Promise<void> {
  if (!token || !token.refresh_token) {
    throw new OAuthError('mcp_auth', 'OAuth 登录已过期，请重新登录。');
  }
  const form = new URLSearchParams();
  form.set('grant_type', 'refresh_token');
  form.set('refresh_token', token.refresh_token);
  form.set('resource', token.resource ?? '');
  if (!token.client_secret) form.set('client_id', token.client_id ?? '');
  const updated = await tokenRequest(token, form);
  if (!updated.refresh_token) updated.refresh_token = token.refresh_token;
  await emit({ ok: true, token: updated });
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.once('line', async line => {
  try {
    const req = JSON.parse(line.replace(/^\uFEFF/, '')) as {
      mode?: string;
      serverUrl?: string;
      token?: TokenPayload;
    };
    if (req.mode === 'auth_code') await runAuthCodeFlow(String(req.serverUrl ?? ''));
    else if (req.mode === 'device_code') await runDeviceFlow(String(req.serverUrl ?? ''));
    else if (req.mode === 'refresh') await runRefresh(req.token as TokenPayload);
    else throw new OAuthError('mcp_oauth', 'Unknown OAuth mode.');
    process.exit(0);
  } catch (err) {
    const kind = err instanceof OAuthError ? err.kind : 'mcp_oauth';
    const message = err instanceof Error ? err.message : 'OAuth 执行失败。';
    await emit({ ok: false, kind, error: message });
    process.exit(0);
  }
});
