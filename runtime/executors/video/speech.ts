import path from 'node:path';
import { availableParallelism } from 'node:os';
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { audioFilter, concatList, decimal, localInput, probe, probeClips, quiet, run, verifyFile, type Progress } from './media.ts';
import { speechCues } from './subtitles.ts';
import { duration, validateClips, validateTrack, type Clip, type Track } from './timeline.ts';

export type SpeechInput = { source?: string; clips?: Clip[]; work: string; encoder: string; probe: string;
  mode: 'local' | 'api'; language: string; modelFile: string; executable: string; responseFormat: string };
const audioError = '无法提取音轨，请检查本地媒体组件和文件格式。';
const sizeError = '语音服务返回的字幕过大。';
async function timelineAudio(input: SpeechInput, clips: Clip[], progress: Progress) {
  const media = await probeClips(input.probe, clips, true);
  const audible = clips.map(c => !c.edit.mute && Number(c.edit.volume ?? 1) > 0 && media.get(c.source)!.streams.some(s => s.codec_type === 'audio'));
  if (!audible.some(Boolean)) throw Error('时间线没有可识别的音轨。');
  const segments = [];
  for (const [i, clip] of clips.entries()) {
    const seconds = duration(clip.edit);
    const args = [...quiet];
    if (audible[i]) args.push(...localInput, '-ss', decimal(Number(clip.edit.start ?? 0)), '-t', decimal(Number(clip.edit.end) - Number(clip.edit.start ?? 0)),
      '-i', clip.source, '-af', audioFilter(clip, true, 16000, 'mono', true));
    else args.push('-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono');
    const file = path.join(input.work, 'segment-' + i + '.wav');
    await run(input.encoder, [...args, '-map', '0:a:0', '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', '-t', decimal(seconds), '-n', file], audioError);
    await verifyFile(file, 45, audioError);
    segments.push(file);
    progress('timeline', 15 * (i + 1) / clips.length, i + 1, clips.length);
  }
  const list = path.join(input.work, 'audio-segments.txt'), audio = path.join(input.work, 'timeline.wav');
  await writeFile(list, concatList(segments, clips));
  await run(input.encoder, [...quiet, '-protocol_whitelist', 'file,pipe', '-f','concat','-safe','1','-i',list,'-c:a','copy','-n',audio], audioError);
  await verifyFile(audio, 45, audioError);
  for (const file of segments) await rm(file);
  return audio;
}

export async function transcribe(input: SpeechInput, progress: Progress, upload: () => Promise<string>): Promise<Track> {
  const timelineDuration = input.clips ? validateClips(input.clips) : 0;
  const limitError = '未找到可识别的音轨，或媒体超过 12 小时。';
  if (timelineDuration > 12 * 3600) throw Error(limitError);
  const source = input.clips ? await timelineAudio(input, input.clips, progress) : input.source!;
  const media = await probe(input.probe, source), seconds = Number(media.format.duration);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 12 * 3600 || !media.streams.some(s => s.codec_type === 'audio')) throw Error(limitError);
  const count = Math.ceil(seconds / 480), base = input.clips ? 15 : 0;
  const track: Track = { name: input.mode === 'local' ? 'Whisper · AI' : 'ASR · AI', generated: true, cues: [] };
  let characters = 0;
  const audio = path.join(input.work, 'audio.wav'), prefix = path.join(input.work, 'captions');
  const report = (stage: string, completed: number, fraction = 0) => progress(stage, base + (100 - base) * (completed + fraction) / count, completed, count);
  for (let index = 0; index < count; index++) {
    const offset = index * 480, length = Math.min(480, seconds - offset);
    report('extract', index);
    await run(input.encoder, [...quiet, ...localInput, '-ss', decimal(offset), '-t', decimal(length), '-i', source,
      '-map','0:a:0','-vn','-ar','16000','-ac','1','-c:a','pcm_s16le','-y',audio], audioError);
    const bytes = (await stat(audio)).size;
    if (bytes < 44 || bytes > 20 * 1024 * 1024) throw Error(audioError);
    report('recognize', index);
    let response: string, format: string;
    if (input.mode === 'local') {
      const srt = prefix + '.srt';
      await run(input.executable, ['-m', input.modelFile, '-f', audio, '-l', input.language, '-osrt', '-of', prefix,
        '-pp', '-ng', '-t', String(Math.max(1, Math.min(8, availableParallelism() - 1)))], '本地识别失败，请检查 Whisper 组件、模型和电脑兼容性。', {
        cwd: input.work, onLog: line => { const p = /progress\s*=\s*(\d+)%/.exec(line); if (p) report('recognize', index, Math.min(100, +p[1]) / 100); }
      });
      if ((await stat(srt)).size > 8 * 1024 * 1024) throw Error(sizeError);
      response = (await readFile(srt, 'utf8')).replace(/^\uFEFF/, '');
      await rm(srt);
      format = 'srt';
    } else { response = await upload(); format = input.responseFormat; }
    const rows = speechCues(response, format, offset, length);
    characters += rows.reduce((n, cue) => n + cue.text.length, 0);
    if (characters > 2000000 || track.cues.length + rows.length > 50000) throw Error(sizeError);
    track.cues.push(...rows);
    await rm(audio);
    report('recognize', index + 1);
  }
  if (!track.cues.length) throw Error('未识别到可用语音，请检查音轨或更换模型。');
  return input.clips ? validateTrack(track, timelineDuration) : track;
}
