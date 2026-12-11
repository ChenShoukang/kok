const t = (zh, en) => I18n.language === 'en' ? en : zh;

export function workbookEdition(item) {
  const match = /^(.*?)[\s·_.-]*(第\s*\d{1,5}\s*[期周]|(?:week|edition)\s+\d{1,5}|20\d{2}[-_.年]\d{1,2}[-_.月]\d{1,2}日?)$/i.exec(item?.name?.trim() || '');
  if (!match || !match[1]) return null;
  const parts = match[2].match(/\d+/g).map(Number);
  return { family: match[1].trim(), dated: parts.length === 3,
    order: parts.reduce((value, part) => value * 100 + part, 0), label: match[2].trim() };
}

export function reportSkillLabel(skill, workbook, date, sameSource) {
  let label = date;
  if (skill?.labelStyle === 'workbook' && workbook?.name) label = workbook.name;
  else if ((!skill || skill.labelStyle === 'period') && !sameSource) label = workbookEdition(workbook)?.label || date;
  return [skill?.prefix, label].filter(Boolean).join(' · ').slice(0, 48).replace(/[\uD800-\uDBFF]$/, '');
}

const sourceRules = () => [
  ['series', t('关联表同目录、指定系列', 'Linked spreadsheet folder and named series')],
  ['project', t('只找项目资料中的新表格', 'New spreadsheets in the project')],
  ['current', t('沿用当前关联表格', 'Reuse the currently linked spreadsheet')]
];
const labelStyles = () => [
  ['period', t('表格文件名里的期数或日期', 'Period or date in the workbook name')],
  ['date', t('交付当天的日期', 'Delivery date')],
  ['workbook', t('表格名称', 'Workbook name')]
];
const options = (rows, selected) => rows.map(([value, label]) =>
  `<option value="${value}"${value === selected ? ' selected' : ''}>${label}</option>`).join('');

export function openProjectReportSkill(project, report, source, reopen) {
  const series = workbookEdition(source)?.family || '';
  const skill = report.skill || { name: t('续做周报', 'Continue weekly report'), sourceRule: series ? 'series' : 'project',
    series, labelStyle: 'period', prefix: '' };
  showSmall(`<form class="sheet-link-form" data-project-report-skill-form aria-labelledby="report-skill-title">
    <h2 id="report-skill-title">${t('周报技能', 'Weekly report skill')}</h2>
    <label>${t('技能名称', 'Skill name')}<input name="name" value="${esc(skill.name)}" maxlength="48" required></label>
    <label>${t('选表规则', 'Spreadsheet rule')}<select name="sourceRule">${options(sourceRules(), skill.sourceRule)}</select></label>
    <label data-report-skill-series>${t('表格系列名称', 'Workbook series')}<input name="series" value="${esc(skill.series)}" maxlength="100" aria-describedby="report-skill-series-hint"></label>
    <small id="report-skill-series-hint">${t('填写期数前的名称，例如「晨湾预算」对应「晨湾预算第4期」。', 'Use the name before the edition suffix. For example, “Client budget” for “Client budget week 4”.')}</small>
    <label>${t('本期命名', 'Edition naming')}<select name="labelStyle">${options(labelStyles(), skill.labelStyle)}</select></label>
    <label>${t('交付名称前缀（可选）', 'Delivery name prefix (optional)')}<input name="prefix" value="${esc(skill.prefix)}" maxlength="24"></label>
    <p class="dialog-description">${t('在项目会话说「续做本期周报」，或输入', 'Say “Continue this weekly report” in the project or enter')} <code>/skill:weekly-report</code>${t('。确认差异后交付 Word 和 PPT 新版。', '. Review the changes to deliver new Word and PowerPoint files.')}</p>
    <p class="project-report-error" role="alert"></p>
    <div class="document-form-actions"><button type="button" class="text-button" data-report-skill-back>${t('返回项目', 'Back to project')}</button>
      <button type="submit" class="button primary">${t('保存技能', 'Save skill')}</button></div>
  </form>`);
  const form = $('[data-project-report-skill-form]');
  const updateSeries = () => {
    const required = form.elements.sourceRule.value === 'series';
    form.querySelector('[data-report-skill-series]').hidden = !required;
    form.querySelector('#report-skill-series-hint').hidden = !required;
    form.elements.series.required = required;
  };
  updateSeries();
  form.elements.sourceRule.onchange = updateSeries;
  form.querySelector('[data-report-skill-back]').onclick = () => reopen(form).catch(fail);
  form.onsubmit = async event => {
    event.preventDefault();
    const save = form.querySelector('[type=submit]');
    if (save.disabled) return;
    save.disabled = true;
    const values = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
    try {
      await native('projectReportSkillSave', { projectId: project.id, revision: report.skillRevision, skill: values });
      if (form.isConnected) await reopen(form);
    } catch (error) {
      form.querySelector('[role=alert]').textContent = I18n.text(error.message);
    } finally { save.disabled = false; }
  };
}
