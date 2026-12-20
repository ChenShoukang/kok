// Tool labels, starter suggestions, and studio icons for the Agent workspace.
export const AGENT_TOOLS = {
  search_library: { icon: 'search', label: '搜索资料库' },
  read_items: { icon: 'document', label: '阅读资料' },
  review_sources: { icon: 'check', label: '资料阅读状态' },
  list_collections: { icon: 'folder', label: '查看分类' },
  search_projects: { icon: 'search', label: '查找项目' },
  inspect_project: { icon: 'check', label: '检查项目影响' },
  inspect_document: { icon: 'check', label: '检查文档成果' },
  inspect_presentation: { icon: 'check', label: '检查演示文稿' },
  render_presentation: { icon: 'slide', label: '渲染演示文稿' },
  read_document: { icon: 'document', label: '读取文档原文' },
  replace_document_text: { icon: 'edit', label: '修改文档正文' },
  read_presentation: { icon: 'slide', label: '读取幻灯片' },
  copy_presentation: { icon: 'copy', label: '复制演示文稿' },
  edit_presentation: { icon: 'slide', label: '修改演示文稿' },
  read_spreadsheet: { icon: 'document', label: '读取表格' },
  create_spreadsheet: { icon: 'plus', label: '新建表格' },
  edit_spreadsheet: { icon: 'edit', label: '修改表格单元格' },
  recalculate_sheet: { icon: 'refresh', label: '重算工作簿' },
  read_image_project: { icon: 'photo', label: '读取图片工程' },
  edit_image_project: { icon: 'edit', label: '修改海报标题' },
  set_collection: { icon: 'folder', label: '移入分类' },
  add_tags: { icon: 'tag', label: '添加标签' },
  write_note: { icon: 'edit', label: '写入笔记' },
  create_document: { icon: 'document', label: '新建文档' },
  create_presentation: { icon: 'slide', label: '新建演示文稿' },
  open_item: { icon: 'external', label: '打开文件' }
};

export const AGENT_READ = [
  'search_library',
  'read_items',
  'list_collections',
  'read_spreadsheet',
  'read_image_project'
];

export const AGENT_SUGGESTIONS = {
  library: [
    ['帮我把一个想法整理成可执行的方案', 'edit', '整理思路'],
    ['帮我制定一份计划', 'list', '制定计划'],
    ['制作一份演示文稿', 'slide', '制作演示']
  ],
  document: [
    ['总结要点', 'document'],
    ['提取待办', 'check'],
    ['生成一页笔记', 'edit']
  ],
  pdf: [
    ['看懂这份资料', 'document'],
    ['提取要点', 'list'],
    ['生成演示', 'slide']
  ],
  files: [
    ['比较差异', 'layers'],
    ['汇总共同观点', 'list'],
    ['整理成一篇笔记', 'edit']
  ],
  video: [
    ['整理重点与时间点', 'video'],
    ['生成字幕摘要', 'document']
  ],
  photo: [
    ['整理图片说明', 'photo']
  ]
};

// Bespoke editorial flat studio icons for Agent starters & branch tree.
export const AGENT_STUDIO_ICONS = {
  example: '<svg class="ui-icon studio-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5.5 3.5h8.5l4.5 4.5v12.5h-13V3.5Z" fill="currentColor" fill-opacity=".1" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/><path d="M14 3.5V8h4.5M9 12.5h6M9 16h4" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/><circle cx="9.5" cy="8.5" r="1.3" fill="currentColor"/></svg>',
  edit: '<svg class="ui-icon studio-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4" width="6.5" height="6" rx="1.8" fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-width="1.65"/><rect x="14" y="4" width="6.5" height="6" rx="1.8" fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-width="1.65"/><rect x="8.75" y="14" width="6.5" height="6" rx="1.8" fill="currentColor" fill-opacity=".16" stroke="currentColor" stroke-width="1.65"/><path d="M10 7h4M6.75 10v2h10.5v-2M12 12v2" stroke="currentColor" stroke-width="1.6"/></svg>',
  list: '<svg class="ui-icon studio-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4" width="5" height="5" rx="1.4" fill="currentColor" fill-opacity=".16" stroke="currentColor" stroke-width="1.65"/><rect x="3.5" y="11" width="5" height="5" rx="1.4" fill="currentColor" fill-opacity=".16" stroke="currentColor" stroke-width="1.65"/><path d="M11.5 6.5h9M11.5 13.5h9M6 19.5h14.5" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/><circle cx="6" cy="19.5" r="1.4" fill="currentColor"/></svg>',
  slide: '<svg class="ui-icon studio-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="2.5" y="4" width="19" height="13" rx="2.2" fill="currentColor" fill-opacity=".1" stroke="currentColor" stroke-width="1.65"/><rect x="5.5" y="7" width="6" height="5" rx="1" fill="currentColor" fill-opacity=".22"/><path d="M14 8.2h4.5M14 11.2h3.5M12 17v3.5M8.5 20.5h7" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/></svg>',
  branch: '<svg class="ui-icon studio-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="6.5" cy="6" r="2.3" fill="currentColor" fill-opacity=".16" stroke="currentColor" stroke-width="1.65"/><circle cx="6.5" cy="18" r="2.3" fill="currentColor" fill-opacity=".16" stroke="currentColor" stroke-width="1.65"/><circle cx="17.5" cy="10" r="2.3" fill="currentColor" fill-opacity=".16" stroke="currentColor" stroke-width="1.65"/><path d="M6.5 8.3v7.4M8.8 18h4.2a4.5 4.5 0 0 0 4.5-4.5v-1.2" stroke="currentColor" stroke-width="1.65"/></svg>',
  profile: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="8" r="3.6" fill="currentColor" fill-opacity=".14" stroke="currentColor" stroke-width="1.75"/><path d="M5.2 19.2c1.2-3.2 3.8-4.7 6.8-4.7s5.6 1.5 6.8 4.7" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>'
};

const STARTER_TONES = {
  example: 'teal',
  edit: 'indigo',
  list: 'amber',
  slide: 'rose',
  document: 'sky',
  check: 'teal',
  layers: 'indigo',
  video: 'rose',
  photo: 'amber'
};

// Suggestions follow the user's current material instead of presenting a fixed menu of technical actions.
export function agentSuggestionsFor(contextIds) {
  const items = (contextIds || []).filter(id => byId(id)).map(byId);
  if (!items.length) return AGENT_SUGGESTIONS.library;
  if (items.length > 1) return AGENT_SUGGESTIONS.files;
  const item = items[0];
  if (item.kind === 'video') return AGENT_SUGGESTIONS.video;
  if (item.kind === 'photo') return AGENT_SUGGESTIONS.photo;
  if (String(item.ext || '').toUpperCase() === 'PDF') return AGENT_SUGGESTIONS.pdf;
  return AGENT_SUGGESTIONS.document;
}

export function agentStarterIcon(icon) {
  return AGENT_STUDIO_ICONS[icon] || glyph(icon);
}

export function agentStarterTone(icon) {
  return STARTER_TONES[icon] || 'indigo';
}

export function renderAgentStarters(empty, contextIds) {
  if (!empty) return '<div class="agent-starters" hidden></div>';
  const suggestions = agentSuggestionsFor(contextIds);
  const example = globalThis.DocumentUi?.exampleAvailable()
    ? `<button type="button" data-example-work data-tone="teal"><span class="starter-badge">${AGENT_STUDIO_ICONS.example}</span><span>${I18n.text('用示例试一次')}</span></button>`
    : '';
  const personal = `<button type="button" data-agent-personal><span class="starter-badge">${svg('bookmark')}</span><span>${I18n.text('工作习惯与技能')}</span></button>`;
  const items = suggestions
    .map(([text, icon, label]) => `<button type="button" data-agent-starter="${esc(I18n.text(text))}" data-tone="${agentStarterTone(icon)}"><span class="starter-badge">${agentStarterIcon(icon)}</span><span>${I18n.text(label || text)}</span></button>`)
    .join('');
  return `<div class="agent-starters">${example}${items}${personal}</div>`;
}
