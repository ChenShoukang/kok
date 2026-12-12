import path from 'node:path';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { cacheKey, hashFile, reuse, storeClip } from './cache.ts';
import { audioFilter, concatList, decimal, localInput, probe, probeClips, quiet, run, verifyFile, type Progress } from './media.ts';
import { duration, inspect, normalizeText, segmentSubtitles, srt, validateClips, type Clip, type Timeline } from './timeline.ts';

const exportError = '导出失败，请检查媒体格式或调整参数。';
const rotations: Record<number, string[]> = { 0: [], 90: ['transpose=1'], 180: ['hflip','vflip'], 270: ['transpose=2'] };
function audioCodec(extension: string) {
  if (extension === '.wav') return ['-c:a', 'pcm_s16le'];
  if (extension === '.mp3') return ['-c:a', 'libmp3lame', '-b:a', '192k'];
  if (extension === '.m4a') return ['-c:a', 'aac', '-b:a', '192k'];
  throw Error('请选择支持的导出格式。');
}
async function captionFilter(caption: string | undefined, work: string, i: number) {
  if (!caption?.trim()) return [];
  const file = 'caption-' + i + '.txt';
  await writeFile(path.join(work, file), caption, 'utf8');
  const font = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts', 'msyh.ttc');
  const face = (await stat(font).catch(() => null))?.isFile() ? "fontfile='" + font.replace(/\\/g, '/').replace(':', '\\:') + "'" : "font='sans-serif'";
  return ['drawtext=' + face + ':textfile=' + file + ':expansion=none:fontsize=h*0.045:fontcolor=white:borderw=2:bordercolor=black@0.7:x=(w-text_w)/2:y=h-text_h-h*0.06'];
}
export function singleArguments(clip: Clip, output: string, video: boolean, caption: string[] = []) {
  validateClips([clip]);
  const e = clip.edit, length = duration(e), rate = Number(e.rate ?? 1);
  const args = [...quiet, '-nostats', '-progress', 'pipe:1', '-protocol_whitelist', 'file,pipe', '-ss', decimal(Number(e.start ?? 0)), '-t', decimal(Number(e.end) - Number(e.start ?? 0)), '-i', clip.source];
  const af = ['atempo=' + decimal(rate), 'volume=' + decimal(Number(e.volume ?? 1))];
  const fadeIn = Math.min(Number(e.fadeIn ?? 0), length / 2), fadeOut = Math.min(Number(e.fadeOut ?? 0), length / 2);
  if (fadeIn) af.push('afade=t=in:st=0:d=' + decimal(fadeIn));
  if (fadeOut) af.push('afade=t=out:st=' + decimal(length - fadeOut) + ':d=' + decimal(fadeOut));
  if (video) {
    const vf = ['setpts=(PTS-STARTPTS)/' + decimal(rate), ...rotations[Number(e.rotation ?? 0)], 'pad=ceil(iw/2)*2:ceil(ih/2)*2', ...caption];
    args.push('-map', '0:v:0', '-map', '0:a:0?', '-vf', vf.join(','), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p');
    if (e.mute) args.push('-an');
    else args.push('-af', af.join(','), '-c:a', 'aac', '-b:a', '192k');
    args.push('-movflags', '+faststart');
  } else args.push('-map', '0:a:0', '-vn', '-af', af.join(','), ...audioCodec(path.extname(output).toLowerCase()));
  return [...args, '-map_metadata', '0', '-n', output];
}
async function stamp(file: string) {
  const info = await stat(file, { bigint: true });
  return String(info.size) + '|' + String(info.mtimeNs);
}
export type ExportInput = { encoder: string; probe: string; clips: Clip[]; work: string; extension: string;
  kind: 'video' | 'music'; timeline?: Timeline | null; cache?: string | null };

export async function deliver(input: Omit<ExportInput, 'kind'>, progress: Progress) {
  if (!input.timeline || input.timeline.proxy) throw Error('请选择已保存的视频工程。');
  const { duration: expected } = inspect(input.clips, input.timeline);
  const subtitles = input.timeline.subtitles;
  if (!subtitles) throw Error('请先添加时间线字幕。');
  const output = path.join(input.work, 'output' + input.extension);
  if (input.extension === '.srt') {
    const text = srt(subtitles.cues.map(cue => ({ ...cue, text: normalizeText(cue.text) })));
    await writeFile(output, text, { encoding: 'utf8', flag: 'wx' });
    if (await readFile(output, 'utf8') !== text) throw Error('导出的 SRT 回读失败。');
  } else if (input.extension === '.mp4') {
    await render({ ...input, kind: 'video' }, progress);
    const media = await probe(input.probe, output);
    const seconds = Number(media.format.duration);
    if (!Number.isFinite(seconds) || Math.abs(seconds - expected) > .25 ||
        !media.streams.some(s => s.codec_type === 'video' && s.width > 0 && s.height > 0))
      throw Error('导出的 MP4 无法核对画面或时长。');
  } else throw Error('请选择 SRT 或 MP4。');
  return { cueCount: subtitles.cues.length };
}

export async function render(input: ExportInput, progress: Progress) {
  const { encoder, clips, work, timeline, cache, extension } = input, video = input.kind === 'video';
  if (!['video','music'].includes(input.kind) || !(video ? ['.mp4'] : ['.wav','.mp3','.m4a']).includes(extension)) throw Error('请选择支持的导出格式。');
  const seconds = validateClips(clips);
  const output = path.join(work, 'output' + extension);
  if (!timeline && clips.length === 1) {
    const filters = video ? await captionFilter(clips[0].edit.caption, work, 0) : [];
    await run(encoder, singleArguments(clips[0], output, video, filters), exportError, { cwd: work, onOutput: line => {
      if (line.startsWith('out_time_ms=')) {
        const micros = Number(line.slice('out_time_ms='.length));
        if (Number.isFinite(micros)) progress('render', Math.min(99, Math.max(0, micros / 10000 / seconds)));
      }
    }});
    await verifyFile(output, 44, exportError);
    progress('render', 100);
    return null;
  }
  const track = timeline ? inspect(clips, timeline).subtitles : null;
  const versions = new Map<string, string>(), hashes = new Map<string, string>();
  if (timeline) for (const file of new Set(clips.map(clip => clip.source))) {
    versions.set(file, await stamp(file));
    if (cache) hashes.set(file, await hashFile(file));
  }
  const encoderVersion = cache ? await stamp(encoder) : '';
  const streams = await probeClips(input.probe, clips, video);
  const first = streams.get(clips[0].source)!.streams.find(s => s.codec_type === 'video');
  let width = first?.width ?? 1280, height = first?.height ?? 720;
  if (Number(clips[0].edit.rotation ?? 0) % 180) [width, height] = [height, width];
  const scale = Math.min(1, (width >= height ? 1920 : 1080) / Math.max(1, width), (width >= height ? 1080 : 1920) / Math.max(1, height));
  width = Math.max(16, Math.floor(width * scale / 2) * 2);
  height = Math.max(16, Math.floor(height * scale / 2) * 2);
  if (timeline?.resolution === '1080p') { width = 1920; height = 1080; }
  if (timeline?.proxy) { width = Math.max(16, Math.floor(width / 4) * 2); height = Math.max(16, Math.floor(height / 4) * 2); }
  const preset = timeline?.proxy ? 'ultrafast' : 'veryfast', quality = timeline?.proxy ? '28' : '20';
  const result = { encodedClips: [] as number[], reusedClips: [] as number[] };
  let offset = 0;
  const segments: string[] = [];
  for (const [i, clip] of clips.entries()) {
    const length = duration(clip.edit), hasAudio = streams.get(clip.source)!.streams.some(s => s.codec_type === 'audio');
    const segment = path.join(work, 'clip-' + i + (video ? '.mp4' : '.wav'));
    const subtitles = segmentSubtitles(track, offset, length);
    offset += length;
    segments.push(segment);
    const key = cache ? cacheKey({ version: 2, source: clip.source, sourceVersion: hashes.get(clip.source), edit: clip.edit, width, height, preset, quality, subtitles, encoder, encoderVersion, hasAudio }) : '';
    if (cache && await reuse(cache, key, segment)) result.reusedClips.push(i + 1);
    else {
      const start = Number(clip.edit.start ?? 0);
      const args = [...quiet, ...localInput, '-ss', decimal(start), '-t', decimal(Number(clip.edit.end) - start), '-i', clip.source];
      if (video && !hasAudio) args.push('-f', 'lavfi', '-t', decimal(length), '-i', 'anullsrc=r=48000:cl=stereo');
      const af = audioFilter(clip, hasAudio, 48000, 'stereo', Boolean(timeline));
      if (video) {
        const vf = ['setpts=(PTS-STARTPTS)/' + decimal(Number(clip.edit.rate ?? 1)), ...rotations[Number(clip.edit.rotation ?? 0)],
          'scale=' + width + ':' + height + ':force_original_aspect_ratio=decrease', 'pad=' + width + ':' + height + ':(ow-iw)/2:(oh-ih)/2', 'setsar=1', 'fps=30',
          ...await captionFilter(clip.edit.caption, work, i)];
        if (subtitles) {
          const name = 'subtitles-' + i + '.srt';
          await writeFile(path.join(work, name), subtitles, 'utf8');
          vf.push("subtitles=filename=" + name + ":force_style='FontName=Microsoft YaHei,FontSize=19,Outline=1.25,MarginV=26'");
        }
        args.push('-map', '0:v:0', '-map', hasAudio ? '0:a:0' : '1:a:0', '-vf', vf.join(','), '-af', af,
          '-c:v', 'libx264', '-preset', preset, '-crf', quality, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k', '-t', decimal(length));
      } else {
        if (!hasAudio) throw Error('素材没有音轨。');
        args.push('-map', '0:a:0', '-vn', '-af', af, '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2');
      }
      await run(encoder, [...args, '-n', segment], exportError, { cwd: work });
      await verifyFile(segment, 44, exportError);
      result.encodedClips.push(i + 1);
      if (cache && versions.get(clip.source) === await stamp(clip.source)) await storeClip(cache, key, segment);
    }
    progress('render', (i + 1) * 85 / clips.length);
  }
  const list = path.join(work, 'sequence.txt');
  await writeFile(list, concatList(segments, timeline ? clips : undefined));
  const args = [...quiet, '-protocol_whitelist', 'file,pipe', '-f', 'concat', '-safe', '1', '-i', list];
  if (video) { args.push('-c', 'copy'); if (timeline) args.push('-t', decimal(seconds)); args.push('-movflags', '+faststart'); }
  else args.push(...audioCodec(extension));
  await run(encoder, [...args, '-n', output], exportError, { cwd: work });
  await verifyFile(output, 44, exportError);
  for (const [source, original] of versions) if (await stamp(source) !== original) throw Error('文件已变化，请重新分析后应用。');
  progress('render', 100);
  return timeline ? result : null;
}
