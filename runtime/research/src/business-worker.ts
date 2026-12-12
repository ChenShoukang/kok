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
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.once('line', async line => {
  let response: unknown;
  try {
    if (line.length > 16_000_000) throw new Error('Business input exceeds size limit');
    const message = JSON.parse(line.replace(/^\uFEFF/, ''));
    if (message.version !== 1 || typeof message.operation !== 'string' || !message.input) throw new Error('Invalid business protocol');
    let value: unknown;
    switch (message.operation) {
      case 'plan': value = planTask(message.input as PlanningInput); break;
      case 'legacy_contract': value = deriveContract(message.input as PlanningInput); break;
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
    response = { version: 1, ok: true, value };
  } catch (error) { response = { version: 1, ok: false, error: error instanceof Error ? error.message : 'Business rule failure' }; }
  process.stdout.write(JSON.stringify(response) + '\n', () => process.exit(0));
});
