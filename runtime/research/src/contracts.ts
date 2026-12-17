import { z } from 'zod';

export const PROTOCOL_VERSION = 1;
const maxVisionFrames = 2;
const maxVisionBase64 = 4 * Math.ceil(1200 * 1024 / 3);
// The worker receives bounded visual evidence alongside the existing text and checkpoint payload.
export const MAX_STEP_LINE = 2_000_000 + maxVisionFrames * (maxVisionBase64 + 1024);
const text = z.string();
export const AssetSchema = z.object({
  id: text.min(1), role: z.enum(['source', 'artifact']), kind: text, format: text,
  version: text, available: z.boolean(), originCallId: text.default(''), projectId: text.default(''), path: text.default(''),
});
export const CapabilitySchema = z.object({
  id: text.min(1), status: z.enum(['available', 'partial', 'unconfigured', 'planned', 'disabled']),
  tools: z.array(text), reason: text.default(''),
});
export const TaskSpecSchema = z.object({
  version: z.literal(1), revision: z.number().int().nonnegative(), goal: text.min(1),
  userRevision: z.number().int().nonnegative().optional(), requirementsVersion: z.number().int().nonnegative().optional(), verifyCode: z.boolean().nullable().optional(),
  purpose: text.max(200).optional(), audience: text.max(200).optional(),
  excludedDeliverables: z.array(z.enum(['document', 'presentation'])).optional(),
  projectId: text.default(''), capabilities: z.array(text),
  scope: z.object({ mode: z.enum(['all', 'selected', 'collection']), ids: z.array(text), collection: text.default('') }),
  deliverables: z.array(z.object({ kind: text, format: text, count: z.number().int().positive().optional(), pages: z.number().int().nonnegative(), minLength: z.number().int().nonnegative(), maxLength: z.number().int().nonnegative(), unit: text, sections: z.array(text).optional() })),
  fullRead: z.boolean(), targetedEdit: z.boolean(),
  limits: z.object({ requests: z.number().int().positive(), contextTokens: z.number().int().positive() }),
});
export type TaskSpec = z.infer<typeof TaskSpecSchema>;
export type Asset = z.infer<typeof AssetSchema>;
export const SnapshotSchema = z.object({ version: z.union([z.literal(1), z.literal(2)]), data: text.min(1), nodeMajor: z.number().int().optional(), codec: text.optional() });
export type Snapshot = z.infer<typeof SnapshotSchema>;
export const NativeToolSchema = z.object({ type: z.literal('function'), function: z.object({ name: text.min(1), description: text, parameters: z.record(text, z.unknown()) }) });
export type NativeTool = z.infer<typeof NativeToolSchema>;
const VisionFrameSchema = z.object({ callId: text.regex(/^[a-f0-9]{32}$/), label: text.max(320),
  jpeg: text.min(4).max(maxVisionBase64).regex(/^[A-Za-z0-9+/]+={0,2}$/) });
export type VisionFrame = z.infer<typeof VisionFrameSchema>;
export const StepSchema = z.object({
  type: z.literal('step').optional(), protocolVersion: z.literal(PROTOCOL_VERSION).optional(),
  taskId: text.min(1).max(128), endpoint: text.optional(), apiKey: text.optional(), model: text.optional(),
  contextTokens: z.number().int().min(8000).max(128000).optional(), outputLimit: z.number().int().positive().optional(),
  systemPrompt: text, tools: z.array(NativeToolSchema).max(256),
  deferredTools: z.array(text).max(256).optional(),
  progressFacts: z.array(z.object({
    tool: text, turnId: text, fingerprint: text, current: z.boolean(), failed: z.boolean(),
  })).max(8).optional(),
  followThrough: z.boolean().optional(),
  hold: z.boolean().optional(),
  guidance: z.object({
    updates: z.boolean(), specRevision: z.number().int(), userRevision: z.number().int(),
    deliverables: text, latestUser: text, continuation: text, catalog: text, project: text, workflow: text,
    instruction: text, personalSkill: z.boolean(), habits: z.array(text.max(240)).max(6),
    availability: text, remaining: z.number().int(), visionRequested: z.boolean(), visionEnabled: z.boolean(),
  }).optional(),
  resumeTools: z.array(NativeToolSchema).max(256).optional(),
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: text })),
  resume: z.record(text, z.unknown()).optional(), snapshot: SnapshotSchema.nullish(), visionFrames: z.array(VisionFrameSchema).max(maxVisionFrames).optional(),
  taskSpec: TaskSpecSchema.optional(), assets: z.array(AssetSchema).optional(), capabilities: z.array(CapabilitySchema).optional(),
  executionPlan: z.object({
    current: z.boolean(), automatic: z.boolean().optional(), revision: z.number().int().nonnegative().optional(),
    pairedRevision: z.boolean().optional(),
    steps: z.array(z.object({ id: text, title: text, status: text, kind: text, evidence: z.array(text) })).max(8),
    receipts: z.array(z.object({ kok_call_id: text, tool: text, hostGenerated: z.boolean(),
      current: z.boolean().optional(), verified: z.boolean().optional(), conditionVerified:z.boolean().optional(),
      outputId: text.nullish(), sources: z.array(text).optional() })).max(24),
  }).optional(),
});
export type StepInput = z.infer<typeof StepSchema>;
export type Event = { type: string; [key: string]: unknown };
export type Emit = (event: Event) => void;
export type ModelRequest = { requestId: string; inputCharacters: number; outputLimit: number; inputImages?: number };
export type Permit = (request: ModelRequest) => Promise<void>;
export type NativeInterrupt = { interruptId: string; name: string; args: Record<string, unknown> };
export type StepResult = { kind: 'tools' | 'final' | 'continue'; calls: NativeInterrupt[]; text: string; snapshot: Snapshot; protocolVersion: number; partial?: boolean; stopped?: boolean; needsInput?: boolean };
export function isRecord(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
