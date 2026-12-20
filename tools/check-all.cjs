'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');

function runNode(args, label = args.join(' ')) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Check failed (${result.status}): node ${label}`);
  }
}

function collectScripts(dir, skipDirs = new Set()) {
  const found = [];
  if (!fs.existsSync(dir)) return found;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      found.push(...collectScripts(path.join(dir, entry.name), skipDirs));
    } else if (/\.(js|mjs|cjs)$/.test(entry.name) && !entry.name.endsWith('.min.js')) {
      found.push(path.relative(root, path.join(dir, entry.name)));
    }
  }
  return found;
}

function verifyIndexScripts() {
  const html = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
  const missing = [];
  let count = 0;
  for (const match of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) {
    const src = match[1].split('?')[0];
    if (/^(?:[a-z]+:|\/)/i.test(src)) continue;
    count++;
    const full = path.join(root, 'ui', src);
    if (!fs.existsSync(full)) missing.push(src);
  }
  if (missing.length) {
    throw new Error('Missing scripts referenced by ui/index.html: ' + missing.join(', '));
  }
  console.log(`Index script tags verified: ${count} files.`);
}

// 1. Build/verify CSS bundles first.
runNode(['tools/build-styles.cjs']);

// 2. Syntax-check every project JS/MJS/CJS source file automatically.
const scriptFiles = [
  ...collectScripts(path.join(root, 'ui'), new Set(['vendor', 'fonts'])),
  ...collectScripts(path.join(root, 'shell'), new Set(['node_modules'])),
  ...collectScripts(path.join(root, 'browser-extension'), new Set(['node_modules'])),
  ...collectScripts(path.join(root, 'tools'), new Set(['node_modules', 'roslyn', 'media-source', 'pdfium-source', 'sqlite', 'research-node'])),
  ...collectScripts(path.join(root, 'tests'), new Set(['node_modules', 'fixtures']))
].sort();

for (const file of scriptFiles) {
  runNode(['--check', file]);
}
console.log(`Syntax checks passed: ${scriptFiles.length} JS/MJS/CJS files.`);

verifyIndexScripts();

// 3. Run architecture, unit, locale, docs, asset, version and baseline checks.
const steps = [
  ['tools/check-architecture.cjs'],
  ['tests/agent-model.cjs'],
  ['tools/check-locales.cjs'],
  ['tools/check-docs.cjs'],
  ['tests/file-types.cjs'],
  ['tests/agent-skills.cjs'],
  ['tests/search-index-unit.cjs'],
  ['tests/agent-quality-unit.cjs'],
  ['tests/asset-sync.cjs'],
  ['tools/check-version.cjs'],
  ['tests/agent-task-samples.cjs'],
  ['tools/reliability-baseline.mjs'],
  ['tools/smoke-eval-check.mjs']
];

for (const args of steps) {
  runNode(args);
}
