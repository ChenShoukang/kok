import { stat } from 'node:fs/promises';
import { run, localInput, decimal } from './media.ts';

export async function frame(source: string, seconds: number, encoder: string) {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 86400) throw Error('The frame time is outside the supported range.');
  const info = await stat(source).catch(() => null);
  if (!info?.isFile()) throw Error('The video file is missing.');
  if (info.size < 1 || info.size > 4 * 1024 ** 3) throw Error('The video file is outside the supported size range.');
  const jpeg = await run(encoder, ['-nostdin','-v','error',...localInput,'-ss',decimal(seconds),'-i',source,'-frames:v','1','-f','image2pipe','-vcodec','mjpeg','-'],
    'The video frame extractor failed.', { timeout: 30000, limit: 24 * 1024 * 1024 });
  if (jpeg.length < 4 || jpeg.readUInt16BE(0) !== 0xffd8 || jpeg.readUInt16BE(jpeg.length - 2) !== 0xffd9) throw Error('The video frame extractor did not return a valid JPEG.');
  const { default: sharp } = await import('sharp');
  const image = sharp(jpeg, { limitInputPixels: 40000000, failOn: 'error' });
  const meta = await image.metadata();
  if (!meta.width || !meta.height || meta.width * meta.height > 40000000) throw Error('The extracted video frame has invalid dimensions.');
  for (const [size, quality] of [[1280,82],[1280,72],[1280,62],[1280,52],[960,60]]) {
    const result = await image.clone().resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true }).jpeg({ quality }).toBuffer();
    if (result.length <= 1200 * 1024) return result.toString('base64');
  }
  throw Error('The encoded image exceeds its size limit.');
}
