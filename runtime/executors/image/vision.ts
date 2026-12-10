import { open } from 'node:fs/promises';
import path from 'node:path';

const sourceLimit = 24 * 1024 * 1024;
const maxRenderedBytes = 8 * 1024 * 1024;
const maxPixels = 40_000_000;
const maxEncodedBytes = 1200 * 1024;
const formats = new Set(['jpeg', 'png', 'webp', 'gif', 'tiff', 'heif']);

// Image, PDF and video sources use the same first-frame, size and JPEG limits.
export async function visionJpeg(bytes: Buffer) {
  const { default: sharp } = await import('sharp');
  const image = sharp(bytes, { pages: 1, limitInputPixels: maxPixels, failOn: 'error' });
  const meta = await image.metadata();
  if (!meta.format || !formats.has(meta.format)) throw Error('The image format is unsupported.');
  if (!meta.width || !meta.height || meta.width * (meta.pageHeight ?? meta.height) > maxPixels)
    throw Error('The image dimensions are outside the supported range.');
  const oriented = image.autoOrient().flatten({ background: '#ffffff' }).toColourspace('srgb');
  for (const [size, quality] of [[1280, 82], [1280, 72], [1280, 62], [1280, 52], [960, 60]]) {
    const result = await oriented.clone().resize(size, size, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality }).toBuffer();
    if (result.length <= maxEncodedBytes) return result;
  }
  throw Error('The encoded image exceeds its size limit.');
}

async function readImage(file: string) {
  if (!path.isAbsolute(file)) throw Error('The image path is invalid.');
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size < 1 || info.size > sourceLimit) throw Error('The image is outside the 24 MiB source limit.');
    const bytes = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== info.size) throw Error('The image changed while it was being read.');
    return bytes.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

export async function prepareVisionFrame(action: Record<string, unknown>) {
  if (typeof action.file === 'string') {
    const bytes = await readImage(action.file);
    // The bundled libvips has no BMP decoder. Ask the Windows host to decode it first.
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) return { windowsBitmap: true };
    return { jpeg: (await visionJpeg(bytes)).toString('base64') };
  }
  if (typeof action.rendered !== 'string' || action.rendered.length > 4 * Math.ceil(maxRenderedBytes / 3))
    throw Error('The rendered frame is outside the supported size range.');
  const bytes = Buffer.from(action.rendered, 'base64');
  if (bytes.length < 1 || bytes.length > maxRenderedBytes) throw Error('The rendered frame is outside the supported size range.');
  return { jpeg: (await visionJpeg(bytes)).toString('base64') };
}
