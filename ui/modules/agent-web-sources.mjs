const t = (zh, en) => I18n.language === 'en' ? en : zh;

function webAddress(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\\\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const url = new URL(value);
    return !url.username && !url.password && url.href.length <= 2000 ? url : null;
  } catch {
    return null;
  }
}

async function completedWebResult(message) {
  if (message.status !== 'done' || !message.resultEventId || !message.taskId) return null;
  const event = await native('agentTaskEvents', { taskId: message.taskId, eventId: message.resultEventId });
  return event?.kind === 'tool.completed' && event.data?.callId === message.id ? event.data.result : null;
}

function pageExcerpt({ url, title, site }, text) {
  const header = `Fetched ${url}\nTitle: ${title || ''}\nSite: ${site || ''}\n\n`;
  return (text.startsWith(header) ? text.slice(header.length) : text).trim();
}

export function agentWebResult(message) {
  if (message.status !== 'done') return '';
  if (message.tool === 'web_search' && message.resultEventId) {
    return `<div class="agent-web-search" data-agent-web-search>
      <span data-user-content>${esc(message.result?.query || message.args?.query || '')}</span>
      <button type="button" class="text-button" data-agent-search-results="${esc(message.id)}">${t('查看搜索结果', 'View search results')}</button>
    </div>`;
  }
  if (message.tool !== 'fetch_url') return '';
  const address = webAddress(message.result?.url);
  if (!address) return '';
  const preview = pageExcerpt(message.result, message.readPreview || '');
  const saved = message.savedId && byId(message.savedId);
  return `<section class="agent-web-source" data-agent-web-source>
    <b data-user-content>${esc(message.result.title || address.hostname)}</b>
    <small data-user-content>${esc(message.result.url)}</small>
    ${preview || message.resultEventId ? `<details class="agent-read-preview"><summary>${t('查看网页节选', 'View webpage excerpt')}</summary>
      ${preview ? `<pre data-user-content>${esc(preview)}${message.readPreview.length >= 1600 ? '…' : ''}</pre>` : ''}
      ${message.resultEventId ? `<button type="button" class="text-button" data-agent-full-result="${esc(message.id)}">${t('本次读取内容', 'Text from this read')}</button>` : ''}
    </details>` : ''}
    ${saved ? `<button type="button" class="text-button" data-agent-open-item="${esc(saved.id)}">${t('打开已保存资料', 'Open saved source')}</button>`
      : message.resultEventId && Kok.enabled('workspace') ? `<button type="button" class="text-button" data-agent-save-web-source="${esc(message.id)}">${t('保存到收件箱', 'Save to Inbox')}</button>` : ''}
  </section>`;
}

export async function readWebCapture(message) {
  if (message.tool !== 'fetch_url') return null;
  const address = webAddress(message.result?.url);
  if (!address) return null;
  const result = await completedWebResult(message);
  if (result?.url !== message.result.url || typeof result.text !== 'string') return null;
  const text = pageExcerpt(result, result.text);
  return text ? { title: (result.title || address.hostname).slice(0, 200), url: result.url, text, imageBase64: '' } : null;
}

export async function openWebSearchResults(message, active, selectSource) {
  if (message.tool !== 'web_search' || message.status !== 'done' || !message.resultEventId) return;
  showSmall(`<h2>${t('搜索结果', 'Search results')}</h2>
    <p class="dialog-description" data-user-content>${esc(message.result?.query || message.args?.query || '')}</p>
    <div data-web-search-results aria-busy="true"><p role="status">${t('正在读取记录…', 'Loading saved results…')}</p></div>
    <p class="agent-web-search-error" role="alert" data-web-search-error></p>
    <div class="document-form-actions"><button type="button" class="text-button" data-close-small>${t('关闭', 'Close')}</button></div>`);
  const panel = $('[data-web-search-results]');
  const error = $('[data-web-search-error]');
  const isOpen = () => active() && panel.isConnected && panel.closest('dialog')?.open && !panel.closest('dialog').inert;
  try {
    const result = await completedWebResult(message);
    if (!isOpen()) return;
    panel.setAttribute('aria-busy', 'false');
    panel.replaceChildren();
    const results = (Array.isArray(result?.results) ? result.results : []).slice(0, 8).flatMap(row => {
      const url = webAddress(row?.url);
      return url ? [{ url, title: row.title || url.hostname, snippet: row.snippet || '' }] : [];
    });
    if (!results.length) {
      if (typeof result?.text === 'string' && result.text.trim()) panel.innerHTML = `<pre class="agent-full-result" data-user-content>${esc(result.text)}</pre>`;
      else error.textContent = t('搜索记录已失效，请重新搜索。', 'These results are unavailable. Run the search again.');
      return;
    }
    panel.innerHTML = `<ul class="agent-web-search-list">${results.map(({ title, url, snippet }, index) => `<li>
      <h3 data-user-content>${esc(title)}</h3><small data-user-content>${esc(url.href)}</small>
      ${snippet ? `<p data-user-content>${esc(snippet)}</p>` : ''}
      <button type="button" class="text-button" data-web-select-result="${index}">${t('带入对话', 'Add to chat draft')}</button>
    </li>`).join('')}</ul>`;
    panel.onclick = async event => {
      const button = event.target.closest('[data-web-select-result]');
      const row = button && results[Number(button.dataset.webSelectResult)];
      if (!row || !isOpen() || button.disabled) return;
      button.disabled = true;
      error.textContent = '';
      try { await selectSource(row.url.href); }
      catch (failure) { if (isOpen()) error.textContent = I18n.text(failure.message); }
      finally { if (button.isConnected) button.disabled = false; }
    };
  } catch (failure) {
    if (isOpen()) { panel.setAttribute('aria-busy', 'false'); panel.replaceChildren(); error.textContent = I18n.text(failure.message); }
  }
}
