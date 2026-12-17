'use strict';
// Compare module initialization in the Node host shipped in each unpacked candidate.
// No user profile, provider, credentials or model calls are needed.
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const roots = process.argv.slice(2).map(p => path.resolve(p));
if (!roots.length) throw Error('Pass one or more unpacked kok directories');
const probe = `
  import fs from 'node:fs';
  const start = performance.now();
  await import(process.argv[1]);
  const loadMs = performance.now() - start;
  await new Promise(resolve => setTimeout(resolve, 250));
  fs.writeSync(2, 'KOK_SAMPLE ' + JSON.stringify({loadMs, rssMiB: process.memoryUsage().rss/1048576}) + '\\n');
  process.exit(0);
`;
function sample(root) {
  const cwd = path.join(root, 'resources/kok/runtime/research');
  const env = {
    SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
    ELECTRON_RUN_AS_NODE: '1', KOK_RESEARCH_DAEMON_TOKEN: randomBytes(24).toString('hex')
  };
  const result = spawnSync(path.join(root, 'kok.exe'), [
    '--input-type=module', '-e', probe, pathToFileURL(path.join(cwd, 'daemon.mjs')).href
  ], { cwd, env, windowsHide:true, timeout:15000, encoding:'utf8' });
  if (result.error) throw result.error;
  const row = result.stderr.split('\n').find(line => line.startsWith('KOK_SAMPLE '));
  if (result.status || !row || !result.stdout.includes('daemon_ready')) throw Error(result.stderr || 'Daemon did not start');
  return JSON.parse(row.slice('KOK_SAMPLE '.length));
}
const results = roots.map(root => ({root, samples:[]}));
for (let round = 0; round < 8; ++round) {
  for (const result of round % 2 ? [...results].reverse() : results) {
    const stats = sample(result.root);
    if (round) result.samples.push(stats);
  }
}
for (const result of results) {
  const median = key => +result.samples.map(row => row[key]).sort((a,b) => a-b)[3].toFixed(2);
  result.median = {loadMs:median('loadMs'), rssMiB:median('rssMiB')};
}
console.log(JSON.stringify(results, null, 2));
