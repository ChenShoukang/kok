import Fuse from 'fuse.js';
import { affectedArtifacts, sourceChanged } from '../../../../ui/modules/project-impact-graph.mjs';

interface FileInfo { id: string; name: string; kind: string; editableFormat?: string }
interface Project {
  id: string; name: string; updated: string; status: string;
  materials: FileInfo[]; artifacts: FileInfo[];
}
interface Source { id: string; name: string | null; status: 'current' | 'changed' | 'missing' | 'unknown' }
interface History { id: string; sources: Source[] }
type Request = { query: string; projects: Project[] } | { project: Project; history: History[]; restricted: boolean };

// Names are library data, never instructions. Keep the index local, and pass only the matches to the model.
export function projectLookup(input: Request) {
  if ('projects' in input) {
    const query = input.query.trim();
    const ordered = input.projects.sort((a,b) => b.updated.localeCompare(a.updated));
    const results = query ? new Fuse(ordered, {
      keys: [{ name: 'name', weight: 2 }, 'materials.name', 'artifacts.name'],
      threshold: 0.28, ignoreLocation: true, includeMatches: true,
    }).search(query).map(({item, matches}) => ({ ...item, match: matches?.[0]?.value }))
      : ordered.map(item => ({ ...item, match: undefined }));
    const projects = results.slice(0, 8).map(({id, name, status, match}) => ({id, name, status, match}));
    return { projects, total: results.length, text: JSON.stringify(projects) };
  }
  const { project, history, restricted } = input;
  const visible = new Set(project.artifacts.map(file => file.id));
  const sources = new Map(history.filter(row => visible.has(row.id)).map(row => [row.id, row.sources]));
  const impacts = affectedArtifacts(sources);
  const artifacts = project.artifacts.map(file => {
    const rows = sources.get(file.id) || [];
    const via: Source[][] = impacts.get(file.id)?.indirect || [];
    const status = impacts.has(file.id) ? 'affected'
      : !rows.length || rows.some(row => row.status === 'unknown') ? 'unverified' : 'current';
    return { ...file, status, changed: rows.filter(sourceChanged).slice(0, 8),
      via: via.slice(0, 4).map(path => path.map(source => source.name)),
      sourceCount: rows.length, sources: rows.slice(0, 8).map(row => row.id) };
  }).sort((a,b) => Number(b.status === 'affected') - Number(a.status === 'affected'));
  const affected = impacts.size;
  const changes = artifacts.filter(row => row.status === 'affected').slice(0, 20)
    .map(({id, name, kind, editableFormat, changed, via}) => ({
      id, name, kind,
      // Only managed originals with direct, available evidence can join a paired revision.
      ...(editableFormat && ['DOCX','XLSX'].includes(editableFormat) && !restricted &&
        changed.length && changed.every(row => row.status === 'changed') &&
        (sources.get(id) || []).every(row => row.status === 'changed' || row.status === 'current')
        ? { editableFormat, sourceIds: (sources.get(id) || []).map(row => row.id) } : {}),
      reason: changed[0]?.name || via[0]?.at(-1) || '', indirect: !changed.length,
    }));
  return {
    project: { id: project.id, name: project.name, affected, restricted, changes },
    text: JSON.stringify({ name: project.name, affected, restricted, artifacts: artifacts.slice(0, 20),
      materials: project.materials.slice(0, 20), truncated: artifacts.length > 20 || project.materials.length > 20 })
  };
}
