import { renderSheetChanges } from './spreadsheet-links.mjs';
import { bindExcelIntake, excelIntakePanel } from './excel-desktop.mjs';
import { openProjectReportSkill, reportSkillLabel } from './project-report-skill.mjs';

const t = (zh, en) => I18n.language === 'en' ? en : zh;
const missingSource = () => t('来源表格已移除', 'Source spreadsheet was removed');
const sourceName = file => file.name || missingSource();

export const isReportWorkbook = item => item?.ext === 'XLSX' || item?.ext === 'CSV';
const isWebWorkbook = item => item?.sourceInfo?.kind === 'table';
const isExcelSnapshot = item => item?.sourceInfo?.kind === 'excel';

function workbookOrigin(id) {
  const item = byId(id);
  const excel = isExcelSnapshot(item);
  if (!excel && !isWebWorkbook(item)) return '';
  const { url, captured, workbook, sheet, range } = item.sourceInfo;
  const date = new Date(captured);
  return `<small class="project-workbook-origin"><span>${excel ? t('Excel 选区', 'Excel selection') : t('网页取表', 'Web capture')}</span>
    <span data-user-content>${esc(excel ? workbook + ' · ' + sheet + '!' + range : url)}</span>
    ${Number.isNaN(date.getTime()) ? '' : `<time datetime="${esc(captured)}" data-user-content>${esc(date.toLocaleString())}</time>`}</small>`;
}

export function currentReportSource(report) {
  if (!report?.sources.length) return null;
  const lastSourceId = report.periods[0]?.source.id;
  return report.sources.find(({ file }) => file.id === lastSourceId)?.file
    || (report.sources.length === 1 ? report.sources[0].file : null);
}

export function pairedReportSources(report) {
  return report.sources.filter(({ bindings }) => ['DOCX', 'PPTX'].every(format => bindings.some(binding => binding.ext === format)));
}

export function firstReportProject() {
  return {
    title: t('新建客户周报', 'New client update'),
    intro: t('选一份本期表格。可以一并选入会议纪要或进展记录。', 'Choose this week’s spreadsheet. Add meeting notes or progress records if you have them.'),
    materialLabel: t('本期资料', 'Files for this week'),
    workbookRequired: t('请选择至少一份 XLSX 或 CSV 表格。', 'Select at least one XLSX or CSV spreadsheet.'),
    save: t('保存并起草', 'Save and draft'),
    goal: t('持续交付可更新的客户周报和演示', 'Keep delivering a client update and slide deck that can be refreshed'),
    prompt: t(
      '用项目资料写首期客户周报。按所需选区读取本期表格，参考已选会议纪要或进展记录，说明本期进展、风险或待确认事项以及下一步。生成一份可编辑的 Word（DOCX）和一份简洁的 PowerPoint（PPTX）。把两份文件的关键数字绑定到原工作表，PowerPoint 还要包含可编辑图表，图表也绑定到同一表格。请选择有明确表头和标签的选区。缺少依据的信息标为待确认。分别给我预览和确认实际文件。',
      'Write the first weekly client update from this project. Read the needed spreadsheet ranges and use the selected meeting notes or progress records. Cover progress, risks or open questions, and next actions. Create an editable Word report (DOCX) and a concise PowerPoint deck (PPTX). Bind each file’s key figures to the source worksheet and include an editable chart linked to the same workbook. Choose a range with headers and labels. Mark unsupported details as open questions. Let me review and approve each file.'
    )
  };
}

function sourceRows(sources) {
  return sources.map(({ file, bindings }) => {
    const name = file.available
      ? `<button type="button" class="text-button project-delivery-open" data-project-item="${esc(file.id)}" data-user-content>${esc(file.name)}</button>`
      : `<span data-user-content>${esc(sourceName(file))}</span>`;
    return `<div class="project-report-source-row">${name}${workbookOrigin(file.id)}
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

export async function loadProjectReports(project, detail, reopen, requestedSourceId) {
  const sources = detail.querySelector('[data-project-report-source]');
  const history = detail.querySelector('[data-project-report-history]');
  try {
    const report = await native('projectSpreadsheetState', { projectId: project.id });
    const dialog = detail.closest('dialog');
    if (!detail.isConnected || !dialog?.open || dialog.inert || state.isPrivate) return;
    const current = currentReportSource(report);
    const skillSource = currentReportSource({ ...report, sources: pairedReportSources(report) });
    const skillButton = skillSource || report.skill
      ? `<button type="button" class="text-button" data-project-report-skill>${t('周报技能', 'Weekly report skill')}</button>` : '';
    const next = report.sources.length ? `<button type="button" class="button primary" data-project-report-new>${t('交付下一期', 'Deliver next edition')}</button>` : '';
    sources.innerHTML = `<section class="project-report-panel" aria-labelledby="project-report-title">
      <div class="project-section-heading"><h3 id="project-report-title">${t('表格联动', 'Linked spreadsheets')}</h3>
        <div class="project-report-buttons"><button type="button" class="text-button" data-project-template>${t('沿用 Word / PPT', 'Reuse Word / PPT')}</button>${skillButton}${next}</div></div>
      ${sourceRows(report.sources)}</section>`;
    sources.querySelector('[data-project-template]').onclick = () => openTemplateForm(project, reopen, { sourceId: current?.available ? current.id : '' });
    const deliver = sources.querySelector('[data-project-report-new]');
    if (deliver) deliver.onclick = () => openPeriodForm(project, report.sources, reopen, { sourceId: current?.id });
    const editSkill = sources.querySelector('[data-project-report-skill]');
    if (editSkill) editSkill.onclick = () => openProjectReportSkill(project, report, skillSource, reopen);
    history.innerHTML = report.periods.map((period, index) => `<section class="project-report-period" data-project-period="${esc(period.operationId)}">
      <div class="project-section-heading"><h4 data-user-content>${esc(period.label)}</h4>
        ${index === 0 ? `<button type="button" class="text-button" data-project-report-undo="${esc(period.operationId)}">${t('撤销本期', 'Undo edition')}</button>` : ''}</div>
      <p class="dialog-description" data-user-content>${esc(sourceName(period.source))}</p>${workbookOrigin(period.source.id)}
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
    if (current?.available && current.id === requestedSourceId) {
      openPeriodForm(project, report.sources, reopen, { sourceId: current.id });
    }
  } catch (error) {
    if (detail.isConnected) sources.textContent = I18n.text(error.message);
  }
}

export function reportDate() {
  const now = new Date();
  const twoDigits = number => String(number).padStart(2, '0');
  return `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`;
}

function workbookOptions(selected) {
  const books = state.items.filter(isReportWorkbook);
  books.sort((a, b) => String(b.added || '').localeCompare(String(a.added || '')));
  return `<option value="">${t('选择本期表格', 'Select the current spreadsheet')}</option>` + books.map(item =>
    `<option value="${esc(item.id)}" ${item.id === selected ? 'selected' : ''}>${esc(item.name)} · ${isWebWorkbook(item) ?
      t('网页表格', 'Web table') : isExcelSnapshot(item) ? t('Excel 选区', 'Excel selection') : esc(item.ext)}</option>`).join('');
}

Kok.on('libraryRefreshed', () => {
  const form = $('[data-project-report-form]');
  if (!form) return;
  const select = form.elements.nextSourceId;
  const currentIds = [...select.options].map(option => option.value).filter(Boolean);
  const webBooks = state.items.filter(item => isReportWorkbook(item) && isWebWorkbook(item));
  const newWebBook = webBooks.some(item => !currentIds.includes(item.id));
  if (!newWebBook) return;
  select.innerHTML = workbookOptions(select.value);
  form.querySelector('[data-project-capture-status]').textContent = t('已收到网页表格，可从本期表格列表选择。', 'A web table is ready to select for this edition.');
}, { module: 'workspace', normalOnly: true });

const isOfficeTemplate = item => (item?.ext === 'DOCX' && Kok.enabled('documents')) || (item?.ext === 'PPTX' && Kok.enabled('presentations'));

function templateOptions(selected) {
  const templates = state.items.filter(isOfficeTemplate).sort((a, b) => String(b.added || '').localeCompare(String(a.added || '')));
  return `<option value="">${t('选择一份文件', 'Select a file')}</option>` + templates.map(item =>
    `<option value="${esc(item.id)}" ${selected === item.id ? 'selected' : ''}>${esc(item.name)} · ${esc(item.ext)}</option>`).join('');
}

function openTemplateForm(project, reopen, values) {
  const books = (project.members || []).map(byId).filter(isReportWorkbook);
  const sourceId = values.sourceId || (books.length === 1 ? books[0].id : '');
  showSmall(`<form class="sheet-link-form" data-project-template-form aria-labelledby="project-template-title">
    <h2 id="project-template-title">${t('沿用 Word / PPT', 'Reuse Word / PPT')}</h2>
    <p class="dialog-description">${t('在 Word 正文或 PPT 幻灯片的取值位置，完整粘贴形如', 'Paste a complete marker such as')} <code>{{sheet:Sheet1!B4}}</code> ${t('的标记。选择模板和表格，kok 会用单元格的值生成项目副本。', 'in Word body text or on a PowerPoint slide. Select the file and workbook to populate a project copy.')}</p>
    <label>${t('现有文件', 'Existing file')}<select name="templateId" required>${templateOptions(values.templateId)}</select></label>
    <label>${t('数据来源', 'Data source')}<select name="sourceId" required>${workbookOptions(sourceId)}</select></label>
    <button type="button" class="text-button project-report-import" data-project-template-import>${t('导入文件…', 'Import files…')}</button>
    <p class="project-report-error" role="alert"></p>
    <div class="document-form-actions"><button type="button" class="text-button" data-project-open="${esc(project.id)}">${t('返回项目', 'Back to project')}</button>
      <button type="submit" class="button primary">${t('预览填入的值', 'Preview values')}</button></div>
  </form>`);
  const form = $('[data-project-template-form]');
  const importer = form.querySelector('[data-project-template-import]');
  const preview = form.querySelector('[type=submit]');
  const message = form.querySelector('[role=alert]');
  const template = form.elements.templateId;
  const source = form.elements.sourceId;
  template.focus();
  importer.onclick = async () => {
    const before = new Set(state.items.map(item => item.id));
    importer.disabled = preview.disabled = true;
    try {
      if (!await importItems('importFiles') || !form.isConnected) return;
      const added = state.items.filter(item => !before.has(item.id));
      const templates = added.filter(isOfficeTemplate);
      const workbooks = added.filter(isReportWorkbook);
      template.innerHTML = templateOptions(templates.length === 1 ? templates[0].id : template.value);
      source.innerHTML = workbookOptions(workbooks.length === 1 ? workbooks[0].id : source.value);
      template.focus();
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
      const plan = await native('projectTemplatePreview', args);
      if (form.isConnected) openTemplateReview(project, plan, args, reopen);
    } catch (error) {
      message.textContent = I18n.text(error.message);
    } finally {
      importer.disabled = preview.disabled = false;
    }
  };
}

function openTemplateReview(project, plan, args, reopen) {
  showSmall(`<section class="project-report-review" data-project-template-review aria-labelledby="project-template-review-title">
    <h2 id="project-template-review-title">${t('核对模板取值', 'Review template values')}</h2>
    <p class="dialog-description" data-user-content>${esc(plan.template.name)} · ${esc(plan.source.name)}</p>
    <div class="sheet-link-results" tabindex="0" role="region" aria-label="${t('填入的值', 'Populated values')}">${renderSheetChanges(plan.changes)}</div>
    <p class="project-report-error" role="alert"></p>
    <div class="document-form-actions"><button type="button" class="text-button" data-template-back>${t('返回选文件', 'Back to selection')}</button>
      <button type="button" class="button primary" data-template-apply>${t('生成联动副本', 'Create linked copy')}</button></div>
  </section>`);
  const review = $('[data-project-template-review]');
  const back = review.querySelector('[data-template-back]');
  const apply = review.querySelector('[data-template-apply]');
  review.querySelector('[role=region]').focus();
  back.onclick = () => openTemplateForm(project, reopen, args);
  apply.onclick = async () => {
    back.disabled = apply.disabled = true;
    try {
      await native('projectTemplateApply', { ...args, signature: plan.signature });
      await refresh();
      if (review.isConnected) await reopen(review);
      toast(t('联动副本已加入项目。', 'Linked copy added to the project.'));
    } catch (error) {
      back.disabled = apply.disabled = false;
      review.querySelector('[role=alert]').textContent = I18n.text(error.message);
    }
  };
}

function rebindRows(source, saved = []) {
  const rows = new Map(source?.bindings.map(row => [row.id, row]) || []);
  return [...rows.values()].map(row => {
    const mapping = saved.find(candidate => candidate.id === row.id) || row;
    return `<div class="project-report-rebind-row" data-report-binding="${esc(row.id)}" data-sheet="${esc(row.sheet)}" data-range="${esc(row.range)}">
      <b data-user-content>${esc(row.name)} · ${esc(row.sheet)}!${esc(row.range)}</b>
      <label>${t('工作表', 'Worksheet')}<input data-rebind-sheet value="${esc(mapping.sheet)}" maxlength="31" required></label>
      <label>${t('单元格或选区', 'Cell or range')}<input data-rebind-range value="${esc(mapping.range)}" maxlength="32" required></label>
    </div>`;
  }).join('');
}

function openPeriodForm(project, sources, reopen, values = {}, delivery = {}) {
  const suggestedLabel = (id, sourceId) => delivery.skill
    ? reportSkillLabel(delivery.skill, byId(id), reportDate(), id === sourceId) : reportDate();
  let automaticLabel = suggestedLabel(values.nextSourceId, values.sourceId);
  showSmall(`<form class="sheet-link-form project-report-form" data-project-report-form aria-labelledby="report-form-title">
    <h2 id="report-form-title">${t('交付下一期', 'Deliver next edition')}</h2><p class="dialog-description" data-user-content>${esc(project.name)}</p>
    <label>${t('本期名称', 'Edition name')}<input name="label" maxlength="48" required value="${esc(values.label || automaticLabel)}"></label>
    <label>${t('当前关联的表格', 'Currently linked spreadsheet')}<select name="sourceId">${sources.map(({ file }) =>
      `<option value="${esc(file.id)}" ${file.id === values.sourceId ? 'selected' : ''}>${esc(sourceName(file))}</option>`).join('')}</select></label>
    <label>${t('本期使用的表格', 'Spreadsheet for this edition')}<select name="nextSourceId" required>${workbookOptions(values.nextSourceId)}</select></label>
    <div data-project-capture-origin>${workbookOrigin(values.nextSourceId)}</div>
    <button type="button" class="text-button project-report-import" data-project-report-import>${t('导入表格…', 'Import spreadsheet…')}</button>
    <details class="project-web-intake">
      <summary>${t('从网页取表', 'Import from a web page')}</summary>
      <p class="dialog-description">${t('在当前网页打开已配对的 kok 扩展。选择并确认「导入网页表格」后，可在上方选用保存的 Excel 文件。工作表名为 Sheet1。',
        'Open the paired kok extension on a page. Preview and save a web table, then select the Excel file above. Its worksheet is named Sheet1.')}</p>
    </details>
    ${excelIntakePanel()}
    <p data-project-capture-status role="status"></p>
    <details data-project-report-rebind ${values.rebind?.length ? 'open' : ''}>
      <summary>${t('修正本期引用位置', 'Adjust linked ranges for this edition')}</summary>
      <div class="project-report-rebind-list"></div>
    </details>
    <p class="project-report-error" role="alert">${esc(values.notice || '')}</p>
    <div class="document-form-actions"><button type="button" class="text-button" data-project-open="${esc(project.id)}">${t('返回项目', 'Back to project')}</button>
      <button type="submit" class="button primary">${t('预览差异', 'Preview changes')}</button></div>
  </form>`);
  const form = $('[data-project-report-form]');
  const message = form.querySelector('[role=alert]');
  const preview = form.querySelector('[type=submit]');
  const importer = form.querySelector('[data-project-report-import]');
  const repair = form.querySelector('.project-report-rebind-list');
  const updateLocations = (saved = []) => { repair.innerHTML = rebindRows(sources.find(row => row.file.id === form.elements.sourceId.value), saved); };
  form.elements.sourceId.onchange = () => updateLocations();
  updateLocations(values.rebind);
  const nextSource = form.elements.nextSourceId;
  const showOrigin = () => {
    if (delivery.skill) {
      const label = suggestedLabel(nextSource.value, form.elements.sourceId.value);
      if (form.elements.label.value === automaticLabel) form.elements.label.value = label;
      automaticLabel = label;
    }
    form.querySelector('[data-project-capture-origin]').innerHTML = workbookOrigin(nextSource.value);
  };
  nextSource.onchange = showOrigin;
  nextSource.focus();
  bindExcelIntake(form, async item => {
    await refresh();
    if (!form.isConnected || !form.closest('dialog')?.open) return;
    nextSource.innerHTML = workbookOptions(item.id);
    showOrigin();
    nextSource.focus();
  });
  importer.onclick = async () => {
    const before = new Set(state.items.map(item => item.id));
    importer.disabled = preview.disabled = true;
    try {
      const imported = await importItems('importFiles');
      if (!imported || !form.isConnected) return;
      const added = state.items.filter(item => !before.has(item.id) && isReportWorkbook(item));
      nextSource.innerHTML = workbookOptions(added.length === 1 ? added[0].id : nextSource.value);
      showOrigin();
      nextSource.focus();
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
    if (values.skillRevision) args.skillRevision = values.skillRevision;
    args.rebind = [...repair.querySelectorAll('[data-report-binding]')].flatMap(row => {
      const sheet = row.querySelector('[data-rebind-sheet]').value;
      const range = row.querySelector('[data-rebind-range]').value.trim().toUpperCase();
      return sheet === row.dataset.sheet && range === row.dataset.range ? [] : [{ id: row.dataset.reportBinding, sheet, range }];
    });
    importer.disabled = preview.disabled = true;
    message.textContent = '';
    try {
      const plan = await native('projectSpreadsheetPreview', args);
      if (form.isConnected) openPeriodReview(project, plan, args, reopen, () => openPeriodForm(project, sources, reopen, args, delivery), delivery);
    } catch (error) {
      message.textContent = I18n.text(error.message);
    } finally {
      importer.disabled = preview.disabled = false;
    }
  };
}

export function openAgentReport(project, proposal, delivery) {
  const choose = () => openPeriodForm(project, proposal.sources, null, proposal.values, delivery);
  if (proposal.plan) openPeriodReview(project, proposal.plan, proposal.args, null, choose, delivery);
  else choose();
}

function openPeriodReview(project, plan, args, reopen, back, delivery = {}) {
  showSmall(`<section class="project-report-review" data-project-report-review aria-labelledby="report-review-title">
    <h2 id="report-review-title">${t('核对本期变更', 'Review changes for this edition')}</h2>
    <p class="dialog-description" data-user-content>${esc(project.name)}</p>
    <dl class="project-report-context">${delivery.skill ? `<dt>${t('周报技能', 'Weekly report skill')}</dt><dd data-user-content>${esc(delivery.skill.name)}</dd>` : ''}
      <dt>${t('本期名称', 'Edition name')}</dt><dd data-user-content>${esc(plan.label)}</dd>
      <dt>${t('当前来源', 'Previous source')}</dt><dd data-user-content>${esc(sourceName(plan.source))}</dd>
      <dt>${t('本期来源', 'Source for this edition')}</dt><dd><span data-user-content>${esc(sourceName(plan.nextSource))}</span>${workbookOrigin(plan.nextSource.id)}</dd></dl>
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
    const alert = review.querySelector('[role=alert]');
    alert.textContent = '';
    let operation;
    try {
      delivery.beforeApply?.();
      operation = await native('projectSpreadsheetDeliver', { ...args, signature: plan.signature });
    } catch (error) {
      previous.disabled = apply.disabled = false;
      alert.textContent = I18n.text(error.message);
      return;
    }
    try {
      if (delivery.onApplied) {
        await delivery.onApplied(operation.operationId, plan);
        if (review.isConnected) await closeSmall();
        return;
      }
      await refresh();
      if (review.isConnected) await reopen(review);
      toast(t('本期文件已加入项目交付记录。', 'Files added to project deliveries.'));
    } catch (error) {
      alert.textContent = I18n.text(error.message);
    }
  };
}
