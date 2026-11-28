/**
 * Zero-dependency, browser- and Node.js-compatible PNG `tEXt` chunk reader and writer
 * for Character Card V2 (`chara`) and V3 (`ccv3`) metadata payloads.
 */

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder('utf-8');
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const BASE64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i++) {
    table[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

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

function bytesToLatin1(bytes: Uint8Array): string {
  const parts: string[] = [];
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return parts.join('');
}

function latin1ToBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i]!;
    const hasB1 = i + 1 < len;
    const hasB2 = i + 2 < len;
    const b1 = hasB1 ? bytes[i + 1]! : 0;
    const b2 = hasB2 ? bytes[i + 2]! : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triplet >>> 18) & 0x3f]!;
    out += BASE64_ALPHABET[(triplet >>> 12) & 0x3f]!;
    out += hasB1 ? BASE64_ALPHABET[(triplet >>> 6) & 0x3f]! : '=';
    out += hasB2 ? BASE64_ALPHABET[triplet & 0x3f]! : '=';
  }
  return out;
}

function base64ToBytes(input: string): Uint8Array {
  const cleaned = input.replace(/[\r\n\t\s]+/g, '');
  if (cleaned.length === 0) return new Uint8Array(0);

  let padding = 0;
  if (cleaned.endsWith('==')) padding = 2;
  else if (cleaned.endsWith('=')) padding = 1;

  const byteLen = Math.floor((cleaned.length * 3) / 4) - padding;
  const out = new Uint8Array(Math.max(0, byteLen));
  let outIdx = 0;

  for (let i = 0; i < cleaned.length; i += 4) {
    const c0 = cleaned.charCodeAt(i);
    const c1 = i + 1 < cleaned.length ? cleaned.charCodeAt(i + 1) : 61;
    const c2 = i + 2 < cleaned.length ? cleaned.charCodeAt(i + 2) : 61;
    const c3 = i + 3 < cleaned.length ? cleaned.charCodeAt(i + 3) : 61;

    const v0 = c0 < 128 ? BASE64_LOOKUP[c0]! : -1;
    const v1 = c1 < 128 ? BASE64_LOOKUP[c1]! : -1;
    const v2 = c2 === 61 ? 0 : c2 < 128 ? BASE64_LOOKUP[c2]! : -1;
    const v3 = c3 === 61 ? 0 : c3 < 128 ? BASE64_LOOKUP[c3]! : -1;

    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw new Error('Invalid Base64 data in PNG tEXt payload');
    }

    const triplet = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIdx < out.length) out[outIdx++] = (triplet >>> 16) & 0xff;
    if (outIdx < out.length && c2 !== 61) out[outIdx++] = (triplet >>> 8) & 0xff;
    if (outIdx < out.length && c3 !== 61) out[outIdx++] = triplet & 0xff;
  }

  return out;
}

function utf8ToBase64(text: string): string {
  return bytesToBase64(TEXT_ENCODER.encode(text));
}

function base64ToUtf8(b64: string): string {
  return TEXT_DECODER.decode(base64ToBytes(b64));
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
      (buf[offset + 3]!) ) >>>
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
    const type = bytesToLatin1(typeBytes);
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
  const keyword = bytesToLatin1(data.subarray(0, nullIndex));
  const text = bytesToLatin1(data.subarray(nullIndex + 1));
  return { keyword, text };
}

function buildTextChunk(keyword: string, text: string): PngChunk {
  const kwBytes = latin1ToBytes(keyword);
  const textBytes = latin1ToBytes(text);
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
      const decoded = base64ToUtf8(parsed.text.trim());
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
    const b64 = utf8ToBase64(payloads.charaJson);
    filtered.push(buildTextChunk('chara', b64));
  }
  if (payloads.ccv3Json !== undefined) {
    const b64 = utf8ToBase64(payloads.ccv3Json);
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
  const base64Png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  return base64ToBytes(base64Png);
}
