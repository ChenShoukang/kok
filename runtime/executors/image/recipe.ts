export const imageFormats = ['jpeg', 'png', 'webp'] as const;
export const sourceLimit = 12;

type Crop = { left: number; top: number; width: number; height: number };
type Caption = { text: string; x: number; y: number; size: number; color: string };
export type ImageOutput = {
  width: number; height: number; fit: 'cover' | 'contain'; format: typeof imageFormats[number]; caption?: Caption;
};
export type ImageRecipe = {
  name: string; rotation: number; crop?: Crop; brightness: number; saturation: number; outputs: ImageOutput[];
};

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('图片处理参数无效。');
  return value as Record<string, unknown>;
}

export function range(value: unknown, min: number, max: number, label: string, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || integer && !Number.isInteger(value)) {
    throw new Error(label + '须在 ' + min + ' 至 ' + max + ' 之间。');
  }
  return value;
}

function normalizeCrop(value: unknown): Crop | undefined {
  if (value == null) return undefined;
  const crop = record(value);
  const left = range(crop.left, 0, 99, '裁剪左侧'), top = range(crop.top, 0, 99, '裁剪顶部');
  const width = range(crop.width, 1, 100, '裁剪宽度'), height = range(crop.height, 1, 100, '裁剪高度');
  if (left + width > 100 || top + height > 100) throw new Error('裁剪区域须在旋转后的图片内。');
  return { left, top, width, height };
}

function normalizeCaption(value: unknown): Caption | undefined {
  if (value == null) return undefined;
  const caption = record(value);
  if (typeof caption.text !== 'string' || caption.text.length > 140 || /\p{Cc}/u.test(caption.text)) throw new Error('海报标题最多 140 个字符。');
  const text = caption.text.trim();
  if (!text) return undefined;
  if (typeof caption.color !== 'string' || !/^#[a-f0-9]{6}$/i.test(caption.color)) throw new Error('请选择有效的标题颜色。');
  return { text, x: range(caption.x, 0, 95, '标题横向位置'), y: range(caption.y, 0, 95, '标题纵向位置'),
    size: range(caption.size, 2, 20, '标题字号'), color: caption.color };
}

export function normalizeRecipe(value: unknown): ImageRecipe {
  const recipe = record(value);
  if (typeof recipe.name !== 'string' || !recipe.name.trim() || recipe.name.length > 80 || /\p{Cc}/u.test(recipe.name)) {
    throw new Error('请输入 1 至 80 个字符的工程名称。');
  }
  const rotation = range(recipe.rotation, 0, 270, '旋转角度', true);
  if (rotation % 90 !== 0) throw new Error('选择 90 度的整数倍旋转。');
  if (!Array.isArray(recipe.outputs) || recipe.outputs.length < 1 || recipe.outputs.length > 3) throw new Error('请填写 1 至 3 组输出尺寸。');
  const outputs: ImageOutput[] = recipe.outputs.map(value => {
    const output = record(value);
    const format = imageFormats.find(format => format === output.format);
    const fit = output.fit;
    if (!format || fit !== 'cover' && fit !== 'contain') throw new Error('请选择有效的图片格式和尺寸适配方式。');
    return { width: range(output.width, 64, 4096, '输出宽度', true), height: range(output.height, 64, 4096, '输出高度', true),
      format, fit, caption: normalizeCaption(output.caption) };
  });
  return { name: recipe.name.trim(), rotation, crop: normalizeCrop(recipe.crop),
    brightness: range(recipe.brightness, 25, 200, '亮度'), saturation: range(recipe.saturation, 0, 200, '饱和度'), outputs };
}
