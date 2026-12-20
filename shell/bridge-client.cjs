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
    this.stopping = false;
    this.starting = null;
  }

  start() {
    if (this.stopping) return Promise.reject(new Error('The library is closing.'));
    if (this.starting) return this.starting;
    if (this.child && !this.closed) return Promise.resolve(this.readyInfo);
    this.starting = this._launch().finally(() => { this.starting = null; });
    return this.starting;
  }

  async _launch() {
    this.readyInfo = null;
    const args = ['--bridge', '--data-dir', this.dataDir, ...this.extraArgs];
    const child = this.child = spawn(this.executable, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, ...this.env }
    });
    this.closed = false;
    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    return new Promise((resolve, reject) => {
      let settled = false;
      const failStart = err => {
        if (settled) return;
        settled = true;
        reject(err);
        if (child.exitCode === null && !child.killed) child.kill();
      };
      const timer = setTimeout(() => disconnected(new Error('C# bridge startup timed out.')), 30000);
      rl.on('line', line => {
        if (this.child !== child || this.closed) return;
        if (!line) return;
        let msg;
        try { msg = JSON.parse(line.replace(/^\uFEFF/, '')); } catch { return; }
        if (msg.eventName === 'bridgeReady') {
          this.readyInfo = msg.data;
          if (!settled) { settled = true; clearTimeout(timer); resolve(msg.data); }
          return;
        }
        if (msg.eventName === 'bridgeError') {
          disconnected(new Error(msg.data?.error || 'C# bridge failed to start.'));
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
      child.stderr.on('data', chunk => this.emit('stderr', chunk.toString('utf8')));
      const disconnected = err => {
        if (this.child !== child || this.closed) return;
        this.closed = true;
        clearTimeout(timer);
        failStart(err);
        // A write may have committed just before the disconnect. Never replay it.
        this._rejectAll(err);
      };
      child.once('error', disconnected);
      const pipeError = () => {
        disconnected(new Error('Library connection lost. Check the last change before retrying.'));
        if (!child.killed && child.exitCode === null) child.kill();
      };
      child.stdin.on('error', pipeError);
      child.stdout.on('error', pipeError);
      child.stderr.on('error', () => {});
      child.once('exit', (code, signal) => {
        disconnected(new Error('Library process stopped. Check the last change before retrying.'));
        if (this.child === child) this.emit('exit', { code, signal });
      });
    });
  }

  _rejectAll(err) {
    for (const entry of this.pending.values()) entry.reject(err);
    this.pending.clear();
  }

  async call(action, args = {}, requestId = null) {
    if (!this.child || this.closed || this.starting) await this.start();
    if (this.closed || (this.stopping && action !== 'bridge.shutdown')) throw new Error('The library is closing.');
    const id = requestId || `b-${++this.seq}-${Date.now().toString(36)}`;
    return new Promise((resolve, reject) => {
      if (this.pending.has(id)) throw new Error('Duplicate bridge request ID.');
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
    this.stopping = true;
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
