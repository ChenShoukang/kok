import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { cacheKey, hashFile, reuse, storeClip } from '../../executors/video/cache.ts';
import { inspect, editCue, segmentSubtitles, srt, translatedTrack } from '../../executors/video/timeline.ts';
import { parseSubtitles, speechCues } from '../../executors/video/subtitles.ts';
import { deliver, singleArguments } from '../../executors/video/sequence.ts';

test('cross-cut SRT keeps global cue times while each burned segment uses its own clock', () => {
  const clips = [{ source: 'a.mp4', edit: { start: 2, end: 12, rate: 2 } }, { source: 'b.mp4', edit: { end: 5 } }];
  const track = { name: 'cuts', generated: false, cues: [
    { start: 6, end: 9, text: 'last' }, { start: 3.5, end: 6, text: 'one & two <3' }
  ] };
  const timeline = inspect(clips, { resolution: '1080p', subtitles: track });
  assert.equal(timeline.duration, 10);
  assert.equal(segmentSubtitles(timeline.subtitles, 0, 5),
    '1\n00:00:03,500 --> 00:00:05,000\none &amp; two &lt;3\n\n');
  assert.equal(segmentSubtitles(timeline.subtitles, 5, 5),
    '1\n00:00:00,000 --> 00:00:01,000\none &amp; two &lt;3\n\n2\n00:00:01,000 --> 00:00:04,000\nlast\n\n');
  assert.match(srt(timeline.subtitles.cues), /00:00:03,500 --> 00:00:06,000\none & two <3/);
  assert.throws(() => inspect(clips.slice(0, 1), { resolution: '1080p', subtitles: track }), /字幕超出时间线/);
  const change = editCue(timeline.subtitles, 10, 2, 'line one\r\n\r\nline two');
  assert.equal(change.before, '#2 · 00:00:06,000 – 00:00:09,000\nlast');
  assert.equal(change.after, '#2 · 00:00:06,000 – 00:00:09,000\nline one\nline two');
  assert.throws(() => editCue(timeline.subtitles, 10, 2, '\0'), /字幕文字或时间无效/);
  assert.equal(timeline.subtitles.cues[1].text, 'last');
});

test('translation replaces cue text only and rejects incomplete or invalid output', () => {
  const track = { name: 'original', generated: true, layout: 'center', cues: [
    { start: 6, end: 9.25, text: '甲', speaker: 'A' }, { start: 1.375, end: 3, text: '乙' }
  ] };
  const result = translatedTrack(track, 10, ['A\r\nline', 'B']);
  assert.deepEqual(result, { ...track, cues: [{ ...track.cues[0], text: 'A\nline' }, { ...track.cues[1], text: 'B' }] });
  assert.equal(track.cues[0].text, '甲');
  for (const invalid of [['A'], [' ', 'B'], ['A', null], ['A', 'x'.repeat(2001)]])
    assert.throws(() => translatedTrack(track, 10, invalid));
});

test('direct SRT delivery rereads the exported bytes and preserves the project cue numbering', async t => {
  const work = await mkdtemp(path.join(tmpdir(), 'kok-video-srt-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const track = { name: 'captions', generated: false, cues: [
    { start: 5, end: 6, text: 'later' }, { start: 2, end: 3, text: 'earlier' }
  ] };
  const input = { work, extension: '.srt', clips: [{ edit: { end: 8 } }], timeline: { resolution: 'source', subtitles: track } };
  await deliver(input, () => {});
  assert.equal(await readFile(path.join(work, 'output.srt'), 'utf8'), srt(track.cues));
  await assert.rejects(deliver(input, () => {}), /EEXIST/);
  await assert.rejects(deliver({ ...input, extension: '.txt' }, () => {}), /SRT 或 MP4/);
});

test('legacy subtitle imports and ASR segment offsets use the same cue representation', () => {
  const xml = '<tt:tt xmlns:tt="http://www.w3.org/ns/ttml"><tt:body><tt:p begin="2500ms" dur="2s">听<tt:span>清</tt:span> &amp; see</tt:p></tt:body></tt:tt>';
  assert.deepEqual(parseSubtitles(xml, '.ttml').cues, [{ start: 2.5, end: 4.5, text: '听清 & see' }]);
  assert.deepEqual(parseSubtitles('<SYNC Start=100><P>&copy; A<SYNC start=1600><P>B', '.smi', 'legacy', { '&copy;': '©' }).cues,
    [{ start: .1, end: 1.6, text: '© A' }, { start: 1.6, end: 6.6, text: 'B' }]);
  const cues = [{ start: 1, end: 3.5, text: 'hello' }];
  const expected = [{ start: 481, end: 483, text: 'hello' }];
  assert.deepEqual(speechCues(srt(cues), 'srt', 480, 3), expected);
  assert.deepEqual(speechCues(JSON.stringify({ segments: cues }), 'verbose_json', 480, 3), expected);
  assert.throws(() => speechCues('{"text":"no timestamps"}', 'verbose_json', 0, 3), /有效时间戳/);
});

test('single-file editing preserves optional audio, rotation, and the legacy audio codecs', () => {
  const clip = { source: 'clip.mp4', edit: { start: 2, end: 6, rate: 2, rotation: 180, fadeOut: 5 } };
  const args = singleArguments(clip, 'out.mp4', true);
  assert(args.includes('0:a:0?'));
  assert.match(args[args.indexOf('-vf') + 1], /hflip,vflip/);
  assert.match(args[args.indexOf('-af') + 1], /afade=t=out:st=1:d=1/);
  assert(singleArguments({ ...clip, edit: { ...clip.edit, mute: true } }, 'out.mp4', true).includes('-an'));
  for (const [extension, codec] of [['wav', 'pcm_s16le'], ['mp3', 'libmp3lame'], ['m4a', 'aac']]) {
    assert(singleArguments(clip, 'audio.' + extension, false).includes(codec));
  }
  assert.throws(() => singleArguments(clip, 'audio.xyz', false), /导出格式/);
});

test('concurrent cache writers publish only verified segments and corrupt entries can be regenerated', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kok-video-cache-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const folder = path.join(directory, 'cache'), segment = path.join(directory, 'clip.mp4');
  const key = cacheKey({ source: 'example', edit: { start: 2, end: 6 } });
  assert.equal(key, cacheKey({ edit: { end: 6, start: 2 }, source: 'example' }));
  const bytes = Buffer.alloc(256, 0x61);
  await writeFile(segment, bytes);
  await Promise.all([storeClip(folder, key, segment), storeClip(folder, key, segment)]);
  const cacheFile = key + '-' + await hashFile(segment) + '.mp4';
  assert.deepEqual(await readdir(folder), [cacheFile]);
  const first = path.join(directory, 'first.mp4'), second = path.join(directory, 'second.mp4');
  assert.deepEqual(await Promise.all([reuse(folder, key, first), reuse(folder, key, second)]), [true, true]);
  assert.deepEqual(await readFile(first), bytes);
  assert.deepEqual(await readFile(second), bytes);
  await writeFile(first, 'previous export');
  assert.equal(await reuse(folder, key, first), false);
  assert.equal(await readFile(first, 'utf8'), 'previous export');
  const target = path.join(directory, 'retry.mp4');
  for (const corrupt of [Buffer.alloc(256, 0x62), Buffer.alloc(12)]) {
    await writeFile(path.join(folder, cacheFile), corrupt);
    assert.equal(await reuse(folder, key, target), false);
    assert.deepEqual(await readdir(folder), []);
    await assert.rejects(readFile(target), { code: 'ENOENT' });
    await storeClip(folder, key, segment);
  }
  assert.equal(await reuse(folder, key, target), true);
  assert.deepEqual(await readFile(target), bytes);
});
