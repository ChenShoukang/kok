import {currentReportSource, isReportWorkbook, pairedReportSources, reportDate} from './project-reports.mjs';
import {reportSkillLabel, workbookEdition} from './project-report-skill.mjs';
import {renderSheetChanges} from './spreadsheet-links.mjs';

const t = (zh, en) => I18n.language === 'en' ? en : zh;
const reportIntent = /周报|\bweekly\s+(?:client\s+)?(?:report|update)\b/i;
const refreshIntent = /更新|续做|续交|交付|继续(?:做|本期|本周|这周|当前)|\b(?:update|refresh|continue|deliver)\b/i;

export function isWeeklyReportRequest(goal) {
  const request = goal.trim().replace(/(?:不要|别|不必)覆盖原(?:稿|件|文件)|(?:do not|don.t) overwrite the original/gi, '');
  return request.length <= 400 && reportIntent.test(request) && refreshIntent.test(request)
    && !/首期|如何|怎么|能否|是否|不要|暂不|先别|不用|只(?:看|预览)|仅(?:查看|预览)|(?:只|仅|不)(?:更新|改|生成)\s*(?:Word|PPT|演示)|重写|重做|覆盖|删除|发送|发给|邮件|发布|\b(?:how|don.t|do not|preview only|delete|overwrite|send|publish|rewrite)\b/i.test(request);
}

function directoryOf(file) {
  const path = (file?.path || '').replaceAll('\\', '/');
  return path.slice(0, path.lastIndexOf('/') + 1).toLowerCase();
}

function selectWorkbook(project, report, source, goal, attachments) {
  const workbooks = state.items.filter(isReportWorkbook);
  const current = byId(source.id);
  const previousSources = report.usedSourceIds || report.periods.map(period => period.source.id);
  const used = new Set([...report.sources.map(row => row.file.id), ...previousSources]);
  const prior = workbookEdition(current);
  const related = item => {
    const edition = workbookEdition(item);
    return prior && edition?.family.toLowerCase() === prior.family.toLowerCase() && edition.dated === prior.dated;
  };
  const newer = item => related(item) && workbookEdition(item).order > prior.order;
  const eligible = workbooks.filter(item => !used.has(item.id) && (!related(item) || newer(item)));
  const request = goal.toLowerCase();
  if (/\.(?:xlsx|csv)\b/i.test(request)) {
    return workbooks.filter(item => request.includes(`${item.name}.${item.ext}`.toLowerCase()));
  }
  const attached = workbooks.filter(item => attachments.includes(item.id));
  if (attached.length) {
    const other = attached.filter(item => item.id !== source.id);
    const matching = other.filter(newer);
    if (matching.length) return matching;
    return other.length ? other : attached;
  }
  const members = eligible.filter(item => project.members.includes(item.id));
  const folder = directoryOf(current);
  const skill = report.skill;
  if (skill?.sourceRule === 'current') return source.available && current ? [current] : [];
  if (skill?.sourceRule === 'project') return members;
  if (skill?.sourceRule === 'series') {
    if (!folder) return [];
    const family = skill.series.toLowerCase();
    const latest = new Map();
    for (const item of [current, ...previousSources.map(byId)]) {
      const edition = workbookEdition(item);
      if (edition?.family.toLowerCase() === family)
        latest.set(edition.dated, Math.max(edition.order, latest.get(edition.dated) ?? -1));
    }
    return eligible.filter(item => {
      const edition = workbookEdition(item);
      return directoryOf(item) === folder && edition?.family.toLowerCase() === family
        && edition.order > (latest.get(edition.dated) ?? -1);
    });
  }
  const siblings = folder ? eligible.filter(item => newer(item) && directoryOf(item) === folder) : [];
  const linkedSeries = members.filter(newer);
  if (linkedSeries.length) return linkedSeries;
  if (siblings.length) return siblings;
  if (members.length) return members;
  return source.available && current ? [current] : [];
}

export async function prepareWeeklyReport(project, goal, attachments) {
  const report = await native('projectSpreadsheetState', { projectId: project.id });
  const paired = pairedReportSources(report);
  const source = currentReportSource({ ...report, sources: paired });
  if (!source) throw Error(t('请先让这个项目的 Word 和 PPT 共用一个关联表格。', 'Link the project’s Word and PowerPoint files to the same spreadsheet first.'));

  const matches = selectWorkbook(project, report, source, goal, attachments);
  const selection = { skill: report.skill, sources: [paired.find(row => row.file.id === source.id)],
    values: { sourceId: source.id, skillRevision: report.skillRevision } };
  if (matches.length !== 1) {
    selection.values.notice = matches.length
      ? t('找到多份可能的本期表格，请选定本期来源。', 'More than one spreadsheet could be current. Choose the source for this edition.')
      : report.skill
        ? t('按周报技能的规则未找到本期表格，可以在这里选择或导入。', 'No workbook matches the weekly report skill. Choose or import one here.')
        : t('还没找到本期表格，请选择或导入一份。', 'Choose or import this edition’s spreadsheet.');
    return selection;
  }

  const next = matches[0];
  const args = { projectId: project.id, ...selection.values, nextSourceId: next.id,
    label: reportSkillLabel(report.skill, next, reportDate(), next.id === source.id) };
  Object.assign(selection.values, args);
  try {
    const plan = await native('projectSpreadsheetPreview', args);
    if (next.id !== source.id || plan.changes.some(change => change.changed)) return { ...selection, plan, args };
    selection.values.nextSourceId = '';
    delete selection.values.label;
    selection.values.notice = t('关联数据还没有变化，请选择或导入本期表格。', 'The linked values haven’t changed. Choose or import this edition’s spreadsheet.');
  } catch (error) {
    selection.values.notice = I18n.text(error.message);
  }
  return selection;
}

export async function readWeeklyReport(projectId, operationId) {
  const report = await native('projectSpreadsheetState', { projectId });
  const period = report.periods.find(row => row.operationId === operationId);
  if (!period || !['DOCX', 'PPTX'].every(format => period.files.some(file => file.format === format && file.available))) {
    throw Error(t('请打开项目交付记录核对本期文件。', 'Open the project’s delivery history to verify its files.'));
  }
  return period;
}

export function weeklyReportCard(message) {
  const files = (message.files || []).filter(file => byId(file.id));
  return `<article class="agent-result agent-result-artifact" data-agent-weekly-report="${esc(message.status)}">
    <header class="agent-result-head"><span class="agent-result-status" data-state="${message.status === 'completed' ? 'done' : 'partial'}">
      <span>${message.status === 'completed' ? t('已交付', 'Delivered') : t('已保存，待核对', 'Saved, pending verification')}</span></span>
      <h3 data-user-content>${esc(message.label)}</h3></header>
    <p class="agent-result-summary">${message.skillName ? `<span data-user-content>${esc(message.skillName)}</span> · ` : ''}${t('本期来源', 'Spreadsheet for this edition')} · <span data-user-content>${esc(message.source || '')}</span>${message.error ? ` · ${esc(message.error)}` : ''}</p>
    <div class="agent-result-actions">${files.map(file => `<button type="button" class="button secondary" data-agent-open-item="${esc(file.id)}" title="${esc(file.name)}">
      ${file.format === 'DOCX' ? t('打开 Word', 'Open Word') : t('打开 PPT', 'Open PowerPoint')}</button>`).join('')}
      <button type="button" class="text-button" data-agent-open-project="${esc(message.projectId)}">${t('项目交付记录', 'Project delivery history')}</button></div>
    ${message.changes?.length ? `<details><summary>${t('查看差异', 'View changes')}</summary><div class="sheet-link-results">${renderSheetChanges(message.changes)}</div></details>` : ''}
  </article>`;
}
