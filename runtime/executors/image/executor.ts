import { createHash } from 'node:crypto';
import { open, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parentPort } from 'node:worker_threads';
import { createInterface } from 'node:readline';
import sharp from 'sharp';
import { imageFormats, normalizeRecipe, range, record, sourceLimit, type ImageRecipe, type ImageOutput } from './recipe.ts';
import { prepareVisionFrame } from './vision.ts';

const maxInputBytes = 32 * 1024 * 1024;
const inputOptions = { limitInputPixels: 24_000_000, failOn: 'error' } as const;
const itemId = /^[a-f0-9]{32}$/;
const signaturePattern = /^sha256:[a-f0-9]{64}$/;

type Source = { id: string; file: string; name: string; signature?: string };
type Frame = { data: Buffer; info: { width: number; height: number; channels: number } };

function sources(value: unknown): Source[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > sourceLimit) throw new Error('请选择 1 至 12 张图片。');
  const result = value.map(entry => {
    const row = record(entry);
    if (typeof row.id !== 'string' || !itemId.test(row.id) || typeof row.file !== 'string' || !path.isAbsolute(row.file)
        || typeof row.name !== 'string' || row.signature != null && (typeof row.signature !== 'string' || !signaturePattern.test(row.signature))) {
      throw new Error('图片来源无效。');
    }
    return { id: row.id, file: row.file, name: row.name, signature: row.signature as string | undefined };
  });
  if (new Set(result.map(row => row.id)).size !== result.length) throw new Error('请选择不同的图片。');
  return result;
}

async function load(source: Source) {
  const file = await open(source.file, 'r');
  let bytes: Buffer;
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size < 1 || info.size > maxInputBytes) throw new Error('单张源图须在 32 MiB 以内。');
    bytes = await file.readFile();
    if (bytes.length !== info.size) throw new Error('图片在读取时发生变化，请重试。');
  } finally {
    await file.close();
  }
  const signature = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  if (source.signature && source.signature !== signature) throw new Error('来源图片已更改：' + source.name);
  const info = await sharp(bytes, inputOptions).metadata();
  if (!imageFormats.some(format => format === info.format) || (info.pages ?? 1) !== 1 || !info.width || !info.height
      || info.width * info.height > inputOptions.limitInputPixels) {
    throw new Error('请选择不超过 2400 万像素的静态 JPEG、PNG 或 WebP 图片。');
  }
  return { bytes, signature };
}

async function transform(source: Source, recipe: ImageRecipe) {
  const { bytes } = await load(source);
  const oriented = await sharp(bytes, inputOptions).autoOrient().rotate(recipe.rotation).toColourspace('srgb').raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = oriented.info;
  const image = fromFrame(oriented);
  if (recipe.crop) {
    const left = Math.floor(width * recipe.crop.left / 100), top = Math.floor(height * recipe.crop.top / 100);
    image.extract({ left, top, width: Math.max(1, Math.min(width - left, Math.round(width * recipe.crop.width / 100))),
      height: Math.max(1, Math.min(height - top, Math.round(height * recipe.crop.height / 100))) });
  }
  if (recipe.brightness !== 100 || recipe.saturation !== 100) image.modulate({ brightness: recipe.brightness / 100, saturation: recipe.saturation / 100 });
  return image.raw().toBuffer({ resolveWithObject: true });
}

function fromFrame(frame: Frame) {
  const { width, height, channels } = frame.info;
  return sharp(frame.data, { raw: { width, height, channels: channels as 1 | 2 | 3 | 4 } });
}

const escapeMarkup = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function captionOverlay(caption: NonNullable<ImageOutput['caption']>, width: number, height: number) {
  const left = Math.floor(width * caption.x / 100), top = Math.floor(height * caption.y / 100);
  const size = Math.max(4, Math.round(Math.min(width, height) * caption.size / 100));
  const overlay = await sharp({ text: { text: '<span foreground="' + caption.color + '">' + escapeMarkup(caption.text) + '</span>',
    font: 'Microsoft YaHei ' + size, width: width - left, rgba: true } }).png().toBuffer({ resolveWithObject: true });
  if (overlay.info.width + left > width || overlay.info.height + top > height) throw new Error('标题超出图片边界，请调整标题位置或字号。');
  return { input: overlay.data, left, top };
}

async function render(frame: Frame, output: ImageOutput, preview: boolean) {
  const scale = preview ? Math.min(1, 760 / output.width, 480 / output.height) : 1;
  const width = Math.max(1, Math.round(output.width * scale)), height = Math.max(1, Math.round(output.height * scale));
  let image = fromFrame(frame).resize(width, height, { fit: output.fit, background: '#ffffff00' });
  if (output.caption) {
    const overlay = await captionOverlay(output.caption, width, height);
    image = fromFrame(await image.raw().toBuffer({ resolveWithObject: true })).composite([overlay]);
  }
  const format = preview ? 'jpeg' : output.format;
  if (format === 'jpeg') return image.flatten({ background: '#ffffff' }).jpeg({ quality: preview ? 83 : 92 }).toBuffer();
  if (format === 'webp') return image.webp({ quality: 90 }).toBuffer();
  return image.png().toBuffer();
}

function safeName(name: string) {
  const usable = name.replace(/[^\p{L}\p{N}._ -]+/gu, '_');
  return Array.from(usable).slice(0, 72).join('').replace(/^[. ]+|[. ]+$/g, '') || 'Image';
}

function captionSummary(recipeName: string, index: number, output: ImageOutput) {
  const dimensions = `${recipeName} · 尺寸 ${index} · ${output.width} × ${output.height} px`;
  if (!output.caption) return `${dimensions}\n无标题`;
  const c = output.caption;
  return `${dimensions}\n标题 ${c.text}\n距左边 ${c.x}% · 距顶部 ${c.y}% · 字号 ${c.size}% · 颜色 ${c.color}`;
}

async function captionEdit(recipe: ImageRecipe, output: unknown, changes: unknown) {
  const index = range(output, 1, recipe.outputs.length, '海报尺寸编号', true) - 1;
  const patch = record(changes);
  const keys = Object.keys(patch);
  if (!keys.length || keys.some(key => !['text', 'x', 'y', 'size', 'color'].includes(key))) throw new Error('请选择要修改的标题属性。');
  const before = recipe.outputs[index];
  const caption = before.caption || { text: '', x: 8, y: 12, size: 7, color: '#ffffff' };
  if (!before.caption && !patch.text) throw new Error('此尺寸还没有标题，请提供标题文字。');
  const outputs = recipe.outputs.slice();
  outputs[index] = { ...before, caption: { ...caption, ...patch } };
  const updated = normalizeRecipe({ ...recipe, outputs });
  const after = updated.outputs[index];
  if (JSON.stringify(before) === JSON.stringify(after)) throw new Error('所选标题属性没有变化。');
  if (after.caption) await captionOverlay(after.caption, after.width, after.height);
  return {
    recipe: updated,
    before,
    after,
    output: index + 1,
    beforeText: captionSummary(recipe.name, index + 1, before),
    afterText: captionSummary(recipe.name, index + 1, after)
  };
}

const previewData = (bytes: Buffer) => 'data:image/jpeg;base64,' + bytes.toString('base64');

export async function execute(request: unknown) {
  try {
    const action = record(request);
    if (action.operation === 'vision_jpeg') return { ok: true, value: await prepareVisionFrame(action) };
    if (action.operation === 'validate_project') {
      const id = typeof action.id === 'string' ? action.id : '';
      const text = typeof action.text === 'string' ? action.text.replace(/^\uFEFF/, '') : '';
      let manifest: Record<string, unknown>;
      try { manifest = record(JSON.parse(text)); } catch { throw new Error('图片工程文件无效。'); }
      const rawSources = Array.isArray(manifest.sources) ? manifest.sources : null;
      const rawRecipe = manifest.recipe && typeof manifest.recipe === 'object' && !Array.isArray(manifest.recipe)
        ? (manifest.recipe as Record<string, unknown>) : null;
      if (manifest.id !== id || manifest.version !== 1 || !rawSources || rawSources.length < 1 || rawSources.length > 12 || !rawRecipe) {
        throw new Error('图片工程文件无效。');
      }
      const parsedSources: Array<{ id: string; name: string; signature: string }> = [];
      for (const row of rawSources) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('图片工程文件无效。');
        const r = row as Record<string, unknown>;
        const sid = typeof r.id === 'string' ? r.id : '';
        const sig = typeof r.signature === 'string' ? r.signature : '';
        if (!itemId.test(sid) || !signaturePattern.test(sig)) throw new Error('图片工程文件无效。');
        parsedSources.push({ id: sid, name: typeof r.name === 'string' ? r.name : '', signature: sig });
      }
      const readText = JSON.stringify({
        name: typeof rawRecipe.name === 'string' ? rawRecipe.name : '',
        sources: parsedSources.map(s => s.name),
        recipe: rawRecipe,
        note: 'Output positions are percentages, measured from the top and left edges. Output numbering starts at 1.'
      });
      return { ok: true, value: { manifest, recipe: rawRecipe, sources: parsedSources, readText } };
    }
    const recipe = normalizeRecipe(action.recipe);
    if (action.operation === 'caption_edit') return { ok: true, value: await captionEdit(recipe, action.output, action.changes) };
    const inputs = sources(action.sources);
    if (action.operation === 'caption_preview') {
      const plan = await captionEdit(recipe, action.output, action.changes);
      const frame = await transform(inputs[0], recipe);
      const before = previewData(await render(frame, plan.before, true));
      const after = previewData(await render(frame, plan.after, true));
      return { ok: true, value: { before, after, width: plan.after.width, height: plan.after.height } };
    }
    if (action.operation === 'capture') {
      const captured = [];
      for (const source of inputs) {
        const { signature } = await load(source);
        captured.push({ id: source.id, name: source.name, signature });
      }
      return { ok: true, value: { recipe, sources: captured } };
    }
    if (action.operation === 'preview') {
      const index = range(action.index, 0, recipe.outputs.length - 1, '预览尺寸', true);
      const output = recipe.outputs[index];
      const data = await render(await transform(inputs[0], recipe), output, true);
      return { ok: true, value: { data: previewData(data), width: output.width, height: output.height } };
    }
    if (action.operation !== 'export' || typeof action.directory !== 'string' || !path.isAbsolute(action.directory)) {
      throw new Error('图片处理操作无效。');
    }
    const sizes = recipe.outputs.map((output, index) => [index, output] as const);
    const selected = action.index == null ? sizes : [sizes[range(action.index, 0, sizes.length - 1, '导出尺寸', true)]];
    if (inputs.length * selected.reduce((sum, [, output]) => sum + output.width * output.height, 0) > 160_000_000) {
      throw new Error('批量导出的总像素数过大，请分批处理。');
    }
    const files = [];
    for (const [assetIndex, source] of inputs.entries()) {
      const frame = await transform(source, recipe);
      for (const [index, output] of selected) {
        const extension = output.format === 'jpeg' ? 'jpg' : output.format;
        const file = (assetIndex + 1) + '-' + safeName(source.name) + '-' + (index + 1) + '-' + output.width + 'x' + output.height + '.' + extension;
        await writeFile(path.join(action.directory, file), await render(frame, output, false), { flag: 'wx' });
        files.push({ file, sourceId: source.id, width: output.width, height: output.height, format: output.format });
      }
    }
    return { ok: true, value: { files } };
  } catch (error: unknown) {
    return { ok: false, error: error instanceof Error ? error.message : '图片处理失败。' };
  }
}

parentPort?.once('message', request => { void execute(request).then(result => parentPort?.postMessage(result)); });
if (!parentPort && require.main === module) {
  const lines = createInterface({ input: process.stdin });
  lines.once('line', (line) => {
    lines.close();
    void (async () => {
      try {
        if (line.length > 12 * 1024 * 1024) throw new Error('图片请求超出上限。');
        const request = record(JSON.parse(line.trimStart()));
        const result = await execute({ ...record(request.input), operation: request.operation });
        process.stdout.write(JSON.stringify(result) + '\n');
      } catch {
        process.stdout.write(JSON.stringify({ ok: false, error: '图片处理参数无效。' }) + '\n');
      }
    })();
  });
}
