import { createInterface } from 'node:readline';
import { parseSubtitles, parseTime, speechCues } from './subtitles.ts';
import { editCue, inspect, srt, timestamp, translatedTrack, validateClips, validateTrack, type Clip, type Cue, type Timeline, type Track } from './timeline.ts';
import { probe, type Progress } from './media.ts';
import { deliver, render, singleArguments, type ExportInput } from './sequence.ts';
import { transcribe, type SpeechInput } from './speech.ts';
import { frame } from './frame.ts';

type Request =
  | { operation: 'inspect'; input: { clips: Clip[]; timeline: Timeline } }
  | { operation: 'validateClips'; input: { clips: Clip[] } }
  | { operation: 'validateTrack'; input: { track: Track; seconds?: number } }
  | { operation: 'srt'; input: { cues: Cue[] } }
  | { operation: 'timestamp'; input: { seconds: number } }
  | { operation: 'parseTime'; input: { text: string } }
  | { operation: 'parseSubtitles'; input: { text: string; ext: string; name: string; entities?: Record<string,string> } }
  | { operation: 'translatedTrack'; input: { track: Track; seconds: number; parts: string[] } }
  | { operation: 'deliver'; input: Omit<ExportInput, 'kind'> }
  | { operation: 'editCue'; input: { track: Track; seconds: number; index: number; text: string } }
  | { operation: 'speechCues'; input: { text: string; format: string; offset: number; seconds: number } }
  | { operation: 'singleArguments'; input: { clip: Clip; output: string; video: boolean } }
  | { operation: 'probe'; input: { executable: string; source: string } }
  | { operation: 'frame'; input: { source: string; seconds: number; encoder: string } }
  | { operation: 'render'; input: ExportInput }
  | { operation: 'transcribe'; input: SpeechInput };

async function execute(request: Request, progress: Progress, upload: () => Promise<string>) {
  const { operation, input } = request;
  switch (operation) {
    case 'inspect': return inspect(input.clips, input.timeline);
    case 'validateClips': return validateClips(input.clips);
    case 'validateTrack': return validateTrack(input.track, input.seconds);
    case 'srt': return srt(input.cues);
    case 'timestamp': return timestamp(input.seconds);
    case 'parseTime': { const time = parseTime(input.text); if (!Number.isFinite(time)) throw Error('字幕文字或时间无效。'); return time; }
    case 'parseSubtitles': return parseSubtitles(input.text, input.ext, input.name, input.entities);
    case 'translatedTrack': return translatedTrack(input.track, input.seconds, input.parts);
    case 'deliver': return deliver(input, progress);
    case 'editCue': return editCue(input.track, input.seconds, input.index, input.text);
    case 'speechCues': return speechCues(input.text, input.format, input.offset, input.seconds);
    case 'singleArguments': return singleArguments(input.clip, input.output, input.video);
    case 'probe': return probe(input.executable, input.source);
    case 'frame': return frame(input.source, input.seconds, input.encoder);
    case 'render': return render(input, progress);
    case 'transcribe': return transcribe(input, progress, upload);
    default: throw Error('未知视频操作。');
  }
}
async function main() {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const input = lines[Symbol.asyncIterator]();
  const send = (message: object) => process.stdout.write(JSON.stringify(message) + '\n');
  try {
    const first = await input.next();
    if (first.done) throw Error('视频执行器缺少请求。');
    const result = await execute(JSON.parse(first.value.replace(/^\uFEFF/, '')),
      (stage, percent, completed = 0, total = 0) => { send({ type: 'progress', data: { stage, percent, completed, total } }); },
      async () => {
        send({ type: 'upload' });
        const response = await input.next();
        if (response.done) throw Error('语音识别已取消。');
        const { text } = JSON.parse(response.value);
        if (typeof text !== 'string') throw Error('语音服务未返回有效时间戳，请选择支持字幕时间戳的模型。');
        return text;
      });
    send({ type: 'result', value: result });
  } catch (error) {
    send({ type: 'error', error: error instanceof Error ? error.message : '视频执行失败。' });
  } finally {
    lines.close();
    process.stdin.unref?.();
  }
}
void main();
