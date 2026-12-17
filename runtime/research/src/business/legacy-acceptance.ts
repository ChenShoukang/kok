import { measureBody } from './review.ts';
import { positiveActions } from './legacy-intent.ts';

export interface LegacyRequirementInput {
  chatOnly: boolean;
  requiresDocumentArtifact: boolean;
  requiresPresentationArtifact: boolean;
  requiresTargetedEdit: boolean;
  requiresFullSourceCoverage: boolean;
  requiredFormat: string;
  requestedPages: number;
  minChars: number;
  maxChars: number;
  lengthUnit: number; // 0=None, 1=Hanzi, 2=Characters, 3=Words
}

export interface LegacyDocumentCheckInput {
  finalId: string | null;
  itemName: string;
  itemExt: string;
  available: boolean;
  bodyText: string | null;
  bodyError: string | null;
  readBackOk: boolean;
  readBackDetail: string;
  oppositeCreated: boolean;
  undoneOrFailed: boolean;
}

export interface LegacyPresentationCheckInput {
  finalId: string | null;
  itemName: string;
  available: boolean;
  pagesOk: boolean;
  pages: number;
  deckOk: boolean;
  deckTotal: number;
  deckCovered: number;
  deckDetail: string;
  textOk: boolean;
  oppositeCreated: boolean;
  undoneOrFailed: boolean;
}

export interface LegacyEditCheckInput {
  hasEdit: boolean;
  targetId: string;
  targetName: string | null;
  isDeck: boolean;
  covered: boolean;
  detail: string;
}

export interface LegacyChatCheckInput {
  lastAssistantText: string;
  pendingFinishSummary: string;
}

export interface LegacyFullCoverageInput {
  ok: boolean;
  detail: string;
  error: string | null;
}

export interface LegacyAcceptanceInput {
  requirement: LegacyRequirementInput;
  document?: LegacyDocumentCheckInput | null;
  presentation?: LegacyPresentationCheckInput | null;
  edit?: LegacyEditCheckInput | null;
  chat?: LegacyChatCheckInput | null;
  fullCoverage?: LegacyFullCoverageInput | null;
}

function normalizeFormat(format: string | undefined): string {
  if (!format || !format.trim()) return '';
  const value = format.trim().toUpperCase();
  if (value.includes('DOCX') || value.includes('WORD')) return 'DOCX';
  if (value.includes('MARKDOWN') || value === 'MD') return 'MD';
  if (value.includes('TXT') || value === 'TEXT') return 'TXT';
  return value;
}

function measureLength(text: string | null | undefined, lengthUnit: number): number {
  if (!text || !text.trim()) return 0;
  const counts = measureBody(text);
  if (lengthUnit === 2) return counts.characters;
  if (lengthUnit === 3) return counts.words;
  return counts.hanzi;
}

function unitText(lengthUnit: number): string {
  if (lengthUnit === 2) return '个字符';
  if (lengthUnit === 3) return '个英文单词';
  return '个汉字';
}

function rangeText(req: LegacyRequirementInput): string {
  const unit = unitText(req.lengthUnit);
  if (req.minChars > 0 && req.maxChars > 0) return `${req.minChars}-${req.maxChars} ${unit}`;
  if (req.minChars > 0) return `不少于 ${req.minChars} ${unit}`;
  return `不超过 ${req.maxChars} ${unit}`;
}

function inRange(measured: number, req: LegacyRequirementInput): boolean {
  return (req.minChars <= 0 || measured >= req.minChars) && (req.maxChars <= 0 || measured <= req.maxChars);
}

function missingArtifactMessage(
  req: LegacyRequirementInput,
  oppositeCreated: boolean,
  undoneOrFailed: boolean,
  isDocument: boolean
): string {
  const wanted = isDocument
    ? req.requiresPresentationArtifact
      ? '文档与演示文稿'
      : '文档（MD/TXT/DOCX）'
    : req.requiresDocumentArtifact
      ? '文档与演示文稿'
      : 'PPTX 演示文稿';
  const hint = isDocument ? 'create_document' : 'create_presentation';
  if (oppositeCreated) {
    return `交付物类型不符：目标要求${wanted}，但本任务只成功创建了${isDocument ? '演示文稿' : '文档'}。请用 ${hint} 生成目标类型的成果并充分回读，再 finish_task(completed)；已通过的内容保留，只需补齐缺失的交付物类型。`;
  }
  if (undoneOrFailed) {
    return `本任务创建的${isDocument ? '文档' : '演示文稿'}成果已不在资料库或已被撤销，不能作为交付物。请重新调用 ${hint} 创建成果并充分回读，再 finish_task(completed)；已通过的其他内容保留。`;
  }
  return `目标要求交付${wanted}，但本任务没有成功创建成果。请调用 ${hint} 生成真实文件，等待用户审批通过，再充分回读确认，然后重新 finish_task(completed)；已完成的分析与读取会保留，只需补齐缺失的成果。`;
}

function lostArtifactMessage(id: string, isDocument: boolean): string {
  const hint = isDocument ? 'create_document' : 'create_presentation';
  return `最终交付物${id} 已不在资料库、被撤销或不再属于本任务，不能作为交付物。请重新调用 ${hint} 创建成果并充分回读，再 finish_task(completed)；已通过的其他内容保留。`;
}

export function legacyDeliveryProblem(input: LegacyAcceptanceInput): string {
  const req = input.requirement;
  if (!req) return '';

  // 1) Document delivery
  if (!req.chatOnly && req.requiresDocumentArtifact && input.document) {
    const doc = input.document;
    if (!doc.finalId) {
      return missingArtifactMessage(req, doc.oppositeCreated, doc.undoneOrFailed, true);
    }
    if (!doc.available) {
      return lostArtifactMessage(doc.finalId, true);
    }
    const wantedFormat = normalizeFormat(req.requiredFormat);
    if (wantedFormat) {
      const actualFormat = normalizeFormat(doc.itemExt);
      if (actualFormat !== wantedFormat) {
        const displayExt = doc.itemExt && doc.itemExt.trim() ? doc.itemExt : '未知';
        return `交付格式不符：最终文档「${doc.itemName}」(${doc.finalId}) 的实际格式是 ${displayExt}，目标要求 ${wantedFormat}。请用 create_document 创建 ${wantedFormat} 格式的最终文档并充分回读，再 finish_task(completed)；已通过的内容保留，只需修复格式不符项。`;
      }
    }
    if (req.minChars > 0 || req.maxChars > 0) {
      if (doc.bodyError) {
        return `最终文档「${doc.itemName}」(${doc.finalId}) 的正文当前无法读取（${doc.bodyError}），不能验证字数要求。请修复或重新保存该文档并充分回读后再 finish_task(completed)；已通过的内容保留。`;
      }
      const measured = measureLength(doc.bodyText, req.lengthUnit);
      if (!inRange(measured, req)) {
        const direction = req.maxChars > 0 && measured > req.maxChars ? '超出' : '不足';
        return `最终文档「${doc.itemName}」(${doc.finalId}) 正文实测 ${measured} ${unitText(req.lengthUnit)}，要求 ${rangeText(req)}，字数${direction}。请补充或精简该文档正文后重新充分回读，再 finish_task(completed)；已通过的内容保留，只需处理这一份最终交付物的字数不符项。`;
      }
    }
    if (!doc.readBackOk) {
      const suffix = doc.readBackDetail && doc.readBackDetail.trim() ? `（${doc.readBackDetail}）。` : '。';
      return `文档成果「${doc.itemName}」(${doc.finalId}) 在创建/修改后还没有充分回读，不能标记 completed${suffix}请调用 read_items/read_document 读到正文至少前 8000 字符（或全文），确认内容后再 finish_task(completed)；只需补这次回读，已通过的内容和成果保留。`;
    }
  }

  // 2) Presentation delivery
  if (!req.chatOnly && req.requiresPresentationArtifact && input.presentation) {
    const pres = input.presentation;
    if (!pres.finalId) {
      return missingArtifactMessage(req, pres.oppositeCreated, pres.undoneOrFailed, false);
    }
    if (!pres.available) {
      return lostArtifactMessage(pres.finalId, false);
    }
    if (!pres.pagesOk) {
      return `演示文稿「${pres.itemName}」(${pres.finalId}) 无法重新打开，不能作为可信交付物。请修复或重新用 create_presentation 生成完整 PPTX 并回读，再结束任务；其他已通过内容保留。`;
    }
    if (req.requestedPages > 0 && pres.pages !== req.requestedPages) {
      return `演示文稿「${pres.itemName}」(${pres.finalId}) 实际 ${pres.pages} 页，目标要求 ${req.requestedPages} 页（含封面）。请调整页数（插入/删除页面或重做不足部分）后用 read_presentation 从头读到末页，再重新 finish_task(completed)；已符合要求的页面和内容保留，只需处理页数不符项。`;
    }
    if (!pres.deckOk && !pres.textOk) {
      const totalDisplay = pres.deckTotal > 0 ? pres.deckTotal : pres.pages;
      const detailSuffix = pres.deckDetail && pres.deckDetail.trim() ? `；${pres.deckDetail}` : '';
      return `演示文稿「${pres.itemName}」(${pres.finalId}) 在创建/修改后还没有覆盖全部页面的当前回读，不能标记 completed（实际已覆盖 ${pres.deckCovered} / ${totalDisplay} 页${detailSuffix}）。请用 read_presentation 从 start_page=1 读到末页并覆盖全部 ${pres.pages} 页（或 read_items/read_document 读到全文），再 finish_task(completed)；只需补这次回读，已完成的成果保留。`;
    }
  }

  // 3) Targeted revision
  if (!req.chatOnly && req.requiresTargetedEdit && input.edit) {
    const edit = input.edit;
    if (!edit.hasEdit) {
      return '这是定点改稿任务，但本任务没有成功且当前有效的改稿记录（replace_document_text / edit_presentation）。请先读取目标文件，再提交精确替换并等待用户审批通过，然后回读并重新 finish_task(completed)。已通过的读取与手动修改保留，只需补未通过的改稿。';
    }
    if (!edit.covered) {
      const label = edit.targetName ? `${edit.targetName} (${edit.targetId})` : edit.targetId;
      const detailSuffix = edit.detail && edit.detail.trim() ? `；${edit.detail}` : '';
      const action = edit.isDeck ? 'read_presentation 读完全部页面' : 'read_items/read_document 读取修改后的正文';
      return `改稿已完成，但在那次修改之后还没有当前有效的回读，不能标记 completed（目标 ${label} 的改后版本未核对${detailSuffix}）。请用 ${action} 核对后再 finish_task(completed)；只需补这次改后回读，已通过的改动保留。`;
    }
  }

  // 4) Chat-only delivery
  if (req.chatOnly && (req.minChars > 0 || req.maxChars > 0) && input.chat) {
    const measured = Math.max(
      measureLength(input.chat.lastAssistantText, req.lengthUnit),
      measureLength(input.chat.pendingFinishSummary, req.lengthUnit)
    );
    if (!inRange(measured, req)) {
      const direction = req.maxChars > 0 && measured > req.maxChars ? '超出' : '不足';
      return `聊天交付正文实测 ${measured} ${unitText(req.lengthUnit)}，要求 ${rangeText(req)}，字数${direction}。请直接在最终回复中补足或精简内容（也可以把完整正文放进 finish_task 的 summary），再重新 finish_task(completed)；已完成的读取与成果保留，只需处理长度不符项。`;
    }
  }

  // 5) Full-source coverage
  if (req.requiresFullSourceCoverage && input.fullCoverage) {
    const fc = input.fullCoverage;
    if (fc.error) {
      return `无法确认资料全文覆盖：${fc.error}。请重新读取全部来源后重试；已生成的内容保留。`;
    }
    if (!fc.ok) {
      const detail = fc.detail && fc.detail.trim() ? fc.detail : '部分来源尚未完整读取。';
      return `任务要求读完所有资料，但仍有未覆盖内容：${detail} 请用 read_items/read_document 按 offset/next_offset 继续读到末尾（PPT 来源用 read_presentation 读完全部页面），然后重新 finish_task(completed)；已读完的来源和已生成内容会保留，只需补读未覆盖部分。`;
    }
  }

  return '';
}

export function legacyCodeProblem(input: {
  goal: string;
  adjustments: string[];
  intent: string;
  approvalPolicy: string;
  workspaceVersion: number;
  workspaceId: string;
  calls: Array<{
    tool: string;
    status: string;
    sequence: number;
    path: string;
    hash: string;
    workspaceId: string;
    jobState: string;
    exitCode: number | null;
    inputsCurrent: boolean;
    outputsVerified: boolean;
    checkedInputs: Array<{ path: string; sha256: string; workspaceId: string }>;
  }>;
  files: Array<{ path: string; hash: string; available: boolean }>;
}): string {
  const adjustments = input.adjustments ?? [];
  const rawGoal = [input.goal ?? '', ...adjustments.filter(a => a && a.trim()).map(positiveActions)].join('\n');
  const goal = positiveActions(rawGoal);
  const calls = input.calls ?? [];

  const lastByPath = (list: typeof calls) => {
    const map = new Map<string, (typeof calls)[number]>();
    for (const c of list) map.set(c.path.toLowerCase(), c);
    return Array.from(map.values());
  };

  const mutations = lastByPath(
    calls.filter(c => (c.tool === 'apply_workspace_patch' || c.tool === 'write_text_file') && c.status === 'done' && c.hash)
  );
  const reads = lastByPath(calls.filter(c => c.tool === 'read_workspace_file' && c.status === 'done' && c.path));

  if (mutations.length === 0 && (input.intent === 'discuss' || input.approvalPolicy === 'read_only')) return '';
  const analysis = /^(?:请|帮我|只|仅|先|\s)*(?:解释|分析|讨论|阅读|评估|审查|查看|explain\b|analy[sz]e\b|discuss\b|review\b|read\b|describe\b)/i.test(goal);
  const thenWrite = /(?:然后|并|再|\band\b|\bthen\b)[^。！？;\n]{0,30}(?:修复|修改|实现|新增|优化|完善|\bfix\b|\bedit\b|\bimplement\b|\boptimize\b)/i.test(goal);
  if (mutations.length === 0 && analysis && !thenWrite) return '';

  const change = /修复|修改|实现|新增|添加|重构|优化|完善|\b(?:fix|implement|refactor|change|edit|optimize)\b|(?:^|[。！？；;\n])\s*(?:please\s+)?add\s+/i.test(goal);
  let targets = mutations.map(m => {
    const laterRead = reads
      .filter(r => r.sequence > m.sequence && r.path.toLowerCase() === m.path.toLowerCase())
      .at(-1);
    return laterRead ?? m;
  });
  if (targets.length === 0 && input.workspaceVersion === 1 && change) targets = reads;
  if (targets.length === 0) {
    return input.workspaceVersion === 1 && change ? '代码任务尚无目标文件读取或可验证改动，请先检查实际代码。' : '';
  }

  const fileMap = new Map((input.files ?? []).map(f => [f.path.toLowerCase(), f]));
  for (const target of targets) {
    if (target.workspaceId !== input.workspaceId) {
      return '工作区已变化，旧工作区的补丁和验证不能证明当前结果。';
    }
    const f = fileMap.get(target.path.toLowerCase());
    if (!f || !f.available) return '代码文件当前不可读取：' + target.path;
    if (f.hash !== target.hash) return '代码文件在补丁后已变化，请重新读取并验证当前版本：' + target.path;
  }

  const decline = (msg: string) => /(?:不要|无需|不必|不用)[^。；;，,\n]{0,30}(?:测试|运行|编译|验证)|do not run|skip tests/i.test(msg);
  let declined = decline(input.goal ?? '');
  for (const adj of adjustments) {
    if (decline(adj)) declined = true;
    else if (/(?:运行|执行|重跑|编译|构建|验证)|\b(?:run|rerun|execute|build|verify|test|check)\b/i.test(positiveActions(adj))) {
      declined = false;
    }
  }
  const verify = !declined && (/测试|编译|运行|验证|\b(?:test|build|verify|run|check)\b/i.test(goal) || (mutations.length === 0 && change));
  if (!verify) return '';

  const cmdTools = new Set(['start_command_job', 'read_command_job', 'wait_command_job', 'cancel_command_job', 'run_command']);
  const receipts = calls.filter(
    c =>
      c.status === 'done' &&
      cmdTools.has(c.tool) &&
      (!c.jobState || c.jobState === 'completed') &&
      c.exitCode === 0 &&
      c.inputsCurrent &&
      c.outputsVerified
  );
  const proven = (target: (typeof targets)[number]) =>
    receipts.some(r =>
      (r.checkedInputs ?? []).some(
        i =>
          i.path.toLowerCase() === target.path.toLowerCase() &&
          i.sha256 === target.hash &&
          i.workspaceId === input.workspaceId
      )
    );
  if (mutations.length === 0 && targets.some(proven)) return '';
  for (const target of targets) {
    if (!proven(target)) {
      return '当前代码版本尚无成功的实际验证。请使用 start_command_job 的 inputs 声明改动文件，运行适用测试并等待实际退出码 0：' + target.path;
    }
  }
  return '';
}
