'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { app, BrowserWindow, dialog, ipcMain, net, protocol, session, utilityProcess } = require('electron');
const { BridgeClient } = require('./bridge-client.cjs');
const { spreadsheetRead } = require('./executors.cjs');
const { createImageProjects, imageActions } = require('./image-projects.cjs');
const { createAgentBrowsers, browserToolContract } = require('./agent-browser.cjs');

const argv = process.argv.slice(1);
const debugMode = argv.includes('--kok-debug');
const silentTest = debugMode && argv.includes('--test-silent');

function readArg(flag) {
  const idx = argv.indexOf(flag);
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : '';
}

if (silentTest) {
  app.commandLine.appendSwitch('mute-audio');
}

const repoRoot = path.resolve(__dirname, '..');
const distDir = app.isPackaged ? path.join(process.resourcesPath, 'kok') : path.join(repoRoot, 'dist', 'kok');
const builtUi = path.join(distDir, 'ui');
const uiRoot = app.isPackaged || fs.existsSync(path.join(builtUi, 'index.html')) ? builtUi : path.join(repoRoot, 'ui');
const bridgeExecutable = path.join(distDir, 'kok-agent.exe');
const daemonEntry = path.join(distDir, 'runtime', 'research', 'daemon.mjs');
const spreadsheetEntry = path.join(distDir, 'runtime', 'research', 'spreadsheet.cjs');
const portableRoot = app.isPackaged ? path.dirname(process.execPath) : distDir;
const dataDir = path.resolve(readArg('--data-dir') || path.join(portableRoot, 'data'));

const MEDIA_CHUNK_LIMIT = 4 * 1024 * 1024;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.map': 'application/json'
};

function parseRange(rangeHeader, size) {
  if (!rangeHeader || size <= 0 || !rangeHeader.startsWith('bytes=') || rangeHeader.includes(',')) return null;
  const parts = rangeHeader.slice(6).split('-');
  if (parts.length !== 2) return null;
  let start = 0;
  let end = size - 1;
  if (parts[0] === '') {
    const suffix = Number.parseInt(parts[1], 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
  } else {
    start = Number.parseInt(parts[0], 10);
    if (!Number.isFinite(start) || start < 0 || start >= size) return null;
    if (parts[1] !== '') {
      const parsedEnd = Number.parseInt(parts[1], 10);
      if (!Number.isFinite(parsedEnd) || parsedEnd < start) return null;
      end = Math.min(size - 1, parsedEnd);
    }
  }
  return { start, end };
}

let mainWindow = null;
let bridge = null;
let imageProjects = null;
let agentBrowsers = null;
let researchDaemon = null;
let researchDaemonPort = 0;
let researchDaemonToken = '';
let quitting = false;

async function startResearchDaemon() {
  if (!fs.existsSync(daemonEntry)) return null;
  researchDaemonToken = crypto.randomBytes(24).toString('hex');
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(daemonEntry, [], {
      serviceName: 'kok-research-kernel',
      env: {
        ...process.env,
        KOK_RESEARCH_DAEMON_TOKEN: researchDaemonToken,
        LANGCHAIN_TRACING_V2: 'false',
        LANGSMITH_TRACING: 'false'
      }
    });
    researchDaemon = child;
    const timer = setTimeout(() => reject(new Error('Research utilityProcess timed out.')), 10000);
    child.once('message', msg => {
      if (msg && msg.type === 'ready' && typeof msg.port === 'number') {
        clearTimeout(timer);
        researchDaemonPort = msg.port;
        resolve(msg);
      }
    });
    child.once('exit', code => {
      clearTimeout(timer);
      if (!researchDaemonPort) reject(new Error(`Research utilityProcess exited early (${code}).`));
      researchDaemon = null;
      researchDaemonPort = 0;
    });
  });
}

function registerProtocols() {
  const resolvedUiRoot = path.resolve(uiRoot) + path.sep;
  session.defaultSession.protocol.handle('https', async request => {
    const url = new URL(request.url);
    if (url.hostname === 'app.kok.local') {
      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      if (!rel) rel = 'index.html';
      const target = path.resolve(uiRoot, rel);
      if (!target.startsWith(resolvedUiRoot) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
        return new Response('Not Found', { status: 404 });
      }
      const ext = path.extname(target).toLowerCase();
      const body = fs.readFileSync(target);
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-cache'
        }
      });
    }

    if (url.hostname === 'media.kok.local') {
      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': 'https://app.kok.local',
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
            'Access-Control-Allow-Headers': 'Range',
            'Access-Control-Max-Age': '600'
          }
        });
      }
      const isHead = request.method === 'HEAD';
      if (request.method !== 'GET' && !isHead) return new Response(null, { status: 405 });
      const parts = url.pathname.replace(/^\/+|\/+$/g, '').split('/');
      if (parts.length !== 2) return new Response(null, { status: 404 });
      const [type, id] = parts;
      const meta = await bridge.call('bridge.resolveMedia', { type, id });
      const baseHeaders = {
        'Access-Control-Allow-Origin': 'https://app.kok.local',
        'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store'
      };
      if (meta.status === 204) return new Response(null, { status: 204, headers: baseHeaders });
      if (meta.status !== 200 || !meta.path || !fs.existsSync(meta.path)) {
        return new Response(null, { status: 404, headers: baseHeaders });
      }

      const size = meta.size ?? fs.statSync(meta.path).size;
      const rangeHeader = request.headers.get('range');
      let start = 0;
      let end = Math.max(0, size - 1);
      let status = 200;
      const headers = {
        ...baseHeaders,
        'Content-Type': meta.mime || 'application/octet-stream',
        'Accept-Ranges': 'bytes'
      };
      if (rangeHeader) {
        const parsed = parseRange(rangeHeader, size);
        if (!parsed) {
          return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
        }
        start = parsed.start;
        end = parsed.end;
        status = 206;
      }
      let count = size === 0 ? 0 : Math.max(0, end - start + 1);
      if (!isHead && (type === 'file' || type === 'video-preview') && (meta.kind === 'video' || meta.kind === 'music') && count > MEDIA_CHUNK_LIMIT) {
        if (!rangeHeader) return new Response(null, { status: 413, headers });
        count = MEDIA_CHUNK_LIMIT;
        end = start + count - 1;
      }
      if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
      headers['Content-Length'] = String(count);
      if (isHead || count === 0) return new Response(null, { status, headers });
      const nodeStream = fs.createReadStream(meta.path, { start, end });
      return new Response(Readable.toWeb(nodeStream), { status, headers });
    }

    return net.fetch(request);
  });
}

function createWindow() {
  const iconPath = path.join(uiRoot, 'kok.ico');
  const win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 760,
    minHeight: 520,
    x: silentTest ? -32000 : undefined,
    y: silentTest ? -32000 : undefined,
    show: true,
    skipTaskbar: silentTest,
    title: 'kok',
    backgroundColor: '#f8f9fb',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });
  win.setMenuBarVisibility(false);
  if (silentTest) win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith('https://app.kok.local/')) event.preventDefault();
  });
  win.on('focus', () => {
    if (!win.isDestroyed()) win.webContents.send('kok:message', { eventName: 'workspaceFocus', data: {} });
  });
  win.on('enter-html-full-screen', () => {
    if (!win.isDestroyed() && !silentTest) win.setFullScreen(true);
  });
  win.on('leave-html-full-screen', () => {
    if (!win.isDestroyed() && !silentTest) win.setFullScreen(false);
  });
  let sessionSaved = false;
  win.on('close', event => {
    if (sessionSaved || silentTest || !bridge || bridge.closed) return;
    event.preventDefault();
    sessionSaved = true;
    (async () => {
      try {
        const snapshot = await Promise.race([
          win.webContents.executeJavaScript(
            '({ agent: typeof window.kokAgentSession === "function" ? window.kokAgentSession() : null, items: typeof window.kokSession === "function" ? window.kokSession() : [] })'
          ),
          new Promise(r => setTimeout(() => r(null), 2500))
        ]);
        if (snapshot) await Promise.race([bridge.call('bridge.saveSession', snapshot), new Promise(r => setTimeout(r, 2500))]);
      } catch {}
      if (!win.isDestroyed()) win.close();
    })();
  });
  win.loadURL(`https://app.kok.local/index.html?v=${app.getVersion()}-electron`);
  return win;
}

ipcMain.on('kok:postMessage', async (event, payload) => {
  const requestId = payload?.requestId || '';
  const action = payload?.action || '';
  const args = payload?.args || {};
  const reply = msg => {
    if (!event.sender.isDestroyed()) event.sender.send('kok:message', msg);
  };
  try {
    const frame = event.senderFrame;
    if (event.sender !== mainWindow?.webContents || !frame || frame !== event.sender.mainFrame ||
        new URL(frame.url).origin !== 'https://app.kok.local' || typeof action !== 'string' ||
        (action.startsWith('bridge.') && action !== 'bridge.ping')) {
      throw new Error('This action is available from the library window.');
    }
    if (action === 'setWindowAppearance') {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (win && typeof args.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(args.color)) {
        win.setBackgroundColor(args.color);
      }
      reply({ requestId, result: true });
      return;
    }
    if (action === 'spreadsheetRead' || imageActions.has(action)) {
      const result = action === 'spreadsheetRead' ? await spreadsheetRead(bridge, spreadsheetEntry, args) : await imageProjects(action, args);
      reply({ requestId, result });
      return;
    }
    let result = await bridge.call(action, args);
    if (action === 'openRestoredKnowledge') {
      const launchArgs = app.isPackaged ? [] : [__dirname];
      const child = spawn(process.execPath, [...launchArgs, '--data-dir', result.dataDir], { detached: true, stdio: 'ignore', windowsHide: true });
      await once(child, 'spawn');
      child.unref();
      result = { opened: true };
    }
    if (action === 'diagnostics' && result && typeof result === 'object') {
      const win = BrowserWindow.fromWebContents(event.sender);
      result = {
        ...result,
        engine: `Electron ${process.versions.electron} (Chromium ${process.versions.chrome})`,
        researchDaemon: researchDaemonPort > 0,
        window: win ? {
          fullScreen: win.isFullScreen(),
          bounds: win.getBounds()
        } : null
      };
    }
    reply({ requestId, result });
  } catch (err) {
    reply({ requestId, error: err?.message || String(err) });
  }
});

async function runAgentTool(command) {
  const { ticket, taskId } = command;
  let reply;
  try { reply = { result: await agentBrowsers.handle(command) }; }
  catch (error) { reply = { error: String(error.message || error).slice(0, 300), result: error.result }; }
  if (ticket) await bridge.call('bridge.agentToolReply', { ticket, taskId, ...reply }).catch(() => {});
}

app.whenReady().then(async () => {
  fs.mkdirSync(dataDir, { recursive: true });
  try { await startResearchDaemon(); } catch (err) {
    console.warn('[kok-shell] Research utilityProcess unavailable, falling back to per-task worker:', err.message);
  }
  const extraEnv = { KOK_SHELL_AGENT_TOOLS: JSON.stringify(browserToolContract) };
  if (researchDaemonPort > 0) {
    extraEnv.KOK_RESEARCH_DAEMON_PORT = String(researchDaemonPort);
    extraEnv.KOK_RESEARCH_DAEMON_TOKEN = researchDaemonToken;
  }
  bridge = new BridgeClient({
    executable: bridgeExecutable,
    dataDir,
    extraArgs: silentTest ? ['--debug', '--test-silent'] : debugMode ? ['--debug'] : [],
    env: extraEnv
  });
  agentBrowsers = createAgentBrowsers({ parent: () => mainWindow, silent: silentTest });
  bridge.on('event', msg => {
    if (msg.eventName === 'bridge.agentTool') { void runAgentTool(msg.data); return; }
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('kok:message', msg);
  });
  bridge.on('exit', () => agentBrowsers.closeAll());
  await bridge.start();
  imageProjects = createImageProjects(bridge, path.join(distDir, 'runtime', 'research', 'image.cjs'), dataDir, async () => {
    if (silentTest) {
      const testFolder = path.join(dataDir, 'image-exports');
      await fs.promises.mkdir(testFolder, { recursive: true });
      return testFolder;
    }
    const selection = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] });
    return selection.canceled ? null : selection.filePaths[0];
  });
  registerProtocols();
  mainWindow = createWindow();
  mainWindow.on('closed', () => agentBrowsers.closeAll());
}).catch(err => {
  console.error('[kok-shell] Fatal startup error:', err);
  app.exit(1);
});

app.on('before-quit', async event => {
  if (quitting) return;
  quitting = true;
  event.preventDefault();
  agentBrowsers?.closeAll();
  try { await bridge?.shutdown(); } catch {}
  try { researchDaemon?.postMessage({ type: 'shutdown' }); } catch {}
  app.exit(0);
});

app.on('window-all-closed', () => {
  app.quit();
});
