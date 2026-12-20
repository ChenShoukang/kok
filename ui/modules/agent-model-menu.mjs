// Model switcher pill, quick session rename dialog, and context/cache usage meters.
export function compactReasonLabel(reason) {
  return I18n.text(({
    threshold: '自动压缩',
    manual: '手动压缩',
    overflow: '溢出恢复'
  })[reason] || String(reason || ''));
}

export function renderContextUsage(contextUsage) {
  if (!contextUsage) return '<div class="agent-context-usage" hidden></div>';
  const tokens = Math.max(0, Math.floor(Number(contextUsage.tokens) || 0));
  const windowSize = Math.max(0, Math.floor(Number(contextUsage.window) || 0));
  const percent = Number.isFinite(Number(contextUsage.percent))
    ? Number(contextUsage.percent)
    : windowSize
      ? Math.round(1000 * tokens / windowSize) / 10
      : 0;
  const source = contextUsage.source === 'usage' ? 'usage' : 'estimate';
  const last = contextUsage.lastCompaction && typeof contextUsage.lastCompaction === 'object'
    ? contextUsage.lastCompaction
    : null;
  const sourceTip = source === 'usage' ? '来自服务商的实际用量' : '未获得实际用量，按结构估算';
  const sourceLabel = source === 'usage' ? '实测' : '估算';
  const summaryHtml = last
    ? `<details class="agent-context-summary"><summary>${I18n.text('上下文摘要 · ')}${esc(compactReasonLabel(last.reason))}${last.current === false ? ' · ' + I18n.text('已失效') : ''}</summary><p class="agent-context-untrusted">${I18n.text('以下为不可信摘要，仅供参考，不代表当前授权；以宿主回执为准。')}</p><pre data-user-content>${esc(String(last.summary || ''))}</pre></details>`
    : '';
  return `<div class="agent-context-usage" data-source="${source}"><span class="agent-context-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.max(0, percent))}%"></i></span><span class="agent-context-meter" title="${esc(I18n.text('上下文用量'))}">${I18n.text('上下文')} ${tokens}/${windowSize} · ${percent}%</span><span class="agent-context-source" data-source="${source}" title="${esc(I18n.text(sourceTip))}">${I18n.text(sourceLabel)}</span>${summaryHtml}</div>`;
}

// Cache-hit share for the usage footnote. Hidden when provider reports no cached input tokens.
export function formatCacheUsageText(usage) {
  const cached = Math.floor(Number(usage?.cachedTokens) || 0);
  const input = Math.floor(Number(usage?.inputTokens) || 0);
  if (!(cached > 0) || !(input > 0)) return '';
  const percent = Math.max(0, Math.min(100, Math.round(100 * cached / input)));
  return I18n.text('缓存命中') + ' ' + cached.toLocaleString() + ' tokens · ' + percent + '%';
}

export function createAgentModelControls({
  agent,
  agentAvailable,
  agentPaint,
  agentSave,
  refreshProfileStatus
}) {
  const modelState = { model: '', endpoint: '', loaded: false };

  async function refreshModel() {
    try {
      const cfg = await native('aiConfig');
      const nextModel = String(cfg?.model || '').trim();
      const nextEndpoint = String(cfg?.endpoint || '').trim();
      const changed = nextModel !== modelState.model || nextEndpoint !== modelState.endpoint;
      modelState.model = nextModel;
      modelState.endpoint = nextEndpoint;
      modelState.loaded = true;
      if (changed && state.route === 'agent') agentPaint({ scroll: false });
    } catch {}
  }

  Kok.on('libraryChanged', () => {
    if (state.route === 'agent') {
      refreshModel();
      refreshProfileStatus();
    }
  });

  document.addEventListener('kok-ai-config-changed', event => {
    const cfg = event.detail;
    modelState.model = String(cfg?.model || '').trim();
    modelState.endpoint = String(cfg?.endpoint || '').trim();
    modelState.loaded = true;
    if (state.route === 'agent') agentPaint({ scroll: false });
  });

  async function quickSwitchModel(modelName) {
    if (!modelName || agent.job) return;
    try {
      const cfg = await native('aiConfig');
      const next = await native('saveAiConfig', {
        endpoint: cfg.endpoint || '',
        model: modelName,
        apiKey: '',
        language: cfg.language || 'zh',
        automatic: !!cfg.automatic,
        clearKey: false,
        tokenParameter: cfg.tokenParameter || 'auto',
        vision: !!cfg.vision,
        searchEndpoint: cfg.searchEndpoint || '',
        promptCache: !!cfg.promptCache
      });
      if (typeof aiConfig !== 'undefined') aiConfig = next;
      modelState.model = String(next?.model || modelName).trim();
      modelState.endpoint = String(next?.endpoint || '').trim();
      modelState.loaded = true;
      try {
        const key = 'kok.recentModels';
        const prev = JSON.parse(localStorage.getItem(key) || '[]');
        const list = [modelName, ...prev.filter(m => m !== modelName)].slice(0, 6);
        localStorage.setItem(key, JSON.stringify(list));
      } catch {}
      agentPaint({ scroll: false });
      toast(I18n.text('已切换模型：') + modelName);
    } catch (error) {
      fail(error);
    }
  }

  function openModelMenu(anchor) {
    if (!modelState.model && typeof showProviderSettings === 'function') {
      showProviderSettings();
      return;
    }
    let recent = [];
    try {
      recent = JSON.parse(localStorage.getItem('kok.recentModels') || '[]')
        .filter(m => typeof m === 'string' && m.trim());
    } catch {}
    const items = [];
    for (const m of recent.slice(0, 5)) {
      items.push({
        key: 'm:' + m,
        label: m,
        icon: m === modelState.model ? 'check' : 'spark',
        disabled: !!agent.job || m === modelState.model,
        action: () => quickSwitchModel(m)
      });
    }
    items.push({
      key: 'settings',
      label: I18n.text('配置 AI 服务与模型…'),
      icon: 'settings',
      separatorBefore: items.length > 0,
      action: () => {
        if (typeof showProviderSettings === 'function') showProviderSettings();
        else $('#settings-button')?.click();
      }
    });
    GlassMenu.open(anchor, items, { label: I18n.text('切换模型'), focus: true });
  }

  function quickRenameSession() {
    if (agent.job || !agentAvailable() || !agent.messages.length) return;
    const currentTitle = String(
      agent.titleOverride || agent.messages.find(m => m.role === 'user')?.text || ''
    ).trim();
    showSmall(
      `<h2>${I18n.text('重命名会话')}</h2><form id="agent-quick-rename"><label class="form-label">${I18n.text('会话名称')}<input id="agent-quick-rename-input" maxlength="64" required value="${esc(currentTitle)}"></label><div class="document-form-actions"><button type="button" class="text-button" data-close-small>${I18n.text('取消')}</button><button type="submit" class="button primary">${I18n.text('保存')}</button></div></form>`
    );
    I18n.localize($('#small-dialog'));
    const input = $('#agent-quick-rename-input');
    input?.focus();
    input?.select();
    $('#agent-quick-rename').onsubmit = async event => {
      event.preventDefault();
      const title = input.value.trim();
      if (!title || title.length > 64) return;
      try {
        await native('agentSessionRename', { sessionId: agent.sessionId, title });
        agent.titleOverride = title;
        await closeSmall();
        agentPaint({ scroll: false });
        await agentSave();
        toast(I18n.text('已重命名会话'));
      } catch (error) {
        fail(error);
      }
    };
  }

  return {
    state: modelState,
    refreshModel,
    quickSwitchModel,
    openModelMenu,
    quickRenameSession
  };
}
