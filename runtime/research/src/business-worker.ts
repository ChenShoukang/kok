import { desktopRule } from './business/desktop-rules.ts';
import { legacyDiagnostic, legacyMessage, positiveActions } from './business/legacy-intent.ts';
import { createInterface } from 'node:readline';
import { deriveContract, planTask, type PlanningInput } from './business/planning.ts';
import { deliveryGuidance, type DeliveryContext } from './business/delivery-guidance.ts';
import type { Contract } from './business/planning.ts';
import { measureBody, reviewArtifact, reviewSources, type ReviewInput } from './business/review.ts';
import { codeProblem, deliveryProblem, type CodeEvidence, type DeliveryEvidence } from './business/completion.ts';
import { progressDecision } from './business/progress.ts';
import { reviewEvidence } from './business/evidence.ts';
import { requirementConflict, RequirementValidationError } from './business/requirements.ts';
import { sessionHistory, SessionHistoryError } from './session-history.ts';
import { taskControl } from './task-control.ts';
import { projectLookup } from './business/project-tools.ts';

// Pure, local business rules. No model client, network, user plugins, file IO or secrets are loaded here.
async function handleLine(line: string): Promise<unknown> {
  try {
    if (line.length > 16_000_000) throw new Error('Business input exceeds size limit');
    const message = JSON.parse(line.replace(/^\uFEFF/, ''));
    if (message.version !== 1 || typeof message.operation !== 'string' || !message.input) throw new Error('Invalid business protocol');
    let value: unknown;
    switch (message.operation) {
      case 'read_page': case 'retained_constraints': case 'reading_coverage': case 'reading_instructions':
      case 'local_query': case 'local_answer': case 'design_slides': case 'export_document':
      case 'shape_call_contents': case 'legacy_delivery_problem':
      case 'spreadsheet_parse_chart': case 'spreadsheet_refresh_chart': case 'spreadsheet_validate_manifest':
      case 'spreadsheet_extract_tokens': case 'spreadsheet_compile_pages': case 'spreadsheet_refresh_text':
      case 'headless_help': case 'headless_parse': case 'headless_scope': case 'headless_result':
      case 'cognition_finish': case 'cognition_instructions':
      case 'parse_skills': case 'skills_index_xml': case 'parse_plugins': case 'parse_prompts':
      case 'build_deck_package': case 'parse_presentation_xml': case 'edit_presentation_xml':
      case 'translation_validate_part': case 'translation_prepare': case 'translation_export':
      case 'legacy_actions': case 'derive_delivery': case 'build_task_spec': case 'build_capabilities':
      case 'continuation_context': case 'study_prompt': case 'outline_parts': case 'parse_outline':
      case 'schedule_validate': case 'schedule_evaluate':
      case 'schema_catalog': case 'validate_presentation_tool':
      case 'mcp_schema_supported': case 'mcp_schema_check':
      case 'validate_read_items': case 'reading_claim_source': case 'reading_review_sources':
      case 'resolve_completed_call':
      case 'build_project_brief': case 'validate_task_start': case 'build_snapshot_messages':
      case 'plan_session_import': case 'plan_session_compaction':
      case 'spreadsheet_bound_value': case 'spreadsheet_link_after_text': case 'spreadsheet_link_changes':
      case 'spreadsheet_slide_charts': case 'project_report_skill_validate': case 'project_report_filename':
      case 'project_report_rebinds': case 'project_spreadsheet_state': case 'spreadsheet_validate_name':
      case 'spreadsheet_format_read': case 'spreadsheet_format_diff':
      case 'project_artifact_history': case 'project_revision_validate':
      case 'parse_book_content':
      case 'library_validate_settings': case 'library_validate_patch': case 'workspace_validate_resource':
      case 'portable_validate_manifest': case 'capture_sanitize_title': case 'organization_parse':
      case 'session_validate_entry': case 'session_validate_file':
      case 'agent_protocol': case 'agent_validate_builtin':
      case 'translation_split': case 'translation_parse': case 'translation_endpoint': case 'translation_http_error':
      case 'trace_requests': case 'trace_performance': case 'trace_export': case 'token_budget_for_task':
      case 'classify_http_failure': case 'partial_reply_visible':
      case 'memory_validate_vectors': case 'memory_rank_hybrid': case 'memory_near_duplicate':
      case 'music_parse_brainz': case 'music_validate_update':
      case 'version_project_list': case 'version_filter_labels': case 'capture_validate_web_table':
      case 'legacy_code_problem':
      case 'memory_skill_index': case 'memory_search_lexical': case 'memory_validate_save':
      case 'plan_local_task': case 'format_knowledge_search': case 'validate_tool_args':
      case 'build_task_messages': case 'build_handoff_context': case 'validate_handoff_prepare':
        value = desktopRule(message.operation, message.input); break;
      case 'plan': value = planTask(message.input as PlanningInput); break;
      case 'legacy_contract': {
        const input = message.input as PlanningInput & { positives?: string[] };
        const rawList = [input.goal, ...input.adjustments];
        const positives = input.positives ?? rawList.map(positiveActions);
        input.legacy = rawList.map((raw, index) => legacyMessage(raw, positives[index], input.allowed));
        value = deriveContract(input);
        break;
      }
      case 'legacy_message': {
        const { raw, positive, allowed } = message.input;
        value = legacyDiagnostic(raw, positive, allowed);
        break;
      }
      case 'legacy_segment': {
        const raw = String(message.input.raw ?? '');
        const positive = positiveActions(raw);
        const diag = legacyDiagnostic(raw, positive, []);
        const contract = deriveContract({
          goal: raw, adjustments: [], allowed: [], intent: 'assist', approvalPolicy: 'each',
          scope: { mode: 'all' }, explicitTools: null,
          features: { memory: false, delegation: false, sandbox: false, search: false, parent: false },
          environment: { workspace: false, rendering: false, tools: [], selectedFormats: [] },
          context: { taskId: '', goal: '', domain: '', workspaceId: '', files: [] },
          legacy: [legacyMessage(raw, positive, [])]
        });
        value = { Pages: contract.RequestedPages > 0 ? contract.RequestedPages : null, Presentation: contract.RequiresPresentation, NegatesPresentation: diag.negatesPresentation, Edit: contract.RequiresTargetedEdit, CancelEdit: diag.cancelEditMarker && !contract.RequiresTargetedEdit, CancelLength: diag.cancelled };
        break;
      }
      case 'delivery_guidance': {
        const { contract, context } = message.input as { contract: Contract; context: DeliveryContext };
        value = deliveryGuidance(contract, context);
        break;
      }
      case 'project_lookup': value = projectLookup(message.input); break;
      case 'requirements_update': {
        const { validateRequirementUpdate, isRequirementValidationError } = await import('./business/requirement-schema.ts');
        try {
          const input = message.input as { plan: PlanningInput; revision: number; proposal: unknown; allowReplacement?: boolean };
          const before = planTask(input.plan);
          const omittedFields: string[] = [];
          const proposal = validateRequirementUpdate(input.plan, input.revision, input.proposal, before.contract, omittedFields);
          const plan = planTask({ ...input.plan, requirementUpdates: [...(input.plan.requirementUpdates || []), proposal] });
          const conflict = requirementConflict(before.contract, plan.contract);
          if (conflict && !input.allowReplacement) throw new RequirementValidationError(conflict + '. Use propose_task_spec for an individually confirmed change; do not weaken the current checks through update_task_spec.');
          value = { valid: true, proposal, plan, before: before.contract, omittedFields, requiresApproval: !!conflict, changed: JSON.stringify(before.contract) !== JSON.stringify(plan.contract) };
        } catch (error) { if (!isRequirementValidationError(error)) throw error; value = { valid: false, error: (error instanceof Error ? error.message : 'Invalid requirement update').slice(0, 1200) }; }
        break;
      }
      case 'token_estimate': {
        const { handleTokenEstimate } = await import('./tokenizer.ts');
        value = await handleTokenEstimate(message.input);
        break;
      }
      case 'measure_body': value = measureBody(String(message.input ?? '')); break;
      case 'review_artifact': value = reviewArtifact(message.input as ReviewInput); break;
      case 'review_sources': value = reviewSources(message.input as Parameters<typeof reviewSources>[0]); break;
      case 'code_problem': value = codeProblem(message.input as CodeEvidence); break;
      case 'delivery_problem': value = deliveryProblem(message.input as DeliveryEvidence); break;
      case 'progress': value = progressDecision(message.input as Parameters<typeof progressDecision>[0]); break;
      case 'task_control': value = taskControl(message.input); break;
      case 'review_claims': value = reviewEvidence(message.input as Parameters<typeof reviewEvidence>[0]); break;
      case 'session_history':
        try { value = { result: sessionHistory(message.input as Parameters<typeof sessionHistory>[0]) }; }
        catch (error) { if (!(error instanceof SessionHistoryError)) throw error; value = { error: error.message }; }
        break;
      default: throw new Error('Unknown business operation');
    }
    return { version: 1, ok: true, value };
  } catch (error) {
    return { version: 1, ok: false, error: error instanceof Error ? error.message : 'Business rule failure' };
  }
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
if (process.argv.includes('--persistent')) {
  (async () => {
    for await (const line of lines) {
      if (!line) continue;
      const response = await handleLine(line);
      await new Promise<void>(resolve => {
        if (process.stdout.write(JSON.stringify(response) + '\n')) resolve();
        else process.stdout.once('drain', resolve);
      });
    }
  })();
} else {
  lines.once('line', async line => {
    const response = await handleLine(line);
    process.stdout.write(JSON.stringify(response) + '\n', () => process.exit(0));
  });
}
