import { createChart, refreshLinkedArtifacts } from './spreadsheet-links.mjs';

const t = (zh, en) => I18n.language === 'en' ? en : zh;

function preview(item) {
  const root = document.createElement('section');
  root.className = 'spreadsheet-view';
  root.setAttribute('aria-label', t('表格预览', 'Spreadsheet preview'));
  root.innerHTML = `
    <div class="spreadsheet-controls">
      <div class="spreadsheet-tabs" role="group" aria-label="${t('工作表', 'Worksheets')}"></div>
      <form class="spreadsheet-search">
        <input type="search" name="filter" maxlength="100" aria-label="${t('筛选工作表', 'Filter worksheet')}" placeholder="${t('搜索值或公式', 'Search values or formulas')}">
        <button type="submit" class="button secondary">${t('筛选', 'Filter')}</button>
      </form>
    </div>
    <div class="spreadsheet-details" role="status"></div>
    <div class="spreadsheet-grid" tabindex="0" aria-label="${t('工作表选区', 'Worksheet cells')}"></div>
    <div class="spreadsheet-artifacts">
      <button type="button" class="button secondary" data-sheet-chart disabled>${t('生成 PPT 图表', 'Create PPT chart')}</button>
      <button type="button" class="button secondary" data-sheet-refresh hidden></button>
      <button type="button" class="text-button" data-sheet-undo hidden>${t('撤销更新', 'Undo updates')}</button>
      <span data-sheet-link-status role="status"></span>
    </div>
    <footer class="spreadsheet-pagination"></footer>`;
  $('#viewer-content').replaceChildren(root);

  const tabs = root.querySelector('.spreadsheet-tabs');
  const search = root.querySelector('.spreadsheet-search');
  const grid = root.querySelector('.spreadsheet-grid');
  const details = root.querySelector('.spreadsheet-details');
  const pagination = root.querySelector('.spreadsheet-pagination');
  let selection;
  let data;
  let query = '';
  let request = 0;
  let linkRequest = 0;
  let lastOperation;
  const chart = root.querySelector('[data-sheet-chart]');
  const refreshButton = root.querySelector('[data-sheet-refresh]');
  const undoButton = root.querySelector('[data-sheet-undo]');
  const linkStatus = root.querySelector('[data-sheet-link-status]');
  const cellText = cell => cell.error ?? cell.value ?? '';
  const pageButton = (dimension, number, label) =>
    `<button type="button" class="button secondary" data-dimension="${dimension}" data-page="${number ?? ''}" ${number == null ? 'disabled' : ''}>${label}</button>`;

  function render(result) {
    const sheets = result.sheets.filter(sheet => sheet.state === 'visible' || sheet.name === result.sheet);
    tabs.innerHTML = sheets.map(sheet => `<button type="button" class="button secondary" data-sheet="${esc(sheet.name)}" aria-pressed="${sheet.name === result.sheet}" data-user-content>${esc(sheet.name)}</button>`).join('');
    const headings = result.columns.map(column => `<th scope="col">${esc(column)}</th>`).join('');
    const rows = result.rows.map(row => {
      const cells = row.cells.map(cell => `<td><button type="button" data-cell="${esc(cell.address)}" aria-label="${esc(cell.address + ' ' + cellText(cell))}" aria-pressed="false" data-user-content>${esc(cellText(cell))}</button></td>`).join('');
      return `<tr><th scope="row">${row.number}</th>${cells}</tr>`;
    }).join('');
    grid.innerHTML = rows ? `<table aria-label="${esc(result.sheet)}"><thead><tr><th scope="col">#</th>${headings}</tr></thead><tbody>${rows}</tbody></table>`
      : `<p class="spreadsheet-message">${query ? t('没有符合条件的行', 'No matching rows') : t('此工作表为空', 'This worksheet is empty')}</p>`;
    grid.scrollTop = 0;
    grid.scrollLeft = 0;
    selection = null;
    details.textContent = t('选择单元格查看值和公式', 'Select a cell to see its value and formula');
    const last = result.row + result.rows.length - 1;
    const extent = result.rows.length ? `${result.row === last ? last : result.row + '–' + last} / ${result.totalRows}` : '0';
    const labels = [result.columns[0], result.columns.at(-1)];
    const columnExtent = labels[0] === labels[1] ? labels[0] : labels.join('–');
    pagination.innerHTML = `
      <span>${query ? t('匹配行', 'Matching rows') : t('行', 'Rows')} ${extent}</span>
      ${result.previousRow || result.nextRow ? pageButton('row', result.previousRow, t('上一页', 'Previous rows'))
        + pageButton('row', result.nextRow, t('下一页', 'Next rows')) : ''}
      <span>${t('列', 'Columns')} ${esc(columnExtent)}</span>
      ${result.previousColumn || result.nextColumn ? pageButton('column', result.previousColumn, t('向左', 'Previous columns'))
        + pageButton('column', result.nextColumn, t('向右', 'Next columns')) : ''}`;
  }

  async function read(options = {}) {
    const current = ++request;
    grid.setAttribute('aria-busy', 'true');
    try {
      const result = await native('spreadsheetRead', { id: item.id, sheet: data?.sheet, query, ...options });
      if (current !== request || !root.isConnected) return;
      data = result;
      render(result);
      chart.disabled = false;
    } catch (error) {
      if (current !== request || !root.isConnected) return;
      details.textContent = t('暂时无法预览表格', 'Spreadsheet preview unavailable');
      grid.innerHTML = `<div class="spreadsheet-message"><p data-user-content>${esc(error.message)}</p>
        <button type="button" class="button secondary" data-native="openExternal" data-id="${esc(item.id)}">${t('使用系统应用打开', 'Open in system app')}</button></div>`;
    } finally {
      if (current === request) grid.removeAttribute('aria-busy');
    }
  }

  async function updateLinks() {
    const current = ++linkRequest;
    try {
      const links = await native('spreadsheetLinks', { id: item.id });
      if (!root.isConnected || current !== linkRequest) return;
      const stale = links.filter(link => link.stale).length;
      refreshButton.hidden = links.length === 0;
      refreshButton.disabled = stale === 0;
      refreshButton.textContent = t('刷新关联成果', 'Refresh linked artifacts');
      linkStatus.textContent = stale ? t(stale + ' 个关联成果待更新', stale + ' linked artifacts need updating')
        : links.length ? t('关联成果已同步', 'Linked artifacts are current') : '';
    } catch (error) {
      if (root.isConnected && current === linkRequest) linkStatus.textContent = I18n.text(error.message);
    }
  }
  workspaceDisposers.push(Kok.on('workspaceFocus', updateLinks), Kok.on('libraryChanged', updateLinks));
  chart.onclick = () => {
    if (data) createChart(item, { ...data, totalRows: data.sheets.find(sheet => sheet.name === data.sheet)?.rows });
  };
  refreshButton.onclick = () => refreshLinkedArtifacts(item, async operation => {
    lastOperation = operation;
    undoButton.hidden = false;
    await updateLinks();
  }).catch(fail);
  undoButton.onclick = async () => {
    undoButton.disabled = true;
    try {
      await native('operationUndo', { id: lastOperation });
      lastOperation = null;
      undoButton.hidden = true;
      await refresh();
      await updateLinks();
    } catch (error) {
      fail(error);
    } finally {
      undoButton.disabled = false;
    }
  };
  updateLinks();

  search.addEventListener('submit', event => {
    event.preventDefault();
    query = search.elements.filter.value.trim();
    return read();
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || !data) return;
    if (button.hasAttribute('data-sheet')) return read({ sheet: button.dataset.sheet });
    if (button.dataset.page) return read({ row: data.row, column: data.column, [button.dataset.dimension]: Number(button.dataset.page) });
    if (button.dataset.cell) {
      const cell = data.rows.flatMap(row => row.cells).find(cell => cell.address === button.dataset.cell);
      if (!cell) return;
      selection?.setAttribute('aria-pressed', 'false');
      selection = button;
      selection.setAttribute('aria-pressed', 'true');
      const value = cellText(cell) === '' ? t('空白', 'Empty') : cellText(cell);
      details.replaceChildren();
      const address = document.createElement('b');
      address.textContent = cell.address;
      details.append(address, document.createTextNode('  ' + String(value)));
      if (cell.formula) {
        const formula = document.createElement('code');
        formula.textContent = cell.formula;
        details.append(formula);
      }
    }
  });
  return read();
}

export const SpreadsheetViewer = {
  id: 'spreadsheet',
  accepts: item => Boolean(window.kokWebview) && ['XLSX', 'CSV'].includes(item.ext),
  open: preview
};
