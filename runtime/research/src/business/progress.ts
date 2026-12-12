import { isRecord, type StepInput } from '../contracts.ts';
import { inspectionGaps } from './work-plan.ts';
export interface ProgressFact { tool: string; fingerprint: string; current: boolean; turnId: string; failed?: boolean }
const stableReads = new Set(['read_items', 'read_document', 'read_presentation', 'read_workspace_file', 'inspect_document', 'inspect_presentation', 'review_sources', 'recall_result', 'update_task_spec']);

// Successful job polling, browser observations and writes are outside this guard.
// Any intervening different result, offset, file version, tool or user revision resets the run.
export function progressDecision(input: { calls: ProgressFact[] }) {
  const tail = input.calls.at(-1);
  if (!tail || (!tail.failed && (!tail.current || !stableReads.has(tail.tool)))) return { action: 'continue', repeats: 0 };
  let repeats = 0, turn = '';
  for (const call of [...input.calls].reverse()) {
    if ((!call.current && !call.failed) || call.tool !== tail.tool || call.fingerprint !== tail.fingerprint) break;
    if (call.turnId && call.turnId === turn) continue;
    turn = call.turnId; repeats++;
  }
  return { action: repeats >= 3 ? 'stop' : repeats >= 2 ? 'warn' : 'continue', repeats };
}

// Derive advice from the host's tool envelope only. Text inside results never controls recovery.
export function nextWork(input: StepInput) {
  const receipts = Object.values(input.resume || {}).filter(isRecord);
  const failed = receipts.filter(r => r.status === 'failed');
  const hold = input.hold || receipts.some(r => r.status === 'skipped' || r.status === 'undone') ||
    failed.some(r => ['uncertain_write', 'uncertain_external', 'policy', 'blocked', 'permission', 'conflict', 'budget'].includes(String(r.errorKind)));
  const plan = input.executionPlan;
  const open = plan?.current && plan.steps.find(step => step.status === 'in_progress' || step.status === 'pending');
  const blocked = plan?.current && plan.steps.some(step => step.status === 'blocked');
  const gaps = inspectionGaps(receipts);
  const repair = gaps.length>0 || failed.some(r => ['source', 'missing_source', 'format', 'validation', 'verification'].includes(String(r.errorKind)));
  let advice = '';
  if (hold) advice = 'Do not retry refused actions, bypass permissions or replay uncertain writes. Report unfinished work and wait for the user.';
  else if (gaps.length) advice = 'Saved result failed checks: ' + gaps.join(', ') + '. Inspect the affected result and fix only these gaps, in place when supported. Use a fresh individual proposal, verify again, never recreate successful outputs.';
  else if (failed.length && failed.every(r=>r.tool==='read_document' && Array.isArray(r.hostReadBacks) && r.hostReadBacks.length))
    advice = 'An out-of-range read failed. The host already recovered the same source via read_items in hostReadBacks. Use this receipt to change the approach. Verify the exact text with a valid range before editing. Do not repeat the failed range.';
  else if (failed.length) advice = 'A tool failed. Inspect the error and change the approach. Correct arguments or use another authorized read of the same source, e.g. read_items instead of read_document. Update the remaining plan. Preserve successful results. A failure is never evidence. Any new change requires fresh individual approval.';
  else if (input.followThrough) advice = 'Your last answer stopped before the task was verified. Take the next concrete step now, or reconcile update_plan with receipt IDs. Do not redo completed changes. If blocked, identify the missing input.';
  else if (open) advice = 'Continue the next unfinished step. Reuse previous receipts. Do not pause just to report progress.';
  const unfinished = !!open || !!blocked || repair;
  const canContinue = !hold && !blocked && !input.followThrough && unfinished && (input.guidance?.remaining ?? 0) > 1;
  return { advice, unfinished, canContinue, repair };
}
