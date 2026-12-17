// Run with Node 24. Include new source files before staging, while honoring repository ignore rules.
const { execFileSync }: typeof import('node:child_process') = require('node:child_process');
const { existsSync, readFileSync }: typeof import('node:fs') = require('node:fs');
const { resolve }: typeof import('node:path') = require('node:path');

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], {encoding:'utf8'}).trim();
const files = execFileSync('git', ['ls-files','-z','--cached','--others','--exclude-standard','--','*.cs','*.ts'], {cwd:root,encoding:'utf8'})
  .split('\0').filter(Boolean).filter(name => existsSync(resolve(root,name)));

function measure(pattern: RegExp) {
  const names = files.filter(file => pattern.test(file));
  let lines = 0, bytes = 0;
  for (const name of names) {
    const code = readFileSync(resolve(root,name),'utf8').replace(/\r\n?/g,'\n');
    lines += code.split('\n').length - Number(code.endsWith('\n'));
    bytes += Buffer.byteLength(code);
  }
  return { files:names.length,lines,bytes };
}

const native = measure(/^src\/.+\.cs$/);
const runtime = measure(/^runtime\/(?:research\/src|executors)\/.+\.ts$/);
const allCS = measure(/\.cs$/);
const baseline = { revision:'a104131', lines:17665, bytes:1714246 };
const percent = (value:number, total:number) => total ? Number((100*value/total).toFixed(2)) : null;
const maxLines = Math.floor(baseline.lines * .8);
const maxBytes = Math.floor(baseline.bytes * .8);
const result = {
  baseline, native, runtime, allCS,
  removedLines:baseline.lines-native.lines, removedBytes:baseline.bytes-native.bytes,
  nativeReductionPct:percent(baseline.lines-native.lines,baseline.lines),
  nativeByteReductionPct:percent(baseline.bytes-native.bytes,baseline.bytes),
  nativeShareOfNativeAndRuntimeLinesPct:percent(native.lines,native.lines+runtime.lines),
  target:{maxLines,maxBytes,met:native.lines<=maxLines && native.bytes<=maxBytes},
};
console.log(JSON.stringify(result,null,2));

