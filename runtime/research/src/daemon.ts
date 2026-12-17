import net from 'node:net';
import { timingSafeEqual } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { ResearchKernel } from './kernel.ts';
import { redactError } from './model-transport.ts';
import { MAX_STEP_LINE, StepSchema, isRecord, type Event, type ModelRequest } from './contracts.ts';

const expectedToken = process.env.KOK_RESEARCH_DAEMON_TOKEN || '';
if (expectedToken.length < 16) {
  process.stderr.write('KOK_RESEARCH_DAEMON_TOKEN must be at least 16 characters.\n');
  process.exit(1);
}
const expectedBuf = Buffer.from(expectedToken, 'utf8');

function validToken(candidate: string): boolean {
  const actual = Buffer.from(candidate, 'utf8');
  return actual.length === expectedBuf.length && timingSafeEqual(actual, expectedBuf);
}

const server = net.createServer(socket => {
  socket.setNoDelay(true);
  let authed = false;
  let kernel: ResearchKernel | null = null;
  let busy = false;
  let key = '';
  const permissions = new Map<string, { resolve: () => void; reject: (reason: string) => void }>();

  const output = (value: Event | { type: 'desktop_rule_result'; value: unknown }) => {
    if (!socket.destroyed) socket.write(JSON.stringify(value) + '\n');
  };

  function permit(request: ModelRequest): Promise<void> {
    if (socket.destroyed) return Promise.reject(new Error('研究内核连接已关闭。'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        permissions.delete(request.requestId);
        reject(new Error('宿主请求预算确认超时。'));
      }, 30_000);
      permissions.set(request.requestId, {
        resolve: () => { clearTimeout(timer); resolve(); },
        reject: reason => { clearTimeout(timer); reject(new Error(reason)); }
      });
      output({ type: 'model_start', ...request });
    });
  }

  const lines = createInterface({ input: socket, crlfDelay: Infinity });
  lines.on('line', async line => {
    let value: unknown;
    try {
      if (line.length > MAX_STEP_LINE) throw new Error();
      value = JSON.parse(line.replace(/^\uFEFF/, ''));
      if (!isRecord(value)) throw new Error();
    } catch {
      output({ type: 'error', message: '研究内核输入格式无效。' });
      return;
    }

    if (!authed) {
      if (value.type === 'auth' && typeof value.token === 'string' && validToken(value.token)) {
        authed = true;
        return;
      }
      output({ type: 'error', message: '研究内核守护进程认证失败。' });
      socket.destroy();
      return;
    }

    if (value.type === 'desktop_rule') {
      try {
        if (value.version !== 1 || line.length > 16_000_000) throw new Error('Invalid desktop protocol');
        if (value.operation === 'token_estimate') {
          const { handleTokenEstimate } = await import('./tokenizer.ts');
          output({ type: 'desktop_rule_result', value: await handleTokenEstimate(value.input) });
        } else {
          const { desktopRule } = await import('./business/desktop-rules.ts');
          output({ type: 'desktop_rule_result', value: desktopRule(value.operation, value.input) });
        }
      } catch {
        output({ type: 'error', message: 'TypeScript 本地业务计算失败。' });
      }
      return;
    }

    if (value.type === 'task_control') {
      try {
        if (value.version !== 1) throw new Error('Unsupported task control version');
        const { taskControl } = await import('./task-control.ts');
        output({ type: 'task_control_result', value: taskControl(value.input) });
      } catch {
        output({ type: 'error', message: 'TypeScript 任务状态或审批数据无效。' });
      }
      return;
    }

    if (value.type === 'model_permit') {
      const id = typeof value.requestId === 'string' ? value.requestId : '';
      const pending = permissions.get(id);
      permissions.delete(id);
      if (pending) {
        if (value.allow === true) pending.resolve();
        else pending.reject(typeof value.reason === 'string' ? value.reason : '已达到请求或费用上限。');
      }
      return;
    }

    if (value.type !== 'step' || busy) {
      output({ type: 'error', message: busy ? '研究内核正在执行。' : '未知研究内核指令。' });
      return;
    }

    busy = true;
    key = typeof value.apiKey === 'string' ? value.apiKey : '';
    try {
      const message = StepSchema.parse(value);
      // The desktop also uses this process for local rules before any model is needed.
      if (!kernel) {
        const { ResearchKernel } = await import('./kernel.ts');
        if (socket.destroyed) return;
        kernel = new ResearchKernel({ snapshot: message.snapshot, emit: output, permit });
      }
      output({ type: 'result', ...(await kernel.step(message)) });
    } catch (error) {
      output({ type: 'error', message: redactError(error, key) });
    } finally {
      busy = false;
      key = '';
    }
  });

  socket.on('close', () => {
    for (const p of permissions.values()) p.reject('研究内核连接已关闭。');
    permissions.clear();
    kernel = null;
  });
  socket.on('error', () => { socket.destroy(); });
});

server.listen(0, '127.0.0.1', () => {
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const parentPort = (process as unknown as { parentPort?: { postMessage: (msg: unknown) => void; on: (ev: string, fn: (e: { data: unknown }) => void) => void } }).parentPort;
  if (parentPort) {
    parentPort.postMessage({ type: 'ready', port, pid: process.pid });
    parentPort.on('message', event => {
      if (isRecord(event?.data) && event.data.type === 'shutdown') {
        server.close(() => process.exit(0));
      }
    });
  } else {
    process.stdout.write(JSON.stringify({ type: 'daemon_ready', port, pid: process.pid }) + '\n');
  }
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
