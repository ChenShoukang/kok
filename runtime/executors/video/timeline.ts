export type Cue = { start: number; end: number; text: string };
export type Track = { name: string; generated: boolean; cues: Cue[] };
export type Edit = { start?: number; end?: number; rate?: number; volume?: number; mute?: boolean;
  fadeIn?: number; fadeOut?: number; rotation?: number; caption?: string };
export type Clip = { source: string; edit: Edit };
export type Timeline = { resolution: 'source' | '1080p'; subtitles?: Track | null; proxy?: boolean };

function bounded(value: number, min: number, max: number) {
  if (!Number.isFinite(value) || value < min || value > max) throw Error('编辑参数超出有效范围。');
  return value;
}
export function duration(edit: Edit) {
  const start = bounded(Number(edit.start ?? 0), 0, 86400), end = bounded(Number(edit.end ?? 0), 0, 86400);
  if (end - start < .05) throw Error('结束时间必须晚于开始时间。');
  return (end - start) / bounded(Number(edit.rate ?? 1), .5, 2);
}
export function validateClips(clips: Clip[]) {
  if (!Array.isArray(clips) || !clips.length || clips.length > 50) throw Error('每个项目支持 1 至 50 个片段。');
  let seconds = 0;
  for (const {edit} of clips) {
    seconds += duration(edit);
    bounded(Number(edit.volume ?? 1), 0, 2);
    bounded(Number(edit.fadeIn ?? 0), 0, 5);
    bounded(Number(edit.fadeOut ?? 0), 0, 5);
    if (![0, 90, 180, 270].includes(Number(edit.rotation ?? 0))) throw Error('旋转角度无效。');
    if ((edit.caption ?? '').length > 2000) throw Error('字幕文字过长。');
  }
  return seconds;
}
export const normalizeText = (value: string) => value.replace(/\r\n?/g, '\n').split('\n').filter(line => line.trim()).join('\n');
export function validateTrack(track: Track, seconds?: number | null): Track {
  if (!track || !Array.isArray(track.cues) || !track.cues.length || track.cues.length > 2000 || (track.name ?? '').length > 260)
    throw Error('每个视频工程支持 1 至 2,000 条 SRT 字幕。');
  let characters = 0;
  const cues = track.cues.map(cue => {
    if (!cue || typeof cue.text !== 'string' || !cue.text.trim() || cue.text.length > 2000 || cue.text.includes('\0')
        || !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < 0 || cue.end > 3600000 || cue.end - cue.start < .001)
      throw Error('字幕文字或时间无效，每条字幕最多 2,000 字。');
    if (seconds != null && cue.end > seconds + .001) throw Error('字幕超出时间线，请调整片段时长或更换 SRT 文件。');
    characters += cue.text.length;
    return { start: cue.start, end: cue.end, text: normalizeText(cue.text) };
  }).sort((a, b) => a.start - b.start);
  if (characters > 300000) throw Error('工程字幕超过 30 万字。');
  return { name: track.name ?? '', generated: Boolean(track.generated), cues };
}
export function inspect(clips: Clip[], timeline: Timeline) {
  const seconds = validateClips(clips);
  if (!['1080p', 'source'].includes(timeline?.resolution)) throw Error('视频导出分辨率无效。');
  return { duration: seconds, subtitles: timeline.subtitles == null ? null : validateTrack(timeline.subtitles, seconds) };
}
export function timestamp(seconds: number) {
  const ms = Math.round(seconds * 1000);
  const pad = (value: number, width = 2) => String(Math.floor(value)).padStart(width, '0');
  return pad(ms / 3600000) + ':' + pad(ms / 60000 % 60) + ':' + pad(ms / 1000 % 60) + ',' + pad(ms % 1000, 3);
}
export function srt(cues: Cue[], escapeMarkup = false) {
  return cues.map((cue, index) => [index + 1, timestamp(cue.start) + ' --> ' + timestamp(cue.end),
    escapeMarkup ? cue.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : cue.text, '', ''].join('\n')).join('');
}
export function segmentSubtitles(track: Track | null | undefined, offset: number, seconds: number) {
  if (!track) return '';
  return srt(track.cues.filter(cue => cue.start < offset + seconds && cue.end > offset)
    .map(cue => ({ start: Math.max(0, cue.start - offset), end: Math.min(seconds, cue.end - offset), text: cue.text }))
    .filter(cue => timestamp(cue.start) !== timestamp(cue.end)), true);
}
export function editCue(track: Track | null, seconds: number, index: number, replacement: string) {
  const cue = track?.cues[index - 1];
  if (!track || !cue) throw Error('请选择有效的字幕条目。');
  const text = normalizeText(replacement);
  if (text === cue.text) throw Error('字幕文字没有变化。');
  const range = '#' + index + ' · ' + timestamp(cue.start) + ' – ' + timestamp(cue.end) + '\n';
  const before = range + cue.text;
  validateTrack({ ...track, cues: track.cues.map((row, i) => i === index - 1 ? { ...row, text } : row) }, seconds);
  return { text, before, after: range + text };
}

export function translatedTrack(track: Track, seconds: number, parts: string[]): Track {
  validateTrack(track, seconds);
  if (!Array.isArray(parts) || parts.length !== track.cues.length)
    throw Error('译文条数与工程字幕不一致。');
  const cues = track.cues.map((cue, index) => {
    const text = parts[index];
    if (typeof text !== 'string' || text.length > 2000) throw Error('每条译文最多 2,000 字。');
    return { ...cue, text: normalizeText(text) };
  });
  const candidate = { ...track, cues };
  validateTrack(candidate, seconds);
  return candidate;
}
