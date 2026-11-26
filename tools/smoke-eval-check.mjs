import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { planTask } from '../runtime/research/src/business/planning.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const smoke = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/smoke-v017.json'), 'utf8'));
const base = JSON.parse(fs.readFileSync(path.join(root, smoke.sourceFixture), 'utf8'));
assert.equal(smoke.caseIds.length, 5, 'Smoke evaluation set must contain exactly 5 cases.');
assert(smoke.maxRequestsPerRun <= 40, 'Smoke request budget must stay bounded.');

const byId = new Map(base.cases.map(row => [row.id, row]));
let passed = 0;
for (const id of smoke.caseIds) {
  const row = byId.get(id);
  assert(row, `Unknown smoke case ID: ${id}`);
  const plan = planTask({
    goal: row.goal,
    adjustments: row.adjustments || [],
    allowed: base.sources.map(source => source.id),
    intent: 'assist',
    approvalPolicy: 'each',
    scope: { mode: row.scope || 'selected' },
    explicitTools: null,
    features: { memory: false, delegation: false, sandbox: false, search: false, parent: false },
    environment: { workspace: true, rendering: false, tools: [], selectedFormats: [] },
    context: row.context || { taskId: '', goal: '', domain: '', workspaceId: '', files: [] }
  });
  for (const [key, expected] of Object.entries(row.expected)) {
    assert.deepEqual(plan.contract[key], expected, `${id}: contract.${key}`);
  }
  if (row.coding !== undefined) assert.equal(plan.coding, row.coding, `${id}: coding`);
  passed++;
}
console.log(`Smoke eval set valid: ${passed}/${smoke.caseIds.length} deterministic planning checks (budget cap ${smoke.maxRequestsPerRun}, 0 model requests).`);
