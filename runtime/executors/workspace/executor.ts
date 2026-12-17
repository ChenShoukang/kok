// Node.js workspace file & git executor (workspace.cjs) migrated from
// src/AgentExecution.cs and src/AgentWorkspaceTools.cs.
// Win32 AppContainer / JobObject command sandboxing stays in C# (OsSandbox.cs / AgentExecution.cs).
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { parsePluginManifests, parsePluginPrompts, parseSkillBatch } from '../../research/src/business/extensions.ts';

const MAX_READ_BYTES = 262144;
const MAX_WORKSPACE_BYTES = 4 * 1024 * 1024;
const MAX_WRITE_CHARS = 200000;
const MAX_OUTPUT_CHARS = 32000;
const MAX_LIST_ENTRIES = 200;

const EXCLUDED_DIRS = new Set([
  '.git', '.svn', '.hg', 'node_modules', 'dist', 'build', 'bin', 'obj',
  '.venv', 'venv', '__pycache__', '.next', '.cache'
]);
const SENSITIVE_PART = /^(?:\.env(?:\..*)?|\.git|\.aws|\.ssh|\.azure|\.codex|\.npmrc|\.pypirc|credentials(?:\..*)?|secrets?(?:\..*)?|id_rsa|id_ed25519)$|\.(?:pem|pfx|p12|key|kokvault|sealed)$/i;
const WINDOWS_DEVICE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;
const SECRET_PATTERN = /(?<![A-Za-z0-9])(?:sk-(?:proj-|or-v1-)?[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g;

class TypedError extends Error {
  readonly kind: string;
  constructor(kind: string, message: string) {
    super(message);
    this.kind = kind;
  }
}

function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c >= 0 && c <= 0x1f) || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}

function redact(text: string): string {
  return (text ?? '').replace(SECRET_PATTERN, '[redacted]');
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function studyHash(obj: unknown): string {
  // Matches C# Library.StudyHash SHA-256 hex for workspace asset ids/versions when needed,
  // or uses deterministic JSON SHA-256.
  return sha256Hex(Buffer.from(JSON.stringify(obj), 'utf8'));
}

function rootId(rootDir: string): string {
  const norm = path.resolve(rootDir).replace(/[\\/]+$/, '').toUpperCase();
  return sha256Hex(Buffer.from(norm, 'utf8'));
}

function isSensitive(relPath: string): boolean {
  return (relPath ?? '').replace(/\\/g, '/').split('/').some(part => SENSITIVE_PART.test(part));
}

function validateRelative(rel: string, allowEmpty: boolean) {
  const trimmed = (rel ?? '').trim();
  if (allowEmpty && trimmed === '.') return;
  if (trimmed.length === 0) {
    if (allowEmpty) return;
    throw new TypedError('format', 'path is required');
  }
  if (trimmed.length > 500 || hasControl(trimmed) || path.win32.isAbsolute(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    throw new TypedError('format', 'path must be relative to the workspace root');
  }
  const parts = trimmed.replace(/\\/g, '/').split('/');
  for (const part of parts) {
    if (
      part === '..' ||
      part === '.' ||
      part.length === 0 ||
      part.includes(':') ||
      part.replace(/[ .]+$/, '') !== part ||
      WINDOWS_DEVICE.test(part)
    ) {
      throw new TypedError('format', 'path must not contain traversal, drive letters or Windows device aliases');
    }
  }
}

function safePath(rel: string, allowEmpty = false) {
  validateRelative(rel, allowEmpty);
  if (isSensitive(rel)) throw new Error('工作区凭据和私密配置不提供给 Agent。');
}

function checkNoReparsePoints(fullPath: string, rootDir: string) {
  const boundary = path.resolve(rootDir).replace(/[\\/]+$/, '');
  const boundaryLower = boundary.toLowerCase();
  let cursor = path.resolve(fullPath);
  while (cursor.length > boundary.length && cursor.replace(/[\\/]+$/, '').toLowerCase() !== boundaryLower) {
    try {
      const st = fs.lstatSync(cursor);
      if (st.isSymbolicLink()) throw new Error('工作区路径不允许符号链接或目录联接。');
    } catch (err) {
      if (err instanceof Error && err.message.includes('符号链接')) throw err;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
}

function resolveWorkspacePath(rootDir: string, rel: string, allowEmpty: boolean): string {
  if (!rootDir || !fs.existsSync(rootDir)) {
    throw new Error('执行环境未启用：请先在 Agent 的“能力与权限”中选择工作目录并开启执行。');
  }
  validateRelative(rel, allowEmpty);
  const root = path.resolve(rootDir);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  const full = path.resolve(rootWithSep, (rel ?? '').replace(/\//g, path.sep));
  const fullLower = full.toLowerCase();
  if (fullLower !== root.toLowerCase() && !fullLower.startsWith(rootWithSep.toLowerCase())) {
    throw new Error('路径超出工作目录。');
  }
  checkNoReparsePoints(full, root);
  return full;
}

function decodeStrictUtf8(bytes: Buffer, binaryMessage: string): string {
  const checkLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < checkLen; i++) {
    if (bytes[i] === 0) throw new Error(binaryMessage);
  }
  const slice = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
    ? bytes.subarray(3)
    : bytes;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(slice);
  } catch {
    throw new Error(binaryMessage);
  }
}

function workspaceAsset(rootDir: string, rel: string, role: string) {
  const full = resolveWorkspacePath(rootDir, rel, false);
  const root = path.resolve(rootDir).replace(/[\\/]+$/, '');
  const exists = fs.existsSync(full);
  let version = '';
  if (exists) {
    const st = fs.statSync(full);
    version = studyHash({ bytes: st.size, modified: Math.round(st.mtimeMs * 10000) });
  }
  const ext = path.extname(full).replace(/^\./, '').toUpperCase();
  return {
    id: 'workspace:' + studyHash({ root, path: full }),
    role,
    kind: 'file',
    format: ext,
    version,
    available: exists,
    path: rel.replace(/\\/g, '/')
  };
}

function readWorkspaceBytes(rootDir: string, rel: string): Buffer {
  safePath(rel);
  const full = resolveWorkspacePath(rootDir, rel, false);
  if (!fs.existsSync(full)) throw new TypedError('not_found', '工作区文件不存在。');
  const st = fs.statSync(full);
  if (st.size > MAX_WORKSPACE_BYTES) throw new Error('工作区文本读取最多支持 4 MB 文件。');
  return fs.readFileSync(full);
}

function planPatch(
  rootDir: string,
  args: Record<string, unknown>
): {
  path: string;
  full: string;
  before: string;
  after: string;
  beforeHash: string;
  afterHash: string;
  bytes: Buffer;
} {
  const rel = String(args.path ?? '');
  const expected = String(args.expectedHash ?? '');
  safePath(rel);
  const full = resolveWorkspacePath(rootDir, rel, false);
  const exists = fs.existsSync(full);
  const before = exists ? readWorkspaceBytes(rootDir, rel) : Buffer.alloc(0);
  const hash = exists ? sha256Hex(before) : 'missing';
  if (hash !== expected) throw new Error('工作区文件已变化，请重新读取后再生成补丁。');

  const edits = Array.isArray(args.edits) ? (args.edits as Array<{ oldText?: unknown; newText?: unknown }>) : [];
  if (edits.length < 1 || edits.length > 16) throw new Error('edits must contain 1-16 replacements');
  const original = decodeStrictUtf8(before, '工作区工具只处理 UTF-8 文本。');
  let after = original;
  const newline = original.includes('\r\n') ? '\r\n' : '\n';

  for (const edit of edits) {
    if (typeof edit?.oldText !== 'string' || typeof edit?.newText !== 'string') {
      throw new Error('Patch text is required');
    }
    if (!exists) {
      if (edits.length !== 1 || edit.oldText.length !== 0) throw new Error('New files require one empty oldText');
      after = edit.newText;
      break;
    }
    const oldText = edit.oldText.replace(/\r\n/g, '\n').replace(/\n/g, newline);
    const newText = edit.newText.replace(/\r\n/g, '\n').replace(/\n/g, newline);
    const at = after.indexOf(oldText);
    if (oldText.length === 0 || at < 0 || after.lastIndexOf(oldText) !== at) {
      throw new Error('补丁原文必须在当前文件中唯一匹配。');
    }
    after = after.slice(0, at) + newText + after.slice(at + oldText.length);
  }

  if (after.length > MAX_WRITE_CHARS || after === original) {
    throw new Error('补丁不能为空，且结果不能超过 200000 字符。');
  }
  let output = Buffer.from(after, 'utf8');
  if (before.length >= 3 && before[0] === 0xef && before[1] === 0xbb && before[2] === 0xbf) {
    output = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), output]);
  }
  return { path: rel, full, before: original, after, beforeHash: hash, afterHash: sha256Hex(output), bytes: output };
}

function executableFile(filePath: string): boolean {
  if (!filePath.toLowerCase().endsWith('.exe') || !fs.existsSync(filePath)) return false;
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(2);
      const n = fs.readSync(fd, buf, 0, 2, 0);
      return n === 2 && buf[0] === 77 && buf[1] === 90;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function resolveExecutable(command: string): string | null {
  if (!command || !command.trim()) return null;
  if (path.win32.isAbsolute(command)) return executableFile(command) ? path.resolve(command) : null;
  const names = path.extname(command).length === 0 ? [`${command}.exe`, command] : [command];
  for (const dir of (process.env.PATH ?? '').split(';')) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    for (const name of names) {
      const candidate = path.join(trimmed, name);
      if (executableFile(candidate)) return path.resolve(candidate);
    }
  }
  return null;
}

function handle(op: string, input: Record<string, unknown>): unknown {
  const rootDir = String(input.root ?? '');
  const args = (input.args as Record<string, unknown>) ?? {};

  switch (op) {
    case 'list_folder': {
      const rel = String(args.path ?? '');
      const full = resolveWorkspacePath(rootDir, rel, true);
      if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new Error('文件夹不存在。');
      const entries = fs.readdirSync(full, { withFileTypes: true });
      const dirs = entries
        .filter(e => e.isDirectory())
        .map(e => e.name)
        .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
        .slice(0, MAX_LIST_ENTRIES);
      const files = entries
        .filter(e => e.isFile())
        .map(e => e.name)
        .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
        .slice(0, Math.max(0, MAX_LIST_ENTRIES - dirs.length));
      const rows: string[] = [];
      for (const d of dirs) rows.push(`[dir] ${d}`);
      for (const f of files) {
        const size = fs.statSync(path.join(full, f)).size;
        rows.push(`[file] ${f}  ${size} bytes`);
      }
      const shown = rel.trim() || '.';
      return { text: `Workspace folder ${shown} (${rows.length} entries):\n${rows.join('\n')}`, count: rows.length };
    }
    case 'read_text_file': {
      const rel = String(args.path ?? '');
      safePath(rel);
      const full = resolveWorkspacePath(rootDir, rel, false);
      if (!fs.existsSync(full)) throw new Error('文件不存在。');
      const st = fs.statSync(full);
      if (st.size > MAX_READ_BYTES) throw new Error('文件超过 256 KB，请改用 list_folder 或直接询问更小的文件。');
      const bytes = fs.readFileSync(full);
      const checkLen = Math.min(bytes.length, 4096);
      for (let i = 0; i < checkLen; i++) {
        if (bytes[i] === 0) throw new Error('这看起来是二进制文件，read_text_file 只读取 UTF-8 文本。');
      }
      const slice = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
      let text = slice.toString('utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      if (text.length > MAX_READ_BYTES) text = `${text.slice(0, MAX_READ_BYTES)}\n[Truncated]`;
      return {
        text: `File ${rel} (${bytes.length} bytes):\n${text}`,
        path: rel,
        bytes: bytes.length,
        assets: [workspaceAsset(rootDir, rel, 'source')]
      };
    }
    case 'write_text_file': {
      const rel = String(args.path ?? '').trim();
      safePath(rel);
      const text = String(args.text ?? '');
      if (text.length > MAX_WRITE_CHARS) throw new Error('text exceeds the write limit.');
      const overwrite = Boolean(args.overwrite);
      const full = resolveWorkspacePath(rootDir, rel, false);
      const existed = fs.existsSync(full);
      if (existed && !overwrite) throw new Error('文件已存在；如需覆盖请显式设置 overwrite=true。');
      fs.mkdirSync(path.dirname(full), { recursive: true });
      const bytes = Buffer.from(text, 'utf8');
      fs.writeFileSync(full, bytes);
      return {
        text: `${existed ? 'Overwrote ' : 'Created '}${rel} (${bytes.length} bytes) inside the workspace.`,
        path: rel,
        bytes: bytes.length,
        sha256: sha256Hex(fs.readFileSync(full)),
        workspaceId: rootId(rootDir),
        readBackVerified: true,
        assets: [workspaceAsset(rootDir, rel, 'artifact')]
      };
    }
    case 'workspace_info': {
      const root = resolveWorkspacePath(rootDir, '', true);
      const markerNames = ['AGENTS.md', 'package.json', 'tsconfig.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod'];
      const entries = fs.readdirSync(root);
      const markers = [
        ...markerNames.filter(p => fs.existsSync(path.join(root, p))),
        ...entries.filter(n => n.toLowerCase().endsWith('.csproj')),
        ...entries.filter(n => n.toLowerCase().endsWith('.sln'))
      ].slice(0, 30);
      const bundledNode = String(input.bundledNode ?? '');
      const tools = ['git.exe', 'node.exe', 'python.exe', 'dotnet.exe'].map(name => {
        const cmd = resolveExecutable(name);
        return { name, found: cmd !== null, command: cmd ?? '' };
      });
      const wsId = rootId(rootDir);
      const payload = {
        workspaceId: wsId,
        workspace: path.basename(root.replace(/[\\]+$/, '')),
        markers,
        tools,
        git: fs.existsSync(path.join(root, '.git')),
        bundledNode: bundledNode && fs.existsSync(bundledNode)
          ? path.basename(bundledNode).toLowerCase() === 'kok.exe' ? 'kok-node' : bundledNode
          : '',
        note: 'Executable discovery only; versions and tests have not been executed.'
      };
      return { text: JSON.stringify(payload), workspaceId: wsId, markers, tools };
    }
    case 'read_workspace_file': {
      const rel = String(args.path ?? '');
      const bytes = readWorkspaceBytes(rootDir, rel);
      const text = decodeStrictUtf8(bytes, '工作区工具只处理 UTF-8 文本。');
      const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
      const start = args.startLine !== undefined ? Number(args.startLine) : 1;
      const count = args.lineCount !== undefined ? Number(args.lineCount) : 160;
      if (!Number.isInteger(start) || !Number.isInteger(count) || start < 1 || count < 1 || count > 400) {
        throw new Error('startLine must be positive; lineCount must be 1-400');
      }
      const shown: string[] = [];
      let used = 0;
      let index = start - 1;
      for (; index < lines.length && shown.length < count; index++) {
        const line = lines[index];
        if (line.length > 16000) throw new Error('单行内容过长，请缩小文件或使用专用工具。');
        if (used + line.length > 20000) break;
        shown.push(`${index + 1}: ${redact(line)}`);
        used += line.length;
      }
      return {
        text: `Workspace ${rel}\n${shown.join('\n')}`,
        path: rel,
        workspaceId: rootId(rootDir),
        sha256: sha256Hex(bytes),
        startLine: start,
        totalLines: lines.length,
        hasMore: index < lines.length,
        nextLine: index + 1,
        assets: [workspaceAsset(rootDir, rel, 'source')]
      };
    }
    case 'plan_workspace_patch': {
      const wsId = rootId(rootDir);
      if ('workspaceId' in args && String(args.workspaceId ?? '') !== wsId) {
        throw new Error('工作区已变化，请重新审核补丁。');
      }
      const planned = planPatch(rootDir, args);
      return {
        beforeText: redact(planned.before),
        afterText: redact(planned.after),
        resultHash: planned.afterHash,
        workspaceId: wsId
      };
    }
    case 'apply_workspace_patch': {
      const wsId = rootId(rootDir);
      if (String(args.workspaceId ?? '') !== wsId) throw new Error('工作区已变化，请重新审核补丁。');
      const rel = String(args.path ?? '');
      const intended = String(args.resultHash ?? '');
      safePath(rel);
      const full = resolveWorkspacePath(rootDir, rel, false);
      const reused = fs.existsSync(full) && intended.length === 64 && sha256Hex(readWorkspaceBytes(rootDir, rel)) === intended;
      if (!reused) {
        const planned = planPatch(rootDir, args);
        if (intended.length > 0 && planned.afterHash !== intended) {
          throw new Error('补丁预览与执行结果不一致，请重新审核。');
        }
        fs.mkdirSync(path.dirname(full), { recursive: true });
        const temp = path.join(path.dirname(full), `.kok-${randomBytes(16).toString('hex')}.tmp`);
        try {
          fs.writeFileSync(temp, planned.bytes);
          const current = fs.existsSync(full) ? sha256Hex(readWorkspaceBytes(rootDir, rel)) : 'missing';
          if (current !== planned.beforeHash) throw new Error('工作区文件已变化，请重新读取后再生成补丁。');
          fs.renameSync(temp, full);
        } finally {
          if (fs.existsSync(temp)) try { fs.unlinkSync(temp); } catch { }
        }
      }
      const finalHash = sha256Hex(readWorkspaceBytes(rootDir, rel));
      return {
        text: `${reused ? 'Already matches the approved patch: ' : 'Applied and read back workspace patch: '}${rel}`,
        path: rel,
        workspaceId: wsId,
        beforeHash: String(args.expectedHash ?? ''),
        sha256: finalHash,
        reused,
        readBackVerified: true,
        assets: [workspaceAsset(rootDir, rel, 'artifact')]
      };
    }
    case 'search_workspace': {
      const relative = String(args.path ?? '');
      const query = String(args.query ?? '');
      let glob = String(args.glob ?? '');
      safePath(relative, true);
      if (query.length < 1 || query.length > 300) throw new Error('query must be 1-300 characters');
      if (glob.length === 0) glob = '*';
      if (glob.length > 100 || /[\\/:]/.test(glob)) throw new Error('glob must be a filename pattern');
      const regexStr = '^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
      const globRe = new RegExp(regexStr, 'i');
      const queryLower = query.toLowerCase();
      const fullRoot = path.resolve(rootDir).replace(/[\\]+$/, '');
      const startDir = resolveWorkspacePath(rootDir, relative, true);
      const stack = [startDir];
      const rows: Array<{ path: string; line: number; text: string }> = [];
      let visited = 0;
      let scanned = 0;
      let totalBytes = 0;
      let truncated = false;

      while (stack.length > 0 && !truncated) {
        const dir = stack.pop()!;
        let names: string[];
        try {
          names = fs.readdirSync(dir);
        } catch {
          continue;
        }
        for (const name of names) {
          if (++visited > 5000) {
            truncated = true;
            break;
          }
          const child = path.join(dir, name);
          const rel = child.slice(fullRoot.length + 1).replace(/\\/g, '/');
          let st: fs.Stats;
          try {
            st = fs.lstatSync(child);
          } catch {
            continue;
          }
          if (st.isSymbolicLink() || isSensitive(rel)) continue;
          if (st.isDirectory()) {
            if (!EXCLUDED_DIRS.has(name.toLowerCase())) stack.push(child);
            continue;
          }
          if (!globRe.test(name) || st.size > MAX_READ_BYTES) continue;
          if (++scanned > 1000 || totalBytes + st.size > 8 * 1024 * 1024) {
            truncated = true;
            break;
          }
          totalBytes += st.size;
          let text: string;
          try {
            text = decodeStrictUtf8(fs.readFileSync(child), 'binary');
          } catch {
            continue;
          }
          const lines = text.replace(/\r\n/g, '\n').split('\n');
          for (let line = 0; line < lines.length; line++) {
            if (lines[line].toLowerCase().includes(queryLower)) {
              rows.push({ path: rel, line: line + 1, text: redact(lines[line].slice(0, 300)) });
              if (rows.length >= 100) {
                truncated = true;
                break;
              }
            }
          }
          if (truncated) break;
        }
      }
      return { text: JSON.stringify(rows), matches: rows, scannedFiles: scanned, truncated };
    }
    case 'git_workspace': {
      const mode = String(args.mode ?? '');
      const rel = String(args.path ?? '');
      safePath(rel, true);
      if (mode !== 'status' && mode !== 'diff') throw new Error('mode must be status or diff');
      const root = resolveWorkspacePath(rootDir, '', true);
      const argv = [
        '--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=', '--no-optional-locks',
        ...(mode === 'status'
          ? ['status', '--porcelain=v1', '--untracked-files=normal']
          : ['diff', '--no-ext-diff', '--no-textconv', '--no-color']),
        '--',
        rel.length > 0 ? rel : '.',
        ':(exclude).env', ':(exclude).env.*', ':(exclude)**/.env', ':(exclude)**/.env.*',
        ':(exclude)**/*.pem', ':(exclude)**/*.key', ':(exclude)**/credentials*', ':(exclude)**/secrets*'
      ];
      let stdout = '';
      let stderr = '';
      let exitCode = 0;
      try {
        stdout = execFileSync('git.exe', argv, {
          cwd: root,
          timeout: 15000,
          maxBuffer: 1024 * 1024,
          encoding: 'utf8',
          env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
          windowsHide: true
        });
      } catch (err: unknown) {
        const e = err as { status?: number; stdout?: string; stderr?: string; killed?: boolean; message?: string };
        if (e.killed) throw new Error('命令在 15 秒内未完成，已终止。');
        if (typeof e.status === 'number') {
          exitCode = e.status;
          stdout = String(e.stdout ?? '');
          stderr = String(e.stderr ?? '');
        } else {
          throw new Error(`无法启动命令：${e.message ?? 'git.exe failed'}`);
        }
      }
      const outLimited = stdout.slice(0, MAX_OUTPUT_CHARS);
      const errLimited = stderr.slice(0, MAX_OUTPUT_CHARS);
      return {
        text: redact(outLimited + (errLimited.length > 0 ? `\n${errLimited}` : '')),
        exitCode,
        truncated: stdout.length >= MAX_OUTPUT_CHARS
      };
    }
    case 'discover_plugins': {
      const roots = Array.isArray(input.roots) ? (input.roots as Array<{ key: string; path: string }>) : [];
      const maxPlugins = Number(input.maxPlugins ?? 32);
      const maxManifestBytes = Number(input.maxManifestBytes ?? 64 * 1024);
      const maxPaths = Number(input.maxPaths ?? 16);
      const isSkipped = (name: string) => name.startsWith('.') || name.toLowerCase() === 'node_modules';
      const found: string[] = [];
      const snapshot: Array<{ path: string; length: number; mtime: number }> = [];
      const addManifest = (dir: string) => {
        const file = path.join(dir, 'plugin.json');
        try {
          const st = fs.statSync(file);
          if (!st.isFile()) return;
          snapshot.push({ path: file, length: st.size, mtime: Math.round(st.mtimeMs) });
          found.push(file);
        } catch { }
      };
      for (const root of roots) {
        if (!root?.path || !fs.existsSync(root.path)) continue;
        let first: string[];
        try { first = fs.readdirSync(root.path).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())); } catch { continue; }
        for (const name1 of first) {
          if (isSkipped(name1)) continue;
          const dir1 = path.join(root.path, name1);
          try { if (!fs.statSync(dir1).isDirectory()) continue; } catch { continue; }
          addManifest(dir1);
          let second: string[];
          try { second = fs.readdirSync(dir1).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())); } catch { continue; }
          for (const name2 of second) {
            if (isSkipped(name2)) continue;
            const dir2 = path.join(dir1, name2);
            try { if (!fs.statSync(dir2).isDirectory()) continue; } catch { continue; }
            addManifest(dir2);
          }
        }
      }
      snapshot.sort((a, b) => a.path.toLowerCase().localeCompare(b.path.toLowerCase()));
      const revText =
        roots.map(r => `${r.key}=${r.path}\n`).join('') +
        snapshot.map(s => `${s.path}|${s.length}|${s.mtime}\n`).join('');
      const revision = sha256Hex(Buffer.from(revText, 'utf8'));
      const raw: Array<{ dir: string; text: string }> = [];
      for (const manifest of found) {
        try {
          const st = fs.statSync(manifest);
          if (st.size > maxManifestBytes) continue;
          raw.push({ dir: path.resolve(path.dirname(manifest)), text: fs.readFileSync(manifest, 'utf8') });
        } catch { }
      }
      const contains = (parent: string, child: string) => {
        const p = path.resolve(parent).replace(/[\\/]+$/, '');
        const c = path.resolve(child).replace(/[\\/]+$/, '');
        const pLow = p.toLowerCase();
        const cLow = c.toLowerCase();
        return cLow === pLow || cLow.startsWith(pLow + path.sep);
      };
      const safePaths = (items: string[], pluginDir: string) => {
        const out: string[] = [];
        for (const rel of items ?? []) {
          if (out.length >= maxPaths) break;
          if (!rel || !rel.trim()) continue;
          let full: string;
          try { full = path.resolve(pluginDir, rel.trim()).replace(/[\\/]+$/, ''); } catch { continue; }
          if (!contains(pluginDir, full)) continue;
          if (out.some(e => e.toLowerCase() === full.toLowerCase())) continue;
          out.push(full);
        }
        return out;
      };
      const plugins = raw.length === 0 ? [] : parsePluginManifests({ items: raw, maxPlugins }).map(item => ({
        name: item.name,
        version: item.version ?? '',
        description: item.description ?? '',
        path: item.dir,
        skills: safePaths(item.skills, item.dir),
        prompts: safePaths(item.prompts, item.dir)
      }));
      return { revision, plugins };
    }
    case 'discover_prompts': {
      const plugins = Array.isArray(input.plugins) ? (input.plugins as Array<{ name: string; prompts?: string[] }>) : [];
      const maxPrompts = Number(input.maxPrompts ?? 32);
      const maxTemplate = Number(input.maxTemplate ?? 8000);
      const raw: Array<{ plugin: string; path: string; defaultName: string; text: string }> = [];
      for (const plugin of plugins) {
        if (!plugin || !Array.isArray(plugin.prompts)) continue;
        for (const dir of plugin.prompts) {
          let files: string[];
          try {
            if (!fs.existsSync(dir)) continue;
            files = fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.md')).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
          } catch { continue; }
          for (const f of files) {
            const full = path.resolve(dir, f);
            try {
              const st = fs.statSync(full);
              if (!st.isFile() || st.size > maxTemplate * 4) continue;
              raw.push({
                plugin: plugin.name,
                path: full,
                defaultName: path.basename(f, path.extname(f)),
                text: fs.readFileSync(full, 'utf8')
              });
            } catch { }
          }
        }
      }
      return { prompts: raw.length === 0 ? [] : parsePluginPrompts({ items: raw, maxPrompts }) };
    }
    case 'discover_skills': {
      const roots = Array.isArray(input.roots) ? (input.roots as Array<{ key: string; path: string }>) : [];
      const maxSkills = Number(input.maxSkills ?? 100);
      const maxFiles = Number(input.maxFiles ?? 2000);
      const maxDepth = Number(input.maxDepth ?? 4);
      const maxBody = Number(input.maxBody ?? 20000);
      const snapshot: Array<{ source: string; path: string; length: number; mtime: number }> = [];
      const found: Array<{ source: string; path: string }> = [];
      for (const root of roots) {
        if (!root?.path || !fs.existsSync(root.path)) continue;
        const pending: Array<{ dir: string; depth: number }> = [{ dir: root.path, depth: 0 }];
        while (pending.length > 0) {
          const current = pending.pop()!;
          let entries: string[];
          try { entries = fs.readdirSync(current.dir); } catch { continue; }
          let skill = false;
          const children: string[] = [];
          for (const name of entries) {
            if (snapshot.length >= maxFiles) break;
            if (name.startsWith('.') || name.toLowerCase() === 'node_modules') continue;
            const full = path.join(current.dir, name);
            let st: fs.Stats;
            try { st = fs.statSync(full); } catch { continue; }
            if (st.isDirectory()) {
              if (current.depth < maxDepth) children.push(full);
              continue;
            }
            snapshot.push({ source: root.key, path: full, length: st.size, mtime: Math.round(st.mtimeMs) });
            if (name === 'SKILL.md') {
              skill = true;
              found.push({ source: root.key, path: full });
            }
          }
          if (snapshot.length >= maxFiles) break;
          if (skill) continue;
          for (const child of children) pending.push({ dir: child, depth: current.depth + 1 });
        }
      }
      snapshot.sort((a, b) => a.path.toLowerCase().localeCompare(b.path.toLowerCase()));
      const revText =
        roots.map(r => `${r.key}=${r.path}\n`).join('') +
        snapshot.map(s => `${s.source}|${s.path}|${s.length}|${s.mtime}\n`).join('');
      const revision = sha256Hex(Buffer.from(revText, 'utf8'));
      const raw: Array<{ source: string; path: string; text: string }> = [];
      for (const item of found) {
        try {
          const text = fs.readFileSync(item.path, 'utf8');
          if (text.length <= maxBody * 8) raw.push({ source: item.source, path: item.path, text });
        } catch { }
      }
      const skills = raw.length === 0 ? [] : parseSkillBatch({ items: raw, maxSkills });
      return { revision, skills };
    }
    default:
      throw new Error(`Unknown workspace operation: ${op}`);
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.once('line', line => {
  try {
    const req = JSON.parse(line.replace(/^\uFEFF/, '')) as { operation?: string; input?: Record<string, unknown> };
    if (typeof req.operation !== 'string' || !req.input) throw new Error('Invalid workspace request');
    const value = handle(req.operation, req.input);
    process.stdout.write(JSON.stringify({ ok: true, value }) + '\n', () => process.exit(0));
  } catch (error) {
    const kind = error instanceof TypedError ? error.kind : 'error';
    process.stdout.write(
      JSON.stringify({
        ok: false,
        kind,
        error: error instanceof Error ? error.message : '工作区执行失败。'
      }) + '\n',
      () => process.exit(0)
    );
  }
});
