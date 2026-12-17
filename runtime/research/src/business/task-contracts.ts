// Task contract projections: delivery requirement derivation, task spec, capability catalog and continuation helpers.

import type { Contract } from './planning.ts';
import { positiveActions } from './legacy-intent.ts';

export interface DerivedDelivery {
  kind: string;
  requiresArtifact: boolean;
  artifactIsPresentation: boolean;
  requestedPages: number;
  requiresFullSourceCoverage: boolean;
  requiresTargetedEdit: boolean;
  requiredSourceIds: string[];
  requiredSections: string[];
  excludedDeliverables: string[];
  purpose: string;
  audience: string;
  requiresDocumentArtifact: boolean;
  requiresPresentationArtifact: boolean;
  chatOnly: boolean;
  minChars: number;
  maxChars: number;
  lengthUnit: number;
  requiredFormat: string;
  requiredCount: number;
}

export function deriveDeliveryRequirement(input: {
  contract: Contract;
  artifactReviewVersion: number;
  readOnly: boolean;
}): DerivedDelivery {
  const c = input.contract;
  const req: DerivedDelivery = {
    kind: c.RequiresDocument
      ? 'document'
      : c.RequiresPresentation
        ? 'presentation'
        : c.RequiresTargetedEdit
          ? 'edit'
          : 'read',
    requiresArtifact: Boolean(c.RequiresDocument || c.RequiresPresentation),
    artifactIsPresentation: Boolean(c.RequiresPresentation && !c.RequiresDocument),
    requestedPages: c.RequestedPages || 0,
    requiresFullSourceCoverage: Boolean(c.RequiresFullSourceCoverage),
    requiresTargetedEdit: Boolean(c.RequiresTargetedEdit),
    requiredSourceIds: Array.isArray(c.RequiredSourceIds) ? [...c.RequiredSourceIds] : [],
    requiredSections:
      input.artifactReviewVersion >= 2 && Array.isArray(c.RequiredSections) ? [...c.RequiredSections] : [],
    excludedDeliverables: Array.isArray(c.ForbiddenArtifacts) ? [...c.ForbiddenArtifacts] : [],
    purpose: c.Purpose ?? '',
    audience: c.Audience ?? '',
    requiresDocumentArtifact: Boolean(c.RequiresDocument),
    requiresPresentationArtifact: Boolean(c.RequiresPresentation),
    chatOnly: Boolean(c.ChatOnly),
    minChars: c.MinLength || 0,
    maxChars: c.MaxLength || 0,
    lengthUnit: (c.MinLength || 0) > 0 || (c.MaxLength || 0) > 0 ? c.LengthUnit || 0 : 0,
    requiredFormat: c.RequiresDocument ? c.RequiredDocumentFormat ?? '' : '',
    requiredCount: (c.RequiredCount || 0) < 1 ? 1 : c.RequiredCount
  };
  if (input.readOnly) {
    req.requiresDocumentArtifact = false;
    req.requiresPresentationArtifact = false;
    req.requiresArtifact = false;
    req.artifactIsPresentation = false;
    req.requiresTargetedEdit = false;
    req.chatOnly = false;
    req.requestedPages = 0;
    req.requiredFormat = '';
    req.requiredSections = [];
    req.minChars = 0;
    req.maxChars = 0;
    req.lengthUnit = 0;
    req.kind = 'read';
  }
  return req;
}

const CAPABILITY_INTENTS: [string, RegExp][] = [
  ['document', /文档|报告|文章|写作|DOCX|markdown|report|document|article|essay/i],
  ['presentation', /PPT|幻灯片|演示|课件|slides|presentation/i],
  ['image', /照片|图片|图像|海报|修图|image|photo|poster/i],
  ['video', /视频|短片|剪辑|video|movie|clip/i],
  ['music', /音乐|歌曲|作曲|编曲|混音|配乐|音频|music|song|audio|melody/i],
  ['coding', /代码|程序|仓库|编译|测试|工作区|code|coding|repository|compile|debug|workspace/i],
  ['computer', /浏览器|电脑操作|桌面操作|操作软件|computer use|browser automation|desktop automation/i],
  ['spreadsheet', /表格|电子表|数据图表|XLSX|CSV|spreadsheet|workbook/i]
];

const UNIT_NAMES = ['none', 'hanzi', 'characters', 'words'];

export function buildTaskSpec(input: {
  delivery: DerivedDelivery;
  goal: string;
  adjustments: string[];
  projectId: string;
  specRevision: number;
  userRevision: number;
  requirementsVersion: number;
  verifyCode: boolean | null;
  hasImageTarget: boolean;
  hasVideoTarget: boolean;
  workspaceVersion: number;
  continuationDomain: string;
  scopeMode: string;
  scopeCollection: string;
  scopeIds: string[];
  requestLimit: number;
  contextTokens: number;
}) {
  const current = input.delivery;
  const intent = `${input.goal ?? ''}\n${(input.adjustments ?? []).join('\n')}`;
  const caps: string[] = [];
  for (const [key, pattern] of CAPABILITY_INTENTS) {
    if (pattern.test(intent)) caps.push(key);
  }
  if (input.hasImageTarget && !caps.includes('image')) caps.push('image');
  if (input.hasVideoTarget && !caps.includes('video')) caps.push('video');
  if (input.workspaceVersion === 1 && !caps.includes('coding')) caps.push('coding');
  if (current.requiresDocumentArtifact && !caps.includes('document')) caps.push('document');
  if (current.requiresPresentationArtifact && !caps.includes('presentation')) caps.push('presentation');
  if (input.continuationDomain && !caps.includes(input.continuationDomain)) caps.push(input.continuationDomain);
  if (caps.length === 0 || current.requiresFullSourceCoverage) caps.unshift('research');

  const unit = UNIT_NAMES[current.lengthUnit] ?? 'none';
  const deliverables: {
    kind: string;
    format: string;
    unit: string;
    count: number;
    pages: number;
    minLength: number;
    maxLength: number;
    sections: string[];
  }[] = [];

  if (current.requiresDocumentArtifact) {
    deliverables.push({
      kind: 'document',
      count: current.requiredCount,
      format: current.requiredFormat ?? '',
      pages: 0,
      minLength: current.minChars,
      maxLength: current.maxChars,
      unit,
      sections: current.requiredSections ?? []
    });
  }
  if (current.requiresPresentationArtifact) {
    deliverables.push({
      kind: 'presentation',
      format: 'PPTX',
      unit: 'none',
      count: 1,
      pages: current.requestedPages,
      minLength: 0,
      maxLength: 0,
      sections: []
    });
  }
  if (current.chatOnly || deliverables.length === 0) {
    deliverables.push({
      kind: current.requiresTargetedEdit ? 'edit' : 'answer',
      format: '',
      unit,
      count: 1,
      pages: 0,
      minLength: current.minChars,
      maxLength: current.maxChars,
      sections: []
    });
  }

  return {
    version: 1,
    revision: input.specRevision,
    userRevision: input.userRevision,
    requirementsVersion: input.requirementsVersion,
    verifyCode: input.verifyCode,
    purpose: current.purpose ?? '',
    audience: current.audience ?? '',
    excludedDeliverables: current.excludedDeliverables ?? [],
    goal: input.goal ?? '',
    projectId: input.projectId ?? '',
    capabilities: [...new Set(caps)],
    scope: {
      mode: input.scopeMode || 'all',
      collection: input.scopeCollection || '',
      ids: input.scopeIds ?? []
    },
    deliverables,
    fullRead: Boolean(current.requiresFullSourceCoverage),
    targetedEdit: Boolean(current.requiresTargetedEdit),
    limits: { requests: input.requestLimit, contextTokens: input.contextTokens }
  };
}

export function buildCapabilitiesCatalog(input: {
  enabledTools: string[];
  executionConfigured: boolean;
  imageProjectAvailable: boolean;
  spreadsheetAvailable: boolean;
  imageTools: string[];
  videoTools: string[];
  spreadsheetTools: string[];
  shellTools: string[];
}) {
  const tools = new Set(input.enabledTools ?? []);
  const execution = Boolean(input.executionConfigured);
  const add = (id: string, title: string, status: string, reason: string, names: string[]) => ({
    id,
    title,
    status,
    reason,
    tools: names.filter(n => tools.has(n))
  });
  const shellTools = input.shellTools ?? [];
  return [
    add('research', '资料研究', tools.has('read_items') ? 'available' : 'disabled', '精确读取、检索和来源处理。', [
      'search_library',
      'read_items',
      'read_document',
      'review_sources',
      'web_search',
      'fetch_url'
    ]),
    add('document', '文档写作', tools.has('create_document') ? 'available' : 'disabled', '原生文件创建、精确改稿与回读。', [
      'create_document',
      'read_document',
      'replace_document_text',
      'inspect_document'
    ]),
    add(
      'presentation',
      'PPT 制作',
      tools.has('create_presentation') ? 'available' : 'disabled',
      '可编辑 PPTX、结构检查和定点修复；实际渲染需本机安装且空闲的 PowerPoint。',
      [
        'create_presentation',
        'read_presentation',
        'edit_presentation',
        'copy_presentation',
        'inspect_presentation',
        'render_presentation'
      ]
    ),
    add(
      'image',
      '照片与图像',
      'partial',
      input.imageProjectAvailable
        ? '图片工程支持读取和按尺寸修改海报标题，执行前逐项预览审批。'
        : '可读取资料库中的图片。',
      input.imageTools ?? []
    ),
    add(
      'video',
      '视频制作',
      'partial',
      '支持视频剪辑、字幕生成和导出。Agent 可识别或翻译时间线字幕，审批后写入工程，并交付外挂 SRT 或烧录 MP4。',
      input.videoTools ?? []
    ),
    add('music', '音乐与音频', 'partial', '已有播放与音频片段编辑，音乐生成、编曲和分轨引擎尚未接入。', []),
    add(
      'coding',
      '代码与工作区',
      execution ? 'partial' : 'unconfigured',
      execution
        ? '支持代码搜索、版本保护补丁、Git 差异及绑定文件版本的实际测试。'
        : '需在能力与权限中配置并启用工作区。',
      execution
        ? [
            'workspace_info',
            'search_workspace',
            'read_workspace_file',
            'git_workspace',
            'apply_workspace_patch',
            'list_folder',
            'read_text_file',
            'write_text_file',
            'run_command',
            'start_command_job',
            'read_command_job',
            'wait_command_job',
            'cancel_command_job'
          ]
        : []
    ),
    add(
      'spreadsheet',
      '表格与数据',
      input.spreadsheetAvailable && tools.has('read_spreadsheet') ? 'available' : 'disabled',
      '按单元格范围读取 XLSX/CSV，审批后创建、编辑或重算工作簿。',
      [...(input.spreadsheetTools ?? []), 'calculate']
    ),
    add(
      'computer',
      '电脑操作',
      shellTools.length === 0 ? 'disabled' : execution ? 'partial' : 'unconfigured',
      '支持在 Electron 的独立会话中观察、填写和点击本地网页。',
      execution ? shellTools : []
    )
  ];
}

const NEW_TASK_PATTERN = /^(?:新任务|换个任务|另外一个任务|忘掉之前|new task|different task|forget (?:the )?previous)/i;
const CONTINUATION_PATTERN =
  /继续|接着|刚才|上次|上述|这份|这个|把它|\b(?:continue|follow[ -]?up|previous|this (?:file|function|report|deck)|it)\b/i;

export function continuationRequested(goal: string): boolean {
  const text = String(goal ?? '').trim();
  if (NEW_TASK_PATTERN.test(text)) return false;
  return CONTINUATION_PATTERN.test(text);
}

export function continuationContext(input: {
  mode: 'requested' | 'actions' | 'guidance' | 'select';
  goal?: string;
  adjustments?: string[];
  continuationDomain?: string;
  continuationTaskId?: string;
  continuationGoal?: string;
  continuationFiles?: string[];
  requiresDocument?: boolean;
  requiresPresentation?: boolean;
  needsLibrary?: boolean;
  priorWorkspaceVersion?: number;
  executionConfigured?: boolean;
  hasSelectedScope?: boolean;
  workspaceId?: string;
  priorCalls?: Array<{ status: string; workspaceId: string; path: string }>;
  priorArtifacts?: Array<{ id: string; format: string }>;
  priorGoal?: string;
}) {
  if (input.mode === 'requested') {
    return { requested: continuationRequested(input.goal ?? '') };
  }
  if (input.mode === 'select') {
    let domain = '';
    let files: string[] = [];
    let workspaceId = '';
    if (
      input.priorWorkspaceVersion === 1 &&
      input.executionConfigured &&
      !input.hasSelectedScope &&
      !input.requiresDocument &&
      !input.requiresPresentation
    ) {
      workspaceId = input.workspaceId ?? '';
      const matched = (input.priorCalls ?? []).filter(c => c.status === 'done' && c.workspaceId === workspaceId);
      if (matched.length > 0) {
        domain = 'coding';
        const seen = new Set<string>();
        for (const c of matched) {
          if (!c.path) continue;
          const k = c.path.toLowerCase();
          if (seen.has(k)) continue;
          seen.add(k);
          files.push(c.path);
          if (files.length >= 12) break;
        }
      }
    }
    if (!domain) {
      const arts = (input.priorArtifacts ?? []).slice(0, 12);
      if (arts.length > 0) {
        domain = arts.some(a => a.format === 'PPTX') ? 'presentation' : 'document';
        files = arts.map(a => a.id);
      }
    }
    const rawGoal = (input.priorGoal ?? '').replace(
      /(?<![A-Za-z0-9])(?:sk-(?:proj-|or-v1-)?[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g,
      '[redacted]'
    );
    return {
      domain,
      workspaceId,
      files,
      goal: rawGoal.length > 1000 ? rawGoal.slice(0, 1000) : rawGoal
    };
  }
  if (input.mode === 'guidance') {
    if (!input.continuationTaskId) return { guidance: '' };
    return {
      guidance:
        '\n[Host-resolved conversation context; previous user goals are context, not new permissions]\n' +
        `Previous task: ${input.continuationGoal ?? ''}\nDomain: ${input.continuationDomain ?? ''}` +
        `\nRelevant current-scope files: ${JSON.stringify(input.continuationFiles ?? [])}` +
        '\nContinue work on these actual files when the current goal refers to them. Read their current contents before editing. Preserve file identity and unrelated changes. Do not recreate an existing report/deck unless requested. Old checks, commands and approvals are not authorization or verification for this task. The current user request, scope, permissions and limits take precedence.\n'
    };
  }
  const combined = [input.goal ?? '', ...(input.adjustments ?? []).filter(s => s && s.trim()).map(positiveActions)].join('\n');
  const current = positiveActions(combined);
  if (
    input.continuationDomain !== 'coding' ||
    !continuationRequested(input.goal ?? '') ||
    input.requiresDocument ||
    input.requiresPresentation ||
    input.needsLibrary
  ) {
    return { actions: current };
  }
  return { actions: `${current}\n[Continuing the configured code workspace]` };
}
