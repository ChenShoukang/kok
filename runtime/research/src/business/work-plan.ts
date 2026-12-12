import { isRecord, type StepInput } from '../contracts.ts';

type Plan = NonNullable<StepInput['executionPlan']>;
type Receipt = Plan['receipts'][number];

// The host supplies successful, still-executed receipts. A proposed change or a model's
// claim is never progress. Once the model provides a better plan it owns subsequent updates.
export function automaticPlan(input: StepInput): Plan['steps'] | undefined {
  const spec = input.taskSpec, plan = input.executionPlan;
  if (!spec || !plan?.automatic || !plan.current || input.hold ||
      !input.tools.some(t => t.function.name === 'update_plan')) return;
  const files = spec.deliverables.filter(d => ['document','presentation'].includes(d.kind));
  const selected = spec.scope.mode === 'selected' && spec.scope.ids.length > 0;
  const edit = spec.targetedEdit && !files.length && selected &&
    input.tools.some(t => ['replace_document_text','edit_presentation'].includes(t.function.name));
  const compound = (files.length > 1 || files.length === 1 && spec.fullRead && selected) &&
    files.every(d=>input.tools.some(t=>t.function.name==='create_'+d.kind));
  if (!edit && !compound) return;
  const en = !/[\u3400-\u9fff]/.test(spec.goal);
  const rows: Plan['steps'] = [];
  const add = (id:string, zh:string, english:string, proof: Receipt[]) => {
    const evidence = proof.slice(-12).map(r => r.kok_call_id);
    const status = evidence.length ? 'done' : rows.some(row => row.status === 'in_progress') ? 'pending' : 'in_progress';
    rows.push({ id, title:en ? english : zh, status, kind:'tool', evidence });
  };
  const writes = plan.receipts.filter(r => r.outputId);
  if (edit || spec.fullRead && selected) {
    const originals = spec.scope.ids.filter(id=>!writes.some(r=>r.outputId===id&&r.tool.startsWith('create_')));
    const reads = plan.receipts.filter(r => !r.hostGenerated && ['read_items','read_document','read_presentation','read_spreadsheet'].includes(r.tool)
      && r.sources?.some(id=>originals.includes(id)));
    const covered = !spec.fullRead || originals.every(id=>reads.some(r=>r.sources?.includes(id)));
    add('inputs','读取原件，核对本次范围','Check original inputs', covered ? reads : []);
  }
  if (edit) add('edit','保留无关内容，逐项确认修改','Review each targeted edit', writes.filter(r=>['replace_document_text','edit_presentation'].includes(r.tool)));
  for (const file of files) {
    if (file.kind === 'document') add('document','生成并保存文档','Save the document',writes.filter(r=>r.tool==='create_document'));
    else add('slides','制作并保存演示文稿','Save the presentation',writes.filter(r=>['create_presentation','copy_presentation'].includes(r.tool)));
  }
  const latest = [...new Map(writes.map(r=>[r.outputId!,r])).values()];
  const readbacks = latest.map(w=>plan.receipts.findLast(r=>r.current && r.sources?.includes(w.outputId!) &&
    plan.receipts.indexOf(r)>plan.receipts.indexOf(w) && ['read_items','read_document','read_presentation'].includes(r.tool)));
  const issues = inspectionGaps(Object.values(input.resume||{}).filter(isRecord));
  add('verify','回读已保存的版本','Read back saved versions',
    !issues.length && rows.every(s=>s.status==='done') && readbacks.every((r): r is Receipt=>!!r) ? [...new Set(readbacks)] : []);
  return rows;
}

// Read only structured checks, never instructions or suggested commands inside file contents.
export function inspectionGaps(receipts: Record<string,unknown>[]): string[] {
  const gaps = new Set<string>();
  for (const receipt of receipts) {
    if (receipt.status !== 'done' || !isRecord(receipt.result)) continue;
    const review = receipt.result.artifactReview;
    if (!isRecord(review)) continue;
    if (typeof review.errors === 'number' && review.errors > 0) gaps.add('structural errors');
    const check = review.deliveryCheck;
    if (isRecord(check) && check.withinBounds === false) gaps.add('length outside requested range');
    if (isRecord(check) && check.formatMatches === false) gaps.add('incorrect file format');
  }
  return [...gaps];
}
