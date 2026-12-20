// Composer "/" (skills, prompts, /tree) & "@" (library files) live command popover.
export function createAgentSuggest({
  agent,
  agentAvailable,
  agentOpenTree,
  agentPaint,
  agentSaveSoon,
  agentSyncInput
}) {
  const suggest = { mode: '', start: 0, end: 0, index: 0, items: [] };

  function hide() {
    suggest.mode = '';
    suggest.items = [];
    suggest.index = 0;
    const menu = $('#agent-command-menu');
    if (menu) {
      menu.hidden = true;
      menu.innerHTML = '';
    }
  }

  function build(input) {
    if (!input || agent.job || !agentAvailable()) return null;
    const caret = typeof input.selectionStart === 'number' ? input.selectionStart : input.value.length;
    const before = input.value.slice(0, caret);
    const slash = /^\/([a-z0-9:_-]*)$/i.exec(before);
    if (slash && caret === before.length) {
      const q = slash[1].toLowerCase();
      const rows = [
        { kind: 'tree', badge: '/tree', name: '/tree', desc: I18n.text('打开会话分支树') }
      ];
      const weeklyReportSkill = agent.project?.weeklyReportSkill;
      if (weeklyReportSkill) {
        rows.push({
          kind: 'native-skill',
          badge: '/skill',
          name: '/skill:weekly-report',
          value: '/skill:weekly-report ',
          desc: weeklyReportSkill.name
        });
      }
      for (const s of agent.nativeSkills) {
        if (weeklyReportSkill && s.name === 'weekly-report') continue;
        rows.push({
          kind: 'native-skill',
          badge: '/skill',
          name: '/skill:' + s.name,
          value: '/skill:' + s.name + ' ',
          desc: s.description || s.name
        });
      }
      for (const p of agent.prompts) {
        rows.push({
          kind: 'prompt',
          badge: '/prompt',
          name: '/prompt:' + p.name,
          value: '/prompt:' + p.name + ' ',
          desc: p.description || p.plugin || p.name
        });
      }
      for (const s of [...AgentModel.presets, ...AgentSkills.custom()]) {
        rows.push({
          kind: 'local-skill',
          badge: 'skill',
          name: I18n.text(s.title || s.name),
          skillId: s.name,
          desc: I18n.text(s.description || '')
        });
      }
      const matched = rows
        .filter(r => !q || r.name.toLowerCase().includes(q) || String(r.desc || '').toLowerCase().includes(q))
        .slice(0, 8);
      return { mode: 'slash', start: 0, end: caret, items: matched };
    }

    const mention = /(?:^|\s)@([^\s@]{0,40})$/.exec(before);
    if (mention) {
      const q = mention[1].toLowerCase();
      const atPos = before.lastIndexOf('@');
      const pinned = new Set(agent.context);
      const items = state.items
        .filter(item => !pinned.has(item.id) && (!q || String(item.name || '').toLowerCase().includes(q)))
        .sort((a, b) => String(b.modified || b.added || '').localeCompare(String(a.modified || a.added || '')))
        .slice(0, 8)
        .map(item => ({
          kind: 'file',
          id: item.id,
          badge: String(item.ext || item.kind || 'FILE').toUpperCase(),
          name: item.name,
          desc: item.collection || I18n.text(labels[item.kind] || item.kind || '')
        }));
      return { mode: 'mention', start: atPos, end: caret, items };
    }
    return null;
  }

  function render() {
    const menu = $('#agent-command-menu');
    if (!menu) return;
    if (!suggest.mode) {
      menu.hidden = true;
      menu.innerHTML = '';
      return;
    }
    const heading = suggest.mode === 'slash' ? I18n.text('技能与命令') : I18n.text('引用本地资料');
    const body = suggest.items.length
      ? suggest.items.map((item, i) =>
          `<button type="button" class="agent-command-item" role="option" aria-selected="${i === suggest.index}" data-agent-suggest-index="${i}"><span class="agent-command-badge">${esc(item.badge)}</span><span class="agent-command-main"><b data-user-content>${esc(item.name)}</b>${item.desc ? `<small data-user-content>${esc(item.desc)}</small>` : ''}</span></button>`
        ).join('')
      : `<div class="agent-command-empty">${I18n.text('无匹配项')}</div>`;
    menu.innerHTML = `<div class="agent-command-head"><span>${heading}</span><span>↑↓ · Enter · Esc</span></div>${body}`;
    menu.hidden = false;
  }

  function sync() {
    const input = $('#agent-input');
    const next = build(input);
    if (!next) {
      hide();
      return;
    }
    suggest.mode = next.mode;
    suggest.start = next.start;
    suggest.end = next.end;
    suggest.items = next.items;
    suggest.index = Math.min(suggest.index, Math.max(0, next.items.length - 1));
    render();
  }

  function apply(index) {
    const item = suggest.items[index];
    const input = $('#agent-input');
    if (!item || !input) return;
    const before = input.value.slice(0, suggest.start);
    const after = input.value.slice(suggest.end);
    hide();
    if (item.kind === 'tree') {
      input.value = '';
      agent.draft = '';
      agentSyncInput();
      agentOpenTree().catch(fail);
      return;
    }
    if (item.kind === 'local-skill') {
      agent.skill = item.skillId;
      input.value = after.trimStart();
      agent.draft = input.value;
      agentPaint({ scroll: false });
      input.focus();
      return;
    }
    if (item.kind === 'file') {
      if (!agent.context.includes(item.id) && agent.context.length < 24) {
        agent.context.push(item.id);
        agent.scope = 'selected';
      }
      const joined = (before + after).replace(/\s{2,}/g, ' ');
      input.value = joined;
      agent.draft = joined;
      agentSaveSoon();
      agentPaint({ scroll: false });
      input.focus();
      return;
    }
    const inserted = item.value || '';
    input.value = before + inserted + after;
    agent.draft = input.value;
    const pos = (before + inserted).length;
    input.focus();
    input.setSelectionRange(pos, pos);
    agentSaveSoon();
    agentSyncInput();
  }

  return { state: suggest, hide, build, render, sync, apply };
}
