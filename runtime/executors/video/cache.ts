import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, constants } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, rename, rm, utimes } from 'node:fs/promises';
import path from 'node:path';

const limit = 512 * 1024 * 1024;
const filename = /^[a-f0-9]{64}-([a-f0-9]{64})\.mp4$/;

export async function hashFile(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => [k, stable(v)]));
  return value;
}
export const cacheKey = (recipe: object) => createHash('sha256').update(JSON.stringify(stable(recipe))).digest('hex');

async function ready(folder: string) {
  await mkdir(folder, { recursive: true });
  const info = await lstat(folder);
  return info.isDirectory() && !info.isSymbolicLink();
}
export async function reuse(folder: string, key: string, segment: string) {
  let copied = false;
  try {
    if (!await ready(folder)) return false;
    for (const name of await readdir(folder)) {
      const match = filename.exec(name);
      if (!name.startsWith(key + '-') || !match) continue;
      const source = path.join(folder, name), info = await lstat(source);
      if (!info.isFile()) continue;
      if (info.size < 44 || info.size > limit) {
        await rm(source, { force: true });
        continue;
      }
      await copyFile(source, segment, constants.COPYFILE_EXCL);
      copied = true;
      if (await hashFile(segment) === match[1]) {
        const now = new Date();
        await utimes(source, now, now).catch(() => {});
        return true;
      }
      await rm(segment, { force: true });
      copied = false;
      await rm(source, { force: true });
    }
  } catch { if (copied) await rm(segment, { force: true }).catch(() => {}); }
  return false;
}
export async function storeClip(folder: string, key: string, segment: string) {
  const temporary = path.join(folder, randomUUID() + '.tmp');
  try {
    if ((await lstat(segment)).size > limit || !await ready(folder)) return;
    const file = path.join(folder, key + '-' + await hashFile(segment) + '.mp4');
    if (!(await lstat(file).catch(() => null))?.isFile()) {
      await copyFile(segment, temporary, constants.COPYFILE_EXCL);
      await rename(temporary, file);
    }
    const rows = [];
    for (const name of await readdir(folder)) {
      const full = path.join(folder, name), info = await lstat(full).catch(() => null);
      if (!info?.isFile()) continue;
      if (filename.test(name)) rows.push({ full, size: info.size, time: info.mtimeMs });
      else if (/^[\da-f-]{36}\.tmp$/i.test(name) && Date.now() - info.mtimeMs > 86400000) await rm(full, { force: true });
    }
    rows.sort((a, b) => b.time - a.time);
    let bytes = 0;
    for (const [index, row] of rows.entries()) {
      bytes += row.size;
      if (index >= 256 || bytes > limit) await rm(row.full, { force: true });
    }
  } catch { /* A disposable cache must not prevent an export. */ }
  finally { await rm(temporary, { force: true }).catch(() => {}); }
}
