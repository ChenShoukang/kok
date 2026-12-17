const SKILL_NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PROMPT_NAME_RE = /^[a-z0-9-]{1,64}$/;

const MAX_SKILL_NAME = 64;
const MAX_SKILL_DESC = 1024;
const MAX_SKILL_BODY = 20000;
const MAX_PLUGIN_VERSION = 32;
const MAX_PLUGIN_DESC = 200;
const MAX_PROMPT_TEMPLATE = 8000;

function escXml(value: string | undefined): string {
  if (!value) return '';
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function parseFrontmatter(rawText: string): { fields: Record<string, string>; body: string; hasFrontmatter: boolean } {
  let text = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!text.startsWith('---\n')) {
    return { fields: {}, body: text, hasFrontmatter: false };
  }
  const end = text.indexOf('\n---', 4);
  if (end < 0) {
    return { fields: {}, body: text, hasFrontmatter: false };
  }
  const front = text.slice(4, end);
  let body = text.slice(end + 4);
  if (body.startsWith('\n')) body = body.slice(1);
  const fields: Record<string, string> = {};
  for (const raw of front.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    let value = line.slice(colon + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value[value.length - 1] === value[0]) {
      value = value.slice(1, -1);
    }
    fields[key] = value;
  }
  return { fields, body, hasFrontmatter: true };
}

export interface ParsedSkill {
  name: string;
  description: string;
  path: string;
  source: string;
  body: string;
  disabled: boolean;
}

export function parseSkillBatch(input: {
  items: { source: string; path: string; text: string }[];
  maxSkills?: number;
}): ParsedSkill[] {
  const maxSkills = typeof input.maxSkills === 'number' && input.maxSkills > 0 ? input.maxSkills : 100;
  const parsed: ParsedSkill[] = [];
  const seen = new Set<string>();
  for (const item of input.items || []) {
    if (parsed.length >= maxSkills) break;
    if (!item || typeof item.text !== 'string' || item.text.length > MAX_SKILL_BODY * 8) continue;
    const { fields, body: rawBody, hasFrontmatter } = parseFrontmatter(item.text);
    if (!hasFrontmatter) continue;
    const name = fields.name ?? '';
    const description = fields.description ?? '';
    const disabled = (fields['disable-model-invocation'] ?? '').toLowerCase() === 'true';
    if (!name || name.length > MAX_SKILL_NAME || !SKILL_NAME_RE.test(name)) continue;
    if (!description.trim() || description.length > MAX_SKILL_DESC) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    let body = rawBody.trim();
    if (body.length > MAX_SKILL_BODY) body = body.slice(0, MAX_SKILL_BODY);
    parsed.push({
      name,
      description: description.trim(),
      path: item.path,
      source: item.source,
      body,
      disabled
    });
  }
  return parsed;
}

export function skillsIndexXml(input: {
  skills: { name?: string; description?: string; path?: string; disabled?: boolean }[];
}): string {
  const visible = (input.skills || []).filter(s => s && !s.disabled);
  if (visible.length === 0) return '';
  let xml = '<available_skills>';
  for (const s of visible) {
    xml += `<skill><name>${escXml(s.name)}</name><description>${escXml(s.description)}</description><location>${escXml(s.path)}</location></skill>`;
  }
  return xml + '</available_skills>';
}

export interface ParsedPluginManifest {
  name: string;
  version: string;
  description: string;
  dir: string;
  skills: string[];
  prompts: string[];
}

export function parsePluginManifests(input: {
  items: { dir: string; text: string }[];
  maxPlugins?: number;
}): ParsedPluginManifest[] {
  const maxPlugins = typeof input.maxPlugins === 'number' && input.maxPlugins > 0 ? input.maxPlugins : 32;
  const parsed: ParsedPluginManifest[] = [];
  const seen = new Set<string>();
  const strList = (obj: Record<string, unknown>, key: string): string[] => {
    const raw = obj[key];
    if (!Array.isArray(raw)) return [];
    return raw
      .map(v => (v == null ? '' : String(v).trim()))
      .filter(Boolean);
  };
  for (const item of input.items || []) {
    if (parsed.length >= maxPlugins) break;
    if (!item || typeof item.text !== 'string') continue;
    let obj: unknown;
    try {
      obj = JSON.parse(item.text);
    } catch {
      continue;
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
    const record = obj as Record<string, unknown>;
    const name = record.name == null ? '' : String(record.name);
    if (!name || name.length > MAX_SKILL_NAME || !SKILL_NAME_RE.test(name) || seen.has(name)) continue;
    const version = record.version == null ? '' : String(record.version);
    if (version.length > MAX_PLUGIN_VERSION) continue;
    const description = record.description == null ? '' : String(record.description);
    if (description.length > MAX_PLUGIN_DESC) continue;
    seen.add(name);
    parsed.push({
      name,
      version,
      description,
      dir: item.dir,
      skills: strList(record, 'skills'),
      prompts: strList(record, 'prompts')
    });
  }
  return parsed;
}

export interface ParsedPrompt {
  name: string;
  description: string;
  template: string;
  path: string;
  plugin: string;
}

export function parsePluginPrompts(input: {
  items: { plugin: string; path: string; defaultName: string; text: string }[];
  maxPrompts?: number;
}): ParsedPrompt[] {
  const maxPrompts = typeof input.maxPrompts === 'number' && input.maxPrompts > 0 ? input.maxPrompts : 32;
  const prompts: ParsedPrompt[] = [];
  const names = new Set<string>();
  for (const item of input.items || []) {
    if (prompts.length >= maxPrompts) break;
    if (!item || typeof item.text !== 'string') continue;
    const { fields, body: rawBody, hasFrontmatter } = parseFrontmatter(item.text);
    const name = hasFrontmatter && fields.name !== undefined ? fields.name : item.defaultName;
    let description = hasFrontmatter && fields.description !== undefined ? fields.description : '';
    if (!name || name.length > MAX_SKILL_NAME || !PROMPT_NAME_RE.test(name) || names.has(name)) continue;
    if (description.length > MAX_PLUGIN_DESC) continue;
    const body = rawBody.trim();
    if (!description) {
      const firstLine = body.split('\n').find(line => line.trim().length > 0) ?? '';
      if (firstLine.startsWith('# ')) description = firstLine.slice(2).trim();
    }
    if (body.length > MAX_PROMPT_TEMPLATE) continue;
    names.add(name);
    prompts.push({
      name,
      description,
      template: body,
      path: item.path,
      plugin: item.plugin
    });
  }
  return prompts;
}
