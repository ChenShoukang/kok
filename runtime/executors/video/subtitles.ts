import { SaxesParser } from 'saxes';
import type { Cue, Track } from './timeline.ts';

export function parseTime(value: string) {
  const token = value.trim().replace(',', '.');
  let seconds: number;
  const numeric = (part: string) => part.trim() ? Number(part) : NaN;
  if (token.endsWith('ms')) seconds = numeric(token.slice(0, -2)) / 1000;
  else if (token.endsWith('s')) seconds = numeric(token.slice(0, -1));
  else seconds = token.split(':').reduce((total, part) => total * 60 + numeric(part), 0);
  return seconds;
}

export function parseSubtitles(source: string, ext: string, name = '', entities: Record<string, string> = {}): Track {
  const text = source.replace(/\r\n?/g, '\n');
  const cues: Cue[] = [];
  const add = (start: number, end: number, raw: string) => {
    const value = raw.replace(/\{[^}]*\}/g, '').replace(/<[^>]*>/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ').trim();
    if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start && value && cues.length < 50000)
      cues.push({ start, end, text: value });
  };
  if (ext === '.ass' || ext === '.ssa') {
    for (const line of text.split('\n')) {
      if (!/^Dialogue:/i.test(line)) continue;
      const columns = line.slice(9).split(',');
      if (columns.length >= 10) add(parseTime(columns[1]), parseTime(columns[2]), columns.slice(9).join(','));
    }
  } else if (ext === '.lrc') {
    for (const line of text.split('\n')) for (const match of line.matchAll(/\[(\d+:\d+(?:\.\d+)?)\]/g)) {
      const start = parseTime(match[1]);
      add(start, start + 5, line.replace(/\[[^\]]*\]/g, ''));
    }
    cues.sort((a, b) => a.start - b.start);
    for (let i = 0; i < cues.length - 1; i++) cues[i].end = cues[i + 1].start;
  } else if (ext === '.sub') {
    let fps = 25;
    for (const line of text.split('\n')) {
      const match = /^\{(\d+)\}\{(\d+)\}(.*)$/.exec(line);
      if (!match) continue;
      const [, start, end, body] = match;
      if (+start <= 1 && +body >= 10 && +body <= 120) fps = +body;
      else add(+start / fps, +end / fps, body.replace(/\|/g, '\n'));
    }
  } else if (ext === '.ttml' || ext === '.dfxp') {
    const xml = new SaxesParser({xmlns: true});
    let paragraph: { start: number; end: number; text: string } | undefined;
    xml.on('opentag', node => {
      if (node.local !== 'p') return;
      const attr = (key: string) => node.attributes[key]?.value;
      const start = parseTime(attr('begin') ?? '');
      paragraph = { start, end: attr('end') == null ? start + parseTime(attr('dur') ?? '5s') : parseTime(attr('end')!), text: '' };
    });
    const append = (part: string) => { if (paragraph) paragraph.text += part; };
    xml.on('text', append);
    xml.on('cdata', append);
    xml.on('closetag', node => {
      if (node.local === 'p' && paragraph) { add(paragraph.start, paragraph.end, paragraph.text); paragraph = undefined; }
    });
    xml.write(text).close();
  } else if (ext === '.smi') {
    const sync = [...text.matchAll(/<sync\s+start\s*=\s*["']?(\d+)["']?[^>]*>([\s\S]*?)(?=<sync|$)/gi)];
    for (let i = 0; i < sync.length; i++) {
      const start = +sync[i][1] / 1000;
      add(start, i + 1 < sync.length ? +sync[i + 1][1] / 1000 : start + 5,
        sync[i][2].replace(/&(?:#x[\da-f]+|#\d+|[a-z][\da-z]*);/gi, entity => entities[entity] ?? entity));
    }
  } else {
    for (const block of text.split(/\n\s*\n/)) {
      const match = /(\d{1,3}:\d{2}(?::\d{2})?[.,]\d+)\s*(?:-->|,)\s*(\d{1,3}:\d{2}(?::\d{2})?[.,]\d+)[^\n]*\n([\s\S]*)/.exec(block);
      if (match) add(parseTime(match[1]), parseTime(match[2]), match[3]);
    }
  }
  if (!cues.length) throw Error('未找到可读的文字字幕。IDX/SUB 位图字幕或内嵌字幕请使用专业播放器。');
  return { name, generated: false, cues: cues.sort((a, b) => a.start - b.start) };
}

export function speechCues(response: string, format: string, offset: number, seconds: number): Cue[] {
  let rows: Cue[];
  if (format === 'srt') rows = parseSubtitles(response, '.srt').cues;
  else {
    try {
      const segments = JSON.parse(response).segments;
      if (!Array.isArray(segments)) throw Error();
      rows = segments.map(row => {
        if (row.start == null || row.end == null || row.text == null) throw Error();
        return { start: Number(row.start), end: Number(row.end), text: String(row.text) };
      });
    } catch { throw Error('语音服务未返回有效时间戳，请选择支持字幕时间戳的模型。'); }
  }
  if (rows.length > 50000 || rows.some(c => !Number.isFinite(c.start) || !Number.isFinite(c.end) || c.start < 0
      || c.end < c.start || c.start > seconds + 2 || c.text.length > 20000)) throw Error('语音服务返回的字幕时间戳无效。');
  return rows.filter(c => c.text.trim() && c.end > c.start && c.start < seconds)
    .map(c => ({ start: offset + c.start, end: offset + Math.min(seconds, c.end), text: c.text.trim() })).sort((a, b) => a.start - b.start);
}
