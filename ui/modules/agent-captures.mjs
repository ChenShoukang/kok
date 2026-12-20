// Save Agent replies as library documents and capture/inspect web search sources.
export function createAgentCaptures({
  agent,
  agentAvailable,
  agentItemName,
  agentPaint,
  agentSave,
  agentSaveSoon,
  agentAppendDraft,
  agentHideSuggest,
  agentSyncInput,
  getArtifactEpoch,
  readWebCapture,
  openWebSearchResults
}) {
  async function saveAnswer(id) {
    const answer = agent.messages.find(m => m.id === id && m.role === 'agent');
    if (!answer || agent.job || !agentAvailable()) return;
    const session = agent.sessionId;
    showSmall(
      `<h2>${I18n.text('保存回答')}</h2><form id="agent-answer-form"><label class="form-label">${I18n.text('文档名称')}<input id="agent-answer-name" maxlength="100" required value="${esc(I18n.text('Agent 摘录'))}"></label><label class="form-label">${I18n.text('格式')}<select id="agent-answer-format"><option value="md">Markdown</option><option value="docx">Word</option></select></label><pre class="agent-save-preview" data-user-content>${esc(answer.text)}</pre><div class="document-form-actions"><button type="button" class="text-button" data-close-small>${I18n.text('取消')}</button><button type="submit" class="button primary">${I18n.text('保存')}</button></div></form>`
    );
    I18n.localize($('#small-dialog'));
    $('#agent-answer-name').select();
    let saving = false;
    let card = null;
    $('#agent-answer-form').onsubmit = async event => {
      event.preventDefault();
      if (saving || session !== agent.sessionId || !agentAvailable()) return;
      saving = true;
      const button = event.target.querySelector('[type=submit]');
      button.disabled = true;
      try {
        const ids = (answer.sourceIds || []).filter(sourceId => byId(sourceId));
        const sources = ids.map(sourceId => '- ' + agentItemName(sourceId)).join('\n');
        const args = {
          name: $('#agent-answer-name').value.trim(),
          format: $('#agent-answer-format').value,
          collection: '',
          text: answer.text + (sources ? '\n\n' + I18n.text('已读取来源') + '\n' + sources : '')
        };
        card = { id: uid(), role: 'tool', tool: 'create_document', args, why: I18n.text('保存回答'), status: 'running' };
        agent.messages.push(card);
        const item = await native('createDocument', {
          name: args.name,
          format: args.format,
          collection: '',
          text: args.text
        });
        card.result = { id: item.id };
        card.undoCreated = { id: item.id, stamp: await native('agentCreatedStamp', { id: item.id }) };
        card.undo = () => native('agentUndoCreated', card.undoCreated);
        card.status = 'done';
        answer.savedId = card.result.id;
        await refresh();
        await closeSmall();
        agentPaint();
        toast('回答已保存。');
      } catch (error) {
        if (card) {
          card.status = 'failed';
          card.error = error.message;
        }
        agentPaint({ scroll: false });
        fail(error);
      } finally {
        saving = false;
        button.disabled = false;
      }
    };
  }

  async function saveWebSource(button) {
    const message = agent.messages.find(m => m.id === button.dataset.agentSaveWebSource);
    if (!message || button.disabled || !agentAvailable() || !Kok.enabled('workspace')) return;
    const session = agent.sessionId;
    const epoch = getArtifactEpoch();
    const sameLibrary = () => epoch === getArtifactEpoch() && agentAvailable();
    const active = () => sameLibrary() && session === agent.sessionId;
    button.disabled = true;
    try {
      const capture = await readWebCapture(message);
      if (!active()) return;
      if (!capture) throw Error(I18n.text('网页读取记录已失效，请重新读取。'));
      const item = await native('captureSource', { capture });
      if (!sameLibrary()) return;
      if (active()) {
        const current = agent.messages.find(m => m.id === message.id && m.taskId === message.taskId);
        if (current) current.savedId = item.id;
      }
      await refresh();
      if (active()) {
        await agentSave();
        toast(I18n.text('已保存到收件箱。'));
      }
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  }

  async function showWebSearchResults(id) {
    const message = agent.messages.find(m => m.id === id);
    if (!message || !agentAvailable()) return;
    const session = agent.sessionId;
    const epoch = getArtifactEpoch();
    const active = () => session === agent.sessionId && epoch === getArtifactEpoch() && agentAvailable();
    await openWebSearchResults(message, active, async url => {
      const input = $('#agent-input');
      if (!input || !active()) return;
      const intent = I18n.language === 'en'
        ? 'Read this webpage and cite its final URL.'
        : '请读取这个网页，并引用最终来源网址。';
      const inputText = agent.draft.trim();
      const available = input.maxLength - (inputText ? inputText.length + 1 : 0);
      if (url.length > available) throw Error(I18n.text('草稿没有足够空间容纳这个网址。'));
      const request = intent + '\n' + url;
      agentAppendDraft([request.length <= available ? request : url]);
      agentHideSuggest();
      agentSyncInput();
      agentSaveSoon();
      await closeSmall();
      if (active() && input.isConnected) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    });
  }

  return { saveAnswer, saveWebSource, showWebSearchResults };
}
