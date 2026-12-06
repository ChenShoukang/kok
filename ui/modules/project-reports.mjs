import { renderSheetChanges } from './spreadsheet-links.mjs';

const t = (zh, en) => I18n.language === 'en' ? en : zh;
const missingSource = () => t('来源表格已移除', 'Source spreadsheet was removed');
const sourceName = file => file.name || missingSource();

function sourceRows(sources) {
  return sources.map(({ file, bindings }) => {
    const name = file.available
      ? `<button type="button" class="text-button project-delivery-open" data-project-item="${esc(file.id)}" data-user-content>${esc(file.name)}</button>`
      : `<span data-user-content>${esc(sourceName(file))}</span>`;
    return `<div class="project-report-source-row">${name}
      <details><summary>${t('查看引用位置', 'View linked ranges')}</summary>
        <ul>${bindings.map(row => `<li data-user-content><span>${esc(row.name)} · ${esc(row.ext)}</span>
          <span>${esc(row.sheet + '!' + row.range)}</span></li>`).join('')}</ul>
      </details></div>`;
  }).join('');
}

function deliveredRows(files) {
  return files.map(file => `<div class="project-report-file">
    ${file.available ? `<button type="button" class="text-button project-delivery-open" data-project-delivered="${esc(file.id)}" data-user-content>${esc(file.name)}.${esc(file.format.toLowerCase())}</button>
      <button type="button" class="text-button" data-project-reveal="${esc(file.id)}">${t('在文件夹中显示', 'Show in folder')}</button>`
    : `<span data-user-content>${esc(file.name || t('文件已移除', 'File was removed'))}</span>`}
  </div>`).join('');
}

export async function loadProjectReports(project, detail, reopen) {
  const sources = detail.querySelector('[data-project-report-source]');
  const history = detail.querySelector('[data-project-report-history]');
  try {
    const report = await native('projectSpreadsheetState', { projectId: project.id });
    if (!detail.isConnected || state.isPrivate) return;
    if (report.sources.length) {
      sources.innerHTML = `<section class="project-report-panel" aria-labelledby="project-report-title">
        <div class="project-section-heading"><h3 id="project-report-title">${t('表格联动', 'Linked spreadsheets')}</h3>
          <button type="button" class="button primary" data-project-report-new>${t('交付下一期', 'Deliver next edition')}</button></div>
        ${sourceRows(report.sources)}</section>`;
      sources.querySelector('[data-project-report-new]').onclick = () => openPeriodForm(project, report.sources, reopen);
    }
    history.innerHTML = report.periods.map((period, index) => `<section class="project-report-period" data-project-period="${esc(period.operationId)}">
      <div class="project-section-heading"><h4 data-user-content>${esc(period.label)}</h4>
        ${index === 0 ? `<button type="button" class="text-button" data-project-report-undo="${esc(period.operationId)}">${t('撤销本期', 'Undo edition')}</button>` : ''}</div>
      <p class="dialog-description" data-user-content>${esc(sourceName(period.source))}</p>
      ${deliveredRows(period.files)}<p class="project-report-error" role="alert"></p></section>`).join('');
    if (report.originals.length) history.insertAdjacentHTML('beforeend', `<section class="project-report-period">
      <h4>${t('更新前的成果', 'Original deliverables')}</h4>${deliveredRows(report.originals)}</section>`);
    if (report.periods.length) sources.after(history.parentElement);
    const undo = history.querySelector('[data-project-report-undo]');
    if (undo) undo.onclick = async () => {
      undo.disabled = true;
      try {
        await native('operationUndo', { id: undo.dataset.projectReportUndo });
        await refresh();
        await reopen(detail);
        toast(t('已撤销本期交付。', 'Edition undone.'));
      } catch (error) {
        undo.disabled = false;
        undo.closest('section').querySelector('[role=alert]').textContent = I18n.text(error.message);
      }
    };
  } catch (error) {
    if (detail.isConnected) sources.textContent = I18n.text(error.message);
  }
}

function localDate() {
  const now = new Date();
  const twoDigits = number => String(number).padStart(2, '0');
  return `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`;
}

function workbookOptions(selected) {
  const books = state.items.filter(item => item.ext === 'XLSX' || item.ext === 'CSV');
  books.sort((a, b) => String(b.added || '').localeCompare(String(a.added || '')));
  return `<option value="">${t('选择本期表格', 'Select the current spreadsheet')}</option>` + books.map(item =>
    `<option value="${esc(item.id)}" ${item.id === selected ? 'selected' : ''}>${esc(item.name)} · ${esc(item.ext)}</option>`).join('');
}

function openPeriodForm(project, sources, reopen, values = {}) {
  showSmall(`<form class="sheet-link-form project-report-form" data-project-report-form aria-labelledby="report-form-title">
    <h2 id="report-form-title">${t('交付下一期', 'Deliver next edition')}</h2><p class="dialog-description" data-user-content>${esc(project.name)}</p>
    <label>${t('本期名称', 'Edition name')}<input name="label" maxlength="48" required value="${esc(values.label || localDate())}"></label>
    <label>${t('当前关联的表格', 'Currently linked spreadsheet')}<select name="sourceId">${sources.map(({ file }) =>
      `<option value="${esc(file.id)}" ${file.id === values.sourceId ? 'selected' : ''}>${esc(sourceName(file))}</option>`).join('')}</select></label>
    <label>${t('本期使用的表格', 'Spreadsheet for this edition')}<select name="nextSourceId" required>${workbookOptions(values.nextSourceId)}</select></label>
    <button type="button" class="text-button project-report-import" data-project-report-import>${t('导入表格…', 'Import spreadsheet…')}</button>
    <p class="project-report-error" role="alert"></p>
    <div class="document-form-actions"><button type="button" class="text-button" data-project-open="${esc(project.id)}">${t('返回项目', 'Back to project')}</button>
      <button type="submit" class="button primary">${t('预览差异', 'Preview changes')}</button></div>
  </form>`);
  const form = $('[data-project-report-form]');
  const message = form.querySelector('[role=alert]');
  const preview = form.querySelector('[type=submit]');
  const importer = form.querySelector('[data-project-report-import]');
  form.elements.nextSourceId.focus();
  importer.onclick = async () => {
    const before = new Set(state.items.map(item => item.id));
    importer.disabled = preview.disabled = true;
    try {
      const imported = await importItems('importFiles');
      if (!imported || !form.isConnected) return;
      const added = state.items.filter(item => !before.has(item.id) && (item.ext === 'XLSX' || item.ext === 'CSV'));
      form.elements.nextSourceId.innerHTML = workbookOptions(added.length === 1 ? added[0].id : form.elements.nextSourceId.value);
      form.elements.nextSourceId.focus();
    } catch (error) {
      message.textContent = I18n.text(error.message);
    } finally {
      importer.disabled = preview.disabled = false;
    }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (preview.disabled) return;
    const args = { projectId: project.id, ...Object.fromEntries(new FormData(form)) };
    importer.disabled = preview.disabled = true;
    message.textContent = '';
    try {
      const plan = await native('projectSpreadsheetPreview', args);
      if (form.isConnected) openPeriodReview(project, plan, args, reopen, () => openPeriodForm(project, sources, reopen, args));
    } catch (error) {
      message.textContent = I18n.text(error.message);
    } finally {
      importer.disabled = preview.disabled = false;
    }
  };
}

function openPeriodReview(project, plan, args, reopen, back) {
  showSmall(`<section class="project-report-review" data-project-report-review aria-labelledby="report-review-title">
    <h2 id="report-review-title">${t('核对本期变更', 'Review changes for this edition')}</h2>
    <p class="dialog-description" data-user-content>${esc(project.name)}</p>
    <dl class="project-report-context"><dt>${t('本期名称', 'Edition name')}</dt><dd data-user-content>${esc(plan.label)}</dd>
      <dt>${t('当前来源', 'Previous source')}</dt><dd data-user-content>${esc(sourceName(plan.source))}</dd>
      <dt>${t('本期来源', 'Source for this edition')}</dt><dd data-user-content>${esc(sourceName(plan.nextSource))}</dd></dl>
    <div class="sheet-link-results" tabindex="0" role="region" aria-label="${t('前后差异', 'Before and after')}">${renderSheetChanges(plan.changes)}</div>
    <p class="project-report-error" role="alert"></p>
    <div class="document-form-actions"><button type="button" class="text-button" data-project-report-back>${t('返回选表', 'Back to selection')}</button>
      <button type="button" class="button primary" data-project-report-apply>${t('生成本期文件', 'Create this edition’s files')}</button></div>
  </section>`);
  const review = $('[data-project-report-review]');
  const previous = review.querySelector('[data-project-report-back]');
  const apply = review.querySelector('[data-project-report-apply]');
  review.querySelector('[role=region]').focus();
  previous.onclick = back;
  apply.onclick = async () => {
    previous.disabled = apply.disabled = true;
    try {
      await native('projectSpreadsheetDeliver', { ...args, signature: plan.signature });
      await refresh();
      if (review.isConnected) await reopen(review);
      toast(t('本期文件已加入项目交付记录。', 'Files added to project deliveries.'));
    } catch (error) {
      previous.disabled = apply.disabled = false;
      review.querySelector('[role=alert]').textContent = I18n.text(error.message);
    }
  };
}
