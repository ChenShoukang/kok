// Pure project artifact history aggregation & inspected paired-revision validation
// migrated from src/ProjectArtifactHistory.cs.

const VALID_ID = /^[a-f0-9]{32}$/;

export interface ArtifactHistoryTaskInput {
  local: boolean;
  revised: boolean;
  hasRevisionSpreadsheet: boolean;
  reads: Array<{ sequence: number; sources: Record<string, string> }>;
  writes: Array<{ id: string; sequence: number; time: string; sources: Record<string, string> }>;
}

export interface ProjectArtifactHistoryInput {
  artifactIds: string[];
  legacyMediaIds: string[];
  tasks: ArtifactHistoryTaskInput[];
}

export function aggregateProjectArtifactHistory(input: ProjectArtifactHistoryInput): {
  records: Array<{ id: string; revised: boolean; sources: Record<string, string> }>;
  allSourceIds: string[];
} {
  const ids = new Set(input.artifactIds ?? []);
  const legacyMedia = new Set(input.legacyMediaIds ?? []);
  const records = new Map<string, { time: string; revised: boolean; sources: Record<string, string> }>();

  for (const task of input.tasks ?? []) {
    const reads = [...(task.reads ?? [])].sort((a, b) => a.sequence - b.sequence);
    for (const write of task.writes ?? []) {
      const id = write.id;
      if (!id || !VALID_ID.test(id) || !ids.has(id)) continue;
      if (!task.local && !legacyMedia.has(id)) continue;
      const previous = records.get(id);
      if (previous && previous.time > write.time) continue;
      const sources: Record<string, string> = {};
      if (!task.hasRevisionSpreadsheet) {
        for (const read of reads) {
          if (read.sequence >= write.sequence) break;
          for (const [k, v] of Object.entries(read.sources ?? {})) {
            if (k !== id) sources[k] = v;
          }
        }
      }
      for (const [k, v] of Object.entries(write.sources ?? {})) {
        if (k !== id) sources[k] = v;
      }
      records.set(id, { time: write.time, revised: task.revised, sources });
    }
  }

  const allSourceSet = new Set<string>();
  const out: Array<{ id: string; revised: boolean; sources: Record<string, string> }> = [];
  for (const [id, rec] of records.entries()) {
    out.push({ id, revised: rec.revised, sources: rec.sources });
    for (const k of Object.keys(rec.sources)) allSourceSet.add(k);
  }
  return { records: out, allSourceIds: Array.from(allSourceSet) };
}

export function validateInspectedRevisionSources(input: {
  documentId: string;
  spreadsheetId: string;
  previous: Record<string, unknown> | null;
  fresh: Record<string, unknown> | null;
  inScopeIds: string[];
}): {
  ok: boolean;
  projectId?: string;
  ids?: string[];
  revisionSources?: Record<string, string[]>;
} {
  const { documentId, spreadsheetId, previous, fresh } = input;
  if (!previous || !fresh) return { ok: false };
  const prevId = String(previous.id ?? '');
  const freshId = String(fresh.id ?? '');
  if (!freshId || prevId !== freshId) return { ok: false };

  const extractSources = (project: Record<string, unknown>, id: string, format: string): string[] | null => {
    const rows = Array.isArray(project.changes) ? (project.changes as Array<Record<string, unknown>>) : [];
    const matches = rows.filter(r => String(r?.id ?? '') === id && String(r?.editableFormat ?? '') === format);
    if (matches.length !== 1) return null;
    const raw = matches[0].sourceIds;
    if (!Array.isArray(raw) || raw.length === 0) return null;
    return raw.map(v => String(v));
  };

  const inScope = new Set(input.inScopeIds ?? []);
  const ids: string[] = [documentId, spreadsheetId];
  const revisionSources: Record<string, string[]> = {};
  for (const [id, format] of [
    [documentId, 'DOCX'],
    [spreadsheetId, 'XLSX']
  ] as const) {
    const freshSources = extractSources(fresh, id, format);
    const prevSources = extractSources(previous, id, format);
    if (!freshSources || !prevSources) return { ok: false };
    if (freshSources.length !== prevSources.length || freshSources.some((v, i) => v !== prevSources[i])) {
      return { ok: false };
    }
    if (freshSources.some(s => s === documentId || s === spreadsheetId)) return { ok: false };
    revisionSources[id] = freshSources;
    ids.push(...freshSources);
  }

  const deduped = Array.from(new Set(ids));
  if (deduped.length > 24 || deduped.some(id => !inScope.has(id))) return { ok: false };
  return { ok: true, projectId: freshId, ids: deduped, revisionSources };
}
