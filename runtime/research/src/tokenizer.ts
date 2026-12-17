import type { Tiktoken } from 'js-tiktoken/lite';

let localEncoding: Tiktoken | undefined;

export async function countCl100kTokens(text: string): Promise<number> {
  if (!text) return 0;
  if (!localEncoding) {
    const [{ Tiktoken }, ranks] = await Promise.all([
      import('js-tiktoken/lite'),
      import('js-tiktoken/ranks/cl100k_base')
    ]);
    localEncoding ??= new Tiktoken(ranks.default);
  }
  if (text.length <= 256) return localEncoding.encode(text, [], []).length;

  // Bound BPE work on long uninterrupted spans such as Chinese source text.
  // Chunk boundaries can slightly change the estimate. Unicode matching keeps surrogate pairs intact.
  const chunkCounts = new Map<string, number>();
  let total = 0;
  for (const [chunk] of text.matchAll(/.{1,256}/gsu)) {
    let count = chunkCounts.get(chunk);
    if (count === undefined) {
      count = localEncoding.encode(chunk, [], []).length;
      chunkCounts.set(chunk, count);
    }
    total += count;
  }
  return total;
}

function estimateScriptFallback(text: string): number {
  if (!text) return 0;
  let count = 0;
  let latin = 0;
  const flush = () => {
    if (latin > 0) {
      count += Math.ceil(latin / 3.5);
      latin = 0;
    }
  };
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 128 && ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122))) {
      latin++;
      continue;
    }
    flush();
    if (/\s/.test(text[i])) { count += 0.15; continue; }
    if ((code >= 0x3400 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff)) { count += 1.25; continue; }
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) { count += 3; i++; continue; }
    }
    count += code < 128 ? 0.6 : /[\p{L}\p{N}]/u.test(text[i]) ? 1.25 : 1;
  }
  flush();
  return Math.max(1, Math.ceil(count));
}

export async function estimateBudgetTokens(text: string): Promise<number> {
  if (!text) return 0;
  try {
    const raw = await countCl100kTokens(text);
    if (raw > 0) return Math.max(1, Math.ceil(raw * 1.4));
  } catch {
    // Fall back to script-aware density estimate if BPE encoding throws on malformed input.
  }
  return estimateScriptFallback(text);
}

export async function handleTokenEstimate(input: unknown): Promise<number | number[]> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid token estimate input');
  const record = input as { text?: unknown; texts?: unknown };
  if (Array.isArray(record.texts)) {
    const out: number[] = [];
    for (const item of record.texts) out.push(await estimateBudgetTokens(typeof item === 'string' ? item : String(item ?? '')));
    return out;
  }
  return estimateBudgetTokens(typeof record.text === 'string' ? record.text : String(record.text ?? ''));
}
