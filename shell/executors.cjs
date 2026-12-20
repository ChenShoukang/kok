'use strict';
const { Worker } = require('node:worker_threads');
const path = require('node:path');

async function runExecutor(executor, request, { timeout, label }) {
  const worker = new Worker(path.resolve(executor), { resourceLimits: { maxOldGenerationSizeMb: 256 } });
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      worker.once('error', reject);
      worker.once('exit', () => reject(new Error(label + ' stopped before returning data.')));
      worker.once('message', response => {
        if (response?.ok) resolve(response.value);
        else reject(new Error(response?.error || label + ' failed.'));
      });
      timer = setTimeout(() => reject(new Error(label + ' timed out.')), timeout);
      worker.postMessage(request);
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate().catch(() => {});
  }
}

async function spreadsheetRead(bridge, executor, args) {
  const { id, sheet, row, column, query } = args;
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid library item.');
  const meta = await bridge.call('bridge.resolveMedia', { type: 'file', id });
  if (meta?.status !== 200 || !['XLSX', 'CSV'].includes(meta.ext?.toUpperCase()) || !meta.path) {
    throw new Error('Spreadsheet is no longer available in the library.');
  }
  return runExecutor(executor, { operation: 'read', input: { file: meta.path, sheet, row, column, query } },
    { timeout: 20_000, label: 'Spreadsheet preview' });
}

module.exports = { spreadsheetRead, runExecutor };
