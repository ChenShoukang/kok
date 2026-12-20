// Session branch tree projection, dialog rendering, switching, forking, and renaming.
export function agentProjectedMessages(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter(row => row && (row.role === 'user' || row.role === 'assistant'))
    .map(row => ({
      id: /^[a-f0-9]{32}$/.test(String(row.id || '')) ? String(row.id) : uid(),
      role: row.role === 'user' ? 'user' : 'agent',
      text: String(row.content == null ? '' : row.content)
    }));
}

export function agentTreeRows(entries) {
  const known = new Set(entries.map(entry => entry.id));
  const children = new Map();
  const seen = new Set();
  const rows = [];
  for (const entry of entries) {
    const key = entry.parentId && known.has(entry.parentId) ? entry.parentId : '__root';
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(entry);
  }
  // Iterative pre-order walk: sessions can hold thousands of entries, so avoid recursion.
  const stack = (children.get('__root') || []).slice().reverse().map(entry => ({ entry, depth: 0 }));
  while (stack.length) {
    const node = stack.pop();
    if (seen.has(node.entry.id)) continue;
    seen.add(node.entry.id);
    rows.push([node.entry, node.depth]);
    const kids = children.get(node.entry.id) || [];
    for (let index = kids.length - 1; index >= 0; index--) {
      stack.push({ entry: kids[index], depth: node.depth + 1 });
    }
  }
  for (const entry of entries) {
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      rows.push([entry, 0]);
    }
  }
  return rows;
}

export function agentTreeReason(reason) {
  return ({
    threshold: I18n.text('自动压缩'),
    manual: I18n.text('手动压缩'),
    overflow: I18n.text('溢出恢复')
  })[reason] || String(reason || '');
}

function renderTreeRow(entry, depth, leaf) {
  const pad = 8 + depth * 16;
  const current = entry.id === leaf;
  const mark = current ? `<span class="agent-branch-current">${I18n.text('当前')}</span>` : '';
  const currentAttr = current ? ' data-branch-current="true"' : '';
  if (entry.type === 'artifact') {
    const label = entry.name || byId(entry.itemId)?.name || I18n.text('文档');
    return `<article class="agent-branch-row" data-branch-type="artifact" data-branch-id="${esc(entry.id)}"${currentAttr} style="padding-left:${pad}px"><header><b>${I18n.text('成果')}</b><span class="agent-branch-preview" data-user-content>${esc(label)}</span>${mark}</header><footer><button type="button" class="text-button" data-agent-branch-switch="${esc(entry.id)}">${I18n.text('切换到此')}</button><button type="button" class="text-button" data-agent-branch-fork="${esc(entry.id)}">${I18n.text('从此处分叉')}</button></footer></article>`;
  }
  if (entry.type === 'message') {
    const role = entry.role === 'user' ? 'user' : entry.role === 'assistant' ? 'agent' : '';
    const roleLabel = role === 'user' ? I18n.text('你') : role === 'agent' ? 'Agent' : I18n.text('消息');
    const preview = String(entry.preview == null ? '' : entry.preview).trim() || I18n.text('（无预览）');
    return `<article class="agent-branch-row" data-branch-type="message" data-branch-id="${esc(entry.id)}" data-branch-role="${role || 'unknown'}"${currentAttr} style="padding-left:${pad}px"><header><b class="agent-branch-role">${esc(roleLabel)}</b><span class="agent-branch-preview" data-user-content>${esc(preview)}</span>${mark}</header><footer><button type="button" class="text-button" data-agent-branch-switch="${esc(entry.id)}">${I18n.text('切换到此')}</button><button type="button" class="text-button" data-agent-branch-fork="${esc(entry.id)}">${I18n.text('从此处分叉')}</button></footer></article>`;
  }
  if (entry.type === 'compaction') {
    const reason = String(entry.reason || entry.data?.reason || '');
    const summary = String(entry.preview || entry.summary || '').trim();
    const label = I18n.text('上下文摘要') + (reason ? ' · ' + esc(agentTreeReason(reason)) : '');
    return `<article class="agent-branch-row agent-branch-meta-row" data-branch-type="compaction" data-branch-id="${esc(entry.id)}"${currentAttr} style="padding-left:${pad}px"><small>${label}${current ? ' · ' + mark : ''}</small>${summary ? `<p data-user-content>${esc(summary)}</p>` : ''}</article>`;
  }
  if (entry.type === 'label') {
    const label = String(entry.label || entry.data?.label || '').trim();
    return `<article class="agent-branch-row agent-branch-meta-row" data-branch-type="label" style="padding-left:${pad}px"><small>${I18n.text('标签')}${label ? ' · ' + esc(label) : ''}</small></article>`;
  }
  if (entry.type === 'task') {
    return `<article class="agent-branch-row agent-branch-meta-row agent-branch-task" data-branch-type="task" style="padding-left:${pad}px"><small>${I18n.text('任务记录')}</small></article>`;
  }
  return '';
}

export function createAgentSessionTree({
  agent,
  agentAvailable,
  agentArtifactRows,
  getArtifactEpoch,
  bumpArtifactRequest,
  agentForkMessage,
  agentSave,
  agentPaint
}) {
  let treeData = null;

  function showTreeDialog() {
    const data = treeData;
    if (!data) return;
    const rows = agentTreeRows(data.entries).filter(([entry]) =>
      ['message', 'compaction', 'label', 'task', 'artifact'].includes(entry.type)
    );
    const title = String(data.title || agent.titleOverride || '').trim();
    showSmall(
      `<div class="mcp-dialog-heading"><h2>${I18n.text('会话分支')}</h2><div class="agent-branch-actions"><button type="button" class="text-button" data-agent-tree-rename>${I18n.text('重命名')}</button><button type="button" class="text-button" data-close-small>${I18n.text('关闭')}</button></div></div><p class="dialog-description" data-agent-tree-title data-user-content>${esc(title || I18n.text('未命名会话'))}</p><p><small>${I18n.text('当前分支')} · ${rows.length} ${I18n.text('条记录')}</small></p><form id="agent-tree-rename-form" hidden><label class="form-label">${I18n.text('会话名称')}<input id="agent-tree-title-input" maxlength="64" required value="${esc(title)}"></label><div class="document-form-actions"><button type="button" class="text-button" data-agent-tree-rename-cancel>${I18n.text('取消')}</button><button type="submit" class="button primary">${I18n.text('保存')}</button></div></form><div class="agent-memory-list agent-branch-list">${rows.map(([entry, depth]) => renderTreeRow(entry, depth, data.leaf)).join('') || `<p>${I18n.text('暂无分支记录')}</p>`}</div>`
    );
    I18n.localize($('#small-dialog'));
    $('#small-dialog').onclick = event => onTreeDialogClick(event).catch(fail);
    $('#agent-tree-rename-form').onsubmit = event => {
      event.preventDefault();
      renameSession().catch(fail);
    };
  }

  async function openTree() {
    if (agent.job || agent.inputFlight || !agentAvailable()) return;
    let tree;
    try {
      tree = await native('agentSessionTree', { sessionId: agent.sessionId });
    } catch (error) {
      fail(error);
      return;
    }
    if (agent.job || !agentAvailable()) return;
    const entries = Array.isArray(tree?.entries)
      ? tree.entries.filter(entry => entry && typeof entry.id === 'string')
      : [];
    treeData = {
      sessionId: agent.sessionId,
      title: String(tree?.title || ''),
      leaf: String(tree?.leaf || ''),
      entries
    };
    showTreeDialog();
  }

  async function switchBranch(leafId) {
    if (agent.job || agent.inputFlight || !/^[a-f0-9]{32}$/.test(String(leafId || ''))) return;
    const session = agent.sessionId;
    const epoch = getArtifactEpoch();
    let result;
    try {
      result = await native('agentSessionSwitch', { sessionId: agent.sessionId, leafId });
    } catch (error) {
      fail(error);
      return;
    }
    if (agent.job || !agentAvailable() || session !== agent.sessionId || epoch !== getArtifactEpoch()) return;
    const messages = agentProjectedMessages(result?.messages);
    bumpArtifactRequest();
    agent.sessionArtifacts = agentArtifactRows(result?.artifacts);
    agent.messages = messages;
    agent.history = messages.map(row => ({
      role: row.role === 'user' ? 'user' : 'assistant',
      content: row.text
    }));
    agent.draft = '';
    agent.watch = '';
    agent.recovery = null;
    agent.queue = [];
    agent.usage = null;
    agent.phase = '';
    const input = $('#agent-input');
    if (input) input.value = '';
    await agentSave();
    await closeSmall();
    agentPaint();
    toast(I18n.text('已切换到该分支，后续消息会从这里继续'));
  }

  async function forkNode(entryId) {
    if (agent.job || agent.inputFlight || !/^[a-f0-9]{32}$/.test(String(entryId || ''))) return;
    await closeSmall();
    if (agent.messages.some(row => row.id === entryId && ['user', 'agent'].includes(row.role) && !row.meta && !row.interrupted)) {
      return agentForkMessage(entryId);
    }
    let project = null;
    try {
      project = await native('agentSessionProject', { sessionId: agent.sessionId, leafId: entryId });
    } catch (error) {
      fail(error);
      return;
    }
    const rows = agentProjectedMessages(project?.messages);
    if (!rows.length) {
      fail(Error(I18n.text('找不到分支记录。')));
      return;
    }
    return agentForkMessage(entryId, rows);
  }

  async function renameSession() {
    const input = $('#agent-tree-title-input');
    if (!input || !treeData) return;
    const title = input.value.trim();
    if (!title || title.length > 64) {
      toast(I18n.text('会话名称无效。'), true);
      input.focus();
      return;
    }
    const sessionId = treeData.sessionId;
    try {
      await native('agentSessionRename', { sessionId, title });
    } catch (error) {
      fail(error);
      return;
    }
    treeData.title = title;
    if (agent.sessionId === sessionId) agent.titleOverride = title;
    const label = $('#small-dialog [data-agent-tree-title]');
    if (label) label.textContent = title;
    const form = $('#agent-tree-rename-form');
    if (form) form.hidden = true;
    agentPaint({ scroll: false });
    await agentSave();
    toast(I18n.text('已重命名会话'));
  }

  async function onTreeDialogClick(event) {
    const target = event.target;
    const switchButton = target.closest('[data-agent-branch-switch]');
    if (switchButton) {
      event.preventDefault();
      await switchBranch(switchButton.dataset.agentBranchSwitch);
      return;
    }
    const forkButton = target.closest('[data-agent-branch-fork]');
    if (forkButton) {
      event.preventDefault();
      await forkNode(forkButton.dataset.agentBranchFork);
      return;
    }
    if (target.closest('[data-agent-tree-rename]')) {
      const form = $('#agent-tree-rename-form');
      if (!form) return;
      form.hidden = false;
      const input = $('#agent-tree-title-input');
      if (input) {
        input.value = treeData?.title || agent.titleOverride || '';
        input.focus();
        input.select();
      }
      return;
    }
    if (target.closest('[data-agent-tree-rename-cancel]')) {
      const form = $('#agent-tree-rename-form');
      if (form) form.hidden = true;
    }
  }

  return { openTree, switchBranch, forkNode, renameSession };
}
