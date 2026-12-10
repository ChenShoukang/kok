// This function also runs in the current tab's isolated world. Keep it self-contained.
export function inspectPageTables(index = null) {
  const page = new URL(location.href);
  if (!['http:', 'https:'].includes(page.protocol)) return { error: 'page' };
  const url = page.origin + page.pathname;
  const visible = element => element.getClientRects().length > 0
    && !['hidden', 'collapse'].includes(getComputedStyle(element).visibility);
  const tables = [...document.querySelectorAll('table')]
    .filter(table => visible(table) && !table.querySelector('table'));
  const labels = tables.map(table => (table.caption?.innerText || '').trim().slice(0, 85));
  if (index === null) return { url, labels };
  const table = tables[index];
  if (!table) return { error: 'missing' };

  const rows = [...table.rows].filter(visible);
  if (!rows.length) return { error: 'empty' };
  if (rows.length > 500) return { error: 'size' };
  const grid = rows.map(() => []);
  let width = 0;
  let size = 0;
  for (const [rowIndex, row] of rows.entries()) {
    let column = 0;
    for (const cell of [...row.cells].filter(visible)) {
      while (grid[rowIndex][column] !== undefined) column++;
      const end = column + cell.colSpan;
      if (end > 64) return { error: 'size' };
      const value = cell.innerText.trim();
      size += value.length;
      if (value.length > 2000 || size > 180000) return { error: 'size' };

      // A span can cover hidden rows in the DOM. Only reserve positions in rows we will save.
      const rawEnd = cell.rowSpan === 0 ? Infinity : row.rowIndex + cell.rowSpan;
      for (let r = rowIndex; r < rows.length && rows[r].parentElement === row.parentElement && rows[r].rowIndex < rawEnd; r++) {
        for (let c = column; c < end; c++) {
          if (grid[r][c] !== undefined) return { error: 'layout' };
          grid[r][c] = r === rowIndex && c === column ? value : '';
        }
      }
      width = Math.max(width, end);
      column = end;
    }
  }
  if (!width || !size) return { error: 'empty' };
  return { url, pageTitle: document.title.trim().slice(0, 100), caption: labels[index],
    rows: grid.map(row => Array.from({ length: width }, (_, col) => row[col] ?? '')) };
}
