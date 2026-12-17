// Deliberately bounded JSON-Schema subset for external MCP tools.
// Unsupported assertions reject a tool; they are never silently treated as permissive and no $ref is fetched.

const ALLOWED_KEYS = new Set([
  '$schema', 'type', 'title', 'description', 'default', 'examples', 'deprecated', 'readOnly', 'writeOnly',
  'format', 'properties', 'required', 'additionalProperties', 'items', 'minItems', 'maxItems', 'uniqueItems',
  'minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
  'multipleOf', 'enum', 'const', 'minProperties', 'maxProperties'
]);

const ALLOWED_SCHEMAS = new Set([
  'https://json-schema.org/draft/2020-12/schema',
  'http://json-schema.org/draft-07/schema#',
  'https://json-schema.org/draft-07/schema'
]);

const ALLOWED_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);

const NUMERIC_KEYS = [
  'minItems', 'maxItems', 'minLength', 'maxLength', 'minProperties', 'maxProperties',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'
] as const;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function stableJson(value: unknown): string {
  return JSON.stringify(value);
}

function validateDefinition(schema: unknown, depth: number, state: { nodes: number }): void {
  if (depth > 12 || ++state.nodes > 400) throw new Error('Schema exceeds limits');
  if (typeof schema === 'boolean') return;
  if (!isRecord(schema)) throw new Error('Schema must be an object or boolean');
  for (const key of Object.keys(schema)) {
    if (!ALLOWED_KEYS.has(key)) throw new Error(`Unsupported schema key: ${key}`);
  }
  if ('$schema' in schema && !ALLOWED_SCHEMAS.has(String(schema.$schema ?? ''))) {
    throw new Error('Unsupported $schema');
  }
  if ('type' in schema) {
    const raw = schema.type;
    const types = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw.map(v => {
      if (typeof v !== 'string') throw new Error('Invalid type entry');
      return v;
    }) : null;
    if (!types || types.length === 0 || types.some(t => !ALLOWED_TYPES.has(t))) {
      throw new Error('Invalid schema type');
    }
  }
  if ('properties' in schema) {
    if (!isRecord(schema.properties) || Object.keys(schema.properties).length > 100) {
      throw new Error('Invalid properties');
    }
    for (const prop of Object.values(schema.properties)) {
      validateDefinition(prop, depth + 1, state);
    }
  }
  if ('items' in schema) {
    validateDefinition(schema.items, depth + 1, state);
  }
  if ('additionalProperties' in schema && typeof schema.additionalProperties !== 'boolean') {
    validateDefinition(schema.additionalProperties, depth + 1, state);
  }
  if ('required' in schema) {
    const req = schema.required;
    if (!Array.isArray(req) || req.length > 100 || req.some(n => typeof n !== 'string' || n.length === 0)) {
      throw new Error('Invalid required');
    }
  }
  if ('pattern' in schema) {
    if (typeof schema.pattern !== 'string' || schema.pattern.length > 300) {
      throw new Error('Invalid pattern');
    }
    new RegExp(schema.pattern);
  }
  for (const key of NUMERIC_KEYS) {
    if (!(key in schema)) continue;
    const value = schema[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || (key === 'multipleOf' && value <= 0)) {
      throw new Error(`Invalid numeric keyword: ${key}`);
    }
  }
}

export function isMcpSchemaSupported(schema: unknown): boolean {
  try {
    if (!isRecord(schema)) return false;
    const state = { nodes: 0 };
    validateDefinition(schema, 0, state);
    return String(schema.type ?? '') === 'object';
  } catch {
    return false;
  }
}

function inRange(s: JsonRecord, minKey: string, maxKey: string, value: number): boolean {
  if (minKey in s && value < Number(s[minKey])) return false;
  if (maxKey in s && value > Number(s[maxKey])) return false;
  return true;
}

function matchesType(t: string, v: unknown): boolean {
  if (t === 'null') return v === null || v === undefined;
  if (t === 'object') return isRecord(v);
  if (t === 'string') return typeof v === 'string';
  if (t === 'boolean') return typeof v === 'boolean';
  if (t === 'array') return Array.isArray(v);
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  return t === 'number' || (t === 'integer' && Math.floor(v) === v);
}

function validateValue(schema: unknown, value: unknown, depth: number): void {
  if (depth > 16) throw new Error('Value nesting exceeds limit');
  if (typeof schema === 'boolean') {
    if (!schema) throw new Error('Disallowed by false schema');
    return;
  }
  const s = schema as JsonRecord;
  if ('type' in s) {
    const raw = s.type;
    const types = typeof raw === 'string' ? [raw] : (raw as string[]);
    if (!types.some(t => matchesType(t, value))) throw new Error('Type mismatch');
  }
  if ('enum' in s) {
    const list = Array.isArray(s.enum) ? s.enum : [];
    const target = stableJson(value);
    if (!list.some(v => stableJson(v) === target)) throw new Error('Enum mismatch');
  }
  if ('const' in s && stableJson(s.const) !== stableJson(value)) {
    throw new Error('Const mismatch');
  }
  if (typeof value === 'string') {
    if (!inRange(s, 'minLength', 'maxLength', value.length)) throw new Error('String length out of range');
    if ('pattern' in s && !new RegExp(String(s.pattern)).test(value)) throw new Error('Pattern mismatch');
  } else if (isRecord(value)) {
    const keys = Object.keys(value);
    if (keys.length > 100 || !inRange(s, 'minProperties', 'maxProperties', keys.length)) {
      throw new Error('Object property count out of range');
    }
    if ('required' in s) {
      const req = Array.isArray(s.required) ? (s.required as string[]) : [];
      if (req.some(k => !Object.prototype.hasOwnProperty.call(value, k))) {
        throw new Error('Missing required property');
      }
    }
    const properties = isRecord(s.properties) ? s.properties : {};
    for (const [k, v] of Object.entries(value)) {
      if (Object.prototype.hasOwnProperty.call(properties, k)) {
        validateValue(properties[k], v, depth + 1);
      } else if ('additionalProperties' in s) {
        validateValue(s.additionalProperties, v, depth + 1);
      }
    }
  } else if (Array.isArray(value)) {
    if (value.length > 128 || !inRange(s, 'minItems', 'maxItems', value.length)) {
      throw new Error('Array length out of range');
    }
    if ('uniqueItems' in s && Boolean(s.uniqueItems)) {
      const serialized = value.map(stableJson);
      if (new Set(serialized).size !== serialized.length) throw new Error('Duplicate items');
    }
    if ('items' in s) {
      for (const item of value) validateValue(s.items, item, depth + 1);
    }
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value) || !inRange(s, 'minimum', 'maximum', value)) {
      throw new Error('Number out of range');
    }
    if ('exclusiveMinimum' in s && value <= Number(s.exclusiveMinimum)) throw new Error('exclusiveMinimum violated');
    if ('exclusiveMaximum' in s && value >= Number(s.exclusiveMaximum)) throw new Error('exclusiveMaximum violated');
    if ('multipleOf' in s) {
      const ratio = value / Number(s.multipleOf);
      if (Math.abs(ratio - Math.round(ratio)) > 1e-9) throw new Error('multipleOf violated');
    }
  }
}

export function checkMcpSchema(input: { schema?: unknown; args?: unknown }): { ok: boolean; error?: string } {
  const schema = input.schema;
  const args = input.args;
  if (!isMcpSchemaSupported(schema) || stableJson(args ?? null).length > 32000) {
    return { ok: false, error: 'MCP 工具参数或结构不受支持。' };
  }
  try {
    validateValue(schema, args, 0);
    return { ok: true };
  } catch {
    return { ok: false, error: 'MCP 工具参数不符合已批准的结构。' };
  }
}
