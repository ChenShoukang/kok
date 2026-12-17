import {
  readPage,
  retainedConstraints,
  checkCoverage,
  readingInstructions,
  validateReadItemsArgs,
  buildClaimSource,
  reviewReadingSources
} from './exact-reading.ts';
import { localQuery, localAnswer, planLocalTask, formatKnowledgeSearch } from './local-library.ts';
import { designSlides } from './slide-design.ts';
import { exportDocument } from './document-export.ts';
import { shapeTaskReceipts, buildTaskMessages } from './task-model.ts';
import { legacyDeliveryProblem, legacyCodeProblem } from './legacy-acceptance.ts';
import {
  parseChartData,
  refreshChartXml,
  validateArtifactManifest,
  extractArtifactTokens,
  compileArtifactPages,
  refreshArtifactText
} from './spreadsheet-xml.ts';
import { HEADLESS_HELP_TEXT, parseHeadlessArgs, headlessScope, headlessResult } from './headless.ts';
import { evaluateFinishTask, cognitionInstructions } from './cognition.ts';
import { parseSkillBatch, skillsIndexXml, parsePluginManifests, parsePluginPrompts } from './extensions.ts';
import { buildDeckPackage, parsePresentationXml, editPresentationXml } from './presentation-xml.ts';
import {
  validateTranslationPart,
  prepareTranslationDocument,
  exportTranslationDocument
} from './translation-documents.ts';
import { positiveActions, isPresentationIntent } from './legacy-intent.ts';
import {
  deriveDeliveryRequirement,
  buildTaskSpec,
  buildCapabilitiesCatalog,
  continuationContext
} from './task-contracts.ts';
import {
  buildStudyPrompt,
  buildOutlineParts,
  parseVideoOutline,
  validateSchedule,
  evaluateSchedules
} from './study-and-schedules.ts';
import { schemaCatalog, validatePresentationTool } from './schemas.ts';
import { isMcpSchemaSupported, checkMcpSchema } from './mcp-schema.ts';
import { resolveCompletedCall } from './task-state.ts';
import {
  buildProjectBrief,
  validateTaskStart,
  buildSnapshotMessages,
  planSessionImport,
  planSessionCompaction,
  buildHandoffContext,
  validateHandoffPrepare
} from './task-host.ts';
import {
  formatBoundValue,
  buildLinkAfterText,
  buildLinkChanges,
  validateProjectReportSkill,
  computeReportFileName,
  validateProjectReportRebinds,
  buildProjectSpreadsheetState,
  validateSpreadsheetName,
  formatSpreadsheetRead,
  formatSpreadsheetDiff,
  validateSlideCharts
} from './spreadsheet-links.ts';
import {
  aggregateProjectArtifactHistory,
  validateInspectedRevisionSources
} from './project-history.ts';
import { parseBookContent } from './book-reader.ts';
import {
  validateLibrarySettings,
  validateWorkspaceResource,
  validatePortableManifest,
  sanitizeCaptureTitle,
  parseOrganizationResponse,
  validateEntryPatchFields
} from './library-rules.ts';
import {
  normalizeAndValidateEntryData,
  validateSessionFile
} from './session-validation.ts';
import {
  buildAgentProtocol,
  validateBuiltinAgentAction,
  splitTranslationText,
  parseTranslationResponse,
  validateTranslationEndpoint,
  translationHttpError,
  validateAgentToolArgs
} from './agent-protocol.ts';
import {
  traceRequests,
  tracePerformance,
  traceExport,
  calibrateTokenBudget,
  classifyAgentHttpFailure,
  extractPartialReplyVisible
} from './agent-trace.ts';
import {
  validateMemoryVectors,
  rankHybridMemories,
  isNearDuplicateMemory,
  buildMemorySkillIndex,
  searchLexicalMemories,
  validateMemorySave
} from './memory-ranking.ts';
import {
  parseMusicBrainz,
  validateAudioUpdate
} from './music-rules.ts';
import {
  projectVersionList,
  filterVersionLabels,
  validateWebTableCapture
} from './version-history.ts';

// Shared by the authenticated Electron daemon and the isolated command-line fallback.
// Only pure computations belong here. No file, model, approval or task-state operations.
export function desktopRule(operation: unknown, input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid desktop input');
  switch (operation) {
    case 'read_page': return readPage(input as Parameters<typeof readPage>[0]);
    case 'retained_constraints': return retainedConstraints(input as Parameters<typeof retainedConstraints>[0]);
    case 'reading_coverage': return checkCoverage(input as Parameters<typeof checkCoverage>[0]);
    case 'reading_instructions': return readingInstructions(input as Parameters<typeof readingInstructions>[0]);
    case 'local_query': return localQuery(input as Parameters<typeof localQuery>[0]);
    case 'local_answer': return localAnswer(input as Parameters<typeof localAnswer>[0]);
    case 'design_slides': return designSlides(input as Parameters<typeof designSlides>[0]);
    case 'export_document': return exportDocument(input as Parameters<typeof exportDocument>[0]);
    case 'shape_call_contents': return shapeTaskReceipts(input as Parameters<typeof shapeTaskReceipts>[0]);
    case 'legacy_delivery_problem': return legacyDeliveryProblem(input as Parameters<typeof legacyDeliveryProblem>[0]);
    case 'spreadsheet_parse_chart': return parseChartData(input as Parameters<typeof parseChartData>[0]);
    case 'spreadsheet_refresh_chart': return refreshChartXml(input as Parameters<typeof refreshChartXml>[0]);
    case 'spreadsheet_validate_manifest': return validateArtifactManifest(input as Parameters<typeof validateArtifactManifest>[0]);
    case 'spreadsheet_extract_tokens': return extractArtifactTokens(input as Parameters<typeof extractArtifactTokens>[0]);
    case 'spreadsheet_compile_pages': return compileArtifactPages(input as Parameters<typeof compileArtifactPages>[0]);
    case 'spreadsheet_refresh_text': return refreshArtifactText(input as Parameters<typeof refreshArtifactText>[0]);
    case 'headless_help': return HEADLESS_HELP_TEXT;
    case 'headless_parse': return parseHeadlessArgs(input as Parameters<typeof parseHeadlessArgs>[0]);
    case 'headless_scope': return headlessScope(input as Parameters<typeof headlessScope>[0]);
    case 'headless_result': return headlessResult(input as Parameters<typeof headlessResult>[0]);
    case 'cognition_finish': return evaluateFinishTask(input as Parameters<typeof evaluateFinishTask>[0]);
    case 'cognition_instructions': return cognitionInstructions(input as Parameters<typeof cognitionInstructions>[0]);
    case 'parse_skills': return parseSkillBatch(input as Parameters<typeof parseSkillBatch>[0]);
    case 'skills_index_xml': return skillsIndexXml(input as Parameters<typeof skillsIndexXml>[0]);
    case 'parse_plugins': return parsePluginManifests(input as Parameters<typeof parsePluginManifests>[0]);
    case 'parse_prompts': return parsePluginPrompts(input as Parameters<typeof parsePluginPrompts>[0]);
    case 'build_deck_package': return buildDeckPackage(input as Parameters<typeof buildDeckPackage>[0]);
    case 'parse_presentation_xml': return parsePresentationXml(input as Parameters<typeof parsePresentationXml>[0]);
    case 'edit_presentation_xml': return editPresentationXml(input as Parameters<typeof editPresentationXml>[0]);
    case 'translation_validate_part': return validateTranslationPart(input as Parameters<typeof validateTranslationPart>[0]);
    case 'translation_prepare': return prepareTranslationDocument(input as Parameters<typeof prepareTranslationDocument>[0]);
    case 'translation_export': return exportTranslationDocument(input as Parameters<typeof exportTranslationDocument>[0]);
    case 'legacy_actions': {
      const text = String((input as { text?: string }).text ?? '');
      return { positive: positiveActions(text), isPresentation: isPresentationIntent(text) };
    }
    case 'derive_delivery': return deriveDeliveryRequirement(input as Parameters<typeof deriveDeliveryRequirement>[0]);
    case 'build_task_spec': return buildTaskSpec(input as Parameters<typeof buildTaskSpec>[0]);
    case 'build_capabilities': return buildCapabilitiesCatalog(input as Parameters<typeof buildCapabilitiesCatalog>[0]);
    case 'continuation_context': return continuationContext(input as Parameters<typeof continuationContext>[0]);
    case 'study_prompt': return buildStudyPrompt(input as Parameters<typeof buildStudyPrompt>[0]);
    case 'outline_parts': return buildOutlineParts(input as Parameters<typeof buildOutlineParts>[0]);
    case 'parse_outline': return parseVideoOutline(input as Parameters<typeof parseVideoOutline>[0]);
    case 'schedule_validate': return validateSchedule(input as Parameters<typeof validateSchedule>[0]);
    case 'schedule_evaluate': return evaluateSchedules(input as Parameters<typeof evaluateSchedules>[0]);
    case 'schema_catalog': return schemaCatalog();
    case 'validate_presentation_tool': return validatePresentationTool(input as Parameters<typeof validatePresentationTool>[0]);
    case 'mcp_schema_supported': return { supported: isMcpSchemaSupported((input as { schema?: unknown }).schema) };
    case 'mcp_schema_check': return checkMcpSchema(input as Parameters<typeof checkMcpSchema>[0]);
    case 'validate_read_items': return validateReadItemsArgs(input as Parameters<typeof validateReadItemsArgs>[0]);
    case 'reading_claim_source': return buildClaimSource(input as Parameters<typeof buildClaimSource>[0]);
    case 'reading_review_sources': return reviewReadingSources(input as Parameters<typeof reviewReadingSources>[0]);
    case 'resolve_completed_call': return resolveCompletedCall(input as Parameters<typeof resolveCompletedCall>[0]);
    case 'build_project_brief': return buildProjectBrief(input as Parameters<typeof buildProjectBrief>[0]);
    case 'validate_task_start': return validateTaskStart(input as Parameters<typeof validateTaskStart>[0]);
    case 'build_snapshot_messages': return buildSnapshotMessages(input as Parameters<typeof buildSnapshotMessages>[0]);
    case 'plan_session_import': return planSessionImport(input as Parameters<typeof planSessionImport>[0]);
    case 'plan_session_compaction': return planSessionCompaction(input as Parameters<typeof planSessionCompaction>[0]);
    case 'spreadsheet_bound_value': return { text: formatBoundValue(input as Parameters<typeof formatBoundValue>[0]) };
    case 'spreadsheet_link_after_text': return buildLinkAfterText(input as Parameters<typeof buildLinkAfterText>[0]);
    case 'spreadsheet_link_changes': return buildLinkChanges(input as Parameters<typeof buildLinkChanges>[0]);
    case 'spreadsheet_slide_charts': return validateSlideCharts(input as Parameters<typeof validateSlideCharts>[0]);
    case 'project_report_skill_validate': return validateProjectReportSkill(input as Parameters<typeof validateProjectReportSkill>[0]);
    case 'project_report_filename': return computeReportFileName(input as Parameters<typeof computeReportFileName>[0]);
    case 'project_report_rebinds': return validateProjectReportRebinds(input as Parameters<typeof validateProjectReportRebinds>[0]);
    case 'project_spreadsheet_state': return buildProjectSpreadsheetState(input as Parameters<typeof buildProjectSpreadsheetState>[0]);
    case 'spreadsheet_validate_name': return validateSpreadsheetName(input as Parameters<typeof validateSpreadsheetName>[0]);
    case 'spreadsheet_format_read': return formatSpreadsheetRead(input as Parameters<typeof formatSpreadsheetRead>[0]);
    case 'spreadsheet_format_diff': return formatSpreadsheetDiff(input as Parameters<typeof formatSpreadsheetDiff>[0]);
    case 'project_artifact_history': return aggregateProjectArtifactHistory(input as Parameters<typeof aggregateProjectArtifactHistory>[0]);
    case 'project_revision_validate': return validateInspectedRevisionSources(input as Parameters<typeof validateInspectedRevisionSources>[0]);
    case 'parse_book_content': return parseBookContent(input as Parameters<typeof parseBookContent>[0]);
    case 'library_validate_settings': return validateLibrarySettings(input as Parameters<typeof validateLibrarySettings>[0]);
    case 'library_validate_patch': return validateEntryPatchFields(input as Parameters<typeof validateEntryPatchFields>[0]);
    case 'workspace_validate_resource': return validateWorkspaceResource(input as Parameters<typeof validateWorkspaceResource>[0]);
    case 'portable_validate_manifest': return validatePortableManifest(input as Parameters<typeof validatePortableManifest>[0]);
    case 'capture_sanitize_title': return sanitizeCaptureTitle(input as Parameters<typeof sanitizeCaptureTitle>[0]);
    case 'organization_parse': return parseOrganizationResponse(input as Parameters<typeof parseOrganizationResponse>[0]);
    case 'session_validate_entry': return normalizeAndValidateEntryData(input as Parameters<typeof normalizeAndValidateEntryData>[0]);
    case 'session_validate_file': return validateSessionFile(input as Parameters<typeof validateSessionFile>[0]);
    case 'agent_protocol': return buildAgentProtocol(input as Parameters<typeof buildAgentProtocol>[0]);
    case 'agent_validate_builtin': return validateBuiltinAgentAction(input as Parameters<typeof validateBuiltinAgentAction>[0]);
    case 'translation_split': return splitTranslationText(input as Parameters<typeof splitTranslationText>[0]);
    case 'translation_parse': return parseTranslationResponse(input as Parameters<typeof parseTranslationResponse>[0]);
    case 'translation_endpoint': return validateTranslationEndpoint(input as Parameters<typeof validateTranslationEndpoint>[0]);
    case 'translation_http_error': return translationHttpError(input as Parameters<typeof translationHttpError>[0]);
    case 'trace_requests': return traceRequests(input as Parameters<typeof traceRequests>[0]);
    case 'trace_performance': return tracePerformance(input as Parameters<typeof tracePerformance>[0]);
    case 'trace_export': return traceExport(input as Parameters<typeof traceExport>[0]);
    case 'token_budget_for_task': return calibrateTokenBudget(input as Parameters<typeof calibrateTokenBudget>[0]);
    case 'classify_http_failure': return classifyAgentHttpFailure(input as Parameters<typeof classifyAgentHttpFailure>[0]);
    case 'partial_reply_visible': return extractPartialReplyVisible(input as Parameters<typeof extractPartialReplyVisible>[0]);
    case 'memory_validate_vectors': return validateMemoryVectors(input as Parameters<typeof validateMemoryVectors>[0]);
    case 'memory_rank_hybrid': return rankHybridMemories(input as Parameters<typeof rankHybridMemories>[0]);
    case 'memory_near_duplicate': return isNearDuplicateMemory(input as Parameters<typeof isNearDuplicateMemory>[0]);
    case 'music_parse_brainz': return parseMusicBrainz(input as Parameters<typeof parseMusicBrainz>[0]);
    case 'music_validate_update': return validateAudioUpdate(input as Parameters<typeof validateAudioUpdate>[0]);
    case 'version_project_list': return projectVersionList(input as Parameters<typeof projectVersionList>[0]);
    case 'version_filter_labels': return filterVersionLabels(input as Parameters<typeof filterVersionLabels>[0]);
    case 'capture_validate_web_table': return validateWebTableCapture(input as Parameters<typeof validateWebTableCapture>[0]);
    case 'legacy_code_problem': return legacyCodeProblem(input as Parameters<typeof legacyCodeProblem>[0]);
    case 'memory_skill_index': return buildMemorySkillIndex(input as Parameters<typeof buildMemorySkillIndex>[0]);
    case 'memory_search_lexical': return searchLexicalMemories(input as Parameters<typeof searchLexicalMemories>[0]);
    case 'memory_validate_save': return validateMemorySave(input as Parameters<typeof validateMemorySave>[0]);
    case 'plan_local_task': return planLocalTask(input as Parameters<typeof planLocalTask>[0]);
    case 'format_knowledge_search': return formatKnowledgeSearch(input as Parameters<typeof formatKnowledgeSearch>[0]);
    case 'validate_tool_args': return validateAgentToolArgs(input as Parameters<typeof validateAgentToolArgs>[0]);
    case 'build_task_messages': return buildTaskMessages(input as Parameters<typeof buildTaskMessages>[0]);
    case 'build_handoff_context': return buildHandoffContext(input as Parameters<typeof buildHandoffContext>[0]);
    case 'validate_handoff_prepare': return validateHandoffPrepare(input as Parameters<typeof validateHandoffPrepare>[0]);
    default: throw new Error('Unknown desktop rule');
  }
}
