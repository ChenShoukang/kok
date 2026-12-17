'use strict';
// Work only on the fresh release tree. The development UI and the standalone worker stay debuggable.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { transformSync } = require('../runtime/research/node_modules/esbuild');
const dist = fs.realpathSync(path.join(__dirname, '..', 'dist'));
const target = fs.realpathSync(process.argv[2]);
if (!/^release-[a-f0-9]{32}\/kok\/resources\/kok$/.test(path.relative(dist, target).split(path.sep).join('/'))) {
  throw Error('Expected a new package staging directory');
}
const source = path.join(dist, 'kok', 'runtime', 'research');
const runtime = path.join(target, 'runtime', 'research');
const manifest = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8'));
const { modules } = manifest;
const host = path.resolve(target, '..', '..', 'kok.exe');
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
delete env.NODE_OPTIONS;
delete env.NODE_PATH;
const probe = spawnSync(host, ['--max-old-space-size=160', '-p', 'JSON.stringify(process.versions)'],
  { env, windowsHide: true, encoding: 'utf8', timeout: 10000 });
if (probe.status !== 0) throw Error('Electron Node mode unavailable: ' + (probe.error || probe.stderr));
const versions = JSON.parse(probe.stdout);
if (Number(versions.node.split('.')[0]) < 24) throw Error('The desktop runtime requires Node 24 or later');
for (const entry of ['business.mjs', 'worker.mjs', 'daemon.mjs']) {
  if (!modules?.[entry]) throw Error('Missing runtime entry ' + entry);
}
// Prior incremental builds can leave chunks with obsolete hashes. Ship only current outputs.
fs.cpSync(source, runtime, { recursive: true, filter(file) {
  const name = path.relative(source, file).split(path.sep).join('/');
  if (name === 'node.exe' || name === 'manifest.json') return false;
  if (name.startsWith('shared/')) return Object.hasOwn(modules, name);
  if (/^node_modules\/sharp\/(src|install)(\/|$)/.test(name)) return false;
  if (/^node_modules\/semver\/bin(\/|$)/.test(name)) return false;
  if (/^node_modules\/.*\/README\.md$/i.test(name)) return false;
  return !/\.d\.[cm]?ts$|\.map$/.test(name);
}});
manifest.node = 'v' + versions.node;
manifest.nodeHost = 'electron';
manifest.nodeSha256 = crypto.createHash('sha256').update(fs.readFileSync(host)).digest('hex');
fs.writeFileSync(path.join(runtime, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('Shared Node runtime:', manifest.node, 'standalone bytes omitted:', fs.statSync(path.join(source, 'node.exe')).size);
let runtimeBytes = 0;
for (const [name, expected] of Object.entries(modules)) {
  if (!/^(?:shared\/)?[\w-]+\.mjs$/.test(name)) throw Error('Unexpected module ' + name);
  const bytes = fs.readFileSync(path.join(runtime, name));
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== expected) throw Error('Changed module ' + name);
  runtimeBytes += bytes.length;
}
let before = 0, after = 0, files = 0;
const ui = path.join(target, 'ui');
// Electron always ships with WebAssembly enabled; omit legacy non-WASM PDF.js decoder fallbacks from the package.
for (const fallback of ['openjpeg_nowasm_fallback.js', 'jbig2_nowasm_fallback.js']) {
  const file = path.join(ui, 'vendor', 'pdfjs', 'wasm', fallback);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}
// Never rewrite vendored assets. Classic scripts share globals, so keep their top-level bindings.
for (const dir of [ui, path.join(ui, 'modules'), path.join(target, '..', 'app')]) {
  for (const name of fs.readdirSync(dir)) {
    if (!/\.(?:[cm]?js|css)$/.test(name)) continue;
    const file = path.join(dir, name);
    const input = fs.readFileSync(file);
    const css = name.endsWith('.css');
    const result = transformSync(input, {
      loader: css ? 'css' : 'js', sourcefile: name, charset: 'utf8', target: 'esnext',
      minifyWhitespace: true, minifyIdentifiers: !css, minifySyntax: css, legalComments: 'eof'
    });
    if (result.warnings.length) console.warn(name, result.warnings.map(w => w.text));
    const output = Buffer.from(result.code);
    if (output.length < input.length) fs.writeFileSync(file, output);
    before += input.length;
    after += Math.min(input.length, output.length);
    files++;
  }
}
console.log('Staged runtime:', { runtimeBytes, files, before, after });
