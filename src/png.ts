/**
 * Zero-dependency PNG `tEXt` chunk reader and writer for Character Card V2 (`chara`)
 * and V3 (`ccv3`) metadata payloads.
 */

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface PngChunk {
  type: string;
  data: Uint8Array;
}

export interface PngCardPayloads {
  /** Decoded JSON string from `chara` tEXt chunk (V1 / V2). */
  chara?: string;
  /** Decoded JSON string from `ccv3` tEXt chunk (V3). */
  ccv3?: string;
}

// Precomputed IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i]!;
    crc = CRC32_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function isPngBuffer(buffer: Uint8Array): boolean {
  if (buffer.length < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (buffer[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset]! << 24) |
      (buf[offset + 1]! << 16) |
      (buf[offset + 2]! << 8) |
      buf[offset + 3]!) >>>
    0
  );
}

function writeUint32BE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = (value >>> 24) & 0xff;
  buf[offset + 1] = (value >>> 16) & 0xff;
  buf[offset + 2] = (value >>> 8) & 0xff;
  buf[offset + 3] = value & 0xff;
}

/**
 * Parse all chunks from a valid PNG buffer.
 */
export function readPngChunks(buffer: Uint8Array, verifyCrc = false): PngChunk[] {
  if (!isPngBuffer(buffer)) {
    throw new Error('Invalid PNG signature');
  }

  const chunks: PngChunk[] = [];
  let offset = 8;

  while (offset + 12 <= buffer.length) {
    const length = readUint32BE(buffer, offset);
    const typeBytes = buffer.subarray(offset + 4, offset + 8);
    const type = Buffer.from(typeBytes).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const crcOffset = dataEnd;

    if (crcOffset + 4 > buffer.length) {
      throw new Error(`Truncated PNG chunk "${type}" at offset ${offset}`);
    }

    const data = buffer.subarray(dataStart, dataEnd);

    if (verifyCrc) {
      const expectedCrc = readUint32BE(buffer, crcOffset);
      const crcInput = buffer.subarray(offset + 4, dataEnd);
      const actualCrc = crc32(crcInput);
      if (actualCrc !== expectedCrc) {
        throw new Error(
          `CRC mismatch in PNG chunk "${type}" (expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)})`,
        );
      }
    }

    chunks.push({ type, data: Uint8Array.from(data) });
    offset = crcOffset + 4;

    if (type === 'IEND') {
      break;
    }
  }

  return chunks;
}

/**
 * Serialize chunks back into a valid PNG Uint8Array with valid CRC-32 checksums.
 */
export function writePngChunks(chunks: readonly PngChunk[]): Uint8Array {
  let totalSize = PNG_SIGNATURE.length;
  for (const chunk of chunks) {
    totalSize += 12 + chunk.data.length;
  }

  const output = new Uint8Array(totalSize);
  output.set(PNG_SIGNATURE, 0);

  let offset = PNG_SIGNATURE.length;
  for (const chunk of chunks) {
    if (chunk.type.length !== 4) {
      throw new Error(`PNG chunk type must be 4 ASCII chars, got "${chunk.type}"`);
    }
    writeUint32BE(output, offset, chunk.data.length);
    for (let i = 0; i < 4; i++) {
      output[offset + 4 + i] = chunk.type.charCodeAt(i);
    }
    output.set(chunk.data, offset + 8);

    const crcInput = output.subarray(offset + 4, offset + 8 + chunk.data.length);
    writeUint32BE(output, offset + 8 + chunk.data.length, crc32(crcInput));

    offset += 12 + chunk.data.length;
  }

  return output;
}

function parseTextChunk(data: Uint8Array): { keyword: string; text: string } | null {
  const nullIndex = data.indexOf(0);
  if (nullIndex <= 0) return null;
  const keyword = Buffer.from(data.subarray(0, nullIndex)).toString('latin1');
  const text = Buffer.from(data.subarray(nullIndex + 1)).toString('latin1');
  return { keyword, text };
}

function buildTextChunk(keyword: string, text: string): PngChunk {
  const kwBytes = Buffer.from(keyword, 'latin1');
  const textBytes = Buffer.from(text, 'latin1');
  const data = new Uint8Array(kwBytes.length + 1 + textBytes.length);
  data.set(kwBytes, 0);
  data[kwBytes.length] = 0;
  data.set(textBytes, kwBytes.length + 1);
  return { type: 'tEXt', data };
}

/**
 * Extract Base64-encoded Character Card JSON payloads (`chara` and/or `ccv3`)
 * from a PNG buffer's `tEXt` chunks.
 */
export function extractCardPayloadsFromPng(buffer: Uint8Array): PngCardPayloads {
  const chunks = readPngChunks(buffer);
  const result: PngCardPayloads = {};

  for (const chunk of chunks) {
    if (chunk.type !== 'tEXt') continue;
    const parsed = parseTextChunk(chunk.data);
    if (!parsed) continue;
    const keyLower = parsed.keyword.toLowerCase();
    if (keyLower === 'chara' || keyLower === 'ccv3') {
      const decoded = Buffer.from(parsed.text.trim(), 'base64').toString('utf8');
      if (keyLower === 'chara') {
        result.chara = decoded;
      } else {
        result.ccv3 = decoded;
      }
    }
  }

  return result;
}

/**
 * Embed one or both Character Card JSON strings into a PNG buffer as Base64 `tEXt` chunks
 * (`chara` for V2, `ccv3` for V3). Replaces any existing `chara` / `ccv3` chunks to prevent duplicates.
 */
export function embedCardPayloadsInPng(
  pngBuffer: Uint8Array,
  payloads: { charaJson?: string; ccv3Json?: string },
): Uint8Array {
  const chunks = readPngChunks(pngBuffer);
  const filtered: PngChunk[] = [];
  let iendChunk: PngChunk | undefined;

  for (const chunk of chunks) {
    if (chunk.type === 'IEND') {
      iendChunk = chunk;
      continue;
    }
    if (chunk.type === 'tEXt') {
      const parsed = parseTextChunk(chunk.data);
      const kw = parsed?.keyword.toLowerCase();
      if (kw === 'chara' && payloads.charaJson !== undefined) continue;
      if (kw === 'ccv3' && payloads.ccv3Json !== undefined) continue;
    }
    filtered.push(chunk);
  }

  if (payloads.charaJson !== undefined) {
    const b64 = Buffer.from(payloads.charaJson, 'utf8').toString('base64');
    filtered.push(buildTextChunk('chara', b64));
  }
  if (payloads.ccv3Json !== undefined) {
    const b64 = Buffer.from(payloads.ccv3Json, 'utf8').toString('base64');
    filtered.push(buildTextChunk('ccv3', b64));
  }

  filtered.push(iendChunk ?? { type: 'IEND', data: new Uint8Array(0) });
  return writePngChunks(filtered);
}

/**
 * Returns a valid 1x1 transparent PNG buffer (useful for exporting cards to PNG
 * when no portrait image is supplied, or for testing).
 */
export function createMinimalPng(): Uint8Array {
  // Standard 1x1 RGBA transparent PNG
  const base64Png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  return Uint8Array.from(Buffer.from(base64Png, 'base64'));
}
