import { z } from 'zod';

const text = z.string();
const terminal = new Set(['completed', 'partial', 'needs_input', 'limited', 'cancelled', 'review_required']);
const statuses = z.enum(['created', 'running', 'waiting', 'paused', 'stopped', 'failed', 'completed', 'partial', 'needs_input', 'limited', 'cancelled', 'review_required']);
const lifecycle = z.object({
  status: statuses, phase: text, error: text, errorKind: text, retryable: z.boolean(), cancelRequested: z.boolean(),
});

const call = z.object({
  id: text, tool: text, status: text, error: text.nullish(), errorKind: text.nullish(), retryable: z.boolean(),
  steering: z.number().int(), attempt: z.number().int().optional(),
  repairFor: text.nullish(), canReadFromStart: z.boolean().optional(), shell: z.boolean().optional(),
  readOnly: z.boolean().optional(), serial: z.boolean().optional(), approvedRequirement: z.boolean().optional(),
  approval: z.enum(['normal', 'requirements', 'spreadsheet', 'image', 'video', 'external']).optional(),
  targets: z.array(text).optional(), targetsInScope: z.boolean().optional(),
});
const grant = z.object({ id: text, tool: text, ids: z.array(text), steering: z.number().int(), remaining: z.number().int() });
const review = z.object({
  approvalPolicy: text, project: z.boolean(), planned: z.boolean().default(false), child: z.boolean(), foreground: z.boolean(),
  pairedRevision: z.boolean().optional(), correctionQueued: z.boolean().optional(),
  steering: z.number().int(), grants: z.array(grant).max(1024),
});
const readiness = z.object({
  state: lifecycle, calls: z.array(call).max(1024), requests: z.number().int(), requestLimit: z.number().int(),
});
const input = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('update_plan'), current: z.boolean(), revision: z.number().int(),
    previous: z.unknown(), update: z.unknown() }),
  z.object({ operation: z.literal('transition'), state: lifecycle, event: text,
    phase: text.nullish(), outcome: statuses.nullish(), limited: z.boolean().optional(), message: text.nullish(),
    errorKind: text.nullish(), retryable: z.boolean().optional(), verified: z.boolean() }),
  readiness.extend({ operation: z.literal('readiness'), research: z.boolean(), progressStopped: z.boolean() }),
  z.object({ operation: z.literal('recover'), calls: z.array(call).max(1024) }),
  z.object({ operation: z.literal('approval'), review, call: call.nullish(), active: z.boolean(),
    approve: z.boolean(), batch: z.boolean(), grant: z.boolean(), automatic: z.boolean() }),
  z.object({ operation: z.literal('grant_info'), review, call }),
  readiness.extend({ operation: z.literal('next'), review, writing: z.boolean(), forced: z.boolean(),
    steer: text.nullish(), follow: text.nullish(), completion: statuses.nullish() }),
]);

type Input = z.infer<typeof input>;
type Call = z.infer<typeof call>;
type Review = z.infer<typeof review>;

function transition(command: Extract<Input, { operation: 'transition' }>) {
  const state = { ...command.state };
  switch (command.event) {
    case 'task.running': Object.assign(state, { status: 'running', error: '', errorKind: '', retryable: false }); break;
    case 'task.phase':
      state.phase = command.phase ?? '';
      if (state.status === 'waiting') state.status = 'running';
      break;
    case 'task.waiting': Object.assign(state, { status: 'waiting', phase: '等待确认' }); break;
    case 'task.continued': Object.assign(state, { status: 'paused', phase: '等待继续' }); break;
    case 'task.cancel_requested':
    case 'task.cancelled': Object.assign(state, { cancelRequested: true, status: 'cancelled', phase: '任务已取消' }); break;
    case 'task.paused':
    case 'task.stopped':
      if (!state.cancelRequested) Object.assign(state, { status: command.event === 'task.paused' ? 'paused' : 'stopped', phase: '任务已暂停' });
      break;
    case 'task.failed': Object.assign(state, { status: 'failed', error: command.message ?? '', errorKind: command.errorKind ?? '', retryable: command.retryable ?? false }); break;
    case 'task.completed':
      state.status = command.limited ? 'limited' : (command.outcome ?? 'completed');
      state.phase = { completed: '已完成', partial: '部分完成', needs_input: '需要补充信息' }[state.status as 'completed' | 'partial' | 'needs_input'] ?? '已达到本次请求上限。';
      break;
    case 'tool.undone':
    case 'task.review_invalidated':
    case 'task.requirements_updated':
    case 'task.adjusted':
      if (command.verified && (state.status === 'completed' || state.status === 'partial')) {
        Object.assign(state, { status: 'review_required', phase: '核对已失效，请重新检查结果。' });
      }
      break;
  }
  if (state.cancelRequested) Object.assign(state, { status: 'cancelled', phase: '任务已取消' });
  return state;
}

const grantable = new Set(['set_collection', 'add_tags', 'write_note']);
const grantEligible = (review: Review, call: Call) => review.approvalPolicy === 'task' &&
  !review.planned && !review.project && !review.child && grantable.has(call.tool) && !!call.targets?.length && call.targetsInScope === true;
const matchingGrant = (review: Review, call: Call) => review.foreground && grantEligible(review, call)
  ? review.grants.findLast(row => row.tool === call.tool && row.steering === review.steering && row.remaining > 0 &&
    call.targets!.every(target => row.ids.includes(target))) : undefined;
const fail = (kind: string, message: string, retryable = false) => ({ action: 'fail', kind, message, retryable });
const uncertainWrite = () => fail('uncertain_write', '上次写入结果尚未核对，不能自动重放。请核对改动后重新规划。');
const externalPending = (calls: Call[]) => calls.some(call => call.tool === 'mcp_call' && call.status === 'running');
// Older journals may have marked a failed mutation retryable. Never route it to the read queue.
const uncertain = (calls: Call[]) => calls.find(call => call.status === 'failed' &&
  (['uncertain_external', 'uncertain_write'].includes(call.errorKind ?? '') || (call.retryable && !call.readOnly)));

const external = new Set(['mcp_call','delegate_task','delegate_parallel','run_code','start_command_job','render_presentation','web_search','fetch_url']);
function approvalGroup(call: Call) {
  if (call.tool === 'propose_task_spec') return 'requirements';
  if (['create_spreadsheet','edit_spreadsheet','recalculate_sheet'].includes(call.tool)) return 'spreadsheet';
  if (call.tool === 'edit_image_project') return 'image';
  if (['read_video_project','edit_video_subtitle','transcribe_video_project','apply_video_subtitles','translate_video_subtitles','export_video_project'].includes(call.tool)) return 'video';
  if (call.shell || external.has(call.tool)) return 'external';
  return call.approval ?? 'normal';
}
function approval(command: Extract<Input, { operation: 'approval' }>) {
  const { call, review, batch, grant, automatic } = command;
  if (!command.active || !call || call.status !== 'pending') {
    return automatic ? { action: 'wait' } : fail('state', '请先继续任务并重新确认操作。');
  }
  if (review.approvalPolicy === 'read_only') return fail('approval', '只读任务不允许执行修改。');
  // Between input.queued and task.adjusted an old click can still arrive from the renderer.
  if (review.pairedRevision && review.correctionQueued)
    return automatic ? { action: 'wait' } : fail('state', '用户要求已更新，请使用当前版本。');
  if (!command.approve) return { action: 'reject' };
  if (call.steering !== review.steering) {
    return automatic ? { action: 'wait' } : fail('state', '用户要求已更新，请使用当前版本。');
  }
  if (batch || grant || automatic) {
    if (review.project) return fail('approval', '项目中的修改需要逐项确认。');
    switch (approvalGroup(call)) {
      case 'requirements': return fail('approval', '需求变更需要单独确认。');
      case 'spreadsheet': return fail('approval', '表格修改需要单独确认。');
      case 'image': return fail('approval', '海报修改需要单独确认。');
      case 'video': return fail('approval', '字幕修改需要单独确认。');
      case 'external': if (batch) return fail('approval', '外部工具需要逐项确认。'); break;
    }
    if (review.planned || review.approvalPolicy === 'each') return fail('approval', '请逐项确认修改。');
  }
  if (grant && (batch || automatic || !grantEligible(review, call) || !review.foreground)) {
    return fail('approval', '此操作不能授予本任务许可。');
  }
  const permit = automatic ? matchingGrant(review, call) : undefined;
  if (automatic && !permit) return { action: 'wait' };
  const approval = approvalGroup(call) === 'requirements' ? 'individual_requirements' :
    automatic ? 'task_grant' : batch ? 'batch' : 'individual';
  return { action: 'apply', approval, grantId: permit?.id, targets: grant ? call.targets : undefined };
}

function next(command: Extract<Input, { operation: 'next' }>) {
  const { calls, review } = command;
  // A receipt and its native read-back must finish before the next model step.
  if (command.writing || calls.some(call => call.status === 'running')) return { action: 'wait' };
  const ambiguous = uncertain(calls);
  if (ambiguous && ambiguous.errorKind !== 'uncertain_external') return uncertainWrite();
  if (ambiguous) return fail('uncertain_external', '外部工具结果尚未确认，不能自动重放。请先检查外部服务。');
  const queued = calls.filter(call => call.status === 'queued');
  if (queued.length) {
    const single = (selected: Call[]) => selected.map(call => [call.id]);
    const requirements = queued.filter(call => ['update_task_spec', 'propose_task_spec'].includes(call.tool));
    const plan = queued.filter(call => call.tool === 'update_plan');
    const finish = queued.filter(call => call.tool === 'finish_task');
    const reads = queued.filter(call => !['update_task_spec', 'propose_task_spec', 'update_plan', 'finish_task'].includes(call.tool));
    return { action: 'read', groups: [...single(requirements), ...single(plan), ...single(reads.filter(call => call.serial)),
      reads.filter(call => !call.serial).map(call => call.id), ...single(finish)].filter(group => group.length) };
  }
  const failure = calls.find(call => call.status === 'failed' && call.retryable);
  // Retry one transient local read in place. Writes and external tools must never enter the read queue.
  if (failure?.readOnly && failure.attempt === 1 && failure.steering === review.steering &&
      ['read_document', 'read_items', 'read_presentation', 'read_spreadsheet'].includes(failure.tool) &&
      ['timeout', 'io', 'busy', 'network'].includes(failure.errorKind ?? '') &&
      command.requests < command.requestLimit && !command.steer) return { action: 'retry_read', id: failure.id };
  if (failure) return fail(failure.errorKind ?? '', failure.error ?? '', true);
  const pending = calls.filter(call => call.status === 'pending');
  // For a paired revision, a correction must take effect before an outstanding approval.
  // Never interrupt an applied write, its read-back, or an uncertain operation above.
  if (review.pairedRevision && command.steer) return { action: 'steer', id: command.steer };
  if (pending.length) {
    const automatic = pending.find(call => call.steering === review.steering && matchingGrant(review, call));
    return automatic ? { action: 'approve', id: automatic.id } : { action: 'wait', waitingForUser: true };
  }
  if (!command.forced && command.steer) return { action: 'steer', id: command.steer };
  // One same-source fallback per user instruction. Never route around policy or replay a write.
  const last = calls.at(-1);
  if (last?.canReadFromStart && last.tool === 'read_document' && last.readOnly && last.status === 'failed' &&
      last.errorKind === 'validation' && last.steering === review.steering && !command.steer && !command.completion &&
      command.requests < command.requestLimit && !calls.some(c=>c.steering===review.steering &&
        (c.repairFor || c.status==='skipped' || c.status==='undone' || c.status==='failed' && c!==last)))
    return { action:'repair_read', id:last.id };
  if (!command.forced && command.completion) {
    return command.follow ? { action: 'follow', id: command.follow } : { action: 'finish', outcome: command.completion };
  }
  return command.requests >= command.requestLimit ? { action: 'limit' } : { action: 'model' };
}

const stepList = z.array(z.object({
  id: text.max(32).refine(s=>!!s.trim()), title: text.max(160).refine(s=>!!s.trim()),
  kind: z.enum(['tool','reasoning']).default('tool'), status: z.enum(['pending','in_progress','done','blocked']),
  evidence: z.array(text.max(32)).max(12),
})).min(1).max(8).refine(rows=>new Set(rows.map(row=>row.id)).size===rows.length);

// Merge by stable ID in authored order. A revision belongs to a journaled plan, not a chat turn.
// The native host still authenticates every evidence reference against its own operation log.
function updatePlan(command: Extract<Input,{operation:'update_plan'}>) {
  const parsed = z.object({ steps:stepList, merge:z.boolean().optional(), baseRevision:z.number().int().nonnegative().optional() }).safeParse(command.update);
  if (!parsed.success) return fail('validation','任务计划格式无效，请检查步骤标识、状态和依据。');
  const {merge,baseRevision,steps} = parsed.data;
  if ((merge || baseRevision!==undefined) && baseRevision!==command.revision)
    return fail('verification','计划版本已变化，请查看当前计划后再更新。Current plan revision: '+command.revision);
  let rows=steps;
  if (merge) {
    const prior=stepList.safeParse(command.previous);
    if (!command.current || !prior.success) return fail('verification','旧计划已失效，请按最新要求提交完整计划。');
    const combined=new Map(prior.data.map(row=>[row.id,row]));
    for (const step of steps) combined.set(step.id,step);
    rows=[...combined.values()];
  }
  if (rows.length>8 || rows.filter(s=>s.status==='in_progress').length>1)
    return fail('validation','计划最多八步，同时只能有一个进行中的步骤。');
  if (rows.some(s=>s.kind==='tool' && s.status==='done' && !s.evidence.length))
    return fail('verification','完成的计划步骤需要实际执行依据。');
  return {action:'plan',steps:rows};
}

export function taskControl(value: unknown) {
  const command = input.parse(value);
  switch (command.operation) {
    case 'update_plan': return updatePlan(command);
    case 'transition': return transition(command);
    case 'readiness': {
      const { state, calls, research, requests, requestLimit } = command;
      const clean = research && !state.cancelRequested && !uncertain(calls) &&
        !['uncertain_external', 'uncertain_write', 'budget'].includes(state.errorKind);
      return {
        resumable: clean && !terminal.has(state.status) && !externalPending(calls) &&
          (requests < requestLimit || calls.some(call => call.status === 'pending')),
        respondable: clean && (state.status === 'needs_input' || command.progressStopped) &&
          requests < requestLimit && !calls.some(call => call.status === 'running' || call.status === 'pending'),
      };
    }
    case 'recover':
      if (uncertain(command.calls) || command.calls.some(call => call.status === 'running' && !call.readOnly && !call.approvedRequirement)) return uncertainWrite();
      return { action: 'retry', ids: command.calls.filter(call =>
        call.status === 'running' || (call.status === 'failed' && call.retryable && call.readOnly)).map(call => call.id) };
    case 'approval': return approval(command);
    case 'grant_info': return {
      eligible: grantEligible(command.review, command.call), grantId: matchingGrant(command.review, command.call)?.id,
    };
    case 'next': return next(command);
  }
}
