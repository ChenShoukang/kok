// Pure library settings, entry patch, workspace resource, portable manifest,
// capture validation, and organization response parsing migrated from
// src/Library.cs, src/ReadingAppearance.cs, src/Workspace.cs,
// src/KnowledgeTransfer.cs, and src/Organization.cs.

const VALID_ID = /^[a-f0-9]{32}$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const SAFE_KEY = /^[A-Za-z0-9_-]{1,100}$/;
const RESERVED_WIN = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;
const INVALID_FILENAME = /[<>:"/\\|?*\x00-\x1f]/;

const SETTING_PASSTHROUGH = new Set([
  'theme', 'readerSize', 'readerTheme', 'volume', 'view', 'sort', 'loop', 'shuffle', 'fontFamily',
  'videoRate', 'smartSpeed', 'uiLanguage', 'readerToc', 'videoVolume', 'readerFollowTheme',
  'videoShortcutsEnabled', 'videoPlayKey', 'videoSeekKeys', 'videoSeekSeconds', 'videoVolumeKeys',
  'videoDoubleClick', 'organizeMode'
]);

const APPEARANCE_RANGES: Record<string, [number, number]> = {
  glassOpacity: [15, 95],
  glassBlur: [0, 48],
  readerLineHeight: [1.2, 2.8],
  readerLetterSpacing: [0, 3],
  readerParagraphSpace: [0, 2],
  readerWidth: [420, 1100]
};

const VALID_FONTS = new Set(['system', 'smiley', 'wenkai', 'yahei', 'song', 'kai', 'serif']);
const VALID_PAPERS = new Set(['auto', 'cream', 'sage', 'dark', 'white']);
const VALID_LAYOUTS = new Set(['scroll', 'paged', 'spread']);
const VALID_KINDS = new Set(['video', 'photo', 'music', 'document', 'book']);
const VALID_MARK_STYLES = new Set(['underline', 'highlight', 'insert']);

function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c >= 0 && c <= 0x1f) || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function validateLibrarySettings(input: {
  values: Record<string, unknown>;
}): { ok: boolean; error?: string; updates?: Record<string, unknown>; removeKeys?: string[] } {
  const values = input.values ?? {};
  const updates: Record<string, unknown> = {};
  const removeKeys: string[] = [];

  for (const [key, value] of Object.entries(values)) {
    if (SETTING_PASSTHROUGH.has(key)) updates[key] = value;

    if (key === 'customLightBg' || key === 'customLightGlass' || key === 'customDarkBg' || key === 'customDarkGlass') {
      const color = value == null ? '' : String(value);
      if (!HEX_COLOR.test(color)) return { ok: false, error: '请选择有效的六位颜色。' };
      updates[key] = color.toLowerCase();
    } else if (key === 'customColorsEnabled' || key === 'documentReadableMode') {
      if (typeof value !== 'boolean') return { ok: false, error: '配色开关格式无效。' };
      updates[key] = value;
    } else if (key in APPEARANCE_RANGES) {
      const n = Number(value);
      const [min, max] = APPEARANCE_RANGES[key];
      if (typeof value === 'boolean' || value === null || value === '' || !Number.isFinite(n) || n < min || n > max) {
        return { ok: false, error: '阅读或外观设置数值无效。' };
      }
      updates[key] = n;
    } else if (key === 'studySelectionLimit') {
      const n = Number(value);
      if (typeof value === 'boolean' || value === null || value === '' || !Number.isFinite(n) || Math.trunc(n) !== n || n < 2 || n > 50) {
        return { ok: false, error: '阅读或外观设置数值无效。' };
      }
      updates[key] = n;
    } else if (key === 'bookTextSize' || key === 'documentTextSize') {
      const n = Number(value);
      if (typeof value === 'boolean' || value === null || value === '' || !Number.isFinite(n) || n < 14 || n > 48) {
        return { ok: false, error: '阅读或外观设置数值无效。' };
      }
      updates[key] = n;
    } else if (key === 'bookFont' || key === 'documentFont') {
      const font = value == null ? '' : String(value);
      if (!VALID_FONTS.has(font) && !VALID_ID.test(font)) return { ok: false, error: '阅读字体无效。' };
      updates[key] = font;
    } else if (key === 'bookPaper' || key === 'documentPaper') {
      const paper = value == null ? '' : String(value);
      if (!VALID_PAPERS.has(paper)) return { ok: false, error: '阅读配色无效。' };
      updates[key] = paper;
    } else if (key === 'readerLayout' || key === 'bookLayout' || key === 'documentLayout') {
      const layout = value == null ? '' : String(value);
      if (!VALID_LAYOUTS.has(layout)) return { ok: false, error: '阅读布局无效。' };
      updates[key] = layout;
    }
  }

  if ('skin' in values) {
    const look = String(values.skin ?? '');
    if (look !== 'classic' && look !== 'graphite') return { ok: false, error: '界面风格无效。' };
    updates.skin = look;
  }
  if ('startPage' in values) {
    const page = String(values.startPage ?? '');
    if (page !== 'agent' && page !== 'overview' && page !== 'today') return { ok: false, error: '启动页无效。' };
    updates.startPage = page;
  }
  if ('viewerDensity' in values) {
    const density = values.viewerDensity;
    if (!isRecord(density) || Object.keys(density).length > 5) return { ok: false, error: '查看器模式无效。' };
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(density)) {
      if (!VALID_KINDS.has(k) || (v !== 'work' && v !== 'immersion')) return { ok: false, error: '查看器模式无效。' };
      clean[k] = v;
    }
    updates.viewerDensity = clean;
  }
  if ('projectDeliveryPreference' in values) {
    const pref = values.projectDeliveryPreference;
    if (typeof pref !== 'string' || pref.length > 1000) return { ok: false, error: '个人交付偏好最多 1000 字。' };
    if (!pref.trim()) removeKeys.push('projectDeliveryPreference');
    else updates.projectDeliveryPreference = pref.trim();
  }

  return { ok: true, updates, removeKeys };
}

export function validateWorkspaceResource(input: {
  kind: string;
  id: string;
  json: string | null;
  recipeCapabilities: string[];
}): { ok: boolean; error?: string } {
  const { kind, id, json } = input;
  if (!VALID_ID.test(id ?? '') || !['space', 'clip', 'query', 'recipe', 'item'].includes(kind)) {
    return { ok: false, error: '工作区对象无效。' };
  }
  if (json !== null && json !== undefined && json.length > 8 * 1024 * 1024) {
    return { ok: false, error: '工作区对象无效。' };
  }
  if (json === null || json === undefined) return { ok: true };

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, error: '工作区对象无效。' };
  }
  if (!isRecord(parsed)) return { ok: false, error: '工作区对象无效。' };

  if (kind === 'item') {
    if (parsed.id !== id || typeof parsed.path !== 'string' || parsed.path.length === 0) {
      return { ok: false, error: '工作区对象无效。' };
    }
    return { ok: true };
  }

  if (kind === 'space') {
    const projectKind = parsed.kind == null ? 'space' : String(parsed.kind);
    const status = parsed.status == null ? 'active' : String(parsed.status);
    const goal = parsed.goal == null ? '' : String(parsed.goal);
    const requirements = parsed.requirements == null ? '' : String(parsed.requirements);
    const updated = parsed.updated == null ? '' : String(parsed.updated);
    const artifacts = Array.isArray(parsed.artifacts) ? parsed.artifacts.map(String) : null;
    const sessions = Array.isArray(parsed.sessions) ? parsed.sessions.map(String) : null;

    if (
      (projectKind !== 'space' && projectKind !== 'project') ||
      !['draft', 'active', 'done'].includes(status) ||
      goal.length > 1000 ||
      requirements.length > 4000 ||
      updated.length > 40 ||
      (artifacts !== null && (artifacts.length > 200 || new Set(artifacts).size !== artifacts.length || artifacts.some(a => !VALID_ID.test(a)))) ||
      (sessions !== null && (sessions.length > 50 || new Set(sessions).size !== sessions.length || sessions.some(s => !VALID_ID.test(s))))
    ) {
      return { ok: false, error: '空间内容无效。' };
    }
    if (projectKind === 'space' && (goal.length > 0 || requirements.length > 0 || (artifacts && artifacts.length > 0) || (sessions && sessions.length > 0))) {
      return { ok: false, error: '空间内容无效。' };
    }
    const name = typeof parsed.name === 'string' ? parsed.name : '';
    const view = parsed.view == null ? 'grid' : String(parsed.view);
    const members = parsed.members === undefined ? [] : Array.isArray(parsed.members) ? parsed.members : null;
    const positions = parsed.positions === undefined ? {} : isRecord(parsed.positions) ? parsed.positions : null;
    if (
      parsed.id !== id ||
      !name.trim() ||
      name.length > 100 ||
      !['grid', 'canvas', 'timeline', 'graph'].includes(view) ||
      !members ||
      members.length > 5000 ||
      new Set(members.map(String)).size !== members.length ||
      members.some(k => typeof k !== 'string' || !SAFE_KEY.test(k)) ||
      !positions
    ) {
      return { ok: false, error: '空间内容无效。' };
    }
    for (const p of Object.values(positions)) {
      if (!isRecord(p)) return { ok: false, error: '空间内容无效。' };
      const x = Number(p.x ?? 0);
      const y = Number(p.y ?? 0);
      if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 100000 || Math.abs(y) > 100000) {
        return { ok: false, error: '空间内容无效。' };
      }
    }
    return { ok: true };
  }

  if (kind === 'clip') {
    const src = isRecord(parsed.source) ? parsed.source : null;
    if (!src || parsed.id !== id) return { ok: false, error: '摘录来源或范围无效。' };
    const itemId = typeof src.itemId === 'string' ? src.itemId : '';
    const text = parsed.text == null ? '' : String(parsed.text);
    const title = parsed.title == null ? '' : String(parsed.title);
    const start = Number(src.start ?? 0);
    const end = Number(src.end ?? 0);
    const time = Number(src.time ?? 0);
    const endTime = Number(src.endTime ?? 0);
    const chapter = Number(src.chapter ?? 0);
    const page = Number(src.page ?? 0);
    const x = Number(src.x ?? 0);
    const y = Number(src.y ?? 0);
    const width = Number(src.width ?? 0);
    const height = Number(src.height ?? 0);
    if (
      !SAFE_KEY.test(itemId) ||
      text.length > 200000 ||
      title.length > 200 ||
      start < 0 ||
      end < start ||
      time < 0 ||
      endTime < time ||
      ![time, endTime, x, y, width, height].every(Number.isFinite) ||
      chapter < 0 ||
      page < 0 ||
      x < 0 ||
      y < 0 ||
      width < 0 ||
      height < 0 ||
      x + width > 1.001 ||
      y + height > 1.001
    ) {
      return { ok: false, error: '摘录来源或范围无效。' };
    }
    return { ok: true };
  }

  if (kind === 'query') {
    const name = typeof parsed.name === 'string' ? parsed.name : '';
    const days = Number(parsed.days ?? 0);
    const query = parsed.query == null ? '' : String(parsed.query);
    const qKind = parsed.kind == null ? '' : String(parsed.kind);
    if (
      parsed.id !== id ||
      !name.trim() ||
      name.length > 100 ||
      days < 0 ||
      days > 36500 ||
      query.length > 200 ||
      (qKind !== '' && !VALID_KINDS.has(qKind))
    ) {
      return { ok: false, error: '智能集合条件无效。' };
    }
    return { ok: true };
  }

  if (kind === 'recipe') {
    const name = typeof parsed.name === 'string' ? parsed.name : '';
    const steps = Array.isArray(parsed.steps) ? parsed.steps : null;
    if (parsed.id !== id || !name.trim() || name.length > 100 || !steps || steps.length < 1 || steps.length > 20) {
      return { ok: false, error: '配方内容无效。' };
    }
    const allowedCaps = new Set(input.recipeCapabilities ?? []);
    for (const step of steps) {
      if (!isRecord(step) || typeof step.capability !== 'string' || !allowedCaps.has(step.capability) || (step.args !== undefined && !isRecord(step.args))) {
        return { ok: false, error: '配方包含不可用能力。' };
      }
    }
    return { ok: true };
  }

  return { ok: false, error: '工作区对象无效。' };
}

export function validatePortableManifest(input: {
  data: Record<string, unknown> | null;
  logosValid: boolean;
}): { ok: boolean; error?: string } {
  const data = input.data;
  if (!data || !isRecord(data)) return { ok: false, error: 'Invalid portable library manifest.' };
  const version = Number(data.version);
  const items = Array.isArray(data.items) ? data.items : null;
  const files = Array.isArray(data.files) ? data.files : null;
  const workspace = isRecord(data.workspace) ? data.workspace : null;
  const collections = Array.isArray(data.collections) ? data.collections : null;
  const portableRelative = (v: unknown) => {
    if (typeof v !== 'string' || !v.trim() || v.length > 4000 || v.startsWith('/') || v.includes(':') || v.includes('\\')) return false;
    return v.split('/').every(p => p !== '' && p !== '.' && p !== '..');
  };

  if (
    data.format !== 'kok.portable' ||
    (version !== 1 && version !== 2) ||
    !items ||
    items.length > 10000 ||
    !files ||
    files.length > items.length ||
    !workspace ||
    !Array.isArray(workspace.clips) ||
    !Array.isArray(workspace.spaces) ||
    !Array.isArray(workspace.queries) ||
    !Array.isArray(workspace.recipes) ||
    !collections
  ) {
    return { ok: false, error: 'Invalid portable library manifest.' };
  }

  const itemById = new Map<string, Record<string, unknown>>();
  for (const raw of items) {
    if (!isRecord(raw)) return { ok: false, error: 'Invalid portable library manifest.' };
    const id = String(raw.id ?? '');
    const name = typeof raw.name === 'string' ? raw.name : '';
    const ext = typeof raw.ext === 'string' ? raw.ext : '';
    const kind = String(raw.kind ?? '');
    if (
      (version === 2 && !portableRelative(raw.path)) ||
      !VALID_ID.test(id) ||
      !name.trim() ||
      name.length > 300 ||
      !/^[A-Za-z0-9]{1,12}$/.test(ext) ||
      !VALID_KINDS.has(kind) ||
      itemById.has(id)
    ) {
      return { ok: false, error: 'Invalid portable library manifest.' };
    }
    itemById.set(id, raw);
  }

  const seenFiles = new Set<string>();
  let totalSize = 0;
  for (const raw of files) {
    if (!isRecord(raw)) return { ok: false, error: 'Invalid portable library manifest.' };
    const itemId = String(raw.itemId ?? '');
    const item = itemById.get(itemId);
    const sha = typeof raw.sha256 === 'string' ? raw.sha256 : '';
    const size = Number(raw.size);
    if (
      !item ||
      seenFiles.has(itemId) ||
      raw.file !== `sources/${itemId}.${String(item.ext).toLowerCase()}` ||
      !/^[a-f0-9]{64}$/.test(sha) ||
      !Number.isFinite(size) ||
      size < 0 ||
      size > 2 * 1024 * 1024 * 1024
    ) {
      return { ok: false, error: 'Invalid portable library manifest.' };
    }
    seenFiles.add(itemId);
    totalSize += size;
  }
  if (totalSize > 8 * 1024 * 1024 * 1024) return { ok: false, error: 'Invalid portable library manifest.' };

  const collectionSet = new Set(collections.map(String));
  const logos = Array.isArray(data.collectionLogos) ? data.collectionLogos : null;
  if (!logos || !input.logosValid) return { ok: false, error: 'Invalid collection logos in portable library.' };
  const logoNames = new Set<string>();
  for (const logo of logos) {
    if (!isRecord(logo)) return { ok: false, error: 'Invalid collection logos in portable library.' };
    const name = String(logo.name ?? '');
    if (!collectionSet.has(name) || logoNames.has(name)) {
      return { ok: false, error: 'Invalid collection logos in portable library.' };
    }
    logoNames.add(name);
  }

  return { ok: true };
}

export function sanitizeCaptureTitle(input: { name?: string; fallbackTimestamp: string }): { title: string } {
  const raw = !input.name || !input.name.trim() ? `Capture ${input.fallbackTimestamp}` : input.name.trim();
  let title = Array.from(raw)
    .map(ch => (INVALID_FILENAME.test(ch) ? '_' : ch))
    .join('')
    .trim()
    .replace(/\.+$/, '');
  if (title.length > 100) title = title.slice(0, 100);
  if (title === '' || RESERVED_WIN.test(title)) title = `Capture ${title}`;
  return { title };
}

export function parseOrganizationResponse(input: {
  response: string;
  batch: Array<{ id: string; fingerprint: string }>;
  content: boolean;
}): {
  ok: boolean;
  items?: Array<{ id: string; category: string; summary: string; tags: string[]; fingerprint: string; content: boolean }>;
  error?: string;
} {
  try {
    const root = JSON.parse(input.response) as Record<string, unknown>;
    const choices = Array.isArray(root.choices) ? root.choices : null;
    if (!choices || choices.length === 0 || !isRecord(choices[0])) throw new Error();
    const choice = choices[0];
    if (String(choice.finish_reason ?? '') === 'length') throw new Error();
    const message = isRecord(choice.message) ? choice.message : null;
    let text = String(message?.content ?? '').trim();
    if (text.startsWith('```')) {
      const first = text.indexOf('\n');
      const last = text.lastIndexOf('```');
      if (first < 0 || last <= first) throw new Error();
      text = text.slice(first + 1, last).trim();
    }
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const rows = Array.isArray(parsed.items) ? parsed.items : null;
    if (!rows || rows.length !== input.batch.length) throw new Error();
    const result: Array<{ id: string; category: string; summary: string; tags: string[]; fingerprint: string; content: boolean } | null> =
      new Array(input.batch.length).fill(null);

    for (const raw of rows) {
      if (!isRecord(raw)) throw new Error();
      const id = raw.id;
      if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= input.batch.length || result[id] !== null) {
        throw new Error();
      }
      if (typeof raw.category !== 'string' || typeof raw.summary !== 'string' || !Array.isArray(raw.tags)) {
        throw new Error();
      }
      const tags: string[] = [];
      for (const t of raw.tags) {
        if (typeof t !== 'string') throw new Error();
        tags.push(t);
      }
      result[id] = {
        id: input.batch[id].id,
        category: raw.category.trim(),
        summary: raw.summary.trim(),
        tags,
        fingerprint: input.batch[id].fingerprint,
        content: input.content
      };
    }
    return { ok: true, items: result as Array<{ id: string; category: string; summary: string; tags: string[]; fingerprint: string; content: boolean }> };
  } catch {
    return { ok: false, error: '模型返回的分类格式无效，未应用结果。' };
  }
}

export function validateEntryPatchFields(input: {
  patch: Record<string, unknown>;
}): { ok: boolean; error?: string; normalizedTags?: string[] } {
  const patch = input.patch ?? {};
  if ('notes' in patch && String(patch.notes ?? '').length > 200000) {
    return { ok: false, error: '笔记过长。' };
  }
  if ('collection' in patch && String(patch.collection ?? '').length > 100) {
    return { ok: false, error: '内容过长。' };
  }
  if ('album' in patch && String(patch.album ?? '').length > 200) {
    return { ok: false, error: '内容过长。' };
  }
  if ('artist' in patch && String(patch.artist ?? '').length > 200) {
    return { ok: false, error: '内容过长。' };
  }
  if ('width' in patch && 'height' in patch) {
    const w = Number(patch.width);
    const h = Number(patch.height);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1 || w > 100000 || h > 100000) {
      return { ok: false, error: '媒体尺寸无效。' };
    }
  }
  let normalizedTags: string[] | undefined;
  if ('tags' in patch) {
    const raw = patch.tags;
    if (!Array.isArray(raw) || raw.length > 40) return { ok: false, error: '标签格式无效。' };
    const seen = new Set<string>();
    normalizedTags = [];
    for (const item of raw) {
      if (typeof item !== 'string' || !item.trim() || item.length > 40 || hasControl(item)) {
        return { ok: false, error: '标签格式无效。' };
      }
      const trimmed = item.trim();
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        normalizedTags.push(trimmed);
      }
    }
  }
  if ('annotations' in patch) {
    const raw = patch.annotations;
    if (!Array.isArray(raw) || raw.length > 10000) return { ok: false, error: '标记数量超过上限。' };
    for (const mark of raw) {
      if (!isRecord(mark)) return { ok: false, error: '标记格式无效。' };
      const style = String(mark.style ?? '');
      const id = mark.id;
      const start = Number(mark.start ?? 0);
      const end = Number(mark.end ?? 0);
      const note = mark.note == null ? '' : String(mark.note);
      const text = mark.text == null ? '' : String(mark.text);
      if (!VALID_MARK_STYLES.has(style) || typeof id !== 'string' || id.length > 64 || start < 0 || end < start) {
        return { ok: false, error: '标记格式无效。' };
      }
      if (note.length > 20000 || text.length > 100000) return { ok: false, error: '内容过长。' };
    }
  }
  if ('chapterTexts' in patch) {
    const raw = patch.chapterTexts;
    if (!isRecord(raw) || Object.keys(raw).length > 2000) return { ok: false, error: '编辑正文过大。' };
    let total = 0;
    for (const v of Object.values(raw)) total += String(v ?? '').length;
    if (total > 24 * 1024 * 1024) return { ok: false, error: '编辑正文过大。' };
  }
  if ('bookmarks' in patch) {
    const raw = patch.bookmarks;
    if (!Array.isArray(raw) || raw.length > 500) return { ok: false, error: '书签数量超过上限。' };
    for (const b of raw) {
      if (!isRecord(b)) return { ok: false, error: '书签格式无效。' };
      const id = typeof b.id === 'string' ? b.id : '';
      const ch = Number(b.chapter ?? 0);
      const pg = Number(b.page ?? 0);
      const name = b.name == null ? '' : String(b.name);
      if (!id || id.length > 64 || ch < 0 || pg < 0) return { ok: false, error: '书签格式无效。' };
      if (name.length > 200) return { ok: false, error: '内容过长。' };
    }
  }
  return { ok: true, normalizedTags };
}
