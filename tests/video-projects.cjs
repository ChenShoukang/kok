'use strict';
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { promisify } = require('node:util');
const sharp = require('sharp');
const { chromium } = require('./browser.cjs');

const execute = promisify(execFile);
const options = { windowsHide: true, timeout: 90_000, maxBuffer: 4 * 1024 * 1024 };

function videoAgentFixture() {
  let round = 0;
  let actions = [];
  let generation = false, delivery = '', translation = false;
  const translationRequests = [];
  const errors = [];
  const offered = [];
  const server = http.createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      if (!body.tools) {
        assert.equal(body.stream, false);
        assert.match(body.messages[0].content, /Translate each text into English/);
        const cues = JSON.parse(body.messages[1].content);
        for (const cue of cues) assert.deepEqual(Object.keys(cue).sort(), ['id', 'text']);
        translationRequests.push(cues);
        const lines = ['First caption', 'Across the edit', 'Third caption translated'];
        const content = JSON.stringify({ translations: cues.map(({ id }) => ({ id, text: lines[id] })).reverse() });
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content } }] }));
        return;
      }
      const tools = body.tools.map(tool => tool.function.name);
      offered.push(tools);
      assert(tools.includes('read_video_project'));
      assert.equal(tools.includes('edit_video_subtitle'), !generation && !translation && !delivery);
      assert.equal(tools.includes('translate_video_subtitles'), translation);
      assert.equal(tools.includes('export_video_project'), Boolean(delivery));
      assert(!JSON.stringify(body.messages).includes('translatedTrack'));
      assert.equal(tools.includes('transcribe_video_project') && tools.includes('apply_video_subtitles'), generation);
      assert(!['read_items', 'search_library', 'create_document', 'edit_presentation', 'generate_subtitles'].some(tool => tools.includes(tool)));
      assert(!JSON.stringify(body.messages).includes('recognizedTrack'), 'the full speech-engine result stays in the host journal');
      const action = actions[round++];
      if (action && actions[round - 2] === null) {
        assert.match(JSON.stringify(body.messages), /Host execution checkpoint/, 'continue unfinished work after premature finish');
      }
      const delta = action ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
        function: { name: action[0], arguments: JSON.stringify(action[1]) } }] } : { role: 'assistant', content: generation?'已处理工程字幕。':'已处理第 3 条字幕的修改。' };
      const result = { id: randomUUID(), object: 'chat.completion.chunk', model: 'video-project-fixture',
        choices: [{ index: 0, delta, finish_reason: action ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 40 } };
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end('data: ' + JSON.stringify(result) + '\n\ndata: [DONE]\n\n');
    } catch (error) {
      errors.push(error.message);
      response.writeHead(500).end('fixture failed');
    }
  });
  return { server, errors, offered, translationRequests,
    deliver(format, translate) {
      round = 0; generation = false; delivery = format; translation = translate;
      actions = translate ? [['translate_video_subtitles', {}], ['apply_video_subtitles', {}]] : [];
      actions.push(null, ['export_video_project', {}]);
    },
    propose(text) {
      round = 0;
      generation = false; delivery = ''; translation = false;
      actions = [['read_video_project', { start: 3, limit: 1 }], ['edit_video_subtitle', { cue: 3, text }]];
    },
    transcribe({ earlyFinish = false, recognizeOnly = false } = {}) {
      round = 0;
      generation = true; delivery = ''; translation = false;
      actions = [['read_video_project', {}], ['transcribe_video_project', {}]];
      if (earlyFinish) actions.push(null);
      if (!recognizeOnly) actions.push(['apply_video_subtitles', {}]);
    }
  };
}

function inspectAudio(body) {
  const at = body.indexOf('RIFF');
  assert(at >= 0);
  const wav = body.subarray(at);
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  const header = wav.indexOf('fmt ', 12, 'ascii') + 8;
  assert.deepEqual([wav.readUInt16LE(header), wav.readUInt16LE(header + 2), wav.readUInt32LE(header + 4), wav.readUInt16LE(header + 14)], [1, 1, 16000, 16]);
  const data = wav.indexOf('data', header + 16, 'ascii');
  assert(data >= 0);
  const samples = wav.readUInt32LE(data + 4) / 2;
  const peaks = [];
  for (let base = 0; base + 1600 <= samples; base += 1600) {
    let amplitude = 0;
    for (let n = base; n < base + 1600; n += 16) amplitude += Math.abs(wav.readInt16LE(data + 8 + n * 2));
    if (amplitude / 100 > 500) peaks.push(base / 16000);
  }
  return { duration: samples / 16000, firstTone: peaks[0], lastTone: peaks.at(-1) };
}

async function verifyAgentTranscription({ page, modal, model, profile, ids, speechRequests, persisted, saveDraft, dialog, exportVideo }) {
  const pending = async tool => {
    await page.waitForFunction(name => AgentUi.state.messages.some(row => row.tool === name && row.status === 'pending')
      || !AgentUi.state.job && AgentUi.state.messages.some(row => row.role === 'result' || row.role === 'error'), tool, { timeout: 60_000 });
    const messages = await page.evaluate(() => AgentUi.state.messages.map(({ role, tool, status, error, text, id, taskId, beforeText, afterText }) =>
      ({ role, tool, status, error, text, id, taskId, beforeText, afterText })));
    const call = messages.find(row => row.tool === tool && row.status === 'pending');
    assert(call, JSON.stringify({ messages, providerErrors: model.errors }));
    assert.equal(await page.locator(`[data-agent-select="${call.id}"]`).count(), 0);
    return call;
  };
  const start = async options => {
    model.transcribe(options);
    await page.evaluate(async id => (await import('/modules/video-project.mjs')).openSavedVideoProject(id), ids[0]);
    const details = modal.locator('.creative-project-subtitles');
    if (!await details.evaluate(el => el.open)) await details.locator(':scope > summary').click();
    await modal.locator('[data-video-agent-generate]').click();
    await page.waitForFunction(() => AgentUi.state.videoProject?.generate && $('#agent-input')?.value.includes('生成时间线字幕'));
    await page.locator('.agent-send').click();
    return pending('transcribe_video_project');
  };
  const run = call => page.locator(`[data-agent-run="${call.id}"]`).click();
  const completed = async call => {
    await page.waitForFunction(() => !AgentUi.state.job);
    return page.evaluate(taskId => native('agentTaskRead', { taskId }), call.taskId);
  };
  const undo = async (call, original) => {
    await page.locator(`[data-agent-undo="${call.id}"]`).click();
    await page.waitForFunction(id => AgentUi.state.messages.some(row => row.id === id && row.status === 'undone'), call.id);
    assert.deepEqual((await persisted()).draft, original);
  };
  const unchanged = (await persisted()).draft;
  const requestsBefore = speechRequests.length;
  const obsolete = await start({ recognizeOnly: true });
  assert.match(obsolete.beforeText, /00:00:54,000/);
  assert.match(obsolete.afterText, /127\.0\.0\.1.*timeline-asr-fixture/);
  assert.equal(speechRequests.length, requestsBefore);
  await page.evaluate(() => native('saveSpeechConfig', { model: 'another-fixture' }));
  await run(obsolete);
  assert.match((await completed(obsolete)).messages.find(row => row.id === obsolete.id).error, /语音服务设置已变化/);
  assert.equal(speechRequests.length, requestsBefore, 'changed provider cannot receive audio under the old approval');
  await page.evaluate(() => native('saveSpeechConfig', { model: 'timeline-asr-fixture' }));

  const recognize = await start({ earlyFinish: true });
  await assert.rejects(page.evaluate(({ taskId, id }) => native('agentTaskDecide', { taskId, callId: id, batch: true, approve: true }), recognize), /单独确认/);
  await run(recognize);
  const replacement = await pending('apply_video_subtitles');
  assert.equal(speechRequests.length, requestsBefore + 1);
  assert.deepEqual((await persisted()).draft, unchanged, 'recognition and preview leave the original draft intact');
  assert.match(replacement.beforeText, /时间线识别后已校对/);
  assert.match(replacement.afterText, /00:00:32,400 --> 00:00:34,800\n时间线识别样句/);
  const card = page.locator(`[data-agent-card="${replacement.id}"] details.agent-diff`);
  assert(await card.evaluate(el => el.open));
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(profile, 'video-agent-track-approval.png'), animations: 'disabled' });
  await run(replacement);
  const saved = await completed(replacement);
  assert.equal(saved.status, 'completed', JSON.stringify(saved.calls));
  assert(saved.plan.some(step => step.id === 'apply' && step.evidence.includes(replacement.id)), 'only the approved track proves completion');
  assert(saved.messages.find(row => row.id === replacement.id).result.readBackVerified);
  const updated = structuredClone(unchanged);
  updated.video.subtitles.cues[0].text = '时间线识别样句';
  assert.deepEqual((await persisted()).draft, updated);
  await undo(replacement, unchanged);

  const stale = await start();
  await run(stale);
  const staleWrite = await pending('apply_video_subtitles');
  const previous = await persisted();
  const emptyDraft = structuredClone(previous.draft);
  emptyDraft.video.subtitles = null;
  await saveDraft(emptyDraft, previous.draftVersion);
  await run(staleWrite);
  assert.match((await completed(staleWrite)).messages.find(row => row.id === staleWrite.id).error, /视频工程已变化/);
  assert.deepEqual((await persisted()).draft, emptyDraft);

  const { KOK_TEST_WHISPER_CLI: cli, KOK_TEST_WHISPER_MODEL: weights, KOK_TEST_WHISPER_JFK_VIDEO: sample } = process.env;
  const offline = Boolean(cli || weights || sample);
  let duration = 54;
  if (offline) {
    assert(cli && weights && sample, 'Supply the Whisper CLI, model and JFK speech video together for the offline integration check.');
    for (const [kind, file] of [['engine', cli], ['model', weights]]) {
      const choice = page.evaluate(kind => native('chooseSpeechFile', { kind }), kind);
      await dialog(path.resolve(file));
      await choice;
    }
    await page.evaluate(() => native('saveSpeechConfig', { mode: 'local', language: 'en' }));
    const speechId = await page.evaluate(async file => {
      await native('importDropped', { paths: [file] });
      await refresh();
      return state.items.find(item => item.path === file).id;
    }, path.resolve(sample));
    emptyDraft.clips = [{ id: ids[1], edit: { start: 0, end: 2 } }, { id: speechId, edit: { start: 0, end: 10, rate: 1.25 } }];
    await saveDraft(emptyDraft, (await persisted()).draftVersion);
    duration = 10;
  }
  const requestsAtStart = speechRequests.length;
  const fromEmpty = await start();
  if (offline) assert.match(fromEmpty.afterText, /Whisper .*tiny/i);
  // Reopening and explicitly saving from the editor can normalize clip defaults.
  const baseline = (await persisted()).draft;
  assert.equal(baseline.video.subtitles, null);
  await run(fromEmpty);
  const newTrack = await pending('apply_video_subtitles');
  assert.equal(newTrack.beforeText, '');
  assert.match(newTrack.afterText, offline ? /country/i : /时间线识别样句/);
  assert.equal(speechRequests.length, requestsAtStart + (offline ? 0 : 1));
  await run(newTrack);
  const finished = await completed(newTrack);
  assert.equal(finished.status, 'completed', JSON.stringify(finished.calls));
  const track = (await persisted()).draft.video.subtitles;
  assert(track.generated && track.cues.length > 0 && track.cues.every(cue => cue.start >= 0 && cue.end <= duration + .001));
  await page.locator(`[data-agent-open-video-project="${newTrack.id}"]`).click();
  await modal.locator('[data-video-cue-text]').waitFor();
  assert.equal(await modal.locator('[data-video-cue-text]').inputValue(), track.cues[0].text);
  const srt = path.join(path.dirname(profile), 'video-agent-generated.srt');
  const mp4 = path.join(path.dirname(profile), 'video-agent-generated.mp4');
  await modal.locator('[data-video-srt-export]').click();
  await dialog(srt);
  await page.waitForFunction(() => !$('[data-video-srt-export]').disabled);
  assert.equal(await fs.readFile(srt, 'utf8'), newTrack.afterText);
  const video = await exportVideo(mp4, duration);
  await modal.locator('[data-creative-close]').click();
  await modal.waitFor({ state: 'hidden' });
  await undo(newTrack, baseline);
  return { model: 'loopback fixture', speechEngine: offline ? 'Whisper Tiny CPU' : 'loopback fixture',
    approvalBeforeRecognition: true, approvalBeforeSave: true, sourceAudio: speechRequests[requestsBefore], providerChangeRejected: true,
    staleApprovalRejected: true, prematureCompletionRejected: true, undoWithExistingAndEmptyTracks: true, track, srt, mp4, video };
}

async function verifyAgentDelivery({ page, modal, model, profile, id, persisted, verifyExport, frame, mask, similarity, baseline }) {
  const original = (await persisted()).draft;
  const pending = async tool => {
    await page.waitForFunction(name => AgentUi.state.messages.some(m => m.tool === name && m.status === 'pending')
      || !AgentUi.state.job && AgentUi.state.messages.some(m => m.role === 'result' || m.role === 'error'), tool);
    const messages = await page.evaluate(() => AgentUi.state.messages.map(({ tool, id, taskId, status, error, beforeText, afterText }) =>
      ({ tool, id, taskId, status, error, beforeText, afterText })));
    const call = messages.find(m => m.tool === tool && m.status === 'pending');
    assert(call, JSON.stringify({ tool, messages, errors: model.errors }));
    return call;
  };
  const approve = call => page.locator('[data-agent-run="' + call.id + '"]').click();
  let save;
  const files = {};
  for (const format of ['srt', 'mp4']) {
    const translate = format === 'srt';
    model.deliver(format, translate);
    await page.evaluate(async id => (await import('/modules/video-project.mjs')).openSavedVideoProject(id), id);
    await modal.locator('[data-video-delivery] summary').click();
    if (translate) await modal.locator('[data-video-language]').fill('English');
    await modal.locator('[data-video-format]').selectOption(format);
    await modal.locator('[data-video-agent-deliver]').click();
    await page.waitForFunction(format => AgentUi.state.videoProject?.format === format && $('#agent-input')?.value, format);
    await page.locator('.agent-send').click();
    if (translate) {
      const grant = await pending('translate_video_subtitles');
      assert.match(grant.afterText, /English[\s\S]*127\.0\.0\.1/);
      assert.equal(model.translationRequests.length, 0);
      await approve(grant);
      save = await pending('apply_video_subtitles');
      assert.deepEqual(model.translationRequests[0].map(c => c.text), original.video.subtitles.cues.map(c => c.text));
      assert.deepEqual((await persisted()).draft, original);
      assert.match(save.beforeText, /第三条字幕原文/);
      assert.match(save.afterText, /00:00:40,000 --> 00:00:49,000\nThird caption translated/);
      await page.screenshot({ path: path.join(profile, 'agent-translation-review.png'), animations: 'disabled' });
      await approve(save);
    }
    const exp = await pending('export_video_project');
    assert(exp.afterText.endsWith('.' + format));
    await assert.rejects(page.evaluate(c => native('agentTaskDecide', { taskId:c.taskId, callId:c.id, approve:true, batch:true }), exp), /单独确认/);
    await approve(exp);
    await page.waitForFunction(() => !AgentUi.state.job);
    const task = await page.evaluate(taskId => native('agentTaskRead', { taskId }), exp.taskId);
    assert.equal(task.status, 'completed', JSON.stringify(task.calls));
    assert(task.plan.some(step => step.id === 'verify' && step.evidence.includes(exp.id)), 'completion requires a verified file');
    const receipt = task.messages.find(m => m.id === exp.id).result;
    assert(receipt.readBackVerified && receipt.format === format);
    const open = page.locator('[data-agent-result] [data-agent-open-item="' + receipt.id + '"]');
    await open.waitFor();
    await page.screenshot({ path: path.join(profile, 'agent-delivery-' + format + '.png'), animations: 'disabled' });
    await open.click();
    await page.waitForFunction(id => state.viewer?.id === id, receipt.id);
    files[format] = await page.evaluate(id => byId(id).path, receipt.id);
    if (translate) {
      const text = await fs.readFile(files.srt, 'utf8');
      assert.equal(text, save.afterText);
      await page.waitForFunction(() => $('#viewer-content').textContent.includes('Third caption translated'));
    } else {
      const metadata = await verifyExport(files.mp4);
      await page.waitForFunction(() => [...document.querySelectorAll('#viewer-content video')].some(v => v.readyState >= 1));
      const burned = mask(await frame(files.mp4, 43));
      assert(burned.size > 25 && similarity(burned, baseline) < .75);
      files.media = metadata;
    }
    await page.evaluate(() => closeViewer());
    if (format === 'mp4') {
      await page.locator('[data-agent-undo="' + exp.id + '"]').click();
      await page.waitForFunction(id => !byId(id), receipt.id);
      await open.waitFor({ state: 'hidden' });
      assert.deepEqual(await verifyExport(files.mp4), files.media, 'library undo preserves the delivered file');
    }
  }
  assert.equal(model.translationRequests.length, 1);
  await page.evaluate(c => native('agentTaskUndo', { taskId:c.taskId, callId:c.id }), save);
  assert.deepEqual((await persisted()).draft, original);
  return files;
}

async function verifyCancelledPreview(page, profile, previewId) {
  const folder = path.join(profile, 'video-previews');
  const previous = await fs.readdir(folder);
  const preview = path.join(folder, previewId + '.mp4');
  const before = await fs.readFile(preview);
  const jobId = randomUUID();
  const pending = page.evaluate(jobId => {
    const input = creativeMediaPayload(creative.session);
    const clips = input.clips.map((clip, i) => i === 0 ? { ...clip, edit: { ...clip.edit, caption: jobId } } : clip);
    return native('previewVideoEdit', { ...input, clips, jobId });
  }, jobId).then(result => ({ result }), error => ({ error }));

  let encoding = false;
  try {
    const deadline = Date.now() + 15000;
    while (!encoding && Date.now() < deadline) {
      const scratch = (await fs.readdir(folder)).find(name => name.startsWith('.kok-video-'));
      if (scratch) encoding = (await fs.stat(path.join(folder, scratch, 'clip-0.mp4')).catch(() => null))?.isFile() ?? false;
      if (!encoding) await new Promise(resolve => setTimeout(resolve, 25));
    }
  } finally {
    await page.evaluate(jobId => native('cancelMediaEdit', { jobId }), jobId);
  }
  const { result, error } = await pending;
  if (error) throw error;
  assert(encoding, 'cancellation reached an active FFmpeg encode');
  assert.equal(result.cancelled, true);
  assert.deepEqual((await fs.readdir(folder)).sort(), previous.sort(), 'the incomplete render was removed');
  assert.deepEqual(await fs.readFile(preview), before, 'the previous playable preview was preserved');
}

async function verifyPackagedFrame(encoder, source) {
  const runtime = path.resolve(process.env.KOK_TEST_RUNTIME || 'dist/kok/runtime/research');
  const job = execute(path.join(runtime, 'node.exe'), [path.join(runtime, 'video.cjs')], options);
  job.child.stdin.end(JSON.stringify({ operation: 'frame', input: { encoder, source, seconds: 7 } }) + '\n');
  const { stdout } = await job;
  const reply = JSON.parse(stdout.trim());
  assert.equal(reply.type, 'result', reply.error);
  const jpeg = Buffer.from(reply.value, 'base64');
  const { format, width, height } = await sharp(jpeg).metadata();
  assert.deepEqual([format, width, height], ['jpeg', 1280, 720]);
  assert(jpeg.length <= 1200 * 1024);
  return { format, width, height, bytes: jpeg.length };
}

async function main() {
  assert(process.env.KOK_TEST_PROFILE, 'Run tools/test-electron.ps1 -Suites video-projects.');
  const profile = path.resolve(process.env.KOK_TEST_PROFILE);
  const { ffmpegFolder } = JSON.parse(await fs.readFile(path.join(profile, 'downloads.json'), 'utf8'));
  const ffmpeg = path.join(ffmpegFolder, 'ffmpeg.exe');
  const ffprobe = path.join(ffmpegFolder, 'ffprobe.exe');
  const sourceA = path.join(profile, '蓝色素材 A.mp4');
  const sourceB = path.join(profile, '绿色素材 B.mp4');
  const subtitles = path.join(profile, '时间线.srt');
  const before = path.join(path.dirname(profile), 'video-before.mp4');
  const after = path.join(path.dirname(profile), 'video-after.mp4');
  const hash = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex');
  const generate = (file, color, audio) => execute(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
    `color=c=${color}:s=320x180:r=30`, ...(audio ? ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-af', "volume=0:enable='not(between(t,5,8))'"] : []),
    '-t', '34', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-n', file], options);
  await Promise.all([
    generate(sourceA, '0x18468C', true), generate(sourceB, '0x205A28', false),
    fs.writeFile(subtitles, '\uFEFF1\r\n00:00:05,000 --> 00:00:10,000\r\n第一条字幕\r\n\r\n2\r\n00:00:24,000 --> 00:00:35,000\r\n跨片段的第二条字幕\r\n\r\n3\r\n00:00:40,000 --> 00:00:49,000\r\n第三条字幕原文\r\n', 'utf8')
  ]);
  const originalHashes = await Promise.all([sourceA, sourceB, subtitles].map(hash));
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9225');
  const page = browser.contexts()[0].pages().find(view => view.url().startsWith('https://app.kok.local'));
  assert(page);
  page.setDefaultTimeout(90_000);
  const errors = [];
  const model = videoAgentFixture();
  page.on('pageerror', error => errors.push(error.message));
  const draft = () => page.evaluate(() => creativeRecipe());
  const probe = async file => JSON.parse((await execute(ffprobe, ['-v', 'error', '-show_entries',
    'stream=codec_type,codec_name,width,height:format=duration', '-of', 'json', file], options)).stdout);
  const frame = async (file, seconds) => {
    const { stdout } = await execute(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-ss', String(seconds), '-i', file,
      '-frames:v', '1', '-vf', 'scale=480:270', '-c:v', 'png', '-threads', '1', '-f', 'image2pipe', 'pipe:1'], { ...options, encoding: 'buffer' });
    return await sharp(stdout).removeAlpha().raw().toBuffer();
  };
  const mask = pixels => {
    const white = new Set();
    for (let index = 480 * 180; index < 480 * 270; index++) {
      const at = index * 3;
      if (pixels[at] > 165 && pixels[at + 1] > 165 && pixels[at + 2] > 165) white.add(index);
    }
    return white;
  };
  const similarity = (left, right) => {
    const intersection = [...left].filter(pixel => right.has(pixel)).length;
    return intersection / (left.size + right.size - intersection);
  };
  const verifyExport = async (file, expectedDuration = 60) => {
    const media = await probe(file);
    const video = media.streams.find(stream => stream.codec_type === 'video');
    assert.deepEqual([video.codec_name, video.width, video.height], ['h264', 1920, 1080]);
    assert(media.streams.some(stream => stream.codec_type === 'audio' && stream.codec_name === 'aac'));
    assert(Math.abs(Number(media.format.duration) - expectedDuration) < 0.1, JSON.stringify(media.format));
    return { width: video.width, height: video.height, duration: Number(media.format.duration) };
  };

  try {
    await page.waitForFunction(() => !$('#startup'));
    await page.setViewportSize({ width: 1440, height: 960 });
    const { pid } = await page.evaluate(() => native('bridge.ping'));
    const dialog = file => execute('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      path.resolve('tests/save-dialog.ps1'), '-ProcessId', String(pid), '-Destination', file], options);
    const ids = await page.evaluate(async paths => {
      const tools = await native('creativeMediaState');
      if (!tools.sequenceAvailable) throw Error('FFmpeg and FFprobe required.');
      await native('importDropped', { paths });
      await refresh();
      return paths.map(file => state.items.find(item => item.path === file)?.id);
    }, [sourceA, sourceB]);
    assert(ids.every(Boolean));
    await page.evaluate(id => openItem(id, { play: false }), ids[0]);
    await page.locator('#creative-edit-button').click();
    const modal = page.locator('#creative-dialog');
    const waitSource = () => page.waitForFunction(() => creative.session?.duration >= 34);
    await modal.locator('#creative-video-resolution').waitFor();
    await waitSource();
    const trim = async (start, end) => {
      await modal.locator('[data-creative-param=start]').fill(String(start));
      await modal.locator('[data-creative-param=end]').fill(String(end));
      await modal.locator('[data-clip-add]').click();
    };
    await trim(2, 32);
    await modal.locator('.creative-source-picker summary').click();
    await modal.locator('#creative-source').selectOption(ids[1]);
    await waitSource();
    await trim(3, 33);
    await modal.locator('[data-clip-index="1"]').dragTo(modal.locator('[data-clip-index="0"]'));
    assert.deepEqual((await draft()).clips.map(clip => [clip.id, clip.edit.start, clip.edit.end]), [[ids[1], 3, 33], [ids[0], 2, 32]]);
    await modal.locator('.creative-project-subtitles > summary').click();
    await modal.locator('[data-video-srt-import]').click();
    await dialog(subtitles);
    await modal.locator('[data-video-cue]').waitFor();
    assert.equal(await modal.locator('[data-video-cue] option').count(), 3);
    await modal.locator('[data-creative-save]').click();

    const preview = async (expectedDuration = 60) => {
      await modal.locator('[data-video-timeline-preview]').click();
      await page.waitForFunction(() => {
        const video = $('#creative-timeline-player');
        return video && !video.hidden && video.readyState >= 2;
      });
      const result = await page.evaluate(async () => {
        const video = $('#creative-timeline-player');
        const response = await fetch(video.src, { headers: { Range: 'bytes=0-63' } });
        return { id: creative.session.timelinePreviewId, url: video.src, width: video.videoWidth, height: video.videoHeight,
          duration: video.duration, range: response.status, bytes: (await response.arrayBuffer()).byteLength };
      });
      assert.deepEqual([result.width, result.height, result.range, result.bytes], [960, 540, 206, 64]);
      assert(Math.abs(result.duration - expectedDuration) < 0.1, JSON.stringify(result));
      return result;
    };
    const exportVideo = async (file, expectedDuration = 60) => {
      await modal.locator('[data-creative-export]').click();
      await page.waitForFunction(() => !!creative.session?.exportPromise);
      const receipt = page.evaluate(() => creative.session.exportPromise);
      await dialog(file);
      const exported = await receipt;
      await page.waitForFunction(name => state.items.some(item => item.path === name) && !creative.session?.job, file);
      return { ...await verifyExport(file, expectedDuration), render: exported.render };
    };
    const firstPreview = await preview();
    await verifyCancelledPreview(page, profile, firstPreview.id);
    const rejected = await page.evaluate(async () => {
      const args = creativeMediaPayload(creative.session);
      const clip = args.clips[0];
      try {
        await native('previewVideoEdit', { ...args, jobId: uid(), clips: [{ ...clip, edit: { ...clip.edit, end: clip.edit.start + 1 } }] });
        return '';
      } catch (error) { return error.message; }
    });
    assert.match(rejected, /字幕超出时间线/);
    const renderedBefore = await exportVideo(before);
    const extractedFrame = await verifyPackagedFrame(ffmpeg, before);
    assert.deepEqual(renderedBefore.render, { encodedClips: [1, 2], reusedClips: [] });
    const savedDraft = await draft();
    const matrix = await Promise.all([7, 28, 32, 43, 55].map(seconds => frame(before, seconds)));
    assert(matrix[0][1] > matrix[0][2] && matrix[4][2] > matrix[4][1], 'drag order appears in the encoded video');
    const masks = matrix.map(mask);
    assert(masks.slice(0, 4).every(value => value.size > 25) && masks[4].size === 0, 'SRT burns in at the correct times and across the cut');
    const firstPreviewPixels = mask(await frame(path.join(profile, 'video-previews', firstPreview.id + '.mp4'), 43));
    assert(similarity(firstPreviewPixels, masks[3]) > .65, 'the proxy and 1080p export show the same third cue');

    await modal.locator('[data-creative-close]').click();
    await modal.waitFor({ state: 'hidden' });
    await page.waitForFunction(async url => (await fetch(url)).status === 404, firstPreview.url);
    await page.reload();
    await page.waitForFunction(() => !$('#startup'));
    await page.evaluate(id => openItem(id, { play: false }), ids[0]);
    await page.locator('#creative-edit-button').click();
    await modal.locator('[data-video-cue]').waitFor();
    assert.deepEqual(await draft(), savedDraft, 'reloading the app and reopening restores the full timeline and SRT');

    await new Promise(resolve => model.server.listen(0, '127.0.0.1', resolve));
    await page.evaluate(endpoint => native('saveAiConfig', { endpoint, model: 'video-project-fixture', clearKey: true, automatic: false }),
      `http://127.0.0.1:${model.server.address().port}/v1`);
    await assert.rejects(page.evaluate(id => native('agentTaskStart', { sessionId: uid(), goal: '读取视频工程',
      videoProjectId: id, scope: { mode: 'all' } }), ids[0]), /选中该工程/);
    assert.equal(model.offered.length, 0);

    const persisted = () => page.evaluate(id => native('creativeSource', { id }), ids[0]);
    const propose = async text => {
      model.propose(text);
      await modal.locator('[data-video-cue]').selectOption('2');
      await modal.locator('[data-video-cue-agent]').click();
      const input = page.locator('#agent-input');
      await page.waitForFunction(id => AgentUi.state.videoProject?.id === id && $('#agent-input')?.value.includes('#3'), ids[0], { timeout: 15_000 });
      assert.deepEqual(await page.evaluate(() => AgentUi.state.context), [ids[0]]);
      await input.fill('请把视频工程第 3 条字幕改为「' + text + '」。');
      await page.locator('.agent-send').click();
      await page.waitForFunction(() => AgentUi.state.messages.some(message => message.tool === 'edit_video_subtitle' && message.status === 'pending')
        || (!AgentUi.state.job && AgentUi.state.messages.some(message => message.role === 'error')), null, { timeout: 30_000 });
      const proposal = await page.evaluate(() => AgentUi.state.messages.find(message => message.tool === 'edit_video_subtitle' && message.status === 'pending') || null);
      assert(proposal, JSON.stringify(model.errors));
      return proposal;
    };
    const changedText = '第三条字幕已在工程里定点更新';
    const proposal = await propose(changedText);
    assert.match(proposal.beforeText, /#3 .*00:00:40,000.*00:00:49,000\n第三条字幕原文/);
    assert.match(proposal.afterText, /#3 .*00:00:40,000.*00:00:49,000\n第三条字幕已在工程里定点更新/);
    assert.equal(await page.locator(`[data-agent-select="${proposal.id}"]`).count(), 0);
    assert(await page.locator(`[data-agent-card="${proposal.id}"] details.agent-diff`).evaluate(details => details.open));
    assert.deepEqual((await persisted()).draft, savedDraft, 'approval preview never writes to the draft');
    await page.locator(`[data-agent-card="${proposal.id}"]`).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(profile, 'video-agent-approval.png'), animations: 'disabled' });
    await assert.rejects(page.evaluate(({ taskId, id }) => native('agentTaskDecide', { taskId, callId: id, approve: true, batch: true }), proposal), /需要单独确认/);
    await page.locator(`[data-agent-run="${proposal.id}"]`).click();
    await page.waitForFunction(() => !AgentUi.state.job);
    const task = await page.evaluate(taskId => native('agentTaskRead', { taskId }), proposal.taskId);
    assert.deepEqual(task.options.allowedTools, ['read_video_project', 'update_plan', 'finish_task', 'edit_video_subtitle']);
    assert.equal(task.status, 'completed', task.error);
    assert(task.messages.find(message => message.id === proposal.id).result.readBackVerified);
    const modifiedDraft = structuredClone(savedDraft);
    modifiedDraft.video.subtitles.cues[2].text = changedText;
    assert.deepEqual((await persisted()).draft, modifiedDraft, 'only the third cue text changes');
    await page.locator(`[data-agent-open-video-project="${proposal.id}"]`).click();
    await modal.locator('[data-video-cue-text]').waitFor();
    assert.equal(await modal.locator('[data-video-cue-text]').inputValue(), changedText);

    const secondPreview = await preview();
    assert.match(await modal.locator('#creative-status').textContent(), /重编码片段 1 · 复用片段 1/);
    await page.mouse.move(30, 105);
    await page.evaluate(async () => {
      const video = $('#creative-timeline-player');
      video.currentTime = 40.5;
      await video.play();
    });
    await page.waitForFunction(() => !$('#creative-timeline-player').seeking && $('#creative-timeline-player').currentTime >= 44);
    await page.screenshot({ path: path.join(profile, 'video-project-preview.png'), animations: 'disabled' });
    const renderedAfter = await exportVideo(after);
    assert.deepEqual(renderedAfter.render, { encodedClips: [2], reusedClips: [1] });
    const revised = (await Promise.all([7, 28, 32, 43, 55].map(seconds => frame(after, seconds)))).map(mask);
    assert([0, 1, 2].every(index => similarity(masks[index], revised[index]) > .98));
    assert(revised[4].size === 0 && revised[3].size > 25 && similarity(masks[3], revised[3]) < .70);
    const finalPreviewPixels = mask(await frame(path.join(profile, 'video-previews', secondPreview.id + '.mp4'), 43));
    assert(similarity(finalPreviewPixels, revised[3]) > .65, 'revised proxy and export show the same subtitle');
    await modal.locator('[data-creative-close]').click();
    await modal.waitFor({ state: 'hidden' });
    await page.waitForFunction(async url => (await fetch(url)).status === 404, secondPreview.url);
    assert.deepEqual(await fs.readdir(path.join(profile, 'video-previews')), []);
    await page.locator(`[data-agent-undo="${proposal.id}"]`).click();
    await page.waitForFunction(id => AgentUi.state.messages.some(message => message.id === id && message.status === 'undone'), proposal.id);
    assert.deepEqual((await persisted()).draft, savedDraft, 'undo restores the prior video draft');

    await page.evaluate(async id => (await import('/modules/video-project.mjs')).openSavedVideoProject(id, 3), ids[0]);
    const stale = await propose('这个审批卡即将过期');
    const snapshot = await persisted();
    const manualDraft = structuredClone(snapshot.draft);
    manualDraft.video.subtitles.cues[0].text = '在另一处修改的第一条字幕';
    const saveDraft = (next, draftVersion) => page.evaluate(args => native('saveCreativeDraft', args), { id: ids[0], draft: next, draftVersion });
    const manual = await saveDraft(manualDraft, snapshot.draftVersion);
    await assert.rejects(saveDraft(snapshot.draft, snapshot.draftVersion), /视频工程已变化/);
    await page.locator(`[data-agent-run="${stale.id}"]`).click();
    await page.waitForFunction(() => !AgentUi.state.job);
    const staleTask = await page.evaluate(taskId => native('agentTaskRead', { taskId }), stale.taskId);
    const blocked = staleTask.messages.find(message => message.id === stale.id);
    assert.equal(blocked.status, 'failed');
    assert.match(blocked.error, /视频工程已变化/);
    assert.deepEqual((await persisted()).draft, manualDraft);
    await saveDraft(savedDraft, manual.draftVersion);
    const agentDelivery = await verifyAgentDelivery({ page, modal, model, profile, id: ids[0], persisted,
      verifyExport, frame, mask, similarity, baseline: masks[3] });
    assert.deepEqual(model.errors, []);
    await page.evaluate(id => openItem(id, { play: false }), ids[0]);
    await page.locator('#creative-edit-button').click();
    await modal.locator('[data-clip-select="1"]').click();
    await waitSource();
    await modal.locator('[data-creative-param=rate]').selectOption('1.25');
    const speechRequests = [];
    const issues = [];
    const recognizer = http.createServer(async (req, res) => {
      try {
        assert.equal(req.url, '/v1/audio/transcriptions');
        assert.equal(req.method, 'POST');
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const audio = inspectAudio(Buffer.concat(chunks));
        speechRequests.push(audio);
        assert(Math.abs(audio.duration - 54) < .003);
        assert(Math.abs(audio.firstTone - 32.4) <= .11 && Math.abs(audio.lastTone - 34.7) <= .11, JSON.stringify(audio));
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ segments: [{ start: 32.4, end: 34.8, text: '时间线识别样句' }] }));
      } catch (error) {
        issues.push(error.message);
        res.writeHead(422).end();
      }
    });
    await new Promise(resolve => recognizer.listen(0, '127.0.0.1', resolve));
    const spokenMP4 = path.join(path.dirname(profile), 'video-speech.mp4');
    const spokenSRT = path.join(path.dirname(profile), 'video-speech.srt');
    let recognizedExport, agentTranscription;
    try {
      await page.evaluate(endpoint => native('saveSpeechConfig', { mode: 'api', endpoint, model: 'timeline-asr-fixture', responseFormat: 'verbose_json' }),
        `http://127.0.0.1:${recognizer.address().port}/v1`);
      await modal.locator('[data-video-speech]').click();
      const speech = page.locator('#speech-form');
      await speech.locator('button[type=submit]').click();
      await speech.locator('[data-speech-apply-timeline]').waitFor();
      assert.deepEqual((await draft()).video.subtitles, savedDraft.video.subtitles, 'recognition previews before replacing the existing track');
      assert.deepEqual(issues, []);
      assert.equal(speechRequests.length, 1);
      await speech.locator('[data-speech-apply-timeline]').click();
      await page.locator('#small-dialog').waitFor({ state: 'hidden' });
      assert.equal((await draft()).video.subtitles.generated, true);
      assert.deepEqual((await draft()).video.subtitles.cues, [{ start: 32.4, end: 34.8, text: '时间线识别样句' }]);
      await modal.locator('[data-video-cue-text]').fill('时间线识别后已校对');
      await modal.locator('[data-creative-save]').click();
      await modal.locator('[data-video-srt-export]').click();
      await dialog(spokenSRT);
      await page.waitForFunction(() => !$('[data-video-srt-export]').disabled);
      assert.equal(await fs.readFile(spokenSRT, 'utf8'), '1\n00:00:32,400 --> 00:00:34,800\n时间线识别后已校对\n\n');
      await modal.locator('[data-creative-close]').click();
      await modal.waitFor({ state: 'hidden' });
      await page.locator('#creative-edit-button').click();
      await modal.locator('[data-video-cue-text]').waitFor();
      assert.equal(await modal.locator('[data-video-cue-text]').inputValue(), '时间线识别后已校对');
      const spokenPreview = await preview(54);
      recognizedExport = await exportVideo(spokenMP4, 54);
      const rendered = mask(await frame(spokenMP4, 33));
      assert(rendered.size > 25 && mask(await frame(spokenMP4, 31)).size === 0);
      const proxy = mask(await frame(path.join(profile, 'video-previews', spokenPreview.id + '.mp4'), 33));
      assert(similarity(rendered, proxy) > .65);
      await modal.locator('[data-creative-close]').click();
      await modal.waitFor({ state: 'hidden' });
      await page.waitForFunction(async url => (await fetch(url)).status === 404, spokenPreview.url);
      agentTranscription = await verifyAgentTranscription({ page, modal, model, profile, ids, speechRequests, persisted, saveDraft, dialog, exportVideo });
      assert.deepEqual(issues, []);
      assert.deepEqual(model.errors, []);
      assert.deepEqual(await fs.readdir(path.join(profile, 'speech-work')), []);
    } catch (error) {
      if (issues.length) console.error(issues);
      const speechStatus = await page.locator('#speech-status').textContent({ timeout: 1000 }).catch(() => '');
      if (speechStatus) console.error(speechStatus);
      throw error;
    } finally {
      await new Promise(resolve => recognizer.close(resolve));
    }
    assert.deepEqual(await Promise.all([sourceA, sourceB, subtitles].map(hash)), originalHashes);
    assert.deepEqual(errors, []);
    await fs.writeFile(path.join(profile, 'video-projects.json'), JSON.stringify({
      before, after, renderedBefore, renderedAfter, changedCue: 3, sourceFilesVerified: true,
      cancelledWhileEncoding: true, extractedFrame,
      previewSize: [960, 540], rangesVerified: true, restoredAfterReload: true,
      proxyMatchesExport: [similarity(firstPreviewPixels, masks[3]), similarity(finalPreviewPixels, revised[3])],
      agent: { runtime: task.options.runtime, cue: 3, approval: true, undo: true, staleApprovalRejected: true }, agentTranscription, agentDelivery,
      speech: { provider: 'local mock', audio: speechRequests[0], cue: { start: 32.4, end: 34.8 }, srt: spokenSRT, mp4: spokenMP4, output: recognizedExport }
    }, null, 2));
    console.log('PASS: two sources trimmed and reordered, cross-cut SRT burned in a 60-second 1080p MP4, project reopened and only cue 3 changed in proxy and export.');
    console.log('PASS: scoped Agent preview and approval updated cue 3, only clip 2 was re-encoded, and undo and stale-draft rejection passed.');
    console.log('PASS: edited timeline audio reached the loopback recognizer with the expected silence, trim and playback speed. Applied a timed cue, saved and reopened it, then exported SRT and 1080p MP4.');
    console.log('PASS: Agent recognized the timeline with individual consent, saved reviewed cues on existing and empty tracks, exported SRT and MP4, and undid both edits.');
    console.log('PASS: Agent translated cue text with original times, opened the SRT and burned MP4 from result cards, and restored the original track on undo.');
  } catch (error) {
    await page.screenshot({ path: path.join(profile, 'video-projects-failure.png') }).catch(() => {});
    const status = await page.locator('#creative-status').textContent({ timeout: 1000 }).catch(() => '');
    if (status) console.error(status);
    if (model.errors.length) console.error(model.errors);
    throw error;
  } finally {
    if (model.server.listening) await new Promise(resolve => model.server.close(resolve));
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
