// Trace metrics, performance aggregation, redacted trace export, and token estimation/calibration
// migrated from src/AgentTrace.cs and src/AgentTokenBudget.cs.

const ARTIFACT_TOOLS = new Set(['create_document', 'create_presentation', 'copy_presentation', 'create_spreadsheet']);

export interface TraceEventInput {
  id: string;
  sequence: number;
  version: number;
  kind: string;
  created?: string;
  data?: Record<string, unknown> | null;
}

export interface TraceCallInput {
  id: string;
  tool: string;
  resultEventId?: string | null;
  hasResult: boolean;
}

export interface RequestMetric {
  id: string;
  protocol: string;
  outcome: string;
  errorKind: string;
  purpose: string;
  childTaskId: string | null;
  number: number;
  attempt: number;
  httpStatus: number;
  inputEstimate: number;
  inputBound: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  cost: number;
  durationMs: number;
  firstTextMs: number;
  estimated: boolean;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function str(d: Record<string, unknown> | null | undefined, key: string): string | null {
  if (!d || !(key in d) || d[key] === null || d[key] === undefined) return null;
  return String(d[key]);
}

function num(d: Record<string, unknown> | null | undefined, key: string, fallback = 0): number {
  if (!d || !(key in d) || d[key] === null || d[key] === undefined) return fallback;
  const n = Number(d[key]);
  return Number.isFinite(n) ? n : fallback;
}

function bool(d: Record<string, unknown> | null | undefined, key: string, fallback = false): boolean {
  if (!d || !(key in d) || d[key] === null || d[key] === undefined) return fallback;
  return Boolean(d[key]);
}

function betweenMs(start?: TraceEventInput | null, end?: TraceEventInput | null): number {
  if (!start?.created || !end?.created) return 0;
  const a = Date.parse(start.created);
  const b = Date.parse(end.created);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.trunc(b - a));
}

export function traceRequests(input: { events: TraceEventInput[] }): { requests: RequestMetric[] } {
  const events = input.events ?? [];
  const starts = events.filter(e => e.kind === 'request.started');
  const result: RequestMetric[] = [];

  for (const start of starts) {
    const d = start.data ?? {};
    const id = 'requestId' in d && d.requestId != null ? String(d.requestId) : start.id;
    let end = Number.MAX_SAFE_INTEGER;
    for (const e of events) {
      if (e.kind === 'request.started' && e.sequence > start.sequence && e.sequence < end) end = e.sequence;
    }
    const slice = events.filter(e => e.sequence > start.sequence && e.sequence < end);
    let usage: TraceEventInput | null = null;
    let done: TraceEventInput | null = null;
    for (const e of slice) {
      if (e.kind === 'request.usage') usage = e;
      if (e.kind === 'request.finished') done = e;
    }
    result.push({
      id,
      number: result.length + 1,
      attempt: 'attempt' in d && d.attempt != null ? Math.trunc(num(d, 'attempt', 1)) : 1,
      protocol: str(d, 'protocol') ?? '',
      purpose: str(d, 'purpose') ?? 'model',
      childTaskId: str(d, 'childTaskId'),
      outcome: done ? (str(done.data, 'outcome') ?? '') : 'interrupted',
      errorKind: done ? (str(done.data, 'errorKind') ?? '') : '',
      httpStatus: done ? Math.trunc(num(done.data, 'httpStatus', 0)) : 0,
      durationMs: done ? Math.trunc(num(done.data, 'durationMs', 0)) : 0,
      firstTextMs: done && done.data && 'firstTextMs' in done.data && done.data.firstTextMs != null
        ? Math.trunc(num(done.data, 'firstTextMs', -1))
        : -1,
      inputEstimate: Math.trunc(num(d, 'inputEstimate', 0)),
      inputBound: Math.trunc(num(d, 'inputBound', 0)),
      inputTokens: usage ? Math.trunc(num(usage.data, 'inputTokens', 0)) : 0,
      outputTokens: usage ? Math.trunc(num(usage.data, 'outputTokens', 0)) : 0,
      cachedTokens: usage ? Math.trunc(num(usage.data, 'cachedTokens', 0)) : 0,
      cost: usage ? num(usage.data, 'cost', 0) : 0,
      estimated: !usage || bool(usage.data, 'estimated', false)
    });
  }
  return { requests: result };
}

export function tracePerformance(input: {
  events: TraceEventInput[];
  calls: TraceCallInput[];
}): Record<string, unknown> {
  const events = input.events ?? [];
  const calls = input.calls ?? [];
  const { requests } = traceRequests({ events });
  let tools = 0;
  let approval = 0;

  for (const call of calls) {
    const proposed = events.find(e => e.kind === 'tool.proposed' && isRecord(e.data?.call) && String((e.data!.call as Record<string, unknown>).id ?? '') === call.id);
    let started: TraceEventInput | undefined;
    let ended: TraceEventInput | undefined;
    for (const e of events) {
      if (str(e.data, 'callId') !== call.id) continue;
      if (e.kind === 'tool.started') started = e;
      if (e.kind === 'tool.completed' || e.kind === 'tool.failed' || e.kind === 'tool.reused' || e.kind === 'tool.skipped') {
        ended = e;
      }
    }
    tools += betweenMs(started, ended);
    if (proposed && isRecord(proposed.data?.call) && String((proposed.data!.call as Record<string, unknown>).status ?? '') === 'pending') {
      approval += betweenMs(proposed, started ?? ended);
    }
  }

  const callById = new Map(calls.map(c => [c.id, c]));
  const firstArtifact = events.find(e => {
    if (e.kind !== 'tool.completed') return false;
    const cid = str(e.data, 'callId') ?? '';
    const c = callById.get(cid);
    return !!c && ARTIFACT_TOOLS.has(c.tool) && c.hasResult;
  });

  const notes = events.filter(e => e.kind === 'task.note');
  const firstEvent = events[0] ?? null;
  const lastEvent = events[events.length - 1] ?? null;

  return {
    version: 1,
    wallMs: betweenMs(firstEvent, lastEvent),
    modelMs: requests.reduce((s, r) => s + r.durationMs, 0),
    toolMs: tools,
    approvalWaitMs: approval,
    firstArtifactMs: firstArtifact ? betweenMs(firstEvent, firstArtifact) : null,
    nonCachedInputTokens: requests.reduce((s, r) => s + Math.max(0, r.inputTokens - r.cachedTokens), 0),
    cachedInputTokens: requests.reduce((s, r) => s + r.cachedTokens, 0),
    estimated: requests.some(r => r.estimated),
    projectionSavedCharacters: notes
      .filter(e => str(e.data, 'category') === 'context_projection')
      .reduce((s, e) => s + Math.trunc(num(e.data, 'savedCharacters', 0)), 0),
    progressWarnings: notes.filter(e => str(e.data, 'category') === 'progress' && str(e.data, 'action') === 'warn').length,
    progressStops: notes.filter(e => str(e.data, 'category') === 'progress' && str(e.data, 'action') === 'stop').length,
    timingScope:
      'Cumulative observed durations may overlap. Wall time includes approval waits and pauses; firstArtifact is the saved-file receipt, not a quality certification.'
  };
}

export function calibrateTokenBudget(input: {
  events: TraceEventInput[];
  estimate: number;
}): { calibration: number; tokens: number } {
  const { requests } = traceRequests({ events: input.events ?? [] });
  const ratios = requests
    .filter(r => !r.estimated && r.inputEstimate > 0 && r.inputTokens > 0)
    .map(r => r.inputTokens / r.inputEstimate)
    .filter(ratio => ratio >= 0.4 && ratio <= 2.5)
    .slice(-6);
  const calibration =
    ratios.length === 0
      ? 1
      : Math.max(0.5, Math.min(2, ratios.reduce((sum, v) => sum + v, 0) / ratios.length));
  const estimate = Number(input.estimate ?? 0);
  const tokens = Math.max(1, Math.ceil(estimate * calibration * 1.1));
  return { calibration, tokens };
}

export function traceExport(input: {
  eventFormatVersion: number;
  tokenEstimateMethod: string;
  taskId: string;
  kernelVersion: number;
  status: string;
  pricingConfigured: boolean;
  planCurrent: boolean;
  reviewInvalidated: boolean;
  plan: Array<{ status: string; evidenceCount: number }>;
  verification: { status: string; level: string; checks: number } | null;
  calls: TraceCallInput[];
  events: TraceEventInput[];
}): Record<string, unknown> {
  const calls = input.calls ?? [];
  const events = input.events ?? [];
  const callById = new Map(calls.map(c => [c.id, c]));
  const { requests } = traceRequests({ events });
  const performance = tracePerformance({ events, calls });

  const exportedEvents = events.map(e => {
    const d = e.data ?? {};
    const callId =
      'callId' in d && d.callId != null
        ? String(d.callId)
        : e.kind === 'tool.proposed' && isRecord(d.call)
          ? String((d.call as Record<string, unknown>).id ?? '')
          : null;
    const call = callId ? callById.get(callId) : undefined;
    return {
      sequence: e.sequence,
      version: e.version,
      id: e.id,
      kind: e.kind,
      created: e.created ?? null,
      callId,
      tool: call ? call.tool : null,
      resultAvailable: !!call && call.resultEventId === e.id && call.hasResult,
      requestId: 'requestId' in d && d.requestId != null ? String(d.requestId) : null,
      retryDelayMs: 'delayMs' in d && d.delayMs != null ? Math.trunc(num(d, 'delayMs', 0)) : 0
    };
  });

  return {
    format: 'kok.agent.trace',
    version: 3,
    eventFormatVersion: input.eventFormatVersion,
    tokenEstimateMethod: input.tokenEstimateMethod,
    taskId: input.taskId,
    kernelVersion: input.kernelVersion,
    status: input.status,
    redacted: true,
    pricingConfigured: input.pricingConfigured,
    planCurrent: input.planCurrent,
    reviewInvalidated: input.reviewInvalidated,
    plan: (input.plan ?? []).map((p, n) => ({ step: n + 1, status: p.status, evidenceCount: p.evidenceCount })),
    verification: input.verification,
    performance,
    requests,
    events: exportedEvents
  };
}

export function classifyAgentHttpFailure(input: {
  status: number;
  retryAfterMs: number;
  bodyText?: string;
}): {
  kind: string;
  message: string;
  retryable: boolean;
  retryAfterMs: number;
} {
  let code = '';
  let param = '';
  let message = '';
  try {
    const root = JSON.parse(input.bodyText ?? '') as Record<string, unknown>;
    const err = isRecord(root.error) ? root.error : null;
    if (err) {
      code = String(err.code ?? '').toLowerCase();
      param = String(err.param ?? '').toLowerCase();
      message = String(err.message ?? '').toLowerCase();
    }
  } catch {
    // ignore non-JSON error body
  }

  const status = input.status;
  if (code === 'insufficient_quota' || code === 'billing_hard_limit_reached') {
    return { kind: 'budget', message: '翻译服务额度不足或请求过于频繁，请检查账户后重试。', retryable: false, retryAfterMs: 0 };
  }
  if (status === 401 || status === 403) {
    return { kind: 'authentication', message: '翻译服务认证失败，请检查密钥、模型权限与账户状态。', retryable: false, retryAfterMs: 0 };
  }
  if (code === 'context_length_exceeded' || code === 'max_tokens_exceeded') {
    return { kind: 'context', message: 'Agent 上下文超过模型限制，请缩小范围或开启新任务。', retryable: false, retryAfterMs: 0 };
  }
  const toolParam = param === 'tools' || param === 'tool_choice' || param === 'functions';
  const explicitUnsupported =
    (['unsupported_parameter', 'unknown_parameter', 'unrecognized_request_argument', 'unsupported_value'].includes(code) && toolParam) ||
    ((toolParam || message.includes('tools') || message.includes('tool_choice')) &&
      (message.includes('does not support') ||
        message.includes('not supported') ||
        message.includes('unsupported parameter') ||
        message.includes('unrecognized parameter')));
  if ((status === 400 || status === 422) && explicitUnsupported) {
    return { kind: 'tools_unsupported', message: '当前模型或接口不支持工具调用，已改用兼容协议。', retryable: false, retryAfterMs: 0 };
  }
  const textError =
    status === 429
      ? '翻译服务额度不足或请求过于频繁，请检查账户后重试。'
      : status === 404
        ? '未找到翻译接口或模型，请检查 API 地址和模型名称。'
        : status >= 300 && status < 400
          ? '翻译接口发生重定向，请在设置中填写最终接口地址。'
          : `翻译服务请求失败（HTTP ${status}），请检查接口配置或稍后重试。`;
  return {
    kind: status === 429 ? 'rate_limit' : status >= 500 ? 'service' : 'request',
    message: textError,
    retryable: status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599),
    retryAfterMs: input.retryAfterMs
  };
}

export function extractPartialReplyVisible(input: { raw: string; protocol: string }): { text: string } {
  const raw = input.raw ?? '';
  if (input.protocol === 'tools') return { text: raw.length > 24000 ? raw.slice(0, 24000) : raw };
  const start = raw.indexOf('{');
  if (start < 0) return { text: '' };
  let depth = 0;
  let quoted = false;
  let escape = false;
  let keyStart = -1;

  for (let i = start; i < raw.length; i++) {
    const c = raw[i];
    if (quoted) {
      if (escape) {
        escape = false;
        continue;
      }
      if (c === '\\') {
        escape = true;
        continue;
      }
      if (c === '"') {
        quoted = false;
        if (depth === 1 && keyStart >= 0) {
          const key = raw.slice(keyStart, i);
          let p = i + 1;
          while (p < raw.length && /\s/.test(raw[p])) p++;
          if (p < raw.length && raw[p] === ':' && key === 'reply') {
            p++;
            while (p < raw.length && /\s/.test(raw[p])) p++;
            if (p < raw.length && raw[p] === '"') return { text: decodePartialJsonString(raw, p + 1) };
          }
          keyStart = -1;
        }
      }
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '"') {
      quoted = true;
      keyStart = depth === 1 ? i + 1 : -1;
    }
  }
  return { text: '' };
}

function decodePartialJsonString(raw: string, start: number): string {
  let text = '';
  for (let i = start; i < raw.length && text.length < 24000; i++) {
    let c = raw[i];
    if (c === '"') break;
    if (c === '\\') {
      if (++i >= raw.length) break;
      c = raw[i];
      if (c === '"' || c === '\\' || c === '/') {
        // keep as-is
      } else if (c === 'n') c = '\n';
      else if (c === 'r') c = '\r';
      else if (c === 't') c = '\t';
      else if (c === 'b') c = '\b';
      else if (c === 'f') c = '\f';
      else if (c === 'u') {
        const hex = raw.slice(i + 1, i + 5);
        if (hex.length < 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) return trimTrailingHighSurrogate(text);
        c = String.fromCharCode(Number.parseInt(hex, 16));
        i += 4;
      } else {
        return trimTrailingHighSurrogate(text);
      }
    }
    const code = c.charCodeAt(0);
    if (code >= 32 || c === '\n' || c === '\r' || c === '\t') text += c;
  }
  return trimTrailingHighSurrogate(text);
}

function trimTrailingHighSurrogate(text: string): string {
  if (text.length > 0) {
    const code = text.charCodeAt(text.length - 1);
    if (code >= 0xd800 && code <= 0xdbff) return text.slice(0, -1);
  }
  return text;
}
