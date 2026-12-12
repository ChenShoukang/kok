export const sourceChanged = row => row.status === 'changed' || row.status === 'missing';

export function affectedArtifacts(sources) {
  const dependents = new Map(), paths = new Map();
  for (const [id, rows] of sources) {
    if (rows.some(sourceChanged)) paths.set(id, []);
    for (const source of rows) {
      if (!sources.has(source.id)) continue;
      if (!dependents.has(source.id)) dependents.set(source.id, []);
      dependents.get(source.id).push({ id, source });
    }
  }
  // Iterating the map also visits appended artifacts, in order of distance from a direct change.
  for (const [id, path] of paths) {
    for (const dependent of dependents.get(id) || []) {
      if (!paths.has(dependent.id)) paths.set(dependent.id, [...path, dependent.source]);
    }
  }
  return new Map([...paths.keys()].map(id => {
    const rows = sources.get(id);
    const indirect = rows.flatMap(row => {
      const upstream = paths.get(row.id);
      if (!upstream || sourceChanged(row) || upstream.some(source => source.id === id)) return [];
      return [[...upstream, row]];
    });
    return [id, { rows, indirect }];
  }));
}
