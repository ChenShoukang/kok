'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// WebView2-compatible shim so the existing ui/ bundle runs unmodified inside Electron.
const listeners = new Set();

ipcRenderer.on('kok:message', (_event, payload) => {
  const evt = { data: payload };
  for (const fn of [...listeners]) {
    try { fn(evt); } catch (err) { console.error('[kok-shim listener]', err); }
  }
});

const webviewShim = {
  postMessage(message) {
    ipcRenderer.send('kok:postMessage', message);
  },
  postMessageWithAdditionalObjects(message, additionalObjects) {
    const paths = [];
    if (Array.isArray(additionalObjects)) {
      for (const obj of additionalObjects) {
        try {
          const p = webUtils.getPathForFile(obj);
          if (p) paths.push(p);
        } catch {}
      }
    }
    const next = {
      ...message,
      args: { ...(message?.args || {}), paths }
    };
    ipcRenderer.send('kok:postMessage', next);
  },
  addEventListener(type, listener) {
    if (type === 'message' && typeof listener === 'function') listeners.add(listener);
  },
  removeEventListener(type, listener) {
    if (type === 'message') listeners.delete(listener);
  }
};

contextBridge.exposeInMainWorld('kokWebview', webviewShim);
contextBridge.exposeInMainWorld('kokImageProjects', true);
