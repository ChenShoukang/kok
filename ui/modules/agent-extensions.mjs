// Native skill discovery and declarative extension-package dialog helpers.
export function agentNativeSkillRows(result) {
  const rows = Array.isArray(result?.skills) ? result.skills : [];
  return rows
    .filter(row => row && typeof row.name === 'string' && /^[a-z0-9-]{1,64}$/.test(row.name))
    .map(row => ({
      name: row.name,
      description: String(row.description || ''),
      path: String(row.path || ''),
      source: String(row.source || ''),
      disabled: !!row.disabled
    }));
}

export function agentNativeSkillInstruction(name) {
  return ('[Skill: ' + name + '] Use load_skill to load the full instructions before acting.').slice(0, 800);
}

export function agentPluginRows(result) {
  const plugins = (Array.isArray(result?.plugins) ? result.plugins : [])
    .filter(row => row && typeof row.name === 'string' && row.name)
    .map(row => {
      const roots = Array.isArray(row.skillRoots)
        ? row.skillRoots
        : Array.isArray(row.skills)
          ? row.skills
          : [];
      const direct = Number(row.skillsCount ?? row.skillCount);
      return {
        name: String(row.name).slice(0, 64),
        version: String(row.version || '').slice(0, 32),
        description: String(row.description || '').slice(0, 200),
        path: String(row.path || ''),
        skillRoots: roots.map(value => String(value)),
        skillsCount: Number.isFinite(direct) && direct >= 0 ? Math.floor(direct) : roots.length,
        promptCount: Math.max(0, Math.floor(Number(row.promptCount) || 0))
      };
    });
  const prompts = (Array.isArray(result?.prompts) ? result.prompts : [])
    .filter(row => row && typeof row.name === 'string' && /^[a-z0-9-]{1,64}$/.test(row.name))
    .map(row => ({
      name: row.name,
      description: String(row.description || '').slice(0, 200),
      plugin: String(row.plugin || '')
    }));
  return {
    plugins,
    prompts,
    skillsCount: Math.max(0, Math.floor(Number(result?.skillsCount) || 0))
  };
}

export function createAgentExtensions({ agent, agentAvailable, agentPaint }) {
  async function fetchNativeSkills() {
    try {
      agent.nativeSkills = agentNativeSkillRows(await native('agentSkillsList'));
    } catch {
      agent.nativeSkills = [];
    }
  }

  async function loadNativeSkills() {
    if (agent.nativeSkillsLoaded) return;
    agent.nativeSkillsLoaded = true;
    await fetchNativeSkills();
    agentPaint({ scroll: false });
  }

  async function reloadSkills() {
    try {
      agent.nativeSkills = agentNativeSkillRows(await native('agentSkillsReload'));
      agent.nativeSkillsLoaded = true;
      agentPaint({ scroll: false });
      toast(I18n.text('技能列表已刷新') + ' · ' + agent.nativeSkills.length);
    } catch (error) {
      fail(error);
    }
  }

  async function fetchNativePlugins() {
    try {
      const rows = agentPluginRows(await native('agentPluginsList'));
      agent.plugins = rows.plugins;
      agent.prompts = rows.prompts;
      agent.pluginSkillsCount = rows.skillsCount;
    } catch {
      agent.plugins = [];
      agent.prompts = [];
      agent.pluginSkillsCount = 0;
    }
  }

  async function loadNativePlugins() {
    if (agent.pluginsLoaded) return;
    agent.pluginsLoaded = true;
    await fetchNativePlugins();
    agentPaint({ scroll: false });
  }

  function pluginSkillCount(plugin) {
    // Attribute discovered skills to each plugin by path (fallback: manifest root count).
    const roots = (plugin.skillRoots || []).map(root =>
      String(root).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() + '/'
    );
    if (roots.length) {
      const matched = agent.nativeSkills.filter(skill => {
        const skillPath = String(skill.path || '').replace(/\\/g, '/').toLowerCase();
        return roots.some(root => skillPath.startsWith(root));
      }).length;
      if (matched) return matched;
    }
    return plugin.skillsCount;
  }

  function pluginsView() {
    const pluginRows = agent.plugins.length
      ? agent.plugins.map(plugin =>
          `<article data-plugin="${esc(plugin.name)}"><header><b data-user-content>${esc(plugin.name)}${plugin.version ? ' · ' + esc(plugin.version) : ''}</b><small>${I18n.text('技能')} ${pluginSkillCount(plugin)} · ${I18n.text('提示模板')} ${plugin.promptCount}</small></header>${plugin.description ? `<p data-user-content>${esc(plugin.description)}</p>` : ''}</article>`
        ).join('')
      : `<p>${I18n.text('还没有安装扩展包。')}</p>`;
    const promptRows = agent.prompts.length
      ? agent.prompts.map(prompt =>
          `<article data-prompt="${esc(prompt.name)}"><header><b data-user-content>${esc(prompt.name)}</b>${prompt.plugin ? `<small data-user-content>${esc(prompt.plugin)}</small>` : ''}</header>${prompt.description ? `<p data-user-content>${esc(prompt.description)}</p>` : ''}</article>`
        ).join('')
      : `<p>${I18n.text('还没有提示模板。')}</p>`;
    return `<div class="mcp-dialog-heading"><h2>${I18n.text('扩展包')}</h2><button type="button" class="text-button" id="agent-plugins-reload">${I18n.text('重新加载')}</button></div><p class="dialog-description">${I18n.text('声明式扩展包只提供技能与提示模板，不执行脚本或系统命令。')}</p><p><small>${I18n.text('已安装扩展包')} ${agent.plugins.length} · ${I18n.text('已发现技能')} ${agent.pluginSkillsCount} · ${I18n.text('提示模板')} ${agent.prompts.length}</small></p><div class="agent-memory-list" id="agent-plugins-list">${pluginRows}</div><h3>${I18n.text('提示模板')}</h3><p class="dialog-description">${I18n.text('在输入框使用 /prompt:名称 参数 插入模板。')}</p><div class="agent-memory-list" id="agent-prompts-list">${promptRows}</div><div class="document-form-actions"><button type="button" class="text-button" data-close-small>${I18n.text('关闭')}</button></div>`;
  }

  function openPlugins() {
    if (!agentAvailable()) return;
    showSmall(pluginsView());
    I18n.localize($('#small-dialog'));
    $('#agent-plugins-reload').onclick = () => reloadPlugins().catch(fail);
  }

  async function reloadPlugins() {
    const button = $('#agent-plugins-reload');
    if (button) button.disabled = true;
    try {
      const rows = agentPluginRows(await native('agentPluginsReload'));
      agent.plugins = rows.plugins;
      agent.prompts = rows.prompts;
      agent.pluginSkillsCount = rows.skillsCount;
      agent.pluginsLoaded = true;
      await fetchNativeSkills();
      agent.nativeSkillsLoaded = true;
      agentPaint({ scroll: false });
      if ($('#small-dialog')?.open) openPlugins();
      toast(I18n.text('扩展包已重新加载'));
    } catch (error) {
      fail(error);
    }
  }

  return {
    fetchNativeSkills,
    loadNativeSkills,
    reloadSkills,
    fetchNativePlugins,
    loadNativePlugins,
    openPlugins,
    reloadPlugins
  };
}
