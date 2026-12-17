// MusicBrainz response parsing, audio metadata validation, and filename artist/title parsing
// migrated from src/MusicLibrary.cs.

const VALID_CATEGORIES = new Set(['music', 'recording', 'podcast', 'effect', 'other']);
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export interface MusicMatchRow {
  title: string;
  artist: string;
  album: string;
  recordingId: string;
  releaseId: string;
  date: string;
  score: number;
  duration: number;
}

export function parseMusicBrainz(input: { json: string }): { matches: MusicMatchRow[] } {
  const root = JSON.parse(input.json) as Record<string, unknown>;
  const raw = Array.isArray(root.recordings) ? root.recordings : null;
  if (!raw) return { matches: [] };

  const get = (r: Record<string, unknown>, k: string) => (k in r && r[k] != null ? String(r[k]) : '');
  const result: MusicMatchRow[] = [];

  for (const item of raw.slice(0, 6)) {
    if (!isRecord(item)) continue;
    let artist = '';
    if (Array.isArray(item['artist-credit'])) {
      artist = item['artist-credit']
        .filter(isRecord)
        .map(c => get(c, 'name') + get(c, 'joinphrase'))
        .join('');
    }
    const rawReleases = Array.isArray(item.releases) ? item.releases.filter(isRecord).slice(0, 2) : [];
    const albums = rawReleases.length > 0 ? rawReleases : [{} as Record<string, unknown>];
    const score = Number.parseInt(get(item, 'score'), 10) || 0;
    const durationMs = Number.parseFloat(get(item, 'length')) || 0;
    for (const album of albums) {
      result.push({
        title: get(item, 'title'),
        artist,
        album: get(album, 'title'),
        date: get(album, 'date'),
        recordingId: get(item, 'id'),
        releaseId: get(album, 'id'),
        score,
        duration: durationMs / 1000
      });
    }
  }
  return { matches: result.slice(0, 10) };
}

export function validateAudioUpdate(input: {
  args: Record<string, unknown>;
}): {
  ok: boolean;
  error?: string;
  audio?: {
    title: string;
    albumArtist: string;
    genre: string;
    category: string;
    source: string;
    recordingId: string;
    releaseId: string;
    year: number;
    track: number;
  };
  artist?: string;
  album?: string;
} {
  const args = input.args ?? {};
  const strLim = (key: string, max: number): string => {
    const val = key in args && args[key] != null ? String(args[key]) : '';
    return val.length > max ? val.slice(0, max) : val;
  };

  const category = strLim('category', 30);
  if (!VALID_CATEGORIES.has(category)) return { ok: false, error: '请选择有效的音频类型。' };

  const title = strLim('title', 200);
  const albumArtist = strLim('albumArtist', 200);
  const genre = strLim('genre', 200);
  const rawSource = strLim('source', 30);
  const rawRec = strLim('recordingId', 36);
  const rawRel = strLim('releaseId', 36);
  const artist = strLim('artist', 200);
  const album = strLim('album', 200);

  const year = 'year' in args && args.year != null ? Number(args.year) : 0;
  const track = 'track' in args && args.track != null ? Number(args.track) : 0;
  if (!Number.isInteger(year) || !Number.isInteger(track) || year < 0 || year > 9999 || track < 0 || track > 9999) {
    return { ok: false, error: '年份或曲目编号无效。' };
  }

  const normGuid = (v: string) => (GUID_RE.test(v.trim()) ? v.trim().toLowerCase() : '');
  return {
    ok: true,
    audio: {
      title,
      albumArtist,
      genre,
      category,
      source: rawSource === 'musicbrainz' ? 'musicbrainz' : 'manual',
      recordingId: normGuid(rawRec),
      releaseId: normGuid(rawRel),
      year,
      track
    },
    artist,
    album
  };
}
