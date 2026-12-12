const t = (zh, en) => I18n.language === 'en' ? en : zh;

export function excelIntakePanel() {
  return `<details class="project-excel-intake" data-excel-intake>
    <summary>${t('从 Excel 取表', 'Import from Excel')}</summary>
    <p class="dialog-description">${t('先在 Excel 选中所需单元格，再回这里预览。快照保存当前值，保留工作表名和单元格位置。',
      'Select the cells in Excel, then return here to preview. The snapshot keeps the current values, worksheet name and cell positions.')}</p>
    <button type="button" class="text-button" data-excel-find>${t('查找 Excel 窗口', 'Find Excel windows')}</button>
    <div class="project-excel-controls" data-excel-controls hidden>
      <label>${t('Excel 窗口', 'Excel window')}<select data-excel-window></select></label>
      <button type="button" class="button" data-excel-preview disabled>${t('预览选区', 'Preview selection')}</button>
    </div>
    <div class="project-excel-preview" data-excel-review hidden>
      <p class="dialog-description" data-excel-summary data-user-content></p>
      <div class="project-excel-grid" role="region" tabindex="0" aria-label="${t('Excel 选区预览', 'Excel selection preview')}" data-excel-grid></div>
      <button type="button" class="button primary" data-excel-save disabled>${t('保存为本期表格', 'Save as this edition’s spreadsheet')}</button>
    </div>
    <p class="dialog-description" role="status" data-excel-status></p>
  </details>`;
}

function columnName(column) {
  let name = '';
  for (; column > 0; column = Math.floor((column - 1) / 26)) name = String.fromCharCode(65 + (column - 1) % 26) + name;
  return name;
}

function cellText(value) {
  if (value === true || value === false) return value ? 'TRUE' : 'FALSE';
  if (value && typeof value === 'object') {
    if (value.error) return value.error;
    return value.date?.slice(0, value.date.endsWith('T00:00:00.000Z') ? 10 : 19).replace('T', ' ');
  }
  return value ?? '';
}

function previewTable(selection) {
  const columns = Array.from({ length: selection.columnCount }, (_, index) => `<th scope="col">${columnName(selection.column + index)}</th>`);
  const rows = selection.rows.map((row, index) => `<tr><th scope="row">${selection.row + index}</th>${
    row.map(cell => `<td data-user-content>${esc(cellText(cell))}</td>`).join('')}</tr>`);
  return `<table><thead><tr><td></td>${columns.join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

export function bindExcelIntake(form, onSaved) {
  const panel = form.querySelector('[data-excel-intake]');
  const find = panel.querySelector('[data-excel-find]');
  const controls = panel.querySelector('[data-excel-controls]');
  const picker = panel.querySelector('[data-excel-window]');
  const preview = panel.querySelector('[data-excel-preview]');
  const review = panel.querySelector('[data-excel-review]');
  const grid = panel.querySelector('[data-excel-grid]');
  const save = panel.querySelector('[data-excel-save]');
  const status = panel.querySelector('[data-excel-status]');
  let selection = null;
  let busy = false;

  function updateButtons() {
    find.disabled = picker.disabled = busy;
    preview.disabled = busy || !picker.value;
    save.disabled = busy || !selection;
    review.hidden = !selection;
  }

  async function run(message, action) {
    busy = true;
    updateButtons();
    status.textContent = message;
    try {
      status.textContent = await action() || '';
      return true;
    } catch (error) {
      status.textContent = I18n.text(error.message);
      return false;
    } finally {
      busy = false;
      updateButtons();
    }
  }

  find.onclick = async () => {
    selection = null;
    await run(t('正在查找 Excel 窗口…', 'Finding Excel windows…'), async () => {
      const windows = await native('excelDesktopWindows');
      const current = picker.value;
      picker.replaceChildren(new Option(t('选择窗口', 'Select a window'), ''),
        ...windows.map(window => new Option(window.caption, window.id)));
      picker.value = windows.some(window => window.id === current) ? current : windows.length === 1 ? windows[0].id : '';
      controls.hidden = !windows.length;
      if (!windows.length) return t('请打开一个 Excel 工作簿，再查找窗口。', 'Open an Excel workbook, then look for its window again.');
    });
    (controls.hidden ? find : picker).focus();
  };

  picker.onchange = () => {
    selection = null;
    status.textContent = '';
    updateButtons();
  };

  preview.onclick = async () => {
    selection = null;
    await run(t('正在读取 Excel 选区…', 'Reading the Excel selection…'), async () => {
      selection = await native('excelDesktopPreview', { window: picker.value });
      const { workbook, sheet, range, rowCount, columnCount, rows } = selection;
      const dimensions = t(`${rowCount} 行 × ${columnCount} 列 · 预览前 ${rows.length} 行`,
        `${rowCount} rows × ${columnCount} columns · First ${rows.length} rows`);
      review.querySelector('[data-excel-summary]').textContent = `${workbook} · ${sheet}!${range} · ${dimensions}`;
      grid.innerHTML = previewTable(selection);
    });
    (selection ? grid : preview).focus();
  };

  save.onclick = async () => {
    const signature = selection.signature;
    selection = null;
    const saved = await run(t('正在保存 Excel 快照…', 'Saving the Excel snapshot…'), async () => {
      const item = await native('excelDesktopImport', { window: picker.value, signature });
      await onSaved(item);
      return t('已保存并选为本期表格。', 'Saved and selected for this edition.');
    });
    if (!saved) preview.focus();
  };
}
