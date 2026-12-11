const t = (zh, en) => I18n.language === 'en' ? en : zh;

function sourceAddress(message) {
  if (message.tool !== 'fetch_url' || message.status !== 'done' || !message.result?.url) return null;
  try {
    const url = new URL(message.result.url);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function pageExcerpt({ url, title, site }, text) {
  const header = `Fetched ${url}\nTitle: ${title || ''}\nSite: ${site || ''}\n\n`;
  return (text.startsWith(header) ? text.slice(header.length) : text).trim();
}

export function agentWebSource(message) {
  const address = sourceAddress(message);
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
  const address = sourceAddress(message);
  if (!address || !message.resultEventId || !message.taskId) return null;
  const event = await native('agentTaskEvents', { taskId: message.taskId, eventId: message.resultEventId });
  const result = event?.data?.result;
  if (event?.kind !== 'tool.completed' || event.data.callId !== message.id ||
      result?.url !== message.result.url || typeof result.text !== 'string') return null;
  const text = pageExcerpt(result, result.text);
  return text ? { title: (result.title || address.hostname).slice(0, 200), url: result.url, text, imageBase64: '' } : null;
}
