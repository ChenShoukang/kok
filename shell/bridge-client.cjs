'use strict';
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { EventEmitter } = require('node:events');

class BridgeClient extends EventEmitter {
  constructor({ executable, dataDir, extraArgs = [], env = {} }) {
    super();
    this.executable = executable;
    this.dataDir = dataDir;
    this.extraArgs = extraArgs;
    this.env = env;
    this.child = null;
    this.pending = new Map();
    this.seq = 0;
    this.readyInfo = null;
    this.closed = false;
  }

  start() {
    if (this.child) return Promise.resolve(this.readyInfo);
    const args = ['--bridge', '--data-dir', this.dataDir, ...this.extraArgs];
    this.child = spawn(this.executable, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, ...this.env }
    });
    const rl = readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    return new Promise((resolve, reject) => {
      let settled = false;
      const failStart = err => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      const timer = setTimeout(() => failStart(new Error('C# bridge startup timed out.')), 15000);
      rl.on('line', line => {
        if (!line) return;
        let msg;
        try { msg = JSON.parse(line.replace(/^\uFEFF/, '')); } catch { return; }
        if (msg.eventName === 'bridgeReady') {
          this.readyInfo = msg.data;
          if (!settled) { settled = true; clearTimeout(timer); resolve(msg.data); }
          return;
        }
        if (msg.eventName === 'bridgeError') {
          failStart(new Error(msg.data?.error || 'C# bridge failed to start.'));
          return;
        }
        if (msg.requestId && this.pending.has(msg.requestId)) {
          const entry = this.pending.get(msg.requestId);
          this.pending.delete(msg.requestId);
          if (msg.error) entry.reject(new Error(msg.error));
          else entry.resolve(msg.result);
          return;
        }
        if (msg.eventName) {
          this.emit('event', msg);
        }
      });
      this.child.stderr.on('data', chunk => {
        this.emit('stderr', chunk.toString('utf8'));
      });
      this.child.once('error', err => {
        clearTimeout(timer);
        failStart(err);
        this._rejectAll(err);
      });
      this.child.once('exit', (code, signal) => {
        clearTimeout(timer);
        this.closed = true;
        const err = new Error(`C# bridge exited (code=${code}, signal=${signal}).`);
        failStart(err);
        this._rejectAll(err);
        this.emit('exit', { code, signal });
      });
    });
  }

  _rejectAll(err) {
    for (const entry of this.pending.values()) entry.reject(err);
    this.pending.clear();
  }

  call(action, args = {}, requestId = null) {
    if (!this.child || this.closed) return Promise.reject(new Error('C# bridge is not running.'));
    const id = requestId || `b-${++this.seq}-${Date.now().toString(36)}`;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.child.stdin.write(JSON.stringify({ requestId: id, action, args }) + '\n');
      } catch (err) {
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  async shutdown() {
    if (!this.child || this.closed) return;
    const exitPromise = new Promise(resolve => this.child.once('exit', resolve));
    try { await Promise.race([this.call('bridge.shutdown'), new Promise(r => setTimeout(r, 2000))]); } catch {}
    try { this.child.stdin.end(); } catch {}
    await Promise.race([exitPromise, new Promise(r => setTimeout(r, 2500))]);
    if (!this.closed) {
      try { this.child.kill(); } catch {}
    }
  }
}

module.exports = { BridgeClient };
