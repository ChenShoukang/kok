import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { designSlides } from '../src/business/slide-design.ts';
import { localQuery, localAnswer, planLocalTask } from '../src/business/local-library.ts';
import { readPage, retainedConstraints, checkCoverage, readingInstructions, validateReadItemsArgs } from '../src/business/exact-reading.ts';
import { exportDocument } from '../src/business/document-export.ts';
import { shapeCallContents, omitMiddle, buildTaskMessages } from '../src/business/task-model.ts';
import { legacyDeliveryProblem, legacyCodeProblem } from '../src/business/legacy-acceptance.ts';
import {
  parseChartData,
  refreshChartXml,
  validateArtifactManifest,
  extractArtifactTokens,
  compileArtifactPages,
  refreshArtifactText
} from '../src/business/spreadsheet-xml.ts';
import { parseHeadlessArgs, headlessScope, headlessResult } from '../src/business/headless.ts';
import { evaluateFinishTask, cognitionInstructions } from '../src/business/cognition.ts';
import { parseSkillBatch, skillsIndexXml, parsePluginManifests, parsePluginPrompts } from '../src/business/extensions.ts';
import { buildDeckPackage, parsePresentationXml, editPresentationXml } from '../src/business/presentation-xml.ts';
import {
  validateTranslationPart,
  prepareTranslationDocument,
  exportTranslationDocument
} from '../src/business/translation-documents.ts';
import { positiveActions, isPresentationIntent } from '../src/business/legacy-intent.ts';
import { deriveDeliveryRequirement, buildTaskSpec, continuationContext } from '../src/business/task-contracts.ts';
import {
  buildStudyPrompt,
  buildOutlineParts,
  parseVideoOutline,
  validateSchedule,
  evaluateSchedules
} from '../src/business/study-and-schedules.ts';
import { schemaCatalog, validatePresentationTool } from '../src/business/schemas.ts';
import { isMcpSchemaSupported, checkMcpSchema } from '../src/business/mcp-schema.ts';
import { resolveCompletedCall } from '../src/business/task-state.ts';
import { buildHandoffContext, validateHandoffPrepare } from '../src/business/task-host.ts';
import { parseBookContent } from '../src/business/book-reader.ts';
import { validateSessionFile } from '../src/business/session-validation.ts';
import { validateAgentToolArgs, splitTranslationText, parseTranslationResponse } from '../src/business/agent-protocol.ts';
import { traceRequests, tracePerformance, classifyAgentHttpFailure, extractPartialReplyVisible } from '../src/business/agent-trace.ts';
import { rankHybridMemories, isNearDuplicateMemory, buildMemorySkillIndex, searchLexicalMemories, validateMemorySave } from '../src/business/memory-ranking.ts';
import { parseMusicBrainz, validateAudioUpdate } from '../src/business/music-rules.ts';
import { projectVersionList, filterVersionLabels, validateWebTableCapture } from '../src/business/version-history.ts';

test('editable slides retain shape order, theme, chart labels and XML escaping', () => {
  const slides = [
    {title:'A < B & C',layout:'cover'},
    {title:'营收',layout:'chart',chart:{kind:'bar',unit:'%',items:[{label:'研发',value:3.456},{label:'B',value:-7}]}},
    {title:'项目',layout:'table',table:{headers:['项目','完成度'],rows:[['A','60%']]}},
    {title:'阶段',layout:'timeline',bullets:['一季度｜计划','二季度｜实施']},
  ].map((row,i)=>({row,theme:'midnight',page:i+1}));
  const {pages,error} = designSlides({slides});
  assert.equal(error, undefined);
  assert.equal(pages.length,4);
  assert.match(pages[0],/A &lt; B &amp; C/);
  assert.match(pages[0],/111218/);
  assert.match(pages[1],/Chart panel.*Axis.*3\.46%/s);
  assert.match(pages[2],/TD 0_1.*60%/s);
  assert.match(pages[3],/一季度.*计划/s);
  assert.deepEqual(designSlides({slides,validateOnly:true}).pages,[]);
  assert.match(designSlides({slides:[{...slides[0],row:{title:'密'.repeat(1000)}}]}).error,/dense/);
});

test('desktop rule boundary excludes state-changing and unknown operations', async () => {
  const { desktopRule } = await import('../src/business/desktop-rules.ts');
  const input={goal:'列出最近三天的视频',scope:'整个资料库',collections:[]};
  assert.deepEqual(desktopRule('local_query',input),localQuery(input));
  assert.throws(()=>desktopRule('approval',input),/Unknown desktop rule/);
  assert.throws(()=>desktopRule('task_control',input),/Unknown desktop rule/);
  assert.throws(()=>desktopRule('read_page',null),/Invalid desktop input/);
});

test('local filtering keeps tags and collection names separate from file types', () => {
  const query = goal => localQuery({goal,scope:'整个资料库',collections:['旅行','旅行视频']});
  const filters = query('列出最近十二天分类「旅行视频」里标了 #PDF 的至少 10MB 的图片');
  assert.equal(filters.collection,'旅行视频');
  assert.equal(filters.tag,'PDF');
  assert.deepEqual(filters.exts,[]);
  assert.deepEqual(filters.kinds,['photo']);
  assert.equal(filters.days,12);
  assert.equal(filters.minimum, String(10*1024*1024));
  assert.equal(filters.inclusive,true);
  assert.equal(query('list photos larger than 10 MB').inclusive,false);
  assert.equal(query('统计这个分类里的视频数量').reason,'ambiguous_scope');
  assert.equal(query('帮我写一份总结').reason,'generative_or_write');
  assert.equal(query('list music videos').kind,'list');
  assert.equal(query('yesterday imported photos').days,-1);
  assert.equal(query('list all tags').kind,'tags');
  assert.equal(query('show file types').kind,'kinds');
});

test('local summaries distinguish aggregate counts from the displayed subset', () => {
  const facts={kind:'list',goal:'列出照片',scope:'所选 40 份资料',condition:'图片',en:false,
    total:28,shown:20,groups:[],uncategorized:0};
  const answer=localAnswer(facts);
  assert.equal(answer.truncated,true);
  assert.equal(answer.total,28);
  assert.deepEqual(answer.stats.at(-1),{label:'显示',value:20});
  assert.equal(localAnswer({...facts,kind:'collections',uncategorized:8,total:0}).summary,'所选 40 份资料共有 0 个分类。另有 8 份未分类。');
});

function source(text,offset,maxChars,n=0) {
  const base=Math.max(0,Math.min(offset,text.length)-1);
  return {id:String(n).padStart(32,'0'),name:'正文',total:text.length,digest:createHash('sha256').update(text).digest('hex'),
    capped:false,base,window:text.slice(base,base+maxChars+2),opening:text.slice(0,800)};
}
function read(texts,offset,maxChars) {
  return readPage({sources:texts.map((t,i)=>source(t,offset,maxChars,i)),skippedLabels:[],skipped:[],
    requested:texts.length,offset,maxChars,domain:'readable'});
}
test('exact windows cover every UTF-16 offset across line and surrogate boundaries', () => {
  const text = ('上段😀'.repeat(160)+'\n第二段').repeat(8);
  for (const max of [200,700,1200,8000]) {
    let offset=0;
    while(offset<text.length) {
      const page=read([text],offset,max), row=page.coverage[0];
      assert.equal(row.readStart,offset);
      assert.ok(row.readEnd>offset);
      assert.ok(page.text.length<=max);
      assert.ok(page.text.includes(text.slice(row.readStart,row.readEnd)));
      assert.ok(page.text.isWellFormed());
      assert.equal(page.next_offset,row.readEnd<text.length?row.readEnd:-1);
      offset=row.readEnd;
    }
  }
});

test('budget omissions never certify an unread source or advance its offset', () => {
  const result=read(['第一份'.repeat(200),'第二份'.repeat(200)],0,200);
  assert.equal(result.page_sources,1);
  assert.equal(result.next_offset,0);
  assert.equal(result.coverage[1].budgetSkipped,true);
  assert.equal(result.coverage[1].readChars,0);
  assert.equal(result.coverage[1].full,false);
  assert.ok(result.text.includes('第一'));
  assert.equal(read(['末尾'],100,8000).has_more,false);
});

test('revised constraints take precedence with independent per-source quotas', () => {
  const reads=[{document:false,text:'[S1] A\n预算上限是四万元。最终修订，预算上限是三万元。\n[S2] B\n负责人必须记录所有变更。'},
    {document:true,text:'所有申请必须经过负责人审批。'.repeat(20)}];
  const retained=retainedConstraints({reads});
  assert.match(retained,/三万元/);
  assert.doesNotMatch(retained,/四万元/);
  assert.match(retained,/所有变更/);
  assert.equal(retained.split('所有申请必须').length,2);
});

test('document export generates DOCX OOXML and EPUB XHTML with escaping and layout rules', () => {
  const md = [
    '# 标题 <A & B>',
    '## 二级',
    '**加粗** *斜体* `code` [链接](https://example.com)',
    '1. 第一项',
    '  - [x] 已完成',
    '  - [ ] 待办',
    '> 引用行一',
    '> 引用行二',
    '---',
    '```',
    'const x = a < b && c > d;',
    '```',
    '| 列一 | 列二 |',
    '| :--- | ---: |',
    '| 左 | 右 |',
  ].join('\n');

  const docx = exportDocument({ text: md, title: '报告 & 摘要', format: 'docx', columns: 2 });
  assert.equal(docx.error, undefined);
  assert.deepEqual(
    docx.files.map(f => f.path),
    [
      '[Content_Types].xml',
      '_rels/.rels',
      'word/_rels/document.xml.rels',
      'word/document.xml',
      'word/styles.xml',
      'word/header1.xml',
      'word/footer1.xml'
    ]
  );
  const docXml = docx.files.find(f => f.path === 'word/document.xml').content;
  assert.match(docXml, /w:val="Heading1".*标题 &lt;A &amp; B&gt;/);
  assert.match(docXml, /<w:b\/>.*加粗/);
  assert.match(docXml, /<w:i\/>.*斜体/);
  assert.match(docXml, /Consolas.* code /);
  assert.match(docXml, /☑  /);
  assert.match(docXml, /☐  /);
  assert.match(docXml, /<w:tblHeader\/>.*列一.*w:val="right".*右/);
  assert.match(docXml, /w:cols w:num="2"/);
  assert.match(docx.files.find(f => f.path === 'word/header1.xml').content, /报告 &amp; 摘要/);

  const epub = exportDocument({ text: md, title: '电子书 <1>', format: 'epub', bookId: 'fixed-id', modified: '2026-12-14T00:00:00Z' });
  assert.equal(epub.error, undefined);
  assert.equal(epub.files[0].path, 'mimetype');
  assert.equal(epub.files[0].store, true);
  assert.match(epub.files.find(f => f.path === 'OEBPS/content.opf').content, /urn:uuid:fixed-id.*电子书 &lt;1&gt;/);
  assert.match(epub.files.find(f => f.path === 'OEBPS/content.xhtml').content, /<h1>标题 &lt;A &amp; B&gt;<\/h1>.*<strong>加粗<\/strong>.*<table>/);
  assert.match(exportDocument({ text: 'hi', title: 't', format: 'pdf' }).error, /支持的导出格式/);
  assert.match(exportDocument({ text: 'hi', title: 't', format: 'docx', columns: 3 }).error, /过大/);
});

test('reading coverage checks deck pages, full multi-domain tiling, prefix readback and guidance', () => {
  const id = 'a'.repeat(32);
  const digest = 'b'.repeat(64);
  const partialDeck = checkCoverage({
    mode: 'deck',
    id,
    name: '季度汇报',
    totalPages: 5,
    digest: 'sig-1',
    rows: [
      { id, name: '季度汇报', digest: 'sig-1', domain: 'presentation', totalChars: 5, readStart: 0, readEnd: 2 },
      { id, name: '季度汇报', digest: 'old-sig', domain: 'presentation', totalChars: 5, readStart: 2, readEnd: 5 }
    ]
  });
  assert.equal(partialDeck.ok, false);
  assert.equal(partialDeck.coveredPages, 2);
  assert.match(partialDeck.detail, /第 3-5 页/);
  assert.match(partialDeck.detail, /已失效/);

  const fullDeck = checkCoverage({
    mode: 'deck',
    id,
    name: '季度汇报',
    totalPages: 5,
    digest: 'sig-1',
    rows: [
      { id, name: '季度汇报', digest: 'sig-1', domain: 'presentation', totalChars: 5, readStart: 0, readEnd: 3 },
      { id, name: '季度汇报', digest: 'sig-1', domain: 'presentation', totalChars: 5, readStart: 3, readEnd: 5 }
    ]
  });
  assert.equal(fullDeck.ok, true);
  assert.equal(fullDeck.coveredPages, 5);

  const mixedFull = checkCoverage({
    mode: 'full',
    maxReadableChars: 120000,
    targets: [
      {
        id,
        name: '通知',
        removed: false,
        readable: true,
        capped: false,
        reason: '',
        readableView: { domain: 'readable', total: 100, digest },
        documentView: { domain: 'document', total: 100, digest },
        presentationView: null,
        rows: [
          { id, name: '通知', digest, domain: 'readable', totalChars: 100, readStart: 0, readEnd: 50 },
          { id, name: '通知', digest, domain: 'document', totalChars: 100, readStart: 50, readEnd: 100 }
        ]
      }
    ]
  });
  assert.equal(mixedFull.ok, true);

  const shortReadback = checkCoverage({
    mode: 'readback',
    id,
    name: '成品',
    removed: false,
    readable: true,
    reason: '',
    minChars: 8000,
    readableView: { domain: 'readable', total: 1000, digest },
    documentView: { domain: 'document', total: 1000, digest },
    rows: [{ id, name: '成品', digest, domain: 'document', totalChars: 1000, readStart: 0, readEnd: 20 }]
  });
  assert.equal(shortReadback.ok, false);
  assert.match(shortReadback.detail, /offset=20/);

  const guidance = readingInstructions({
    maxMaxChars: 12000,
    lastRows: [
      { id, name: '长文档', digest, domain: 'readable', totalChars: 5000, readStart: 0, readEnd: 2000, hasMore: true }
    ]
  });
  assert.match(guidance, /UNREAD FROM YOUR LAST EXACT READ.*offset=2000/);
});

test('task model shapes call budgets fairly, preserves verbatim openings and avoids splitting surrogates', () => {
  const emojiText = '前文😀'.repeat(200) + '结尾😀'.repeat(200);
  const clipped = omitMiddle(emojiText, 300, 'call-1');
  assert.ok(clipped.length <= 300);
  assert.ok(clipped.isWellFormed());
  assert.match(clipped, /recall_result callId=call-1/);

  const shaped = shapeCallContents({
    budget: 2400,
    maxExactChars: 12000,
    calls: [
      {
        id: 'old-read',
        tool: 'read_items',
        status: 'done',
        turnId: 'turn-1',
        exact: true,
        stale: false,
        text: '旧正文'.repeat(1200),
        coverage: [{ id: '1'.repeat(32), name: '通知', readStart: 0, readEnd: 3600 }],
        openings: [{ id: '1'.repeat(32), name: '通知', text: '最终要求：预算不超过三万元。' }]
      },
      {
        id: 'new-call',
        tool: 'search_library',
        status: 'done',
        turnId: 'turn-2',
        exact: false,
        stale: false,
        text: '最新搜索结果'
      }
    ]
  });
  assert.equal(shaped['new-call'], '最新搜索结果');
  assert.match(shaped['old-read'], /Verbatim source openings/);
  assert.match(shaped['old-read'], /最终要求：预算不超过三万元/);
  assert.match(shaped['old-read'], /recall_result callId=old-read/);
});

test('legacy delivery acceptance checks format, measured units, pages, edits, chat length and coverage', () => {
  const baseReq = {
    chatOnly: false,
    requiresDocumentArtifact: true,
    requiresPresentationArtifact: false,
    requiresTargetedEdit: false,
    requiresFullSourceCoverage: false,
    requiredFormat: 'DOCX',
    requestedPages: 0,
    minChars: 10,
    maxChars: 20,
    lengthUnit: 1
  };
  assert.match(
    legacyDeliveryProblem({
      requirement: baseReq,
      document: {
        finalId: 'a'.repeat(32),
        itemName: '总结',
        itemExt: 'MD',
        available: true,
        bodyText: '这是一段合格的中文内容测试。',
        bodyError: null,
        readBackOk: true,
        readBackDetail: '',
        oppositeCreated: false,
        undoneOrFailed: false
      }
    }),
    /交付格式不符.*DOCX/
  );
  assert.match(
    legacyDeliveryProblem({
      requirement: baseReq,
      document: {
        finalId: 'a'.repeat(32),
        itemName: '总结',
        itemExt: 'DOCX',
        available: true,
        bodyText: '太短',
        bodyError: null,
        readBackOk: true,
        readBackDetail: '',
        oppositeCreated: false,
        undoneOrFailed: false
      }
    }),
    /字数不足/
  );
  assert.equal(
    legacyDeliveryProblem({
      requirement: baseReq,
      document: {
        finalId: 'a'.repeat(32),
        itemName: '总结',
        itemExt: 'DOCX',
        available: true,
        bodyText: '这是一段刚好满足字数要求的正文',
        bodyError: null,
        readBackOk: true,
        readBackDetail: '',
        oppositeCreated: false,
        undoneOrFailed: false
      }
    }),
    ''
  );
  assert.match(
    legacyDeliveryProblem({
      requirement: { ...baseReq, requiresDocumentArtifact: false, chatOnly: true, minChars: 5, maxChars: 10, lengthUnit: 3 },
      chat: { lastAssistantText: 'two words', pendingFinishSummary: '' }
    }),
    /英文单词.*字数不足/
  );
});

test('spreadsheet XML rules join split markers, compile DOCX/PPTX bindings, refresh values and parse/refresh charts', () => {
  const srcId = 'a'.repeat(32);
  const splitDocx =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body><w:p><w:r><w:t>预算为 </w:t></w:r><w:proofErr w:type="spellStart"/><w:r><w:t>{{sheet:Summary</w:t></w:r><w:r><w:t>!B4}} 元</w:t></w:r></w:p></w:body></w:document>';

  const extracted = extractArtifactTokens({
    document: true,
    templateSourceId: srcId,
    pages: [{ part: 'word/document.xml', xml: splitDocx }]
  });
  assert.equal(extracted.error, undefined);
  assert.equal(extracted.dependencies.length, 1);
  assert.equal(extracted.dependencies[0].sourceItemId, srcId);
  assert.equal(extracted.dependencies[0].anchor.sheet, 'Summary');
  assert.equal(extracted.dependencies[0].anchor.range, 'B4');

  const resolvedDep = { ...extracted.dependencies[0], text: '30', sourceHash: 'h1', lastSyncedAt: '2026-12-14T00:00:00Z' };
  const compiled = compileArtifactPages({
    document: true,
    templateSourceId: srcId,
    pages: extracted.pages,
    bindings: [resolvedDep]
  });
  assert.equal(compiled.error, undefined);
  assert.equal(compiled.dirtyPages.length, 1);
  assert.match(compiled.dirtyPages[0].xml, new RegExp(`w:tag w:val="${resolvedDep.id}"`));
  assert.match(compiled.dirtyPages[0].xml, />30</);

  const refreshed = refreshArtifactText({
    document: true,
    sourceId: srcId,
    dependencies: [resolvedDep],
    resolved: { [resolvedDep.id]: { ...resolvedDep, text: '55' } },
    pages: compiled.dirtyPages
  });
  assert.equal(refreshed.changed, false);
  assert.equal(refreshed.dirtyPages.length, 1);
  assert.match(refreshed.dirtyPages[0].xml, />55</);

  // Conflict detection when bound text was modified externally
  const conflict = refreshArtifactText({
    document: true,
    sourceId: srcId,
    dependencies: [{ ...resolvedDep, text: '999' }],
    resolved: { [resolvedDep.id]: { ...resolvedDep, text: '55' } },
    pages: compiled.dirtyPages
  });
  assert.equal(conflict.changed, true);

  const manifestOk = validateArtifactManifest({
    document: true,
    json: JSON.stringify({ version: 1, artifactId: 'b'.repeat(32), kind: 'document', dependencies: [resolvedDep] })
  });
  assert.equal(manifestOk.valid, true);
  assert.equal(validateArtifactManifest({ document: false, json: JSON.stringify({ version: 1, artifactId: 'b'.repeat(32), kind: 'document', dependencies: [resolvedDep] }) }).valid, false);

  const chartXml =
    '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">' +
    '<c:chart><c:plotArea><c:barChart><c:barDir val="col"/><c:ser>' +
    '<c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>预算</c:v></c:pt></c:strCache></c:strRef></c:tx>' +
    '<c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>一月</c:v></c:pt><c:pt idx="1"><c:v>二月</c:v></c:pt></c:strCache></c:strRef></c:cat>' +
    '<c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>30</c:v></c:pt><c:pt idx="1"><c:v>40</c:v></c:pt></c:numCache></c:numRef></c:val>' +
    '</c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>';
  const parsedChart = parseChartData({ xml: chartXml });
  assert.deepEqual(parsedChart, { type: 'column', labels: ['一月', '二月'], series: [{ name: '预算', values: [30, 40] }] });

  const updatedChart = refreshChartXml({
    xml: chartXml,
    before: parsedChart,
    after: { type: 'column', labels: ['一月', '二月'], series: [{ name: '预算', values: [55, 65] }] }
  });
  assert.equal(updatedChart.changed, false);
  assert.deepEqual(parseChartData({ xml: updatedChart.xml }), { type: 'column', labels: ['一月', '二月'], series: [{ name: '预算', values: [55, 65] }] });
});

test('headless CLI parser, scope merger and result projector preserve read-only boundaries', () => {
  const ok = parseHeadlessArgs({ args: ['agent', '--goal', '总结资料', '--json', '--budget', '24000'] });
  assert.equal(ok.ok, true);
  assert.equal(ok.options.json, true);
  assert.equal(ok.options.budget, 24000);
  assert.equal(parseHeadlessArgs({ args: ['agent', '--goal', 'x', '--print', '--allow-writes'] }).ok, false);
  assert.equal(parseHeadlessArgs({ args: ['agent', '--rpc', '--print'] }).ok, false);
  assert.equal(parseHeadlessArgs({ args: ['agent', '--rpc'] }).options.rpc, true);

  const scope = headlessScope({ row: { scope: 'selected', ids: ['a'.repeat(32)] }, defaults: { scope: 'all', ids: [], collection: '' } });
  assert.deepEqual(scope, { mode: 'selected', ids: ['a'.repeat(32)] });

  const proj = headlessResult({
    taskId: 't1',
    status: 'partial',
    snapshot: {
      messages: [
        { role: 'agent', text: 'meta', meta: true },
        { role: 'agent', text: '最终回答' }
      ],
      usage: { inputTokens: 100, outputTokens: 50, requests: 2 }
    }
  });
  assert.equal(proj.exitCode, 2);
  assert.equal(proj.reply, '最终回答');
  assert.equal(proj.payload.type, 'result');
});

test('cognition finish checks receipts, plan completion and generates bounded instructions', () => {
  const id = 'c'.repeat(32);
  const rejected = evaluateFinishTask({
    status: 'completed',
    summary: 'done',
    checks: [{ claim: 'checked', evidence: [id] }],
    receipts: [{ id, tool: 'read_items', status: 'done', executed: true, current: false, superseded: false, repaired: false }],
    plan: [],
    planCurrent: true,
    researchRuntime: true,
    steering: 0
  });
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /stale/);

  const accepted = evaluateFinishTask({
    status: 'completed',
    summary: 'done',
    checks: [{ claim: 'checked', evidence: [id] }],
    receipts: [{ id, tool: 'read_items', status: 'done', executed: true, current: true, superseded: false, repaired: false }],
    plan: [{ id: 's1', title: 'read', status: 'done', evidence: [id] }],
    planCurrent: true,
    researchRuntime: true,
    steering: 1
  });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.verification.level, 'evidence_checked');

  const instr = cognitionInstructions({
    kernelVersion: 3,
    presentation: true,
    deliveryInstructions: '',
    readingInstructions: '',
    allowSandbox: true,
    requests: 1,
    requestLimit: 6,
    stateJson: '{}'
  });
  assert.match(instr, /PRESENTATION WORKFLOW/);
  assert.match(instr, /request 2 of 6/);
});

test('extension parsers validate skills, XML index, plugin manifests and prompt templates', () => {
  const skills = parseSkillBatch({
    items: [
      { source: 'user', path: 'a/SKILL.md', text: '\uFEFF---\nname: weekly-brief\ndescription: "周报 <模板>"\n---\n正文内容' },
      { source: 'user', path: 'b/SKILL.md', text: '---\nname: INVALID_NAME\ndescription: bad\n---\nignored' }
    ]
  });
  assert.equal(skills.length, 1);
  assert.match(skillsIndexXml({ skills }), /<name>weekly-brief<\/name><description>周报 &lt;模板&gt;<\/description>/);

  const plugins = parsePluginManifests({
    items: [{ dir: 'p', text: JSON.stringify({ name: 'my-pack', version: '1.0.0', skills: ['skills'], prompts: ['prompts'] }) }]
  });
  assert.equal(plugins.length, 1);
  assert.deepEqual(plugins[0].skills, ['skills']);

  const prompts = parsePluginPrompts({
    items: [{ plugin: 'my-pack', path: 'p/a.md', defaultName: 'summary', text: '# 自动摘要\n请整理 $ARGUMENTS' }]
  });
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].description, '自动摘要');
});

test('presentation XML builder, parser and in-place patcher round-trip slides, notes and edits', () => {
  const built = buildDeckPackage({
    theme: 'ocean',
    slides: [
      { title: '第一页封面', bullets: ['核心结论'], notes: '开场备注' },
      { title: '第二页详情', bullets: ['要点 A', '要点 B'] }
    ]
  });
  assert.equal(built.error, undefined);
  assert.ok(built.files.some(f => f.path === 'ppt/notesSlides/notesSlide1.xml'));

  const parts = Object.fromEntries(built.files.map(f => [f.path, f.content]));
  const entries = Object.fromEntries(built.files.map(f => [f.path, Buffer.byteLength(f.content, 'utf8')]));
  const parsed = parsePresentationXml({ parts, entries, linked: false, images: false });
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.deck.slides.length, 2);
  assert.equal(parsed.deck.slides[0].notes, '开场备注');
  assert.equal(parsed.deck.slides[0].title, '第一页封面');

  const edited = editPresentationXml({
    parts,
    entries,
    linked: false,
    args: {
      edits: [
        { action: 'notes', page: 2, new_text: '新增第二页备注' },
        { action: 'insert_slide', page: 2, slide: { title: '第三页总结', bullets: ['下一步行动'] } }
      ]
    }
  });
  assert.equal(edited.error, undefined);
  for (const w of edited.writes) {
    parts[w.path] = w.content;
    entries[w.path] = Buffer.byteLength(w.content, 'utf8');
  }
  const reparsed = parsePresentationXml({ parts, entries, linked: false, images: false });
  assert.equal(reparsed.deck.slides.length, 3);
  assert.equal(reparsed.deck.slides[1].notes, '新增第二页备注');
  assert.equal(reparsed.deck.slides[2].title, '第三页总结');
});

test('translation documents extract, validate and export bilingual DOCX XML', () => {
  const docx =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Hello world</w:t></w:r></w:p>' +
    '</w:body></w:document>';
  const prep = prepareTranslationDocument({ format: 'docx', xmlEntries: { 'word/document.xml': docx } });
  assert.equal(prep.error, undefined);
  assert.equal(prep.parts.length, 1);
  assert.equal(prep.parts[0], '<kok-r-0>Hello world</kok-r-0>');

  const valid = validateTranslationPart({ source: prep.parts[0], translated: '<kok-r-0>你好世界</kok-r-0>' });
  assert.equal(valid.values['0'], '你好世界');
  assert.ok(validateTranslationPart({ source: prep.parts[0], translated: 'missing' }).error);

  const exported = exportTranslationDocument({
    format: 'docx',
    xmlEntries: { 'word/document.xml': docx },
    indices: [0],
    translated: ['<kok-r-0>你好世界</kok-r-0>'],
    bilingual: true
  });
  assert.equal(exported.error, undefined);
  assert.match(exported.updatedEntries['word/document.xml'], /<w:tbl>/);
  assert.match(exported.updatedEntries['word/document.xml'], /Hello world/);
  assert.match(exported.updatedEntries['word/document.xml'], /你好世界/);
});

test('contracts, study prompts, video outline and 5-field cron schedules match host rules', () => {
  assert.equal(isPresentationIntent('不要做PPT，请写一份报告'), false);
  assert.equal(isPresentationIntent('制作8页PPT'), true);
  assert.match(positiveActions('不要做PPT，请写一份报告'), /请写一份报告/);

  const delivery = deriveDeliveryRequirement({
    contract: {
      RequiresDocument: true,
      RequiresPresentation: false,
      RequiredDocumentFormat: 'DOCX',
      RequestedPages: 0,
      MinLength: 500,
      MaxLength: 1000,
      LengthUnit: 1,
      RequiresTargetedEdit: false,
      EditVersionHint: '',
      RequiresFullSourceCoverage: true,
      RequiredSourceIds: ['a'],
      RequiredSections: ['结论'],
      ForbiddenArtifacts: [],
      ChatOnly: false,
      RequiredCount: 1,
      CodeVerification: null,
      Purpose: '汇报',
      Audience: '团队'
    },
    artifactReviewVersion: 2,
    readOnly: false
  });
  assert.equal(delivery.kind, 'document');
  assert.deepEqual(delivery.requiredSections, ['结论']);

  const spec = buildTaskSpec({
    delivery,
    goal: '写一份DOCX报告',
    adjustments: [],
    projectId: '',
    specRevision: 1,
    userRevision: 0,
    requirementsVersion: 2,
    verifyCode: null,
    hasImageTarget: false,
    hasVideoTarget: false,
    workspaceVersion: 0,
    continuationDomain: '',
    scopeMode: 'all',
    scopeCollection: '',
    scopeIds: ['a'],
    requestLimit: 8,
    contextTokens: 24000
  });
  assert.ok(spec.capabilities.includes('research') && spec.capabilities.includes('document'));
  assert.equal(continuationContext({ mode: 'requested', goal: '继续上次的报告' }).requested, true);
  assert.equal(continuationContext({ mode: 'requested', goal: '新任务：总结文档' }).requested, false);

  assert.match(buildStudyPrompt({ kind: 'compare', english: false, count: 2 }).question, /共同点、差异、依据与待确认/);
  const outline = buildOutlineParts({ cues: [{ start: 0, end: 15, text: '开场介绍' }] });
  assert.equal(outline.parts.length, 1);
  const parsedOutline = parseVideoOutline({
    answer: '```json\n{"chapters":[{"sourceId":"S1","title":"开场","summary":"介绍背景"}]}\n```',
    parts: outline.parts
  });
  assert.equal(parsedOutline.chapters[0].title, '开场');

  assert.equal(
    validateSchedule({
      schedule: { goal: '每晚整理', cron: '*/5 * * * *', budget: 24000, requestLimit: 8, scope: { mode: 'all' } },
      existingIds: [],
      maxSchedules: 20,
      maxRounds: 24
    }).ok,
    true
  );
  assert.equal(
    validateSchedule({
      schedule: { goal: 'bad', cron: 'not a cron', budget: 24000, requestLimit: 8, scope: { mode: 'all' } },
      existingIds: [],
      maxSchedules: 20,
      maxRounds: 24
    }).ok,
    false
  );
  const evalResult = evaluateSchedules({
    schedules: [
      {
        id: 's1',
        cron: '* * * * *',
        enabled: true,
        lastRun: { year: 2026, month: 12, day: 14, hour: 10, minute: 0, second: 0 }
      }
    ],
    now: { year: 2026, month: 12, day: 14, hour: 10, minute: 3, second: 0 }
  });
  assert.equal(evalResult.dueId, 's1');
  assert.equal(evalResult.nextRuns.s1.minute, 4);
});

test('schema catalog exposes action and tool definitions and validates presentation tools', () => {
  const catalog = schemaCatalog();
  assert.ok(catalog.actions.agentTaskStart);
  assert.deepEqual(catalog.actions.agentTaskStart.properties.budget.enum, [6000, 14000, 24000, 48000, 64000]);
  assert.ok(catalog.tools.create_presentation);
  assert.ok(catalog.tools.edit_spreadsheet);
  assert.ok(catalog.tools.apply_workspace_patch);

  const ok = validatePresentationTool({
    tool: 'create_presentation',
    args: { title: '季度复盘', slides: [{ title: '封面', bullets: ['核心要点'] }] },
    existingIds: {}
  });
  assert.equal(ok.ok, true);

  const badEdit = validatePresentationTool({
    tool: 'edit_presentation',
    args: { id: 'a'.repeat(32), edits: [{ action: 'text', page: 1, shape_id: 's1', old_text: 'x', new_text: 'x' }] },
    existingIds: { ['a'.repeat(32)]: true }
  });
  assert.equal(badEdit.ok, false);
  assert.match(badEdit.error, /unchanged/);
});

test('Wave D-G business rules: read_items strict integers, MCP schema, task state, trace, memory, music, versions and local plan', () => {
  const id = 'a'.repeat(32);
  // Strict integer check must reject string "0"
  assert.equal(
    validateReadItemsArgs({ args: { ids: [id], offset: '0' }, maxOffset: 100000, defaultMaxChars: 8000, minMaxChars: 200, maxMaxChars: 12000 }).ok,
    false
  );
  assert.equal(
    validateReadItemsArgs({ args: { ids: [id], offset: 0, max_chars: 4000 }, maxOffset: 100000, defaultMaxChars: 8000, minMaxChars: 200, maxMaxChars: 12000 }).ok,
    true
  );

  // MCP schema validation
  assert.equal(isMcpSchemaSupported({ type: 'object', properties: { q: { type: 'string' } }, required: ['q'] }), true);
  assert.equal(isMcpSchemaSupported({ type: 'object', oneOf: [{ type: 'string' }] }), false);
  assert.equal(checkMcpSchema({ schema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] }, args: { q: 'hi' } }).ok, true);
  assert.equal(checkMcpSchema({ schema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] }, args: {} }).ok, false);

  // Task state failure resolution
  const resolved = resolveCompletedCall({
    done: { id: 'c2', tool: 'read_items', status: 'done', argsJson: JSON.stringify({ ids: [id] }), args: { ids: [id] } },
    calls: [{ id: 'c1', tool: 'read_items', status: 'failed', errorKind: 'validation', argsJson: JSON.stringify({ ids: [id] }), args: { ids: [id] } }]
  });
  assert.deepEqual(resolved.resolvedIds, ['c1']);

  // Trace & HTTP failure classification & partial reply
  const events = [
    { id: 'e1', sequence: 1, version: 1, kind: 'request.started', created: '2026-12-14T00:00:00Z', data: { requestId: 'r1', protocol: 'tools', inputEstimate: 100 } },
    { id: 'e2', sequence: 2, version: 1, kind: 'request.usage', created: '2026-12-14T00:00:01Z', data: { inputTokens: 120, outputTokens: 30, cachedTokens: 20, estimated: false } },
    { id: 'e3', sequence: 3, version: 1, kind: 'request.finished', created: '2026-12-14T00:00:02Z', data: { outcome: 'ok', httpStatus: 200, durationMs: 2000 } }
  ];
  const reqs = traceRequests({ events }).requests;
  assert.equal(reqs.length, 1);
  assert.equal(reqs[0].inputTokens, 120);
  const perf = tracePerformance({ events, calls: [] });
  assert.equal(perf.nonCachedInputTokens, 100);
  assert.equal(classifyAgentHttpFailure({ status: 429, retryAfterMs: 1000, bodyText: '' }).kind, 'rate_limit');
  assert.equal(
    classifyAgentHttpFailure({ status: 400, retryAfterMs: 0, bodyText: JSON.stringify({ error: { code: 'unsupported_parameter', param: 'tools' } }) }).kind,
    'tools_unsupported'
  );
  assert.equal(extractPartialReplyVisible({ raw: '{"reply":"你好\\n世界', protocol: 'json' }).text, '你好\n世界');

  // Memory hybrid ranking, lexical search, skill index & save validation
  const hybrid = rankHybridMemories({
    fresh: [{ id: 'm1', revision: 'r1' }, { id: 'm2', revision: 'r2' }],
    vectors: [{ revision: 'r1', values: [1, 0] }, { revision: 'r2', values: [0, 1] }],
    queryVector: [0, 1],
    lexicalIds: ['m1'],
    minimumSimilarity: 0.5,
    limit: 2
  });
  assert.equal(hybrid.ids.length, 2);
  assert.equal(isNearDuplicateMemory({ left: '预算上限是八万元！', right: '预算上限是八万元' }).duplicate, true);
  assert.equal(buildMemorySkillIndex({ items: [{ kind: 'skill', id: 's1', title: '表格整理', revision: 'r1', text: '处理工作簿公式汇总' }] }).rows[0].description.includes('工作簿'), true);
  assert.deepEqual(
    searchLexicalMemories({ query: '预算报告', items: [{ id: 'm1', title: '预算', text: '年度预算报告', updated: '2026-12-14T00:00:00Z' }], limit: 3 }).ids,
    ['m1']
  );
  assert.equal(validateMemorySave({ proposed: { kind: 'habit', id: '', title: 'bad', text: 'sk-1234567890abcdef1234', ids: [] }, existing: [], expected: '', allSourcesExist: true }).ok, false);

  // Music & version history & web table capture
  const mb = parseMusicBrainz({ json: JSON.stringify({ recordings: [{ title: 'Song', id: 'rec1', score: '95', length: 180000, 'artist-credit': [{ name: 'Artist' }], releases: [{ id: 'rel1', title: 'Album', date: '2025' }] }] }) });
  assert.equal(mb.matches[0].duration, 180);
  assert.equal(validateAudioUpdate({ args: { category: 'music', title: 'T', year: 2025, track: 1 } }).ok, true);
  assert.equal(validateAudioUpdate({ args: { category: 'bad', title: 'T', year: 2025, track: 1 } }).ok, false);
  const vers = projectVersionList({
    currentModified: '2026-12-14T00:00:00Z',
    currentAvailable: true,
    chronological: [{ id: 'op1', created: '2026-12-13T00:00:00Z', title: 'edit', source: 'user', state: 'applied', available: true, label: 'v1' }],
    maxEntries: 100
  });
  assert.equal(vers.rows.length, 2);
  assert.equal(filterVersionLabels({ rows: [{ itemId: id, operationId: id, label: 'ok' }, { itemId: 'bad', operationId: id, label: 'no' }] }).rows.length, 1);
  assert.equal(validateWebTableCapture({ url: 'https://example.com/a?x=1', text: '', imageBase64: '', table: [['A', 'B'], ['1', '2']] }).normalizedUrl, 'https://example.com/a');

  // Book reader, session validation, translation, tool args, handoff, task messages, local plan, legacy code
  const txtBook = parseBookContent({ ext: '.txt', name: 'note.txt', parts: { body: '第一段内容。\n\n第二段内容。' } });
  assert.equal(txtBook.ok, true);
  assert.equal(validateSessionFile({ id, mode: 'read', rows: [{ type: 'session', version: 1, id, title: 'T', created: '2026-12-14T00:00:00Z' }] }).ok, true);
  assert.equal(splitTranslationText({ text: 'a\nb', maxChars: 10 }).parts.length, 1);
  assert.equal(parseTranslationResponse({ json: JSON.stringify({ choices: [{ message: { content: JSON.stringify({ translations: [{ id: 0, text: '你好' }] }) } }] }), expected: 1 }).parts[0], '你好');
  assert.equal(validateAgentToolArgs({ tool: 'read_image', args: { id, page: 1, time: 2 }, idExists: true }).ok, false);
  assert.equal(validateAgentToolArgs({ tool: 'fetch_url', args: { url: 'https://example.com/doc' } }).ok, true);
  assert.equal(validateHandoffPrepare({ selected: ['c1'], note: 'check', calls: [{ id: 'c1', sourceIds: [id] }] }).ok, true);
  assert.match(buildHandoffContext({ note: 'n1', calls: [{ id: 'c1', tool: 'read_items', stale: false, sourceIds: [id], resultText: 'hello' }] }).text, /hello/);
  const builtMsgs = buildTaskMessages({
    protocolText: 'SYS', selectedOrderIds: null, discussOnly: false, catalog: 'cat', handoff: '', guidance: 'g',
    history: [], budget: 8000, maxExactChars: 12000, compact: false, checkpointThrough: 0, checkpointContext: '',
    dynamic: 'DYN', retained: '', dialogue: [{ role: 'user', text: 'hi', sequence: 1 }], calls: []
  });
  assert.ok(builtMsgs.messages.length >= 4);
  const localPlan = planLocalTask({
    goal: '统计所有大于 10 MB 的图片', scope: '整个资料库', collections: [],
    entries: [{ id, name: 'a.jpg', kind: 'photo', ext: 'JPG', sizeStr: String(20 * 1024 * 1024) }]
  });
  assert.equal(localPlan.total, 1);
  assert.equal(
    legacyCodeProblem({ goal: '只解释代码', adjustments: [], intent: 'discuss', approvalPolicy: 'read_only', workspaceVersion: 1, workspaceId: 'ws', calls: [], files: [] }),
    ''
  );
  const catalog = schemaCatalog();
  assert.ok(catalog.tools.fetch_url && catalog.tools.load_skill && catalog.tools.render_presentation && catalog.tools.update_plan && catalog.tools.search_projects);
});

test('shared cl100k_base tokenizer estimates single and batched prompt budgets', async () => {
  const { handleTokenEstimate } = await import('../src/tokenizer.ts');
  assert.equal(await handleTokenEstimate({ text: '' }), 0);
  const hello = await handleTokenEstimate({ text: 'hello world' });
  const zh = await handleTokenEstimate({ text: '中文资料预算测试' });
  assert.ok(typeof hello === 'number' && hello >= 1 && hello <= 4, `unexpected hello tokens: ${hello}`);
  assert.ok(typeof zh === 'number' && zh >= 4, `unexpected zh tokens: ${zh}`);
  const batch = await handleTokenEstimate({ texts: ['', 'hello world', '中文资料预算测试'] });
  assert.deepEqual(batch, [0, hello, zh]);
});
