import { currentReportSource, isReportWorkbook } from './project-reports.mjs';

const t = value => I18n.text(value);
let current = null;
let request = null;
const hidden = '<section class="agent-recent-project" hidden></section>';

async function readRecentProject() {
  const { spaces } = await native('workspaceState');
  const projects = (spaces || []).filter(project => project?.kind === 'project' && project.status !== 'done');
  projects.sort((a, b) => String(b.updated || b.created || '').localeCompare(String(a.updated || a.created || '')));
  const project = projects[0];
  if (!project) return null;

  const materials = (project.members || []).map(byId).filter(Boolean);
  const artifacts = (project.artifacts || []).map(byId).filter(Boolean);
  const report = artifacts.length && Kok.enabled('documents')
    ? await native('projectSpreadsheetState', { projectId: project.id }).catch(() => null)
    : null;
  return { project, materials, artifacts, report };
}

function load(paint) {
  if (request) return;
  const pending = readRecentProject().catch(() => null);
  request = pending;
  pending.then(result => {
    if (request !== pending || state.isPrivate) return;
    current = result;
    paint();
  }).catch(fail);
}

function invalidate(clear = false) {
  request = null;
  if (clear) current = null;
}

function view(visible) {
  if (!visible || !current) return { html: hidden, showing: false };
  const { project, materials, artifacts, report } = current;
  const books = materials.filter(isReportWorkbook);
  const sources = report?.sources || [];
  const source = currentReportSource(report);
  const edition = report?.periods[0];
  const files = edition ? edition.files : sources.flatMap(row => row.bindings);
  const formats = [...new Set(files.map(file => file.format || file.ext).filter(Boolean))].join(' / ');
  const sourceCount = sources.length || books.length;
  const sourceLabel = t(sourceCount ? '当前来源' : '项目资料');
  let sourceText = materials[0]?.name || t('还没有资料');
  if (materials.length > 1) sourceText = t('{count} 份资料').replace('{count}', materials.length);
  if (sourceCount === 1 && books.length) sourceText = books[0].name;
  if (sourceCount > 1) sourceText = t('{count} 份来源表格').replace('{count}', sourceCount);
  if (source) sourceText = source.available ? source.name : [source.name, t('文件已移除')].filter(Boolean).join(' · ');
  const lastLabel = edition || !artifacts.length ? t('上次交付') : t('已有成果');
  const lastValue = edition ? [edition.label, formats].filter(Boolean).join(' · ') : formats || artifacts.at(-1)?.name || t('暂无交付记录');
  const sourceAction = source?.available ? ` data-agent-report-source="${esc(source.id)}"` : '';
  const action = sourceAction ? t('交付下一期') : t('打开项目');
  return {
    showing: true,
    html: `<section class="agent-recent-project" aria-labelledby="agent-recent-project-title">
      <div class="agent-recent-heading">
        <div class="agent-recent-icon" aria-hidden="true">${glyph('layers')}</div>
        <div><p>${t('最近项目')}</p><h1 id="agent-recent-project-title" data-user-content>${esc(project.name || t('未命名项目'))}</h1></div>
      </div>
      <dl class="agent-recent-facts">
        <div><dt>${sourceLabel}</dt><dd data-user-content>${esc(sourceText)}</dd></div>
        <div><dt>${lastLabel}</dt><dd data-user-content>${esc(lastValue)}</dd></div>
      </dl>
      <button class="button primary agent-recent-action" type="button" data-agent-open-project="${esc(project.id)}"${sourceAction}>${esc(action)}${svg('arrow')}</button>
    </section>`
  };
}

export const AgentProjectHome = Object.freeze({ load, invalidate, view });
