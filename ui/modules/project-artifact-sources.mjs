const t = (zh, en) => I18n.language === 'en' ? en : zh;
const writes = new Set(['create_document', 'replace_document_text', 'create_presentation', 'copy_presentation', 'edit_presentation', 'create_spreadsheet']);
const reads = new Set(['read_items', 'read_document', 'read_presentation', 'read_spreadsheet', 'read_image']);

async function artifactWrites(project, itemIds, active) {
  const sessions = new Set(project.sessions || []);
  const remaining = new Set(itemIds);
  const found = new Map();
  if (!remaining.size || !sessions.size || !active()) return found;
  const history = (await native('agentTaskList')).filter(task => sessions.has(task.sessionId));
  if (!history.length || !active()) return found;
  const taskIds = new Set(history.map(task => task.id));
  const trees = await Promise.allSettled([...new Set(history.map(task => task.sessionId))]
    .map(sessionId => native('agentSessionTree', { sessionId })));
  const records = trees.flatMap(tree => tree.status === 'fulfilled' ? tree.value.entries : [])
    .filter(entry => entry.type === 'artifact' && remaining.has(entry.itemId) && taskIds.has(entry.taskId))
    .sort((a, b) => b.created.localeCompare(a.created));
  const tasks = new Map();
  for (const { taskId, itemId } of records) {
    if (!remaining.size || !active()) break;
    if (!remaining.has(itemId)) continue;
    if (!tasks.has(taskId)) tasks.set(taskId, await native('agentTaskRead', { taskId }));
    const task = tasks.get(taskId);
    if (task.projectId !== project.id) continue;
    const write = task.messages.findLast(message => writes.has(message.tool) && message.status === 'done' && message.result?.id === itemId);
    if (write) { found.set(itemId, { task, write }); remaining.delete(itemId); }
  }
  return found;
}

async function sourcesBeforeWrite(task, write, itemId, trace, sourceEvents, active) {
  const proposal = trace.events.find(event => event.kind === 'tool.proposed' && event.callId === write.id);
  if (!proposal || !active()) return [];
  const earlier = trace.events.filter(event => event.sequence < proposal.sequence);
  const completed = new Set(earlier.filter(({ kind }) => kind === 'tool.completed' || kind === 'tool.reused').map(event => event.callId));
  const inputs = new Map(task.messages.filter(message => reads.has(message.tool) && message.status === 'done' && completed.has(message.id))
    .map(message => [message.id, new Set(message.sourceIds?.length ? message.sourceIds : [message.args?.id])]));
  const observed = await Promise.all(earlier.filter(event => event.kind === 'tool.sources' && inputs.has(event.callId)).map(event => {
    if (!sourceEvents.has(event.id)) sourceEvents.set(event.id, native('agentTaskEvents', { taskId: task.id, eventId: event.id }));
    return sourceEvents.get(event.id);
  }));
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

async function projectArtifactSources(project, itemIds, active) {
  const records = await artifactWrites(project, itemIds, active);
  const traces = new Map(), sourceEvents = new Map(), sources = new Map();
  for (const [id, { task, write }] of records) {
    if (!active()) break;
    if (!traces.has(task.id)) traces.set(task.id, await native('agentTaskTrace', { taskId: task.id }));
    sources.set(id, await sourcesBeforeWrite(task, write, id, traces.get(task.id), sourceEvents, active));
  }
  return sources;
}

const statusText = status => ({
  current: t('版本一致', 'Same version'),
  changed: t('读取后有变更', 'Changed since read'),
  missing: t('资料不可用', 'Source unavailable'),
  unknown: t('版本待核对', 'Version unverified')
})[status];

const sourceChanged = row => row.status === 'changed' || row.status === 'missing';

function affectedArtifacts(sources) {
  const dependents = new Map(), paths = new Map();
  for (const [id, rows] of sources) {
    if (rows.some(sourceChanged)) paths.set(id, []);
    for (const source of rows) {
      if (!sources.has(source.id)) continue;
      if (!dependents.has(source.id)) dependents.set(source.id, []);
      dependents.get(source.id).push({ id, source });
    }
  }
  // Iterating the map also visits appended artifacts, in order of distance from a direct change.
  for (const [id, path] of paths) {
    for (const dependent of dependents.get(id) || []) {
      if (!paths.has(dependent.id)) paths.set(dependent.id, [...path, dependent.source]);
    }
  }
  return new Map([...paths.keys()].map(id => {
    const rows = sources.get(id);
    const indirect = rows.flatMap(row => {
      const upstream = paths.get(row.id);
      if (!upstream || sourceChanged(row) || upstream.some(source => source.id === id)) return [];
      return [[...upstream, row]];
    });
    return [id, { rows, indirect }];
  }));
}

function impactPathRows(artifact, paths) {
  return paths.map(path => {
    const names = [...path, artifact].map(source => esc(source.name)).join(' → ');
    return `<li data-project-impact-via="${esc(path.at(-1).id)}">
      <span data-user-content>${names}</span><small>${t('间接受影响', 'Indirect impact')}</small>
    </li>`;
  }).join('');
}

function availableSources(rows, indirect = []) {
  const upstreamIds = new Set(indirect.map(path => path.at(-1).id));
  const priority = row => sourceChanged(row) ? 2 : Number(upstreamIds.has(row.id));
  return rows.filter(row => row.available && byId(row.id))
    .sort((a, b) => priority(b) - priority(a));
}

async function reviseWithSources(project, artifact, rows, button, indirect = []) {
  if (button.disabled || !AgentUi.available()) return;
  if (AgentUi.state.job) { toast(I18n.text('请先停止当前任务。'), true); return; }
  const sources = availableSources(rows, indirect);
  if (!byId(artifact.id) || !sources.length) return;
  button.disabled = true;
  let prompt = t(
    `请对照现有资料检查「${artifact.name}」，指出受影响的位置，只为这份成果准备局部修改供我确认。`,
    `Compare “${artifact.name}” with the current sources. Show the affected parts and prepare targeted changes to this artifact for review.`
  );
  if (indirect.length) {
    const upstream = indirect.map(path => path.at(-1).name);
    prompt += t(
      `\n上游成果${upstream.map(name => `「${name}」`).join('、')}也受到资料变更的影响，请先核对其当前内容。`,
      `\nThe upstream artifacts ${upstream.map(name => `“${name}”`).join(', ')} are also affected by source changes. Check their current content first.`
    );
  }
  try {
    await closeSmall();
    if (await AgentUi.openProject(project.id, { prompt, reviewWrites: true })) AgentUi.attachItems([artifact.id, ...sources.map(row => row.id)]);
  } catch (error) { fail(error); }
  finally { if (button.isConnected) button.disabled = false; }
}

function panelIsOpen(panel) {
  const dialog = panel.closest('dialog');
  return panel.isConnected && dialog?.open && !dialog.inert && !state.isPrivate;
}

const impactRefreshers = new WeakMap();
function refreshProjectImpacts() {
  const panel = $('[data-project-artifact-impacts]');
  if (panel) impactRefreshers.get(panel)?.();
}
Kok.on('libraryRefreshed', refreshProjectImpacts, { module: 'workspace', normalOnly: true });
window.addEventListener('focus', refreshProjectImpacts);

export function showProjectArtifactImpacts(project, panel, back) {
  const active = () => panelIsOpen(panel) && AgentUi.available();
  const heading = `<h3>${t('受影响的成果', 'Affected artifacts')}</h3>`;
  const status = label => heading + `<p class="dialog-description">${label}</p>`;
  let scanning = false, queued = false, current = project, affected = new Map();
  panel.onclick = event => {
    const button = event.target.closest('[data-project-impact-revise],[data-project-impact-sources]');
    if (!button || !active() || !current) return;
    const id = button.dataset.projectImpactRevise || button.dataset.projectImpactSources;
    const item = byId(id), impact = affected.get(id);
    if (!item || !impact) return;
    if (button.hasAttribute('data-project-impact-revise')) reviseWithSources(current, item, impact.rows, button, impact.indirect);
    else openProjectArtifactSources(current, item, back, impact.indirect).catch(fail);
  };
  async function update(initial) {
    if (!active()) return;
    if (scanning) { queued = true; return; }
    scanning = true;
    panel.setAttribute('aria-busy', 'true');
    try {
      if (!initial) {
        const snapshot = await native('workspaceState');
        current = snapshot.spaces.find(record => record.kind === 'project' && record.id === project.id);
      }
      if (!active()) return;
      if (!current) { affected.clear(); panel.hidden = true; return; }
      const sources = await projectArtifactSources(current, (current.artifacts || []).filter(byId), active);
      if (!active() || queued) return;
      affected = affectedArtifacts(sources);
      if (!affected.size) {
        panel.innerHTML = status([...sources.values()].some(rows => rows.some(row => row.status === 'current'))
          ? t('已核对的成果资料版本一致。', 'Checked sources match their recorded versions.')
          : t('暂无可核对的成果来源记录。', 'No artifact source records are available to check.'));
        return;
      }
      panel.innerHTML = heading + `<ul class="project-impact-list">${[...affected].map(([id, { rows, indirect }]) => {
        const item = byId(id);
        if (!item) return '';
        const changed = rows.filter(sourceChanged);
        return `<li data-project-affected-artifact="${esc(id)}">
          <strong data-user-content>${esc(item.name)}</strong>
          <ul class="project-impact-sources">
            ${changed.map(row => `<li><span data-user-content>${esc(row.name)}</span><small>${statusText(row.status)}</small></li>`).join('')}
            ${impactPathRows(item, indirect)}
          </ul>
          <div class="project-impact-actions">
            <button type="button" class="text-button" data-project-impact-sources="${esc(id)}">${t('查看来源', 'View sources')}</button>
            ${availableSources(rows).length ? `<button type="button" class="button secondary" data-project-impact-revise="${esc(id)}">${t('带资料继续修改', 'Revise with these sources')}</button>` : ''}
          </div>
        </li>`;
      }).join('')}</ul>`;
    } catch {
      if (active() && !queued) {
        affected = new Map();
        panel.innerHTML = status(t('暂时无法核对成果来源。', 'Could not check the artifact sources.'));
      }
    } finally {
      scanning = false;
      if (panel.isConnected) panel.setAttribute('aria-busy', 'false');
      if (queued) { queued = false; void update(); }
    }
  }
  panel.innerHTML = status(t('正在核对资料版本…', 'Checking source versions…'));
  impactRefreshers.set(panel, update);
  void update(true);
}

export async function openProjectArtifactSources(project, artifact, back, indirect = []) {
  showSmall(`<h2>${t('成果来源', 'Artifact sources')}</h2>
    <p class="dialog-description" data-user-content>${esc(artifact.name)}</p>
    <div data-project-artifact-source-list aria-live="polite"><p role="status">${t('正在核对创作记录…', 'Checking the creation record…')}</p></div>
    <div class="document-form-actions"><button type="button" class="text-button" data-artifact-sources-back>${t('返回项目', 'Back to project')}</button>
      <button type="button" class="button primary" data-artifact-sources-revise hidden>${t('带资料继续修改', 'Revise with these sources')}</button></div>`);
  const panel = $('[data-project-artifact-source-list]');
  const active = () => panelIsOpen(panel);
  $('[data-artifact-sources-back]').onclick = () => active() && back(panel).catch(fail);
  const revise = $('[data-artifact-sources-revise]');
  try {
    const sources = await projectArtifactSources(project, [artifact.id], active);
    if (!active()) return;
    const rows = sources.get(artifact.id);
    if (!rows) {
      panel.textContent = t('没有找到这份成果的 Agent 创作记录。', 'No Agent creation record was found for this artifact.');
      return;
    }
    if (!rows.length) {
      panel.textContent = t('这次创作没有可核对的本地资料读取记录。', 'This creation has no recorded local source reads to check.');
      return;
    }
    const paths = indirect.length ? `<ul class="project-impact-sources">${impactPathRows(artifact, indirect)}</ul>` : '';
    panel.innerHTML = `${paths}<p class="dialog-description">${t('以下资料在本次生成或修改前已读取。', 'These sources were read before this artifact was created or revised.')}</p>
      <ul class="project-artifact-sources">${rows.map(row => `<li data-artifact-source-status="${row.status}">
        ${row.available ? `<button type="button" class="text-button" data-project-item="${esc(row.id)}" data-user-content>${esc(row.name)}</button>`
          : `<span data-user-content>${esc(row.name)}</span>`}
        <small>${statusText(row.status)}</small>
      </li>`).join('')}</ul>`;
    if (!availableSources(rows).length || !byId(artifact.id)) return;
    revise.hidden = false;
    revise.onclick = () => active() && reviseWithSources(project, artifact, rows, revise, indirect);
  } catch (error) {
    if (active()) panel.textContent = t('暂时无法核对成果来源。', 'Could not check the artifact sources.');
  }
}
