import { stat } from 'node:fs/promises';
import { run, localInput, decimal } from './media.ts';
import { visionJpeg } from '../image/vision.ts';

export async function frame(source: string, seconds: number, encoder: string) {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 86400) throw Error('The frame time is outside the supported range.');
  const info = await stat(source).catch(() => null);
  if (!info?.isFile()) throw Error('The video file is missing.');
  if (info.size < 1 || info.size > 4 * 1024 ** 3) throw Error('The video file is outside the supported size range.');
  const jpeg = await run(encoder, ['-nostdin','-v','error',...localInput,'-ss',decimal(seconds),'-i',source,'-frames:v','1','-f','image2pipe','-vcodec','mjpeg','-'],
    'The video frame extractor failed.', { timeout: 30000, limit: 24 * 1024 * 1024 });
  if (jpeg.length < 4 || jpeg.readUInt16BE(0) !== 0xffd8 || jpeg.readUInt16BE(jpeg.length - 2) !== 0xffd9) throw Error('The video frame extractor did not return a valid JPEG.');
  return (await visionJpeg(jpeg)).toString('base64');
}
