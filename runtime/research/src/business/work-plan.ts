import { isRecord, type StepInput } from '../contracts.ts';
import { actions } from './planning.ts';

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
  const en = !/[\u3400-\u9fff]/.test(spec.goal);
  const rows: Plan['steps'] = [];
  const add = (id:string, zh:string, english:string, proof: Receipt[]) => {
    const evidence = proof.slice(-12).map(r => r.kok_call_id);
    const status = evidence.length ? 'done' : rows.some(row => row.status === 'in_progress') ? 'pending' : 'in_progress';
    rows.push({ id, title:en ? english : zh, status, kind:'tool', evidence });
  };
  const writes = plan.receipts.filter(r => r.outputId);
  const available = (tool:string) => input.tools.some(t=>t.function.name===tool);
  const used = (...tools:string[]) => plan.receipts.filter(r=>tools.includes(r.tool));
  const goal = actions(input.guidance?.latestUser || spec.goal);
  const changing = /修改|改成|改为|改到|调整|移动|上移|下移|替换|更正|编辑|换成|更新|\b(?:move|edit|adjust|replace|change|update)\b/i.test(goal);

  // Dedicated project tools exist only for the project the user selected. Their operation
  // receipts have an embedded read-back. Never use a preview or an older version as proof.
  const finishProject = (tool:string) => {
    const saved = used(tool).at(-1);
    add('verify','核对已保存版本','Check saved version',saved?.current && saved.verified && rows.every(r=>r.status==='done') ? [saved] : []);
    return rows;
  };
  if (available('edit_image_project') && (changing || used('edit_image_project').length)) {
    add('inputs','核对海报尺寸与图层','Check poster sizes and layers',used('read_image_project'));
    add('edit','确认指定尺寸的改动','Review the selected size',used('edit_image_project'));
    return finishProject('edit_image_project');
  }
  if (available('read_video_project')) {
    const candidate = ['translate_video_subtitles','transcribe_video_project'].find(available);
    if (candidate) {
      const translate=candidate==='translate_video_subtitles';
      add('track',translate?'生成译文候选':'识别带时间码的字幕',translate?'Prepare translated captions':'Transcribe timed captions',used(candidate));
      add('apply','核对字幕差异并保存','Review and save captions',used('apply_video_subtitles'));
    } else if (available('edit_video_subtitle') && (changing || used('edit_video_subtitle').length)) {
      add('inputs','定位字幕与时间码','Locate cue and timecode',used('read_video_project'));
      add('edit','确认字幕修改','Review caption change',used('edit_video_subtitle'));
      return finishProject('edit_video_subtitle');
    }
    if (available('export_video_project')) {
      add('export','确认导出文件','Review the export',used('export_video_project'));
      return finishProject('export_video_project');
    }
    if (candidate) return finishProject('apply_video_subtitles');
  }
  if (!files.length && available('open_browser') && available('read_browser') &&
      /本地验证浏览器|localhost|127\.0\.0\.1|local browser/i.test(goal) && /核对|检查|验证结果|回读|读回|verify|check/i.test(goal)) {
    add('open','确认打开本地页面','Review opening the local page',used('open_browser'));
    const changed = used('browser_action');
    if (available('browser_action') && /填写|点击|选择|输入|\b(?:fill|click|select|type)\b/i.test(goal))
      add('interact','逐项确认页面操作','Review each page action',changed);
    const last = used('open_browser','browser_action').at(-1);
    const observations = last ? used('read_browser').filter(r=>plan.receipts.indexOf(r)>plan.receipts.indexOf(last)) : [];
    add('verify','核对页面实际响应','Inspect the page response',last?.conditionVerified ? [last] : observations);
    return rows;
  }
  if (!files.length && available('edit_spreadsheet') && /工作簿|单元格|工作表|表格|xlsx|excel|csv|spreadsheet/i.test(goal)) {
    const recalc = /重算|重新计算|recalculate/i.test(goal) && available('recalculate_sheet');
    const create = /(?:创建|生成|新建|导出|create|export)[^。；;\n]{0,35}(?:表格|工作簿|xlsx|csv|spreadsheet)/i.test(goal) && available('create_spreadsheet');
    if (changing || recalc) {
      add('inputs','读取原表与选区','Inspect the workbook and range',used('read_spreadsheet'));
      if (changing) add('edit','逐项核对单元格修改','Review cell changes',used('edit_spreadsheet'));
      if (recalc) add('calculate','重新计算公式','Recalculate formulas',used('recalculate_sheet'));
      if (create) add('create','生成新表格','Create workbook',used('create_spreadsheet'));
      const saved=[...new Map(used('edit_spreadsheet','recalculate_sheet','create_spreadsheet').map(r=>[r.outputId,r])).values()];
      add('verify','核对已保存的表格','Check saved spreadsheets',rows.every(r=>r.status==='done') && saved.every(r=>r.outputId && r.verified && r.current)?saved:[]);
      return rows;
    }
  }
  if (!edit && !compound) return;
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
