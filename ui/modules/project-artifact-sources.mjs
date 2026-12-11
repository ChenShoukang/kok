const t = (zh, en) => I18n.language === 'en' ? en : zh;
const writes = new Set(['create_document', 'replace_document_text', 'create_presentation', 'copy_presentation', 'edit_presentation', 'create_spreadsheet']);
const reads = new Set(['read_items', 'read_document', 'read_presentation', 'read_spreadsheet', 'read_image']);

async function findArtifactTask(project, itemId, active) {
  const sessions = new Set(project.sessions);
  const history = (await native('agentTaskList')).filter(task => sessions.has(task.sessionId));
  if (!history.length || !active()) return null;
  const taskIds = new Set(history.map(task => task.id));
  const trees = await Promise.allSettled([...new Set(history.map(task => task.sessionId))]
    .map(sessionId => native('agentSessionTree', { sessionId })));
  const records = trees.flatMap(tree => tree.status === 'fulfilled' ? tree.value.entries : [])
    .filter(entry => entry.type === 'artifact' && entry.itemId === itemId && taskIds.has(entry.taskId))
    .sort((a, b) => b.created.localeCompare(a.created));
  for (const taskId of new Set(records.map(entry => entry.taskId))) {
    if (!active()) return null;
    const task = await native('agentTaskRead', { taskId });
    if (task.projectId !== project.id) continue;
    const write = task.messages.findLast(message => writes.has(message.tool) && message.status === 'done' && message.result?.id === itemId);
    if (write) return { task, write };
  }
  return null;
}

async function sourcesBeforeWrite(task, write, itemId, active) {
  const trace = await native('agentTaskTrace', { taskId: task.id });
  const proposal = trace.events.find(event => event.kind === 'tool.proposed' && event.callId === write.id);
  if (!proposal || !active()) return [];
  const earlier = trace.events.filter(event => event.sequence < proposal.sequence);
  const completed = new Set(earlier.filter(({ kind }) => kind === 'tool.completed' || kind === 'tool.reused').map(event => event.callId));
  const inputs = new Map(task.messages.filter(message => reads.has(message.tool) && message.status === 'done' && completed.has(message.id))
    .map(message => [message.id, new Set(message.sourceIds?.length ? message.sourceIds : [message.args?.id])]));
  const observed = await Promise.all(earlier.filter(event => event.kind === 'tool.sources' && inputs.has(event.callId))
    .map(event => native('agentTaskEvents', { taskId: task.id, eventId: event.id })));
  const versions = new Map();
  for (const event of observed) {
    for (const [id, version] of Object.entries(event?.data?.sources || {})) {
      if (id !== itemId && version && inputs.get(event.data.callId)?.has(id)) versions.set(id, version);
    }
  }
  const current = new Map(task.assets.map(asset => [asset.id, asset]));
  return [...versions].map(([id, version]) => {
    const asset = current.get(id);
    const item = byId(id);
    const available = !!item && asset?.available !== false;
    const status = !available ? 'missing' : !asset?.version ? 'unknown' : asset.version === version ? 'current' : 'changed';
    return { id, name: item?.name || t('已移除的资料', 'Removed source'), available, status };
  });
}

const statusText = status => ({
  current: t('版本一致', 'Same version'),
  changed: t('读取后有变更', 'Changed since read'),
  missing: t('资料不可用', 'Source unavailable'),
  unknown: t('版本待核对', 'Version unverified')
})[status];

export async function openProjectArtifactSources(project, artifact, back) {
  showSmall(`<h2>${t('成果来源', 'Artifact sources')}</h2>
    <p class="dialog-description" data-user-content>${esc(artifact.name)}</p>
    <div data-project-artifact-source-list aria-live="polite"><p role="status">${t('正在核对创作记录…', 'Checking the creation record…')}</p></div>
    <div class="document-form-actions"><button type="button" class="text-button" data-artifact-sources-back>${t('返回项目', 'Back to project')}</button>
      <button type="button" class="button primary" data-artifact-sources-revise hidden>${t('带资料继续修改', 'Revise with these sources')}</button></div>`);
  const panel = $('[data-project-artifact-source-list]');
  const dialog = panel.closest('dialog');
  const active = () => panel.isConnected && dialog?.open && !dialog.inert && !state.isPrivate;
  $('[data-artifact-sources-back]').onclick = () => active() && back(panel).catch(fail);
  const revise = $('[data-artifact-sources-revise]');
  try {
    const result = await findArtifactTask(project, artifact.id, active);
    if (!active()) return;
    if (!result) {
      panel.textContent = t('没有找到这份成果的 Agent 创作记录。', 'No Agent creation record was found for this artifact.');
      return;
    }
    const rows = await sourcesBeforeWrite(result.task, result.write, artifact.id, active);
    if (!active()) return;
    if (!rows.length) {
      panel.textContent = t('这次创作没有可核对的本地资料读取记录。', 'This creation has no recorded local source reads to check.');
      return;
    }
    panel.innerHTML = `<p class="dialog-description">${t('以下资料在本次生成或修改前已读取。', 'These sources were read before this artifact was created or revised.')}</p>
      <ul class="project-artifact-sources">${rows.map(row => `<li data-artifact-source-status="${row.status}">
        ${row.available ? `<button type="button" class="text-button" data-project-item="${esc(row.id)}" data-user-content>${esc(row.name)}</button>`
          : `<span data-user-content>${esc(row.name)}</span>`}
        <small>${statusText(row.status)}</small>
      </li>`).join('')}</ul>`;
    const available = rows.filter(row => row.available).sort((a, b) => Number(b.status === 'changed') - Number(a.status === 'changed'));
    if (!available.length || !byId(artifact.id)) return;
    revise.hidden = false;
    revise.onclick = async () => {
      if (!active() || revise.disabled || !AgentUi.available()) return;
      if (AgentUi.state.job) { toast(I18n.text('请先停止当前任务。'), true); return; }
      revise.disabled = true;
      const prompt = I18n.language === 'en'
        ? `Compare “${artifact.name}” with the current source files. Show the affected parts and prepare targeted changes for review.`
        : `请对照现有资料检查「${artifact.name}」，指出受影响的位置，并准备局部修改供我确认。`;
      try {
        await closeSmall();
        if (await AgentUi.openProject(project.id, { prompt })) AgentUi.attachItems([artifact.id, ...available.map(row => row.id)]);
      } catch (error) { fail(error); }
      finally { if (revise.isConnected) revise.disabled = false; }
    };
  } catch (error) {
    if (active()) panel.textContent = t('暂时无法核对成果来源。', 'Could not check the artifact sources.');
  }
}
