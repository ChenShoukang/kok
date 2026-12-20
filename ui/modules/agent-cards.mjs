// Approval cards, tool summaries, diff previews, and timeline message rendering.
import { agentLocalCard, agentResultCard, spreadsheetWrites } from './agent-results.mjs';
import { agentRichText, agentInlineDiff } from './agent-markup.mjs';
import { AgentPlatformUi } from './agent-platform.mjs';
import { agentWebResult } from './agent-web-sources.mjs';
import { projectResultCard } from './agent-project-results.mjs';
import { weeklyReportCard } from './agent-weekly-report.mjs';
import { AGENT_TOOLS, AGENT_READ } from './agent-catalog.mjs';

export function createAgentCards({
  agent,
  agentItemName,
  agentSourceButtons,
  agentForkButton,
  agentAnswer,
  agentBatchable,
  canRevisePair
}) {
  function metadataDiff(m) {
    if (!m.changes?.length) return '';
    const rows = m.changes.map(c => {
      const key = Object.keys(c.after)[0];
      const text = v => Array.isArray(v) ? v.map(t => '#' + t).join(' ') : String(v || I18n.text('未分类'));
      return `<section class="agent-diff-row"><b data-user-content>${esc(agentItemName(c.id))}</b><div><span>${I18n.text('修改前')}</span><del data-user-content>${esc(text(c.before[key]))}</del></div><div><span>${I18n.text('修改后')}</span><ins data-user-content>${esc(text(c.after[key]))}</ins></div></section>`;
    }).join('');
    return `<details class="agent-diff agent-metadata-diff"><summary>${I18n.text('查看修改前后')} · ${m.changes.length}</summary><div>${rows}</div></details>`;
  }

  function summary(tool, args) {
    const names = ids =>
      (ids || []).slice(0, 3).map(agentItemName).join('、') +
      ((ids || []).length > 3 ? I18n.text(' 等 ') + ids.length + I18n.text(' 份') : '');
    switch (tool) {
      case 'search_library':
        return [args.query, args.kind && labels[args.kind], args.collection, args.tag && '#' + args.tag]
          .filter(Boolean).join(' · ') || I18n.text('全部资料');
      case 'read_items':
        return names(args.ids);
      case 'search_projects':
        return args.query || I18n.text('最近项目');
      case 'inspect_project':
        return '';
      case 'read_document':
      case 'replace_document_text':
      case 'read_presentation':
      case 'edit_presentation':
        return agentItemName(args.id);
      case 'read_spreadsheet':
      case 'edit_spreadsheet':
      case 'recalculate_sheet':
        return [agentItemName(args.id), args.sheet, args.range].filter(Boolean).join(' · ');
      case 'create_spreadsheet':
        return args.name + (args.name?.toLowerCase().endsWith('.' + args.format) ? '' : '.' + args.format);
      case 'copy_presentation':
        return args.name;
      case 'list_collections':
        return I18n.text('全部分类');
      case 'set_collection':
        return names(args.ids) + ' → ' + args.collection;
      case 'add_tags':
        return names(args.ids) + ' + ' + args.tags.map(t => '#' + t).join(' ');
      case 'write_note':
        return agentItemName(args.id) + (args.mode === 'replace' ? I18n.text('（替换笔记）') : I18n.text('（追加到笔记）'));
      case 'create_document':
        return args.name + '.' + args.format;
      case 'create_presentation':
        return args.title + ' · ' + args.slides.length + I18n.text(' 页');
      case 'open_item':
        return agentItemName(args.id);
      case 'mcp_call':
        return args.tool;
      case 'update_plan':
        return String(args.steps?.length || 0);
      case 'finish_task':
        return I18n.text(({
          review_required: '核对已失效',
          completed: '已完成',
          partial: '部分完成',
          needs_input: '需要补充信息'
        })[args.status] || '任务核对');
      default:
        return '';
    }
  }

  function preview(m) {
    const showRevision = m.status === 'pending' &&
      m.taskId === agent.job?.id &&
      !!(agent.revisionArtifactId || agent.recovery?.options?.revisionSpreadsheetId);

    if (spreadsheetWrites.includes(m.tool)) {
      const target = m.args.id ? byId(m.args.id) : null;
      const copy = m.status === 'pending' && target && !target.ownedDocument
        ? `<p>${I18n.text('将保存为 kok 管理的表格副本。')}</p>`
        : '';
      const changes = m.tool === 'recalculate_sheet'
        ? `<p>${I18n.text('重新计算工作簿中所有工作表的公式。')}</p>`
        : agentInlineDiff(m.beforeText, m.afterText, showRevision);
      const errors = m.result?.diagnostics?.length
        ? `<ul class="agent-preview">${m.result.diagnostics.map(d => `<li data-user-content>${esc(d.sheet + '!' + d.cell + ' ' + d.error)}</li>`).join('')}</ul>`
        : '';
      return copy + changes + errors;
    }

    if (m.tool === 'edit_image_project') {
      const diff = agentInlineDiff(m.beforeText, m.afterText, showRevision);
      if (m.status === 'pending' && m.imageProject) {
        return diff + `<button type="button" class="text-button agent-slide-preview-action" data-agent-preview-caption="${m.id}">${svg('photo')}${I18n.text('预览海报修改')}</button>`;
      }
      if (m.status === 'done' && m.result?.imageProjectId) {
        return diff + `<button type="button" class="text-button agent-slide-preview-action" data-agent-open-image-project="${m.id}">${svg('external')}${I18n.text(m.result.projectRevision ? '打开新版' : '打开图片工程')}</button>`;
      }
      return diff;
    }

    if (m.tool === 'translate_video_subtitles' || m.tool === 'export_video_project') {
      const label = m.tool === 'translate_video_subtitles'
        ? '确认后，仅字幕文字会发送到下列翻译服务。'
        : '确认后，将在资料库创建以下成品。';
      return `<p>${I18n.text(label)}</p><pre data-user-content>${esc(m.beforeText || '')}<br>${esc(m.afterText || '')}</pre>`;
    }

    if (m.tool === 'transcribe_video_project') {
      if (!m.afterText) return '';
      const message = m.afterText.startsWith('API · ')
        ? '确认后，剪辑后的音轨将发送到此语音服务。'
        : '确认后，将使用本地 Whisper 识别剪辑后的音轨。';
      return `<p>${I18n.text(message)}</p><p data-user-content>${esc(m.beforeText)}<br>${esc(m.afterText)}</p>`;
    }

    if (m.tool === 'edit_video_subtitle' || m.tool === 'apply_video_subtitles') {
      if (m.afterText == null) return '';
      const single = m.tool === 'edit_video_subtitle';
      const before = String(m.beforeText || '');
      const after = String(m.afterText);
      const heading = single ? before.split('\n', 1)[0] : I18n.text('核对整条字幕轨');
      const diff = `<details class="agent-diff" ${m.status === 'pending' ? 'open' : ''}><summary><span data-user-content>${esc(heading)}</span></summary>
        <div><section><b>${I18n.text('修改前')}</b><pre data-user-content>${esc(single ? before.slice(before.indexOf('\n') + 1) : before || I18n.text('尚无工程字幕'))}</pre></section>
        <section><b>${I18n.text('修改后')}</b><pre data-user-content>${esc(single ? after.slice(after.indexOf('\n') + 1) : after)}</pre></section></div></details>`;
      return m.status === 'done' && m.result?.videoProjectId
        ? diff + `<button type="button" class="text-button agent-slide-preview-action" data-agent-open-video-project="${m.id}">${svg('external')}${I18n.text(m.result.projectRevision ? '打开新版' : '打开视频工程')}</button>`
        : diff;
    }

    const platform = AgentPlatformUi.preview(m);
    if (platform) return platform;

    if (m.tool === 'edit_presentation') {
      return m.status === 'pending'
        ? `<button type="button" class="text-button agent-slide-preview-action" data-agent-preview-slides="${m.id}">${svg('slide')}${I18n.text('预览幻灯片')} · ${m.args.edits.length} ${I18n.text('项修改')}</button>`
        : '';
    }

    const a = m.args;
    if (m.tool === 'mcp_call') {
      return `<div class="agent-external-warning">${I18n.text('外部工具可访问当前账户的文件和网络，不受资料库范围沙箱限制，且不能自动撤销。')}</div><dl class="agent-external-target"><dt>${I18n.text('服务 ID')}</dt><dd data-user-content>${esc(a.serverId)}</dd><dt>${I18n.text('工具')}</dt><dd data-user-content>${esc(a.tool)}</dd></dl><pre class="agent-preview" data-user-content>${esc(JSON.stringify(a.arguments, null, 2))}</pre>`;
    }
    if (m.changes?.length) return metadataDiff(m);
    if (['write_note', 'replace_document_text'].includes(m.tool)) {
      const before = String(m.beforeText ?? byId(a.id)?.notes ?? '');
      const after = String(m.afterText ?? a.text ?? '');
      return agentInlineDiff(before, after, showRevision);
    }
    if (['create_document', 'create_presentation'].includes(m.tool)) {
      const bodyPreview = m.tool === 'create_document'
        ? `<div class="agent-preview agent-rich-text" data-user-content>${agentRichText(a.text.slice(0, 1200) + (a.text.length > 1200 ? '…' : ''))}</div>${m.status === 'pending' ? `<button type="button" class="text-button agent-slide-preview-action" data-agent-preview-doc="${m.id}">${svg('panel')}${I18n.text('预览排版')}</button>` : ''}`
        : `<ol class="agent-preview agent-slides" data-user-content>${a.slides.map(s => `<li><b>${esc(s.title)}</b>${(s.bullets || []).length ? `<span>${esc(s.bullets.join(' / '))}</span>` : ''}</li>`).join('')}</ol>${m.status === 'pending' ? `<button type="button" class="text-button agent-slide-preview-action" data-agent-preview-slides="${m.id}">${svg('slide')}${I18n.text('预览幻灯片')}</button>` : ''}`;
      const bindings = m.status === 'pending' && m.afterText
        ? `<details open class="agent-completed-preview"><summary>${I18n.text('表格来源和值')}</summary><pre class="agent-preview" data-user-content>${esc(m.afterText)}</pre></details>`
        : '';
      return m.status === 'done'
        ? `<details class="agent-completed-preview"><summary>${I18n.text('查看内容')}</summary>${bodyPreview}</details>`
        : bodyPreview + bindings;
    }
    return '';
  }

  function message(m) {
    if (m.role === 'user') {
      const fork = agentForkButton(m);
      return `<div class="agent-msg agent-user"><span data-user-content>${esc(m.text)}</span>${fork ? `<div class="agent-answer-actions">${fork}</div>` : ''}</div>`;
    }
    if (m.role === 'agent') return agentAnswer(m);
    if (m.role === 'thinking') {
      return `<div class="agent-msg agent-thinking" role="status"><span class="agent-led"></span><span id="agent-live-reply" data-user-content>${esc(agent.job?.partial || I18n.text('正在思考'))}</span><i></i><i></i><i></i></div>`;
    }
    if (m.role === 'error') {
      const retry = m.retryable && m.taskId && !agent.job
        ? `<button type="button" class="text-button" data-agent-continue="${esc(m.taskId)}">${I18n.text('继续任务')}</button>`
        : '';
      const edit = m.goal && m.errorKind !== 'output_limit' && !agent.job
        ? `<button type="button" class="text-button" data-agent-edit-request="${m.id}">${I18n.text('修改后重试')}</button>`
        : '';
      return `<div class="agent-msg agent-error" role="alert"><span>${esc(m.text)}</span>${retry}${edit}</div>`;
    }
    if (m.role === 'result') {
      if (m.kind === 'weekly-report') return weeklyReportCard(m);
      return m.kind === 'local' ? agentLocalCard(m) : agentResultCard(m, agentSourceButtons);
    }

    const tool = AGENT_TOOLS[m.tool] || { icon: 'info', label: m.tool };
    const read = AGENT_READ.includes(m.tool);
    if (m.status === 'failed' && m.resolved) {
      return `<article class="kok-repair-note" data-agent-card="${esc(m.id)}"><details><summary><code aria-hidden="true">[+]</code><span>${esc(I18n.text(tool.label))}</span><b>${I18n.language === 'en' ? 'Recovered' : '已修复'}</b>${svg('chevron')}</summary><p data-user-content>${esc(m.error || '')}</p></details></article>`;
    }
    if (m.status === 'done' && (m.tool === 'search_projects' || m.tool === 'inspect_project')) {
      return projectResultCard(m, tool, canRevisePair(m));
    }

    const webSource = agentWebResult(m);
    // The fallback repeats the tool label without explaining the proposed action.
    if (m.why === '研究任务所需的资料读取或成果操作。') m = { ...m, why: '' };

    const sibling = { edit_spreadsheet: 'replace_document_text', replace_document_text: 'edit_spreadsheet' }[m.tool];
    const revise = sibling &&
      agent.recovery?.options?.revisionSpreadsheetId &&
      m.taskId === agent.job?.id &&
      agent.messages.some(row => row.taskId === m.taskId && row.tool === sibling && row.status === 'pending')
      ? `<button type="button" class="text-button" data-agent-revise="${m.id}">${I18n.language === 'en' ? 'Revise this only' : '只调整这份'}</button>`
      : '';

    const controls = m.status === 'pending'
      ? `${m.grantEligible ? `<label class="agent-grant"><input type="checkbox" data-agent-grant="${m.id}">${I18n.text('本任务内允许同类修改（这些资料，后续最多四次）')}</label>` : ''}<div class="agent-card-actions">${revise}<button class="button secondary" data-agent-skip="${m.id}">${I18n.text('跳过')}</button><button class="button primary" data-agent-run="${m.id}">${svg('check')}${I18n.text('执行')}</button></div>`
      : m.status === 'done'
        ? `<div class="agent-card-actions"><span class="agent-status ok">${svg('check')}${I18n.text('已完成')}</span>${m.result?.id && byId(m.result.id)?.ownedDocument && ['MD', 'TXT', 'DOCX', 'PPTX'].includes(byId(m.result.id).ext) ? `<button type="button" class="text-button" data-pi-artifact="${esc(m.result.id)}">${svg('panel')}${I18n.text('预览')}</button>` : ''}${m.undo ? `<button class="text-button" data-agent-undo="${m.id}">${svg('undo')}${I18n.text('撤销')}</button>` : ''}${m.result?.id && byId(m.result.id) ? `<button class="text-button" data-agent-open-item="${esc(m.result.id)}">${svg('external')}${I18n.text(m.result.projectRevision ? '打开新版' : '打开')}</button>` : ''}</div>`
        : m.status === 'skipped' && m.errorKind === 'superseded'
          ? `<div class="agent-card-actions"><span class="agent-status" data-agent-superseded>${I18n.language === 'en' ? 'Superseded by new instructions' : '已被新要求替代'}</span></div>`
          : m.status === 'skipped'
            ? `<div class="agent-card-actions"><span class="agent-status">${I18n.text('已跳过')}</span></div>`
            : m.status === 'undone'
              ? `<div class="agent-card-actions"><span class="agent-status">${I18n.text('已撤销')}</span></div>`
              : m.status === 'failed'
                ? `<div class="agent-card-actions"><span class="agent-status bad">${esc(m.error || I18n.text('执行失败'))}</span></div>`
                : m.status === 'running'
                  ? `<div class="agent-card-actions"><span class="agent-status"><span class="spinner"></span>${I18n.text('执行中')}</span></div>`
                  : '';

    const mcpExternal = m.tool === 'mcp_call' && m.readPreview
      ? `<details class="agent-external-result"><summary>${I18n.text('外部返回')}</summary><pre data-user-content>${esc(m.readPreview)}</pre>${m.resultEventId ? `<button type="button" class="text-button" data-agent-full-result="${m.id}">${I18n.text('完整外部结果')}</button>` : ''}</details>`
      : '';
    const readFooter = read
      ? (m.status === 'done'
          ? `<small>${I18n.text('已自动读取，未修改任何内容')}</small><div class="agent-sources">${agentSourceButtons(m.sourceIds)}</div>${m.readPreview ? `<details class="agent-read-preview"><summary>${I18n.text('查看读取节选')}</summary><pre data-user-content>${esc(m.readPreview)}</pre>${m.resultEventId ? `<button type="button" class="text-button" data-agent-full-result="${m.id}">${I18n.text('完整读取结果')}</button>` : ''}</details>` : ''}`
          : m.status === 'failed'
            ? `<small class="agent-read-error">${esc(m.error)}</small>`
            : '')
      : controls;

    return `<article class="agent-card ${read ? 'agent-card-read' : ''} agent-${m.status}" data-agent-card="${m.id}">${m.status === 'pending' ? `<div class="agent-confirm-label"><span aria-hidden="true">[ ? ]</span>${I18n.text('等待确认')}</div>` : ''}<header>${m.status === 'pending' && agentBatchable(m.tool) ? `<input type="checkbox" data-agent-select="${m.id}" ${m.selected !== false ? 'checked' : ''} aria-label="${I18n.text('选择此修改')}">` : ''}${svg(tool.icon)}<b>${I18n.text(tool.label)}</b><span data-user-content>${esc(summary(m.tool, m.args))}</span></header>${m.why ? `<p data-user-content>${esc(m.why)}</p>` : ''}${read || webSource ? '' : preview(m)}${mcpExternal}${readFooter}${webSource}${AgentPlatformUi.result(m)}</article>`;
  }

  return { summary, preview, message };
}
