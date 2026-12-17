import { artifactType, projectArtifacts, prepareArtifactRevision } from './project-artifact-sources.mjs';

const t = (zh, en) => I18n.language === 'en' ? en : zh;
const valid = id => /^[a-f0-9]{32}$/.test(id || '');

function revisionTargets(project, format) {
  return (project?.changes || []).filter(row => valid(row.id) && row.editableFormat === format && row.sourceIds?.length);
}

export function showProposalCorrection(message, submit) {
  const sheet = message.tool === 'edit_spreadsheet';
  const format = sheet ? 'XLSX' : 'DOCX';
  const prefix = t(sheet ? '只调整表格。' : '只调整文档正文。', 'Adjust only the ' + format + ' file. ');
  showSmall(`<form id="pair-adjust-form">
    <h2>${t('只调整这份预览','Revise this preview only')} · ${format}</h2>
    <label>${t('新的要求','Updated instructions')}<textarea required rows="3" maxlength="${2000-prefix.length}"></textarea></label>
    <p class="dialog-description">${t('另一份预览仍需单独确认。处理完另一份预览后，kok 会按新要求重新准备这份修改。','The other preview still needs a separate decision. After that, kok will prepare this change again.')}</p>
    <div class="document-form-actions">
      <button class="text-button" type="button">${t('取消','Cancel')}</button>
      <button class="button primary" type="submit">${t('更新要求','Update instructions')}</button>
    </div></form>`);
  const form = document.getElementById('pair-adjust-form');
  form.querySelector('button').onclick = () => closeSmall();
  form.onsubmit = async event => {
    event.preventDefault();
    const text = form.querySelector('textarea').value.trim();
    if (!text || form.inert) return;
    form.inert = true;
    try {
      await submit(prefix + text);
      if (form.isConnected) await closeSmall();
    } catch (error) { form.inert = false; fail(error); }
  };
}

export function showPairedRevision(message, start) {
  const project = message.result.project;
  const select = format => {
    const rows = revisionTargets(project, format);
    return `<label>${format}<select name="${format}" required>
      ${rows.length > 1 ? '<option value="">' + t('请选择','Choose a file') + '</option>' : ''}
      ${rows.map(row => `<option value="${row.id}">${esc(row.name)} · ${row.id.slice(-6)}</option>`).join('')}
    </select></label>`;
  };
  const prompt = t('对照最新资料，修改文档正文和表格单元格。逐项给我看差异，其他文件保持原样。',
    'Compare with current sources. Edit the Word document and spreadsheet cells. Show each change for approval. Keep other files unchanged.');
  showSmall(`<form id="project-pair-form">
    <h2>${t('在这个任务中修订两份文件','Revise two files in this task')}</h2>
    <p class="dialog-description" data-user-content>${esc(project.name)}</p>
    ${select('DOCX')} ${select('XLSX')}
    <label>${t('修订要求','Instructions')}<textarea name="goal" rows="3" required maxlength="400">${prompt}</textarea></label>
    <p class="dialog-description">${t('仅所选两份文件可以修改。每次保存都需单独确认。','Only these two files can change. Each save requires separate approval.')}</p>
    <div class="document-form-actions">
      <button class="text-button" type="button" data-pair-cancel>${t('取消','Cancel')}</button>
      <button class="button primary" type="submit">${t('准备修改预览','Prepare previews')}</button>
    </div></form>`);
  const form = document.getElementById('project-pair-form');
  form.querySelector('[data-pair-cancel]').onclick = () => closeSmall();
  form.onsubmit = async event => {
    event.preventDefault();
    const data = new FormData(form);
    const text = data.get('goal').trim();
    if (!text || form.inert) return;
    form.inert = true;
    try {
      await start(message, text, {inspectionId:message.id, documentId:data.get('DOCX'), spreadsheetId:data.get('XLSX')});
      if (form.isConnected) await closeSmall();
    } catch (error) { form.inert = false; fail(error); }
  };
}

export function projectResultCard(message, tool, canContinue = false) {
  const project = message.result?.project;
  const rows = message.tool === 'search_projects' ? message.result?.projects || [] : project ? [project] : [];
  const pair = canContinue && !project?.restricted && revisionTargets(project,'DOCX').length && revisionTargets(project,'XLSX').length
    ? `<button type="button" class="button secondary" data-chat-pair="${esc(message.id)}">${t('一起修订文档和表格','Revise Word and spreadsheet together')}</button>` : '';
  const links = rows.filter(row => valid(row.id)).map(row => {
    const detail = typeof row.affected === 'number' ? I18n.text('受影响的成果') + ' · ' + row.affected
      : row.match && row.match !== row.name ? row.match : '';
    return `<button type="button" class="text-button" data-agent-open-project="${esc(row.id)}"><span data-user-content>${esc(row.name)}</span>${detail ? ' · ' + esc(detail) : ''}${svg('external')}</button>`;
  }).join('');
  const changes = (project?.changes || []).filter(row => valid(row.id)).map(row => {
    const label = row.indirect ? t('通过', 'Via') : t('来源', 'Source');
    const reason = row.reason ? `<small>${label} <span data-user-content>${esc(row.reason)}</span></small>` : '';
    const action = !project.restricted && valid(project.id) && row.kind
      ? `<button type="button" class="text-button" data-project-id="${esc(project.id)}" data-chat-revise="${esc(row.id)}">${t('准备修订','Prepare revision')}</button>` : '';
    return `<li><div><strong data-user-content>${esc(row.name)}</strong>${reason}</div>${action}</li>`;
  }).join('');
  return `<article class="agent-card agent-card-read agent-done" data-agent-card="${message.id}">
    <header>${svg(tool.icon)}<b>${I18n.text(tool.label)}</b><span data-user-content>${esc(message.args?.query || '')}</span></header>
    <div class="agent-sources">${links || I18n.text('未找到匹配的项目。')}</div>
    ${changes ? '<ul class="agent-project-changes">' + changes + '</ul>' : ''}
    ${pair}<small>${I18n.text('已自动读取，未修改任何内容')}</small></article>`;
}

// Chat cards can outlive the project state. Always refresh the evidence before making a new draft.
export async function prepareChatRevision(button) {
  const session = AgentUi.state.sessionId;
  const active = () => button.isConnected && session === AgentUi.state.sessionId && AgentUi.available()
    && !state.isPrivate && state.route === 'agent' && !AgentUi.state.job && AgentUi.scope().mode === 'all';
  if (AgentUi.state.job) return toast(I18n.text('请先停止当前任务。'), true);
  if (!active()) return toast(I18n.text('当前资料范围不允许查询项目。'), true);
  const { projectId, chatRevise } = button.dataset;
  const { spaces } = await native('workspaceState');
  const project = spaces.find(p => p.id === projectId && p.kind === 'project');
  if (!project || !active()) throw Error(I18n.text('找不到创作项目。'));
  const artifact = (await projectArtifacts(project)).find(row => row.id === chatRevise);
  if (!artifact || !artifactType(artifact)) throw Error(I18n.text('资料已移除。'));
  if (active()) await prepareArtifactRevision(project, artifact, button, active);
}
