// Zero-dependency ZIP reader/writer using Node built-in zlib for OOXML (.docx/.pptx/.epub).
// Reads via Central Directory (handling data descriptors from .NET/Office) and writes UTF-8 ZIPs.
import zlib from 'node:zlib';

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[i] = c >>> 0;
}

export function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntryInfo {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
  flags: number;
  dosTime: number;
  dosDate: number;
}

export class ZipPackage {
  private readonly source: Buffer | null;
  private readonly originalEntries = new Map<string, ZipEntryInfo>();
  private readonly entryOrder: string[] = [];
  private readonly overrides = new Map<string, Buffer | null>(); // null = deleted

  constructor(source?: Buffer) {
    this.source = source ?? null;
    if (source && source.length > 0) this.parseCentralDirectory(source);
  }

  private parseCentralDirectory(buf: Buffer) {
    // Locate End of Central Directory (0x06054b50) scanning backward up to 65557 bytes.
    // Prefer an exact end-of-file match; otherwise fall back to the last valid EOCD
    // with trailing bytes (matching .NET ZipArchive behavior).
    const minPos = Math.max(0, buf.length - 65557);
    let eocd = -1;
    let fallbackEocd = -1;
    for (let i = buf.length - 22; i >= minPos; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        const commentLen = buf.readUInt16LE(i + 20);
        if (i + 22 + commentLen === buf.length) {
          eocd = i;
          break;
        }
        if (fallbackEocd < 0 && i + 22 + commentLen <= buf.length) {
          const cdSize = buf.readUInt32LE(i + 12);
          const cdOffset = buf.readUInt32LE(i + 16);
          if (cdOffset + cdSize <= i && (cdSize === 0 || (cdOffset + 4 <= buf.length && buf.readUInt32LE(cdOffset) === 0x02014b50))) {
            fallbackEocd = i;
          }
        }
      }
    }
    if (eocd < 0) eocd = fallbackEocd;
    if (eocd < 0) throw new Error('Invalid ZIP archive: missing EOCD.');

    const totalEntries = buf.readUInt16LE(eocd + 10);
    const cdSize = buf.readUInt32LE(eocd + 12);
    const cdOffset = buf.readUInt32LE(eocd + 16);
    if (cdOffset + cdSize > buf.length) throw new Error('Invalid ZIP archive: corrupt central directory.');

    let pos = cdOffset;
    for (let i = 0; i < totalEntries && pos < cdOffset + cdSize; i++) {
      if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error('Invalid ZIP archive: corrupt CD header.');
      const flags = buf.readUInt16LE(pos + 8);
      const method = buf.readUInt16LE(pos + 10);
      const dosTime = buf.readUInt16LE(pos + 12);
      const dosDate = buf.readUInt16LE(pos + 14);
      const crc = buf.readUInt32LE(pos + 16);
      const compressedSize = buf.readUInt32LE(pos + 20);
      const uncompressedSize = buf.readUInt32LE(pos + 24);
      const nameLen = buf.readUInt16LE(pos + 28);
      const extraLen = buf.readUInt16LE(pos + 30);
      const commentLen = buf.readUInt16LE(pos + 32);
      const localOffset = buf.readUInt32LE(pos + 42);
      const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
      pos += 46 + nameLen + extraLen + commentLen;
      if (!this.originalEntries.has(name)) this.entryOrder.push(name);
      this.originalEntries.set(name, {
        name, method, crc, compressedSize, uncompressedSize, localOffset, flags, dosTime, dosDate
      });
    }
  }

  names(): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const name of this.entryOrder) {
      if (this.overrides.get(name) === null) continue;
      seen.add(name);
      out.push(name);
    }
    for (const [name, data] of this.overrides.entries()) {
      if (data !== null && !seen.has(name)) out.push(name);
    }
    return out;
  }

  has(name: string): boolean {
    if (this.overrides.has(name)) return this.overrides.get(name) !== null;
    return this.originalEntries.has(name);
  }

  entryCount(): number {
    return this.names().length;
  }

  totalUncompressedSize(): number {
    let total = 0;
    for (const name of this.names()) {
      const ov = this.overrides.get(name);
      if (ov) total += ov.length;
      else total += this.originalEntries.get(name)?.uncompressedSize ?? 0;
    }
    return total;
  }

  uncompressedSize(name: string): number {
    if (this.overrides.has(name)) {
      const ov = this.overrides.get(name);
      return ov ? ov.length : -1;
    }
    return this.originalEntries.get(name)?.uncompressedSize ?? -1;
  }

  readBytes(name: string): Buffer | null {
    if (this.overrides.has(name)) return this.overrides.get(name) ?? null;
    const info = this.originalEntries.get(name);
    if (!info || !this.source) return null;
    const off = info.localOffset;
    if (off + 30 > this.source.length || this.source.readUInt32LE(off) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local header for ${name}`);
    }
    const nameLen = this.source.readUInt16LE(off + 26);
    const extraLen = this.source.readUInt16LE(off + 28);
    const dataStart = off + 30 + nameLen + extraLen;
    const dataEnd = dataStart + info.compressedSize;
    if (dataEnd > this.source.length) throw new Error(`Truncated ZIP entry ${name}`);
    const raw = this.source.subarray(dataStart, dataEnd);
    if (info.method === 0) return Buffer.from(raw);
    if (info.method === 8) return zlib.inflateRawSync(raw);
    throw new Error(`Unsupported ZIP compression method ${info.method} for ${name}`);
  }

  readText(name: string): string | null {
    const bytes = this.readBytes(name);
    if (!bytes) return null;
    let text = bytes.toString('utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return text;
  }

  writeBytes(name: string, data: Buffer) {
    this.overrides.set(name, Buffer.from(data));
  }

  writeText(name: string, text: string) {
    this.overrides.set(name, Buffer.from(text, 'utf8'));
  }

  delete(name: string) {
    this.overrides.set(name, null);
  }

  toBuffer(mimetypeFirst = false): Buffer {
    const localParts: Buffer[] = [];
    const centralParts: Buffer[] = [];
    let offset = 0;

    const names = this.names();
    if (mimetypeFirst) {
      names.sort((a, b) => (a === 'mimetype' ? -1 : b === 'mimetype' ? 1 : 0));
    }
    for (const name of names) {
      const nameBuf = Buffer.from(name, 'utf8');
      let method: number;
      let crc: number;
      let uncompressedSize: number;
      let compressed: Buffer;
      let flags = 0x0800; // UTF-8
      let dosTime = 0;
      let dosDate = 0x5421; // 2022-01-01
      const forceStore = mimetypeFirst && name === 'mimetype';

      if (this.overrides.has(name) || forceStore) {
        const plain = this.overrides.has(name) ? this.overrides.get(name)! : this.readBytes(name)!;
        uncompressedSize = plain.length;
        crc = crc32(plain);
        if (!forceStore && plain.length > 0) {
          const deflated = zlib.deflateRawSync(plain, { level: 6 });
          if (deflated.length < plain.length) {
            method = 8;
            compressed = deflated;
          } else {
            method = 0;
            compressed = plain;
          }
        } else {
          method = 0;
          compressed = plain;
        }
      } else {
        const info = this.originalEntries.get(name)!;
        const off = info.localOffset;
        const lNameLen = this.source!.readUInt16LE(off + 26);
        const lExtraLen = this.source!.readUInt16LE(off + 28);
        const dataStart = off + 30 + lNameLen + lExtraLen;
        compressed = this.source!.subarray(dataStart, dataStart + info.compressedSize);
        method = info.method;
        crc = info.crc;
        uncompressedSize = info.uncompressedSize;
        flags = (info.flags & ~0x0008) | 0x0800; // clear data-descriptor bit since we write sizes in local header
        dosTime = info.dosTime;
        dosDate = info.dosDate;
      }

      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(flags, 6);
      local.writeUInt16LE(method, 8);
      local.writeUInt16LE(dosTime, 10);
      local.writeUInt16LE(dosDate, 12);
      local.writeUInt32LE(crc >>> 0, 14);
      local.writeUInt32LE(compressed.length >>> 0, 18);
      local.writeUInt32LE(uncompressedSize >>> 0, 22);
      local.writeUInt16LE(nameBuf.length, 26);
      local.writeUInt16LE(0, 28);

      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(20, 4);
      central.writeUInt16LE(20, 6);
      central.writeUInt16LE(flags, 8);
      central.writeUInt16LE(method, 10);
      central.writeUInt16LE(dosTime, 12);
      central.writeUInt16LE(dosDate, 14);
      central.writeUInt32LE(crc >>> 0, 16);
      central.writeUInt32LE(compressed.length >>> 0, 20);
      central.writeUInt32LE(uncompressedSize >>> 0, 24);
      central.writeUInt16LE(nameBuf.length, 28);
      central.writeUInt16LE(0, 30);
      central.writeUInt16LE(0, 32);
      central.writeUInt16LE(0, 34);
      central.writeUInt16LE(0, 36);
      central.writeUInt32LE(0, 38);
      central.writeUInt32LE(offset >>> 0, 42);

      localParts.push(local, nameBuf, compressed);
      centralParts.push(central, nameBuf);
      offset += 30 + nameBuf.length + compressed.length;
    }

    const centralBuf = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(names.length, 8);
    eocd.writeUInt16LE(names.length, 10);
    eocd.writeUInt32LE(centralBuf.length >>> 0, 12);
    eocd.writeUInt32LE(offset >>> 0, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralBuf, eocd]);
  }
}
