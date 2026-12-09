const t = (zh, en) => I18n.language === 'en' ? en : zh;

export function createChart(item, worksheet) {
  const end = Math.max(2, Math.min(worksheet.totalRows, 12));
  showSmall(`
    <form data-create-sheet-chart class="sheet-link-form">
      <h2>${t('生成 PPT 图表', 'Create a PowerPoint chart')}</h2>
      <p class="dialog-description" data-user-content>${esc(item.name + ' · ' + worksheet.sheet)}</p>
      <label>${t('演示文稿名称', 'Presentation name')}<input name="title" required maxlength="100" value="${esc(item.name.slice(0, 100))}"></label>
      <label>${t('单元格选区', 'Cell range')}<input name="range" required maxlength="22" value="A1:B${end}"></label>
      <small>${t('第一行是系列名称，第一列是分类标签。', 'Use the first row for series names and the first column for category labels.')}</small>
      <label>${t('图表类型', 'Chart type')}<select name="type">
        <option value="column">${t('柱状图', 'Column')}</option>
        <option value="line">${t('折线图', 'Line')}</option>
        <option value="pie">${t('饼图', 'Pie')}</option>
      </select></label>
      <p role="alert" data-error></p>
      <div class="document-form-actions"><button type="button" class="text-button" data-close-dialog>${t('取消', 'Cancel')}</button>
        <button type="submit" class="button primary">${t('创建 PPTX', 'Create PPTX')}</button></div>
    </form>`);
  const form = $('[data-create-sheet-chart]');
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('[type=submit]');
    if (button.disabled) return;
    button.disabled = true;
    form.querySelector('[data-error]').textContent = '';
    try {
      const created = await native('spreadsheetCreateChart', { id: item.id, sheet: worksheet.sheet,
        signature: worksheet.signature, ...Object.fromEntries(new FormData(form)) });
      await closeSmall();
      await refresh();
      await openItem(created.id, { play: false });
    } catch (error) {
      form.querySelector('[data-error]').textContent = I18n.text(error.message);
    } finally {
      button.disabled = false;
    }
  };
}

export function renderSheetChanges(changes) {
  const seen = new Set();
  return changes.map(change => {
    const heading = seen.has(change.artifactId) ? '' : `<h3 data-user-content>${esc(change.name)}</h3>`;
    seen.add(change.artifactId);
    const previous = change.sheet + '!' + change.range;
    const next = change.nextSheet == null ? previous : change.nextSheet + '!' + change.nextRange;
    const anchor = esc(previous === next ? previous : previous + ' → ' + next);
    return heading + `<section data-sheet-change>
      <b data-user-content>${anchor}</b>
      ${change.changed ? `<div class="sheet-link-diff">
        <div><span>${t('更新前', 'Before')}</span><pre data-user-content>${esc(change.before || t('空白', 'Blank'))}</pre></div>
        <div><span>${t('更新后', 'After')}</span><pre data-user-content>${esc(change.after || t('空白', 'Blank'))}</pre></div>
      </div>` : `<p>${t('选区值相同，更新来源版本。', 'Values match. The source revision will be updated.')}</p>`}
    </section>`;
  }).join('');
}

export async function refreshLinkedArtifacts(item, applied) {
  const plan = await native('spreadsheetRefreshPreview', { id: item.id });
  if (!plan.signature) return toast(t('关联成果已是最新版本。', 'Linked artifacts are up to date.'));
  const diff = renderSheetChanges(plan.changes);
  showSmall(`<section data-sheet-refresh-review><h2>${t('预览表格联动更新', 'Review linked spreadsheet updates')}</h2>
    <div class="sheet-link-results">${diff}</div><p role="alert" data-error></p>
    <div class="document-form-actions"><button type="button" class="text-button" data-close-dialog>${t('取消', 'Cancel')}</button>
      <button type="button" class="button primary" data-sheet-refresh-apply>${t('确认更新', 'Apply updates')}</button></div></section>`);
  const dialog = $('[data-sheet-refresh-review]');
  const button = dialog.querySelector('[data-sheet-refresh-apply]');
  button.onclick = async () => {
    button.disabled = true;
    try {
      const operation = await native('spreadsheetRefreshApply', { id: item.id, signature: plan.signature });
      await closeSmall();
      await refresh();
      await applied(operation.id);
      toast(t('关联成果已更新。', 'Linked artifacts updated.'));
    } catch (error) {
      button.disabled = false;
      dialog.querySelector('[data-error]').textContent = I18n.text(error.message);
    }
  };
}
