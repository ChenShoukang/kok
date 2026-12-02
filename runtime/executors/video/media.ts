import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { duration, validateClips, type Clip } from './timeline.ts';

export const formats = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,flac,ogg,aac,asf,avi,mpegts,mpeg,mpegvideo,flv,aiff,ape,wv';
export const localInput = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', formats];
export const quiet = ['-hide_banner', '-nostdin', '-v', 'error'];
export const decimal = (value: number) => String(Number(value.toFixed(6)));
export type StreamProbe = { format: { duration: string }; streams: { codec_type: string; width: number; height: number }[] };
export type Progress = (stage: string, percent: number, completed?: number, total?: number) => void;

export async function run(executable: string, args: string[], message: string, options: {
  cwd?: string; limit?: number; timeout?: number; onLog?: (line: string) => void; onOutput?: (line: string) => void
} = {}) {
  if (!executable || !path.isAbsolute(executable)) throw Error('请先配置本地媒体组件。');
  const child = spawn(executable, args, { cwd: options.cwd, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
  let size = 0, tooLarge = false;
  const chunks: Buffer[] = [];
  if (options.onOutput) createInterface({ input: child.stdout }).on('line', options.onOutput);
  else child.stdout.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size <= (options.limit ?? 1024 * 1024)) chunks.push(chunk);
    else if (!tooLarge) { tooLarge = true; child.kill(); }
  });
  if (options.onLog) createInterface({ input: child.stderr }).on('line', options.onLog);
  else child.stderr.resume();
  const timer = options.timeout && setTimeout(() => child.kill(), options.timeout);
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('error', () => reject(Error(message)));
      child.once('close', code => code === 0 && !tooLarge ? resolve() : reject(Error(message)));
    });
    return Buffer.concat(chunks, size);
  } finally { if (timer) clearTimeout(timer); }
}
export async function probe(executable: string, source: string): Promise<StreamProbe> {
  const json = await run(executable, ['-v', 'error', ...localInput, '-i', source, '-show_entries',
    'format=duration:stream=codec_type,width,height', '-of', 'json'], '无法读取媒体信息。', { timeout: 20000 });
  return JSON.parse(json.toString('utf8'));
}
export async function probeClips(executable: string, clips: Clip[], video: boolean) {
  validateClips(clips);
  const rows = new Map<string, StreamProbe>();
  for (const clip of clips) {
    const media = rows.get(clip.source) ?? await probe(executable, clip.source);
    if (video && !media.streams.some(s => s.codec_type === 'video')) throw Error('素材没有视频轨道。');
    const length = Number(media.format.duration);
    if (length > 0 && (Number(clip.edit.start ?? 0) >= length || Number(clip.edit.end) > length + .25)) throw Error('片段范围超过原素材时长。');
    rows.set(clip.source, media);
  }
  return rows;
}
export function audioFilter(clip: Clip, sourceAudio: boolean, sampleRate: number, layout: string, pad: boolean) {
  const edit = clip.edit, length = duration(edit);
  const filters = ['atempo=' + decimal(sourceAudio ? Number(edit.rate ?? 1) : 1),
    'volume=' + decimal(edit.mute ? 0 : Number(edit.volume ?? 1)), 'aresample=' + sampleRate, 'aformat=channel_layouts=' + layout, 'asetpts=PTS-STARTPTS'];
  const fadeIn = Math.min(Number(edit.fadeIn ?? 0), length / 2), fadeOut = Math.min(Number(edit.fadeOut ?? 0), length / 2);
  if (fadeIn > 0) filters.push('afade=t=in:st=0:d=' + decimal(fadeIn));
  if (fadeOut > 0) filters.push('afade=t=out:st=' + decimal(length - fadeOut) + ':d=' + decimal(fadeOut));
  if (pad) filters.push('apad');
  return filters.join(',');
}
export function concatList(files: string[], clips?: Clip[]) {
  return files.map((file, i) => "file '" + path.basename(file) + "'" + (clips ? '\nduration ' + decimal(duration(clips[i].edit)) : '') + '\n').join('');
}
export async function verifyFile(file: string, minimum: number, message: string) {
  const info = await stat(file).catch(() => null);
  if (!info?.isFile() || info.size < minimum) throw Error(message);
}
