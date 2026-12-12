import { artifactType, projectArtifacts, prepareArtifactRevision } from './project-artifact-sources.mjs';

const t = (zh, en) => I18n.language === 'en' ? en : zh;
const valid = id => /^[a-f0-9]{32}$/.test(id || '');

export function projectResultCard(message, tool) {
  const project = message.result?.project;
  const rows = message.tool === 'search_projects' ? message.result?.projects || [] : project ? [project] : [];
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
    <small>${I18n.text('已自动读取，未修改任何内容')}</small></article>`;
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
