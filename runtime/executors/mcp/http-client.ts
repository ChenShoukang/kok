import http from 'node:http';
import https from 'node:https';
import { createInterface } from 'node:readline';

const MODERN_VERSION = '2026-07-28';
const LEGACY_VERSIONS = new Set(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);
const MAX_RESPONSE_BYTES = 1024 * 1024;

type JsonRecord = Record<string, unknown>;

class McpFailureError extends Error {
  readonly kind: string;
  constructor(kind: string, message: string) {
    super(message);
    this.kind = kind;
  }
}

class McpRpcError extends Error {
  readonly code: number;
  readonly data: JsonRecord | null;
  constructor(code: number, data: JsonRecord | null) {
    super(`MCP RPC error ${code}`);
    this.code = code;
    this.data = data;
  }
}

class McpTimeoutError extends Error {
  constructor(message: string) {
    super(message);
  }
}

class McpInvalidDataError extends Error {
  constructor(message = 'Invalid MCP response') {
    super(message);
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(item => String(item)) : [];
}

class RemoteMcpTransport {
  private endpoint: URL | null = null;
  private token = '';
  private clientVersion = '0.0.0';
  private sessionId = '';
  private serial = 0;
  protocol: string | null = null;
  catalogChanged = false;

  configure(endpointUrl: string, token: string, clientVersion: string) {
    this.endpoint = new URL(endpointUrl);
    this.token = token || '';
    this.clientVersion = clientVersion || '0.0.0';
  }

  setToken(token: string) {
    this.token = token || '';
  }

  async initialize(): Promise<void> {
    let legacy = false;
    try {
      const discovery = await this.request('server/discover', {}, 3000, true, false);
      const versions = discovery && 'supportedVersions' in discovery ? stringList(discovery.supportedVersions) : [];
      if (!versions.includes(MODERN_VERSION)) legacy = true;
      else this.protocol = MODERN_VERSION;
    } catch (error) {
      if (error instanceof McpRpcError) {
        if (error.code <= -32020 && error.code >= -32099) {
          const supported = error.data && 'supported' in error.data ? stringList(error.data.supported) : [];
          if (error.code === -32022 && supported.includes(MODERN_VERSION)) this.protocol = MODERN_VERSION;
          else throw new McpFailureError('mcp_version', 'MCP 协议版本不兼容。');
        } else {
          legacy = true;
        }
      } else if (error instanceof McpTimeoutError) {
        legacy = true;
      } else if (error instanceof McpFailureError && error.kind === 'mcp_timeout') {
        legacy = true;
      } else {
        throw error;
      }
    }

    if (this.protocol === MODERN_VERSION) {
      await this.sendNotification('notifications/initialized', {});
      return;
    }
    if (!legacy) throw new McpFailureError('mcp_version', 'MCP 协议版本不兼容。');

    this.protocol = '2025-11-25';
    const result = await this.request(
      'initialize',
      {
        protocolVersion: this.protocol,
        capabilities: {},
        clientInfo: { name: 'kok', version: this.clientVersion }
      },
      15000,
      false,
      true
    );
    const version = result && 'protocolVersion' in result ? String(result.protocolVersion ?? '') : '';
    if (!LEGACY_VERSIONS.has(version)) throw new McpFailureError('mcp_version', 'MCP 协议版本不兼容。');
    this.protocol = version;
    await this.sendNotification('notifications/initialized', {});
  }

  async request(
    method: string,
    args: JsonRecord,
    timeoutMs = 15000,
    metadata = true,
    _closeOnTimeout = true
  ): Promise<JsonRecord> {
    const id = String(++this.serial);
    const params: JsonRecord = { ...(args || {}) };
    if (metadata && (this.protocol === null || this.protocol === MODERN_VERSION)) {
      params._meta = {
        'io.modelcontextprotocol/protocolVersion': MODERN_VERSION,
        'io.modelcontextprotocol/clientInfo': { name: 'kok', version: this.clientVersion },
        'io.modelcontextprotocol/clientCapabilities': {}
      };
    }
    const messages = await this.post({ jsonrpc: '2.0', id, method, params }, timeoutMs, true);
    for (const message of messages) {
      if ('method' in message) {
        if (String(message.method ?? '') === 'notifications/tools/list_changed') this.catalogChanged = true;
        continue;
      }
      if (!('id' in message) || String(message.id ?? '') !== id) continue;
      return this.unwrapResult(message);
    }
    throw new McpFailureError('mcp_uncertain', '远程 MCP 未返回匹配的响应，结果未知，不能自动重放。请检查服务后重新连接。');
  }

  private async sendNotification(method: string, args: JsonRecord): Promise<void> {
    await this.post({ jsonrpc: '2.0', method, params: args || {} }, 15000, false);
  }

  private unwrapResult(message: JsonRecord): JsonRecord {
    if ('error' in message) {
      const error = isRecord(message.error) ? message.error : null;
      const code = error && typeof error.code === 'number' ? Math.trunc(error.code) : -32603;
      const data = error && isRecord(error.data) ? error.data : null;
      throw new McpRpcError(code, data);
    }
    const result = isRecord(message.result) ? message.result : null;
    if (!result) throw new McpInvalidDataError();
    if ('resultType' in result && String(result.resultType ?? '') !== 'complete') {
      throw new McpFailureError('mcp_interaction', '外部工具需要额外交互，当前不会自动授权或继续。');
    }
    return result;
  }

  private post(body: unknown, timeoutMs: number, expectResponse: boolean): Promise<JsonRecord[]> {
    if (!this.endpoint) return Promise.reject(new McpFailureError('mcp_config', '远程 MCP 地址未初始化。'));
    const target = this.endpoint;
    const payload = Buffer.from(JSON.stringify(body), 'utf8');
    const headers: Record<string, string> = {
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(payload.length),
      'MCP-Protocol-Version': this.protocol ?? MODERN_VERSION
    };
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;
    if (this.token) headers.Authorization = `Bearer ${this.token}`;

    const effectiveTimeout = Math.max(500, timeoutMs || 15000);
    const mod = target.protocol === 'https:' ? https : http;

    return new Promise<JsonRecord[]>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };

      const req = mod.request(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port || (target.protocol === 'https:' ? 443 : 80),
          path: target.pathname + target.search,
          method: 'POST',
          headers
        },
        res => {
          const sessionHeader = res.headers['mcp-session-id'];
          const session = Array.isArray(sessionHeader) ? sessionHeader[0] : sessionHeader;
          if (session) this.sessionId = session;

          const status = res.statusCode ?? 0;
          if (status === 401 || status === 403) {
            res.resume();
            finish(() => reject(new McpFailureError('mcp_auth', '远程 MCP 拒绝了访问令牌。')));
            return;
          }
          if (status === 202 || status === 204) {
            res.resume();
            finish(() => resolve([]));
            return;
          }
          if (status < 200 || status >= 300) {
            res.resume();
            finish(() => reject(new McpFailureError('mcp_http', `远程 MCP 返回 HTTP ${status}。`)));
            return;
          }
          if (!expectResponse) {
            res.resume();
            finish(() => resolve([]));
            return;
          }

          const contentType = String(res.headers['content-type'] ?? '').toLowerCase();
          const chunks: Buffer[] = [];
          let total = 0;

          res.on('data', (chunk: Buffer) => {
            total += chunk.length;
            if (total > MAX_RESPONSE_BYTES) {
              req.destroy();
              finish(() => reject(new McpFailureError('mcp_schema', '远程 MCP 响应过大。')));
              return;
            }
            chunks.push(chunk);
          });

          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            if (contentType.includes('text/event-stream')) {
              try {
                const messages = parseEventStream(text);
                finish(() => resolve(messages));
              } catch (err) {
                finish(() => reject(err));
              }
              return;
            }
            if (!text.trim()) {
              finish(() => reject(new McpInvalidDataError()));
              return;
            }
            try {
              const parsed = JSON.parse(text);
              if (!isRecord(parsed)) throw new McpInvalidDataError();
              finish(() => resolve([parsed]));
            } catch (err) {
              finish(() => reject(err instanceof McpInvalidDataError ? err : new McpInvalidDataError()));
            }
          });

          res.on('error', err => {
            finish(() => reject(new McpFailureError('mcp_connect', `无法连接远程 MCP 服务：${err.message}`)));
          });
        }
      );

      const timer = setTimeout(() => {
        req.destroy();
        finish(() => reject(new McpFailureError('mcp_timeout', '远程 MCP 请求超时，结果未知，不能自动重放。')));
      }, effectiveTimeout);

      req.on('error', err => {
        finish(() => reject(new McpFailureError('mcp_connect', `无法连接远程 MCP 服务：${err.message}`)));
      });

      req.end(payload);
    });
  }
}

function parseEventStream(text: string): JsonRecord[] {
  const messages: JsonRecord[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let data = '';
  for (const line of lines) {
    if (line.length === 0) {
      if (data.length > 0) {
        const parsed = JSON.parse(data);
        if (isRecord(parsed)) messages.push(parsed);
        data = '';
      }
      continue;
    }
    if (line.startsWith('data:')) {
      data += line.slice(5).trimStart();
    }
  }
  if (data.length > 0) {
    const parsed = JSON.parse(data);
    if (isRecord(parsed)) messages.push(parsed);
  }
  if (messages.length === 0) throw new McpFailureError('mcp_uncertain', '远程 MCP 事件流未返回结果。');
  return messages;
}

const transport = new RemoteMcpTransport();
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

let chain: Promise<void> = Promise.resolve();

function respond(payload: Record<string, unknown>) {
  process.stdout.write(JSON.stringify(payload) + '\n');
}

rl.on('line', line => {
  chain = chain.then(async () => {
    let id = '';
    try {
      const req = JSON.parse(line.replace(/^\uFEFF/, '')) as JsonRecord;
      id = String(req.id ?? '');
      const cmd = String(req.cmd ?? '');
      if (cmd === 'configure') {
        transport.configure(String(req.endpoint ?? ''), String(req.token ?? ''), String(req.clientVersion ?? ''));
        respond({ id, ok: true, protocol: transport.protocol ?? '', catalogChanged: transport.catalogChanged });
        return;
      }
      if (cmd === 'set_token') {
        transport.setToken(String(req.token ?? ''));
        respond({ id, ok: true, protocol: transport.protocol ?? '', catalogChanged: transport.catalogChanged });
        return;
      }
      if (cmd === 'set_catalog_changed') {
        transport.catalogChanged = Boolean(req.value);
        respond({ id, ok: true, protocol: transport.protocol ?? '', catalogChanged: transport.catalogChanged });
        return;
      }
      if (cmd === 'initialize') {
        await transport.initialize();
        respond({ id, ok: true, protocol: transport.protocol ?? '', catalogChanged: transport.catalogChanged });
        return;
      }
      if (cmd === 'request') {
        const args = isRecord(req.args) ? req.args : {};
        const result = await transport.request(
          String(req.method ?? ''),
          args,
          typeof req.timeoutMs === 'number' ? req.timeoutMs : 15000,
          req.metadata !== false,
          req.closeOnTimeout !== false
        );
        respond({ id, ok: true, result, protocol: transport.protocol ?? '', catalogChanged: transport.catalogChanged });
        return;
      }
      respond({ id, ok: false, errorType: 'invalid_data', message: 'Unknown MCP HTTP command' });
    } catch (error) {
      if (error instanceof McpFailureError) {
        respond({ id, ok: false, errorType: 'failure', kind: error.kind, message: error.message });
      } else if (error instanceof McpRpcError) {
        respond({ id, ok: false, errorType: 'rpc', code: error.code, data: error.data, message: error.message });
      } else if (error instanceof McpTimeoutError) {
        respond({ id, ok: false, errorType: 'timeout', message: error.message });
      } else if (error instanceof McpInvalidDataError) {
        respond({ id, ok: false, errorType: 'invalid_data', message: error.message });
      } else {
        respond({
          id,
          ok: false,
          errorType: 'failure',
          kind: 'mcp_connect',
          message: error instanceof Error ? error.message : '远程 MCP 执行失败。'
        });
      }
    }
  });
});

rl.on('close', () => {
  chain.finally(() => process.exit(0));
});
