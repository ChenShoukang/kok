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
  const documents = files.find(file => file.kind === 'document');
  const count = documents?.count ?? 1;
  const compound = (count > 1 || files.length > 1 || files.length === 1 && spec.fullRead && selected) &&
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
  // Compose independent stages. A workbook receipt cannot stand in for a saved slide deck
  // and a prior, approved edit must not be repeated just to refresh its verification.
  const web = available('web_search') && /联网搜索|网上搜索|上网查|搜索网页|检索网页|search (?:the )?web/i.test(goal);
  const fetch = available('fetch_url') && /(?:打开|阅读|读取|查阅)(?:网页|链接|原网页)|(?:阅读|读取|分析|查阅|read|fetch)\s*https?:\/\//i.test(goal);
  const workbook = /工作簿|单元格|工作表|表格|xlsx|excel|csv|spreadsheet/i.test(goal);
  const sheetChanges = available('edit_spreadsheet') && (plan.pairedRevision || used('edit_spreadsheet').length > 0 ||
    workbook && (changing && !files.length || /(?:修改|更新|编辑|更正|edit|update)\s*(?:所选|这个|原有|当前|the )?(?:工作簿|单元格|工作表|表格|xlsx|excel|csv|spreadsheet)|\b[A-Z]{1,3}\d+\s*(?:改为|改成)/i.test(goal)));
  const recalc = workbook && /重算|重新计算|recalculate/i.test(goal) && available('recalculate_sheet');
  const create = available('create_spreadsheet') && (used('create_spreadsheet').length > 0 ||
    /(?:创建|生成|新建|导出|create|export)[^。；;，,\n]{0,26}(?:表格|工作簿|xlsx|csv|spreadsheet)/i.test(goal));
  const sheetInput = available('read_spreadsheet') && (sheetChanges || recalc ||
    files.length > 0 && workbook && selected && input.assets?.some(a=>a.role==='source' && /^(xlsx|csv)$/i.test(a.format)));
  const sheet = sheetInput || create || recalc || sheetChanges;
  if (!edit && !compound && !sheet && !(web || fetch && files.length)) return;
  if (files.some(f=>!available('create_'+f.kind))) return;
  if (web) add('search','检索相关来源','Search for sources',used('web_search'));
  if (fetch) add('web','阅读原网页','Read source pages',used('fetch_url'));
  if (edit || spec.fullRead && selected) {
    const originals = spec.scope.ids.filter(id=>!writes.some(r=>r.outputId===id&&r.tool.startsWith('create_')));
    const reads = plan.receipts.filter(r => !r.hostGenerated && ['read_items','read_document','read_presentation','read_spreadsheet'].includes(r.tool)
      && r.sources?.some(id=>originals.includes(id)));
    const covered = !spec.fullRead || originals.every(id=>reads.some(r=>r.sources?.includes(id)));
    add('inputs','读取原件，核对本次范围','Check original inputs', covered ? reads : []);
  } else if (sheetInput) add('inputs','读取原表与选区','Inspect the workbook and range',used('read_spreadsheet'));
  if (sheetChanges) add('cells','逐项核对单元格修改','Review cell changes',used('edit_spreadsheet').filter(r=>!plan.pairedRevision || r.current && r.verified));
  if (recalc) add('calculate','重新计算公式','Recalculate formulas',used('recalculate_sheet'));
  if (create) add('workbook','生成新表格','Create workbook',used('create_spreadsheet'));
  if (edit && plan.pairedRevision)
    add('edit','逐项核对文档正文修改','Review Word edits',used('replace_document_text').filter(r=>r.current));
  else if (edit && (!sheet || /文档|演示|幻灯片|word|ppt/i.test(goal)))
    add('edit','保留无关内容，逐项确认修改','Review each targeted edit',used('replace_document_text','edit_presentation'));
  if (documents) {
    const saved = [...new Map(used('create_document').filter(r => r.outputId).map(r => [r.outputId, r])).values()];
    add('document', count > 1 ? '生成并保存 ' + count + ' 份文档' : '生成并保存文档',
      count > 1 ? 'Save ' + count + ' documents' : 'Save the document',
      saved.length >= count ? saved.slice(-count) : []);
  }
  if (files.some(f=>f.kind==='presentation')) add('slides','制作并保存演示文稿','Save the presentation',used('create_presentation','copy_presentation'));
  if (!files.length && !edit && !sheet) return rows;
  const latest = [...new Map(writes.map(r=>[r.outputId!,r])).values()];
  const readbacks = latest.map(w=>['edit_spreadsheet','recalculate_sheet','create_spreadsheet'].includes(w.tool)
    ? w.current && w.verified ? w : undefined
    : plan.receipts.findLast(r=>r.current && r.sources?.includes(w.outputId!) &&
      plan.receipts.indexOf(r)>plan.receipts.indexOf(w) && ['read_items','read_document','read_presentation'].includes(r.tool)));
  const issues = inspectionGaps(Object.values(input.resume||{}).filter(isRecord));
  add('verify','回读已保存的版本','Read back saved versions',
    !issues.length && rows.every(s=>s.status==='done') && readbacks.every((r): r is Receipt=>!!r) ? [...new Set(readbacks)] : []);
  // Preserve all proposed outcomes when a long plan exceeds the eight-step journal format.
  if (rows.length>8) {
    const group=rows.splice(0,rows.length-7);
    rows.unshift({id:'prepare',kind:'tool',title:group.map(r=>r.title).join(' / '),
      status:group.every(r=>r.status==='done')?'done':'in_progress',evidence:group.flatMap(r=>r.evidence).slice(-12)});
  }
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
