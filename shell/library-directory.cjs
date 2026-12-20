'use strict';
const fs = require('node:fs');
const path = require('node:path');

function libraryDirectory(root, explicit, local) {
  if (explicit) return path.resolve(explicit);
  const portable = path.join(root, 'data');
  // Match only the exact per-user installer layout. Preserve existing portable libraries.
  if (!local || !path.isAbsolute(local)) return portable;
  const relative = path.relative(path.join(local, 'Programs', 'kok'), root);
  if (!/^\d+\.\d+\.\d+-[0-9a-f]{12}[/\\]kok$/i.test(relative)) return portable;
  if (['library.sqlite', 'library.json'].some(name => fs.existsSync(path.join(portable, name)))) return portable;
  return path.join(local, 'kok', 'Library');
}
module.exports = { libraryDirectory };
