// Pure task-state completion resolution rules migrated from src/AgentTaskState.cs.

const VALID_ID = /^[a-f0-9]{32}$/;
const READ_TOOLS = new Set(['read_items', 'read_document', 'read_presentation']);
const EXCLUDED_ERROR_KINDS = new Set(['uncertain_write', 'uncertain_external', 'conflict']);
const CORRECTION_ERROR_KINDS = new Set(['validation', 'format', 'source', 'missing_source']);

export interface CallResolutionRecord {
  id: string;
  tool: string;
  status: string;
  errorKind?: string;
  attempt?: number;
  steering?: number;
  requirementRevision?: number;
  hasResult?: boolean;
  argsJson: string;
  args?: Record<string, unknown> | null;
}

export interface ResolveCompletionInput {
  done: CallResolutionRecord;
  artifactId?: string | null;
  calls: CallResolutionRecord[];
}

function addTargetId(ids: string[], seen: Set<string>, value: unknown) {
  if (value === null || value === undefined) return;
  const id = String(value);
  if (VALID_ID.test(id) && !seen.has(id)) {
    seen.add(id);
    ids.push(id);
  }
}

function targetIds(args?: Record<string, unknown> | null): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  if (!args || typeof args !== 'object') return ids;
  if ('id' in args) addTargetId(ids, seen, args.id);
  if ('ids' in args && args.ids !== null && args.ids !== undefined) {
    if (typeof args.ids === 'string') addTargetId(ids, seen, args.ids);
    else if (Array.isArray(args.ids)) {
      for (const item of args.ids) addTargetId(ids, seen, item);
    }
  }
  return ids;
}

function correctedReadFailure(failed: CallResolutionRecord, done: CallResolutionRecord): boolean {
  if (!READ_TOOLS.has(failed.tool) || !READ_TOOLS.has(done.tool)) return false;
  if (!CORRECTION_ERROR_KINDS.has(failed.errorKind ?? '')) return false;
  const failedIds = targetIds(failed.args);
  if (failedIds.length === 0) return false;
  const doneSet = new Set(targetIds(done.args));
  return failedIds.some(id => doneSet.has(id));
}

function correctedEmptyDeck(
  failed: CallResolutionRecord,
  done: CallResolutionRecord,
  artifactId?: string | null
): boolean {
  if (
    failed.tool !== 'create_presentation' ||
    done.tool !== failed.tool ||
    !artifactId ||
    failed.errorKind !== 'validation' ||
    (failed.attempt ?? 0) !== 0 ||
    failed.hasResult ||
    (failed.steering ?? 0) !== (done.steering ?? 0) ||
    (failed.requirementRevision ?? 0) !== (done.requirementRevision ?? 0)
  ) {
    return false;
  }
  const fArgs = failed.args;
  const dArgs = done.args;
  if (!fArgs || !dArgs) return false;
  const title = fArgs.title;
  const saved = dArgs.title;
  const slides = fArgs.slides;
  return (
    typeof title === 'string' &&
    title.trim().length > 0 &&
    typeof saved === 'string' &&
    title === saved &&
    Array.isArray(slides) &&
    slides.length === 0
  );
}

export function resolveCompletedCall(input: ResolveCompletionInput): { resolvedIds: string[] } {
  const { done, artifactId, calls } = input;
  const resolvedIds: string[] = [];
  if (!done) return { resolvedIds };
  for (const failed of calls || []) {
    if (!failed || failed.id === done.id || failed.status !== 'failed') continue;
    if (EXCLUDED_ERROR_KINDS.has(failed.errorKind ?? '')) continue;
    if (failed.tool === done.tool && failed.argsJson === done.argsJson) {
      resolvedIds.push(failed.id);
      continue;
    }
    if (correctedReadFailure(failed, done) || correctedEmptyDeck(failed, done, artifactId)) {
      resolvedIds.push(failed.id);
    }
  }
  return { resolvedIds };
}
