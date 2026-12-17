const VALID_ID = /^[a-f0-9]{32}$/;
const ALLOWED_SCOPES = new Set(['all', 'selected', 'collection']);
const ALLOWED_BUDGETS = new Set([6000, 14000, 24000, 48000, 64000]);
const ALLOWED_PROTOCOLS = new Set(['auto', 'tools', 'json']);

export const HEADLESS_HELP_TEXT =
  'kok agent - 无界面只读 Agent\n' +
  '用法: kok agent --goal "<目标>" (--print | --json) [选项]\n' +
  '      kok agent --rpc [选项]      (常驻 JSONL RPC 模式)\n' +
  '必填:\n' +
  '  --goal <文本>             任务目标（1-2000 字符）\n' +
  '  --print | --json          输出模式：--print 只输出最终回答；--json 输出 JSONL 事件流\n' +
  '  --rpc                     常驻 RPC 模式：stdin 每行一个 JSON 命令，stdout 返回 JSONL 响应/事件/结果\n' +
  '选项:\n' +
  '  --data-dir <目录>         资料库目录（默认程序目录下的 data）\n' +
  '  --scope all|selected|collection   RPC prompt 的默认资料范围（默认 all）\n' +
  '  --ids <id,id,...>         --scope selected 时的资料 ID（1-24 个）\n' +
  '  --collection <名称>       --scope collection 时的分类名\n' +
  '  --budget 6000|14000|24000|48000|64000   上下文预算（默认 14000）\n' +
  '  --request-limit 1..24     模型请求上限（默认 6）\n' +
  '  --context-tokens 8000..128000   上下文窗口（默认 32000）\n' +
  '  --protocol auto|tools           模型工具调用协议（默认 auto）\n' +
  '  --session <32hex>         指定会话 ID（默认随机；RPC 模式下所有 prompt 复用该会话）\n' +
  '  --title <文本>            会话标题（最多 64 字符）\n' +
  '  --timeout-seconds 1..3600 任务超时后停止并退出 1（默认 300）\n' +
  '  --no-memory               不启用长期记忆（无界面模式始终关闭记忆）\n' +
  '  --help                    显示本帮助\n' +
  'RPC 命令: ping / prompt / steer / follow_up / abort / state / compact / shutdown\n' +
  '  ping -> {"type":"response","id":..,"ok":true,"result":{"version":1,"pid":..,"taskId":null}}\n' +
  '  prompt {goal,scope?,ids?,collection?,budget?,requestLimit?,contextTokens?,protocol?,title?}\n' +
  '  steer/follow_up {taskId,text}；abort {taskId,cancel}；state {taskId}；compact {taskId,instructions?}\n' +
  '  事件与结果是 {"type":"event"|"result",...} 行；未知命令返回 ok:false；坏 JSON 返回一行 error 后继续。\n' +
  '退出码: 0 已完成/正常关闭；2 需要补充信息/部分完成/参数错误或未启用智能模式；1 失败/超限/停止/超时；130 手动中断或任务运行中 EOF\n' +
  '只读边界: 无界面模式固定使用 read_only 分析策略，不支持 --approval / --allow-writes。\n';

export interface HeadlessOptions {
  goal: string;
  dataDir: string;
  scope: string;
  collection: string;
  protocol: string;
  sessionId: string;
  title: string;
  ids: string[];
  budget: number;
  requestLimit: number;
  contextTokens: number;
  timeoutSeconds: number;
  json: boolean;
  rpc: boolean;
}

function tryInt(value: string): number | null {
  if (!/^[+-]?\d+$/.test(value.trim())) return null;
  const n = Number.parseInt(value.trim(), 10);
  return Number.isSafeInteger(n) && n >= -2147483648 && n <= 2147483647 ? n : null;
}

export function parseHeadlessArgs(input: {
  args: string[];
  maxRounds?: number;
  maxTitle?: number;
}): { ok: boolean; options: HeadlessOptions; error: string } {
  const args = Array.isArray(input.args) ? input.args : [];
  const maxRounds = typeof input.maxRounds === 'number' && input.maxRounds > 0 ? input.maxRounds : 24;
  const maxTitle = typeof input.maxTitle === 'number' && input.maxTitle > 0 ? input.maxTitle : 64;
  const options: HeadlessOptions = {
    goal: '',
    dataDir: '',
    scope: 'all',
    collection: '',
    protocol: 'auto',
    sessionId: '',
    title: '',
    ids: [],
    budget: 14000,
    requestLimit: 6,
    contextTokens: 32000,
    timeoutSeconds: 300,
    json: false,
    rpc: false
  };
  let print = 0;
  let json = 0;
  let rpc = 0;
  const fail = (error: string) => ({ ok: false, options, error });

  for (let i = 1; i < args.length; i++) {
    const name = args[i];
    const take = (): string | null => (i + 1 < args.length ? args[++i] : null);
    switch (name) {
      case '--print': print++; break;
      case '--json': json++; break;
      case '--rpc': rpc++; break;
      case '--no-memory': break;
      case '--help': case '-h': return fail('请使用 kok agent --help 查看用法。');
      case '--goal': {
        const v = take();
        if (v === null) return fail('--goal 需要参数值。');
        options.goal = v.trim();
        break;
      }
      case '--data-dir': {
        const v = take();
        if (v === null) return fail('--data-dir 需要参数值。');
        options.dataDir = v;
        break;
      }
      case '--scope': {
        const v = take();
        if (v === null) return fail('--scope 需要参数值。');
        options.scope = v.trim();
        break;
      }
      case '--ids': {
        const v = take();
        if (v === null) return fail('--ids 需要参数值。');
        options.ids = v.split(',').map(id => id.trim()).filter(Boolean);
        break;
      }
      case '--collection': {
        const v = take();
        if (v === null) return fail('--collection 需要参数值。');
        options.collection = v.trim();
        break;
      }
      case '--budget': {
        const v = take();
        const n = v === null ? null : tryInt(v);
        if (n === null) return fail('--budget 需要 6000/14000/24000/48000/64000。');
        options.budget = n;
        break;
      }
      case '--request-limit': {
        const v = take();
        const n = v === null ? null : tryInt(v);
        if (n === null) return fail('--request-limit 需要 1-24 的整数。');
        options.requestLimit = n;
        break;
      }
      case '--context-tokens': {
        const v = take();
        const n = v === null ? null : tryInt(v);
        if (n === null) return fail('--context-tokens 需要 8000-128000 的整数。');
        options.contextTokens = n;
        break;
      }
      case '--protocol': {
        const v = take();
        if (v === null) return fail('--protocol 需要 auto 或 tools。');
        options.protocol = v.trim();
        break;
      }
      case '--session': {
        const v = take();
        if (v === null) return fail('--session 需要 32 位十六进制会话 ID。');
        options.sessionId = v.trim();
        break;
      }
      case '--title': {
        const v = take();
        if (v === null) return fail('--title 需要参数值。');
        options.title = v.trim();
        break;
      }
      case '--timeout-seconds': {
        const v = take();
        const n = v === null ? null : tryInt(v);
        if (n === null) return fail('--timeout-seconds 需要 1-3600 的整数。');
        options.timeoutSeconds = n;
        break;
      }
      case '--approval': return fail('无界面模式固定为只读策略，不支持 --approval。');
      case '--allow-writes': return fail('无界面模式只读，不支持 --allow-writes。');
      default: return fail(`未知参数：${name}`);
    }
  }

  const validateCommon = (): string => {
    if (!ALLOWED_SCOPES.has(options.scope)) return '--scope 需要 all、selected 或 collection。';
    if (options.scope === 'selected') {
      if (options.ids.length < 1 || options.ids.length > 24) return '--scope selected 需要 1-24 个 --ids。';
      if (new Set(options.ids).size !== options.ids.length || options.ids.some(id => !VALID_ID.test(id))) {
        return '--ids 需要 32 位十六进制资料 ID。';
      }
    } else if (options.ids.length > 0) {
      return '--ids 只能与 --scope selected 一起使用。';
    }
    if (options.scope === 'collection') {
      if (options.collection.length === 0 || options.collection.length > 100) {
        return '--scope collection 需要 1-100 字符的 --collection。';
      }
    } else if (options.collection !== '') {
      return '--collection 只能与 --scope collection 一起使用。';
    }
    if (!ALLOWED_BUDGETS.has(options.budget)) return '--budget 需要 6000/14000/24000/48000/64000。';
    if (options.requestLimit < 1 || options.requestLimit > maxRounds) return '--request-limit 需要 1-24。';
    if (options.contextTokens < 8000 || options.contextTokens > 128000) return '--context-tokens 需要 8000-128000。';
    if (!ALLOWED_PROTOCOLS.has(options.protocol)) return '--protocol 需要 auto 或 tools。';
    if (options.sessionId !== '' && !VALID_ID.test(options.sessionId)) return '--session 需要 32 位十六进制会话 ID。';
    if (options.title.length > maxTitle) return '--title 最多 64 字符。';
    if (options.timeoutSeconds < 1 || options.timeoutSeconds > 3600) return '--timeout-seconds 需要 1-3600。';
    return '';
  };

  if (rpc > 0) {
    if (rpc !== 1) return fail('--rpc 只能指定一次。');
    if (print + json > 0) return fail('--rpc 不能与 --print 或 --json 一起使用。');
    if (options.goal.length > 0) return fail('--rpc 不能与 --goal 一起使用。');
    options.rpc = true;
    const err = validateCommon();
    return err ? fail(err) : { ok: true, options, error: '' };
  }

  if (print + json !== 1) {
    return fail(print === 0 && json === 0 ? '请指定输出模式 --print 或 --json。' : '--print 与 --json 只能选择一个。');
  }
  if (options.goal.length === 0 || options.goal.length > 2000) {
    return fail('--goal 需要 1-2000 字符。');
  }
  const err = validateCommon();
  if (err) return fail(err);
  options.json = json === 1;
  return { ok: true, options, error: '' };
}

export function headlessScope(input: {
  row: Record<string, unknown>;
  defaults: { scope: string; ids: string[]; collection: string };
}): Record<string, unknown> {
  const row = input.row || {};
  const defaults = input.defaults || { scope: 'all', ids: [], collection: '' };
  let scope: Record<string, unknown> = { mode: defaults.scope || 'all' };
  const raw = row.scope;
  if (raw !== undefined && raw !== null) {
    if (typeof raw === 'string') scope.mode = raw;
    else if (typeof raw === 'object' && !Array.isArray(raw)) {
      scope = { ...(raw as Record<string, unknown>) };
      if (!('mode' in scope)) scope.mode = 'all';
    }
  }
  if (!('ids' in scope)) {
    if (row.ids !== undefined && row.ids !== null) scope.ids = row.ids;
    else if (Array.isArray(defaults.ids) && defaults.ids.length > 0) scope.ids = defaults.ids;
  }
  if (!('collection' in scope)) {
    const col = typeof row.collection === 'string' ? row.collection : '';
    if (col) scope.collection = col;
    else if (defaults.collection) scope.collection = defaults.collection;
  }
  return scope;
}

export function headlessResult(input: {
  taskId: string;
  status: string;
  snapshot?: Record<string, unknown> | null;
}): { exitCode: number; reply: string; payload: Record<string, unknown> } {
  const status = input.status || '';
  let exitCode = 1;
  if (status === 'completed') exitCode = 0;
  else if (status === 'needs_input' || status === 'review_required' || status === 'partial') exitCode = 2;

  let reply = '';
  const snapshot = input.snapshot || {};
  const messages = Array.isArray(snapshot.messages) ? snapshot.messages : [];
  for (const raw of messages) {
    if (!raw || typeof raw !== 'object') continue;
    const msg = raw as Record<string, unknown>;
    if (msg.role !== 'agent' || msg.meta === true || msg.interrupted === true) continue;
    reply = typeof msg.text === 'string' ? msg.text : String(msg.text ?? '');
  }

  const usage = snapshot.usage && typeof snapshot.usage === 'object' ? (snapshot.usage as Record<string, unknown>) : {};
  const ver =
    snapshot.verification && typeof snapshot.verification === 'object'
      ? (snapshot.verification as Record<string, unknown>)
      : null;

  const num = (obj: Record<string, unknown>, key: string) => {
    const n = Number(obj[key]);
    return Number.isFinite(n) ? n : 0;
  };
  const int = (obj: Record<string, unknown>, key: string) => Math.trunc(num(obj, key));

  const payload: Record<string, unknown> = {
    type: 'result',
    taskId: input.taskId,
    status,
    reply,
    usage: {
      inputTokens: int(usage, 'inputTokens'),
      outputTokens: int(usage, 'outputTokens'),
      cachedTokens: int(usage, 'cachedTokens'),
      cost: num(usage, 'cost'),
      requests: int(usage, 'requests')
    },
    verification: ver
      ? {
          status: ver.status == null ? null : String(ver.status),
          summary: ver.summary == null ? null : String(ver.summary)
        }
      : null
  };
  return { exitCode, reply, payload };
}
