import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

// Only create a fresh launcher inside package.ps1's staging directory.
// The installed Electron runtime and the native agent keep their original files.
const output = resolve(process.argv[2]);
const dist = resolve(import.meta.dirname, '../dist');
assert.match(relative(dist, output).replaceAll('\\', '/'), /^release-[a-f0-9]{32}\/kok\/kok\.exe$/);
const shell = new URL('../shell/node_modules/electron/dist/electron.exe', import.meta.url);
const icons = Data.IconFile.from(readFileSync(new URL('../ui/kok.ico', import.meta.url))).icons.map(item => item.data);
const app = NtExecutable.from(readFileSync(shell));
const resources = NtExecutableResource.from(app);
const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
assert.equal(groups.length, 1, 'Unexpected Electron application icon groups');
const [{ id, lang }] = groups;
Resource.IconGroupEntry.replaceIconsForResource(resources.entries, id, lang, icons);
resources.outputResource(app);
const launcher = app.generate();

// Verify every PNG size in the actual generated Windows resource table.
const { entries } = NtExecutableResource.from(NtExecutable.from(launcher));
const [group] = Resource.IconGroupEntry.fromEntries(entries);
const embedded = group.getIconItemsFromEntries(entries);
assert.equal(embedded.length, icons.length);
for (const icon of icons) {
  assert(embedded.some(item => item.isRaw() && Buffer.from(item.bin).equals(Buffer.from(icon.bin))),
    'Missing application icon size ' + icon.width);
}
writeFileSync(output, Buffer.from(launcher), { flag: 'wx' });
console.log('Verified Windows launcher icons at ' + icons.map(icon => icon.width).join(', ') + ' px');
