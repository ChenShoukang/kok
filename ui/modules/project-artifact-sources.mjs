const t = (zh, en) => I18n.language === 'en' ? en : zh;
export function artifactType(item) {
  if (item.ext === 'KOKIMAGE') return 'image';
  if (item.kind === 'video' && item.editDraft?.kind === 'video') return 'video';
  if (['XLSX', 'CSV'].includes(item.ext)) return 'spreadsheet';
  if (item.ext === 'PPTX') return 'presentation';
  return item.ownedDocument && ['MD', 'TXT', 'DOCX'].includes(item.ext) ? 'document' : '';
}

export function artifactLabel(item) {
  return {
    document: t('文档', 'Document'), presentation: t('演示文稿', 'Presentation'), spreadsheet: t('表格', 'Spreadsheet'),
    image: t('海报', 'Poster'), video: t('视频工程', 'Video project')
  }[artifactType(item)] || item.ext;
}

export async function savedPosterArtifacts() {
  if (!Kok.enabled('photo')) return [];
  return (await native('imageProjects')).map(project => ({ ...project, kind: 'photo', ext: 'KOKIMAGE' }));
}

export async function projectArtifacts(project) {
  const ids = project.artifacts || [];
  const posters = ids.some(id => !byId(id)) ? await savedPosterArtifacts().catch(() => []) : [];
  return ids.map(id => byId(id) || posters.find(poster => poster.id === id)).filter(Boolean);
}

export async function openProjectArtifact(item) {
  await closeSmall();
  switch (artifactType(item)) {
    case 'image': return (await import('./image-projects.mjs')).openSavedImageProject(item.id);
    case 'video': return (await import('./video-project.mjs')).openSavedVideoProject(item.id);
    case 'document': return openCreativeEditor(item.id);
    default: return openItem(item.id, { play: false });
  }
}

async function projectArtifactHistory(project) {
  const records = await native('projectArtifactHistory', { projectId: project.id });
  for (const record of records) for (const row of record.sources) {
    row.name ||= t('已移除的资料', 'Removed source');
  }
  return records;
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
  const kind = artifactType(artifact);
  const sources = availableSources(rows, indirect);
  if (!kind) return;
  button.disabled = true;
  let prompt = t(
    `请对照现有资料检查「${artifact.name}」，指出受影响的位置，只为这份成果准备局部修改供我确认。`,
    `Compare “${artifact.name}” with the current sources. Show the affected parts and prepare targeted changes to this artifact for review.`
  );
  const guidance = {
    spreadsheet: t('请指出要改的工作表与单元格。', 'Identify the worksheet and cells to revise.'),
    image: t('请选择受影响的海报尺寸，并预览标题的改动。', 'Choose the affected poster size and preview the caption change.'),
    video: t('请选择受影响的字幕，按条目编号和时间码预览改动。', 'Preview changes for the affected subtitles by cue number and timecode.')
  }[kind];
  if (guidance) prompt += '\n' + guidance;
  if (indirect.length) {
    const upstream = indirect.map(path => path.at(-1).name);
    prompt += t(
      `\n上游成果${upstream.map(name => `「${name}」`).join('、')}也受到资料变更的影响，请先核对其当前内容。`,
      `\nThe upstream artifacts ${upstream.map(name => `“${name}”`).join(', ')} are also affected by source changes. Check their current content first.`
    );
  }
  try {
    const image = kind === 'image' ? await native('imageProjectRead', { id: artifact.id }) : null;
    const required = image ? image.sources.map(row => row.id) : [artifact.id];
    if (required.some(id => !byId(id))) throw Error(t('成果所需的素材不可用。', 'Required artifact sources are unavailable.'));
    if (!panelIsOpen(button)) return;
    const target = { id: artifact.id, name: artifact.name };
    await closeSmall();
    await AgentUi.openProject(project.id, { prompt, revision: {
      id: artifact.id, ids: [...required, ...sources.map(row => row.id)],
      imageProject: kind === 'image' ? target : null, videoProject: kind === 'video' ? target : null
    } });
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

export function showProjectArtifactImpacts(project, panel, back, onArtifacts) {
  const active = () => panelIsOpen(panel) && AgentUi.available();
  const heading = `<h3>${t('受影响的成果', 'Affected artifacts')}</h3>`;
  const status = label => heading + `<p class="dialog-description">${label}</p>`;
  let scanning = false, queued = false, current = project, affected = new Map(), artifacts = new Map();
  panel.onclick = event => {
    const button = event.target.closest('[data-project-impact-revise],[data-project-impact-sources],[data-project-impact-open]');
    if (!button || !active() || !current) return;
    const id = button.dataset.projectImpactRevise || button.dataset.projectImpactSources || button.dataset.projectImpactOpen;
    const item = artifacts.get(id), impact = affected.get(id);
    if (!item || !impact) return;
    if (button.hasAttribute('data-project-impact-open')) openProjectArtifact(item).catch(fail);
    else if (button.hasAttribute('data-project-impact-revise')) reviseWithSources(current, item, impact.rows, button, impact.indirect);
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
      const [items, records] = await Promise.all([projectArtifacts(current), projectArtifactHistory(current)]);
      if (!active() || queued) return;
      artifacts = new Map(items.map(item => [item.id, item]));
      const sources = new Map(records.filter(record => artifacts.has(record.id)).map(record => [record.id, record.sources]));
      onArtifacts(items, new Set(records.filter(record => record.revised).map(record => record.id)));
      affected = affectedArtifacts(sources);
      if (!affected.size) {
        panel.innerHTML = status([...sources.values()].some(rows => rows.some(row => row.status === 'current'))
          ? t('已核对的成果资料版本一致。', 'Checked sources match their recorded versions.')
          : t('暂无可核对的成果来源记录。', 'No artifact source records are available to check.'));
        return;
      }
      panel.innerHTML = heading + `<ul class="project-impact-list">${[...affected].map(([id, { rows, indirect }]) => {
        const item = artifacts.get(id);
        if (!item) return '';
        const changed = rows.filter(sourceChanged);
        return `<li data-project-affected-artifact="${esc(id)}">
          <div class="project-impact-title"><strong data-user-content>${esc(item.name)}</strong><small>${esc(artifactLabel(item))}</small></div>
          <ul class="project-impact-sources">
            ${changed.map(row => `<li><span data-user-content>${esc(row.name)}</span><small>${statusText(row.status)}</small></li>`).join('')}
            ${impactPathRows(item, indirect)}
          </ul>
          <div class="project-impact-actions">
            <button type="button" class="text-button" data-project-impact-open="${esc(id)}">${t('打开成果', 'Open artifact')}</button>
            <button type="button" class="text-button" data-project-impact-sources="${esc(id)}">${t('查看来源', 'View sources')}</button>
            ${artifactType(item) && availableSources(rows).length ? `<button type="button" class="button secondary" data-project-impact-revise="${esc(id)}">${t('准备修订', 'Prepare revision')}</button>` : ''}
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
      <button type="button" class="button primary" data-artifact-sources-revise hidden disabled>${t('准备修订', 'Prepare revision')}</button></div>`);
  const panel = $('[data-project-artifact-source-list]');
  const active = () => panelIsOpen(panel);
  $('[data-artifact-sources-back]').onclick = () => active() && back(panel).catch(fail);
  const revise = $('[data-artifact-sources-revise]');
  try {
    const records = await projectArtifactHistory(project);
    if (!active()) return;
    const rows = records.find(record => record.id === artifact.id)?.sources;
    if (!rows?.length) {
      panel.textContent = t('暂无来源记录。准备修订时会带上项目资料，你可以在发送前调整。', 'No source history yet. Review the project materials before sending your revision request.');
      if (artifactType(artifact)) {
        const materials = (project.members || []).filter(id => id !== artifact.id && byId(id)).map(id => ({ id, available: true }));
        revise.hidden = revise.disabled = false;
        revise.onclick = () => active() && reviseWithSources(project, artifact, materials, revise);
      }
      return;
    }
    const paths = indirect.length ? `<ul class="project-impact-sources">${impactPathRows(artifact, indirect)}</ul>` : '';
    panel.innerHTML = `${paths}<p class="dialog-description">${t('以下资料在本次生成或修改前已读取。', 'These sources were read before this artifact was created or revised.')}</p>
      <ul class="project-artifact-sources">${rows.map(row => `<li data-artifact-source-status="${row.status}">
        ${row.available ? `<button type="button" class="text-button" data-project-item="${esc(row.id)}" data-user-content>${esc(row.name)}</button>`
          : `<span data-user-content>${esc(row.name)}</span>`}
        <small>${statusText(row.status)}</small>
      </li>`).join('')}</ul>`;
    if (!artifactType(artifact) || !availableSources(rows).length) return;
    revise.hidden = revise.disabled = false;
    revise.onclick = () => active() && reviseWithSources(project, artifact, rows, revise, indirect);
  } catch (error) {
    if (active()) panel.textContent = t('暂时无法核对成果来源。', 'Could not check the artifact sources.');
  }
}
