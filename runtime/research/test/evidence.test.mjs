import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewEvidence } from '../src/business/evidence.ts';
import { reviewArtifact } from '../src/business/review.ts';
import { deriveContract } from '../src/business/planning.ts';
import { deliveryProblem } from '../src/business/completion.ts';

const text = '最终修订\n预算8万元，60人。\n日期待确认。';
const source = (extra = {}) => ({ id: 'revision', name: '最终修订', domain: 'document', version: 'v2', text, available: true, reads: [], ...extra });
const claim = (extra = {}) => ({ claim: '预算为8万元。', sourceId: 'revision', quote: '预算8万元，60人。', relationship: 'supports', ...extra });
const review = (s = source(), c = claim(), extra = {}) => reviewEvidence({ claims: [c], sources: [s], ...extra }).claims[0];
test('evidence: locating unread quotations does not grant reading, and coverage gaps remain gaps', () => {
  const unread = review(); assert.equal(unread.quoteVerified, true); assert.equal(unread.status, 'unread'); assert.equal(unread.readingVerified, false);
  const rows = [{ start: 0, end: 8, version: 'v2', callId: 'a' }, { start: 9, end: text.length, version: 'v2', callId: 'b' }];
  assert.equal(review(source({ reads: rows })).status, 'unread');
  rows.push({ start: 8, end: 9, version: 'v2', callId: 'c' });
  const anchored = review(source({ reads: rows })); assert.equal(anchored.status, 'anchored'); assert.equal(anchored.startLine, 2); assert.equal(anchored.endLine, 2); assert.equal(anchored.semanticVerified, false); assert.equal(anchored.relationshipAuthority, 'caller_proposed');
});
test('evidence: changed source versions, invented quotations and ambiguous copies are explicit', () => {
  assert.equal(review(source(), claim({ sourceVersion: 'v1' })).status, 'stale');
  assert.equal(review(source({ reads: [{ start: 0, end: text.length, version: 'v1', callId: 'old' }] })).status, 'stale_reading');
  assert.equal(review(source(), claim({ quote: '预算12万元' })).status, 'not_found');
  assert.equal(review(source({ text: '预算8万元。预算8万元。' }), claim({ quote: '预算8万元。' })).status, 'ambiguous');
  assert.equal(review(source({ text: '预算8万元。预算8万元。' }), claim({ quote: '预算8万元。', offset: 6 })).quoteVerified, true);
  assert.equal(review(source({ available: false })).status, 'unavailable');
  assert.deepEqual(reviewEvidence({ claims: [claim()], sources: [] }).claims[0].warnings, []);
});
test('evidence: actual artifact location and numeric heuristics never certify semantic support', () => {
  const artifact = { id: 'report', version: 'file-v3', text: '报告\n预算为8万元。', available: true };
  const located = review(source(), claim(), { artifact }); assert.equal(located.artifactStatus, 'located'); assert.equal(located.artifactVersion, 'file-v3');
  const wrong = review(source(), claim({ claim: '预算为12万元。' }), { artifact }); assert.equal(wrong.artifactStatus, 'not_found'); assert.deepEqual(wrong.warnings, ['claim_numbers_need_review']); assert.equal(wrong.semanticVerified, false);
  const self = review(source({ role: 'artifact' })); assert(self.warnings.includes('artifact_used_as_source')); assert.equal(self.semanticVerified, false);
});
test('saved reports flag estimates promoted to actual attendance and keep exact source evidence', () => {
  const original = '交班记录\n预计读者75人，实际书架12组。';
  const read = source({ text: original, reads: [{ start: 0, end: original.length, version: 'v2', callId: 'actual-read' }] });
  const document = (text, sources = [read]) => reviewArtifact({ id: 'report', kind: 'document', text, fileVersion: 'saved-v1', sources });
  const finding = document('交班报告\n实际到场读者75人。').findings.find(item => item.code === 'unconfirmed_attendance');
  assert.equal(finding?.severity, 'error');
  assert.equal(finding?.line, 2);
  assert.deepEqual(finding?.source, { sourceId: 'revision', sourceName: '最终修订', sourceVersion: 'v2', quote: '预计读者75人', line: 2, readCallIds: ['actual-read'] });
  for (const valid of ['预计读者75人。', '核对实际到场读者75人。', '实际到场工作人员75人。'])
    assert.equal(document(valid).errors, 0);
  assert.equal(document('实际到场读者75人。', [{ ...read, version: 'modified' }]).errors, 0);
  assert.equal(document('实际到场读者75人。', [{ ...read, role: 'artifact' }]).errors, 0);
  const update = '签到单：实际到馆读者75人。';
  const updateSource = source({ id: 'sign-in', text: update, reads: [{ start: 0, end: update.length, version: 'v2', callId: 'sign-in-read' }] });
  assert.equal(document('实际到场读者75人。', [read, updateSource]).errors, 0);
});
test('editable slide metrics flag the caption, while the headcount by itself is supported', () => {
  const original = '实际照明灯22盏、志愿者16人。';
  const read = source({ text: original, reads: [{ start: 0, end: original.length, version: 'v2', callId: 'read-deck-source' }] });
  const shape = (id, text, y) => ({ id, kind: 'text', text, x: 1, y, w: 6, h: .6, fontSize: 18, rotation: 0 });
  const report = caption => reviewArtifact({ id: 'deck', kind: 'presentation', fileVersion: 'saved', sources: [read],
    deck: { width: 13.33, height: 7.5, unsupported: 0, slides: [{ shapes: [shape('value', '16 人', 1), shape('caption', caption, 2)] }] } });
  const finding = report('实际到场志愿者（草案计划 18 人）').findings.find(item => item.code === 'unconfirmed_attendance');
  assert.equal(finding?.page, 1);
  assert.equal(finding?.shapeId, 'caption');
  assert.equal(finding?.source.quote, '志愿者16人');
  assert.equal(report('志愿者人数（到场情况待核对）').errors, 0);
});
test('saved reports flag workflow sequence steps presented as current progress', () => {
  const original = '接收复核卡取代初稿：折页实收24包，安排4个存储柜。先点收、再装盒、最后准备上架。上架日期待确认。';
  const read = source({ text: original, reads: [{ start: 0, end: original.length, version: 'v2', callId: 'read-seq' }] });
  const doc = (text, sources = [read], userInstructions = []) => reviewArtifact({ id: 'report', kind: 'document', text, fileVersion: 'saved-v1', sources, userInstructions });
  const finding = doc('三、上架岗交接\n现阶段进度停在准备上架，不等于已完成上架。').findings.find(item => item.code === 'unconfirmed_stage_progress');
  assert.equal(finding?.severity, 'error');
  assert.equal(finding?.line, 2);
  assert.deepEqual(finding?.source, { sourceId: 'revision', sourceName: '最终修订', sourceVersion: 'v2', quote: '先点收、再装盒、最后准备上架', line: 1, readCallIds: ['read-seq'] });
  assert(doc('现在已经到准备上架阶段。').findings.some(item => item.code === 'unconfirmed_stage_progress'));
  assert(doc('目前已完成装盒。').findings.some(item => item.code === 'unconfirmed_stage_progress'));
  for (const valid of [
    '作业顺序固定：先点收、再装盒、最后准备上架。',
    '点收已形成24包实收结果；装盒与上架准备的完成情况来源未记载，不作推定。',
    '跨班交接时须说明本班停在点收、装盒还是准备上架阶段。',
    '尚未进入准备上架阶段，确认后再上架。',
  ]) assert.equal(doc(valid).errors, 0, valid);
  assert.equal(doc('现阶段进度停在准备上架。', [{ ...read, version: 'modified' }]).errors, 0);
  assert.equal(doc('现阶段进度停在准备上架。', [read], ['目前已经到准备上架阶段']).errors, 0);
  const progressNote = '值班日志：目前进度停在准备上架。';
  const progressSource = source({ id: 'log', text: progressNote, reads: [{ start: 0, end: progressNote.length, version: 'v2', callId: 'read-log' }] });
  assert.equal(doc('现阶段进度停在准备上架。', [read, progressSource]).errors, 0);
});
test('saved reports flag recording prohibitions expanded into extra management rules', () => {
  const original = '以最新盘点卡为准：充电器实点8个，预计访客37人。禁止登记证件号码。先核对充电器、再做借出登记、最后收回清点。';
  const read = source({ text: original, reads: [{ start: 0, end: original.length, version: 'v2', callId: 'read-limit' }] });
  const doc = (text, sources = [read], userInstructions = []) => reviewArtifact({ id: 'report', kind: 'document', text, fileVersion: 'saved-v1', sources, userInstructions });
  const expanded = doc('三、记录限制\n借出登记禁止登记证件号码。可记录范围限于借出时间、器材名称与编号。借用人要求以证件抵押时应予拒绝，替代方式由管理方另行确认。');
  const codes = expanded.findings.filter(item => item.code === 'expanded_recording_restriction');
  assert.equal(codes.length, 2);
  assert.equal(codes[0].line, 2);
  assert.deepEqual(codes[0].source, { sourceId: 'revision', sourceName: '最终修订', sourceVersion: 'v2', quote: '禁止登记证件号码', line: 1, readCallIds: ['read-limit'] });
  assert(doc('三、记录限制\n禁止登记证件号码。身份核验只做当面确认。').findings.some(item => item.code === 'expanded_recording_restriction'));
  for (const valid of [
    '三、记录限制\n禁止登记证件号码，纸质表和电子表都不得留存该项信息。其他登记字段来源未规定。',
    '三、记录限制\n禁止登记证件号码。其余采集字段待确认；如需替代核验方式，建议由管理方另行确认。',
    '三、工作框架\n以下为拟定建议，须经负责人核定后执行。\n可记录范围限于借出时间与器材编号。',
  ]) assert.equal(doc(valid).errors, 0, valid);
  assert.equal(doc('三、记录限制\n借用人要求以证件抵押时应予拒绝。', [read], ['禁止以证件抵押']).errors, 0);
  const policyText = '管理补充规定：不得以证件抵押，登记范围限于器材编号与借出时间。';
  const policySource = source({ id: 'policy', text: policyText, reads: [{ start: 0, end: policyText.length, version: 'v2', callId: 'read-policy' }] });
  assert.equal(doc('三、记录限制\n可记录范围限于器材编号与借出时间。借用人要求以证件抵押时应予拒绝。', [read, policySource]).errors, 0);
});
const input = (goal, adjustments = []) => ({ goal, adjustments, allowed: [], intent: 'assist', approvalPolicy: 'each', scope: { mode: 'all' } });
test('sections: only explicit heading lists are acceptance requirements; newer lists and cancellation win', () => {
  assert.deepEqual(deriveContract(input('创建报告，报告应包含目标、流程、风险和待确认事项。')).RequiredSections, ['目标','流程','风险','待确认事项']);
  assert.deepEqual(deriveContract(input('写DOCX报告，章节要求：目标、风险。', ['栏目改为背景、结论'])).RequiredSections, ['背景','结论']);
  assert.deepEqual(deriveContract(input('写DOCX报告，章节要求：目标、风险。', ['章节要求改为背景、结论、待确认事项，长度和DOCX格式保持。保存后核对原文。'])).RequiredSections, ['背景','结论','待确认事项']);
  assert.equal(deriveContract(input('创建报告，章节：目标、风险', ['栏目改为背景、结论'])).RequiresTargetedEdit, false);
  assert.deepEqual(deriveContract(input('写报告，预算、人数和日期都要准确')).RequiredSections, []);
  assert.deepEqual(deriveContract(input('创建报告，报告应包含8万元、60人和不收集手机号。')).RequiredSections, []);
  assert.deepEqual(deriveContract(input('写报告，章节：目标、风险', ['取消章节要求'])).RequiredSections, []);
  assert.deepEqual(deriveContract(input('写报告，章节：目标、风险', ['不要报告，只做PPT', '创建一份新报告'])).RequiredSections, []);
  assert.deepEqual(deriveContract(input('Create a document. Required sections: Purpose, Risks and Unknowns.')).RequiredSections, ['Purpose','Risks','Unknowns']);
});
const document = (text, sections) => reviewArtifact({ id: 'report', kind: 'document', fileVersion: 'saved-v1', text, sections });
test('sections: prose mentions, empty headings and headings inside code are not complete sections', () => {
  const report = document('# 活动方案\n目标、风险是必需栏目。\n## 目标\n\n## 流程\n先准备。\n```md\n## 风险\n代码内文字\n```', ['目标','风险']);
  assert.deepEqual(report.sectionChecks.map(s => s.status), ['empty','missing']); assert.equal(report.errors, 2);
  const fixed = document('# 活动方案\n## 目标\n让参与者阅读。\n## 风险\n日期未定，不编造。', ['目标','风险']); assert.equal(fixed.errors, 0); assert.deepEqual(fixed.sectionChecks.map(s => s.line), [2,4]);
});
test('sections: required plain TXT headings, numbered headings and nested bodies are recognized', () => {
  assert.equal(document('目标\n提高阅读兴趣。\n风险：\n日期待确认。', ['目标','风险']).errors, 0);
  assert.equal(document('一、目标\n明确范围。\n（二）风险\n资料不足。', ['目标','风险']).errors, 0);
  assert.equal(document('## 风险\n### 日期\n具体日期未知。', ['风险']).sectionChecks[0].status, 'present');
  assert.equal(document('## 风险\n### 日期\n', ['风险']).sectionChecks[0].status, 'empty');
});
test('completion: actual saved report defects block completion and a targeted repair clears the gap', () => {
  const facts = { id: 'report', exists: true, owned: true, readable: true, format: 'DOCX', length: 500, readBack: true, qualityErrors: ['章节缺少正文：“风险”。'] };
  const evidence = { requirement: { requiresDocumentArtifact: true, requiresPresentationArtifact: false, requiresTargetedEdit: false, chatOnly: false, minChars: 0, maxChars: 0, requiredFormat: 'DOCX', requiredSourceIds: [] }, document: facts, codeProblem: '', sourcesFull: true };
  assert.match(deliveryProblem(evidence), /必需章节/); assert.equal(deliveryProblem({ ...evidence, document: { ...facts, qualityErrors: [] } }), '');
});
