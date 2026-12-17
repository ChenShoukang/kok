import type { Contract } from './planning.ts';

export type DeliveryContext = {
  videoExportFormat?: string; videoTranslationLanguage?: string; videoSubtitleGeneration?: boolean;
  videoProject?: boolean; imageProject?: boolean; reviewSections: boolean; readOnly: boolean;
};

function lengthRange(c: Contract) {
  const unit = c.LengthUnit === 2 ? '字符' : c.LengthUnit === 3 ? '英文单词' : '汉字';
  const { MinLength: min, MaxLength: max } = c;
  if (min > 0 && max > 0) return min + '-' + max + ' 个' + unit;
  if (min > 0) return '不少于 ' + min + ' 个' + unit;
  if (max > 0) return '不超过 ' + max + ' 个' + unit;
  return '';
}

// Keep the delivery prompt on the same revision as the planner's acceptance contract.
export function deliveryGuidance(c: Contract, ctx: DeliveryContext) {
  const parts: string[] = [];
  const coverage = c.RequiresFullSourceCoverage && c.RequiredSourceIds.length > 0;
  const fullRead = "FULL-SOURCE COVERAGE: the current requirement asks for complete sources. Use read_items/read_document with offset/max_chars (follow has_more/next_offset) until every required source is read to its end (presentation sources count through read_presentation page coverage); a sampled or partial read is NOT full coverage. recall_result does not add coverage.";
  const range = ctx.readOnly ? '' : lengthRange(c);
  if (c.ChatOnly) {
    parts.push(range ? "CHAT DELIVERY (host-verified): the user asked for a chat answer, so do NOT create or edit library files; the final chat answer (or the finish_task summary when longer) is measured and must be " + range + "." : "CHAT DELIVERY (host-verified): the user asked for a chat answer, so do NOT create or edit library files; answer directly in the chat.");
    if (coverage) parts.push(fullRead);
    return ' ' + parts.join(' ');
  }
  if (c.RequiresDocument) {
    parts.push("DELIVERY ACCEPTANCE (host-verified): the CURRENT requirement needs a real library document" +
      (c.RequiredDocumentFormat ? " in " + c.RequiredDocumentFormat + " format" : "") +
      (c.RequiredCount > 1
        ? ". Check each of the last " + c.RequiredCount + " distinct documents. Each file must still exist and belong to this task"
        : ". The FINAL deliverable is the last document this task creates: it must still exist and belong to this task") +
      (range ? ", the measured body length must be " + range : "") +
      ", and there must be a sufficient read-back of THAT file after its creation/last edit (read_items/read_document covering at least the first 8000 characters or the whole file).");
    if (!ctx.readOnly && ctx.reviewSections && c.RequiredSections.length) {
      parts.push("REQUIRED REPORT SECTIONS (host-verified against the actual saved file): " + c.RequiredSections.join("; ") + ". Each needs a standalone heading and nonempty body text. A title mentioned in prose is insufficient. Repair missing/empty sections locally and preserve other content.");
    }
  }
  if (c.RequiresPresentation) {
    parts.push("DELIVERY ACCEPTANCE (host-verified): the CURRENT requirement needs a real editable PPTX; the FINAL deliverable is the LAST deck this task creates and its actual slide count must be" +
      (c.RequestedPages > 0 ? " exactly " + c.RequestedPages + " pages (including a cover)" : " whatever the current requirement asks") +
      ". A completed result needs a full-page read-back via read_presentation (cover every page; max_pages must reach the end) or a full-text read_items/read_document read-back of that same deck.");
  }
  if (ctx.videoExportFormat) parts.push("Use export_video_project after any requested subtitle save and wait for the verified " + ctx.videoExportFormat + " file receipt.");
  if (ctx.videoTranslationLanguage) parts.push("Call translate_video_subtitles, then apply_video_subtitles to review and save the timed translation into " + ctx.videoTranslationLanguage + ". Wait for both approvals.");
  else if (ctx.videoSubtitleGeneration) parts.push("For the attached timeline, call transcribe_video_project and then apply_video_subtitles. Wait for individual approval of recognition and the verified save receipt for its result.");
  else if (c.RequiresTargetedEdit) {
    if (ctx.videoProject) parts.push("DELIVERY ACCEPTANCE (host-verified): read_video_project for the exact cue, then edit_video_subtitle. Wait for individual approval and the verified save receipt.");
    else if (ctx.imageProject) parts.push("DELIVERY ACCEPTANCE (host-verified): read the selected image project, use edit_image_project for the exact requested output and caption properties, and wait for approval and its verified save receipt.");
    else parts.push("DELIVERY ACCEPTANCE (host-verified): this is a targeted revision; completed requires a successful, still-current replace_document_text/edit_presentation on the target AND a current read-back AFTER the edit (document coverage for docs, every page for decks). No automatic read-back means you must read the edited file yourself. Preserve unrelated text; never create a new file merely to revise one.");
  }
  if (coverage) parts.push(fullRead);
  if (!parts.length) return '';
  parts.push("LATEST REQUIREMENT WINS: page count, length range/unit, format, source scope, deliverable kinds and edit/read requirements come from the newest user messages; replaced or cancelled requirements are NOT checked and must not be redone. If the host rejects completed, fix ONLY the item it names and keep everything already produced; skipped/undone/uncertain steps cannot be repaired, use partial instead.");
  return ' ' + parts.join(' ');
}
