import { decodeUtf8, encodeUtf8, sameBytes } from './protocol.js';
import { parseRanges } from './ranges.js';

const magic = encodeUtf8('QRR1');
const digestOffset = magic.length + 1;
const rangesOffset = digestOffset + 32;

export function encodeReplayRequest({ digest, profile }, ranges) {
  const numbers = encodeUtf8(ranges.replaceAll(' ', ''));
  const bytes = new Uint8Array(rangesOffset + numbers.length);
  bytes.set(magic);
  bytes[magic.length] = profile ?? 255;
  bytes.set(digest, digestOffset);
  bytes.set(numbers, rangesOffset);
  return bytes;
}

export function decodeReplayRequest(bytes, { digest, profile, total }) {
  if (!sameBytes(bytes.subarray(0, magic.length), magic)) return null;
  if (bytes.length <= rangesOffset) throw new Error('QR daftar bagian tidak valid.');
  if (bytes[magic.length] !== profile || !sameBytes(bytes.subarray(digestOffset, rangesOffset), digest)) {
    throw new Error('QR daftar bagian berasal dari transfer lain. Pindai QR dari penerima untuk transfer ini.');
  }
  const numbers = decodeUtf8(bytes.subarray(rangesOffset));
  parseRanges(numbers, total);
  return numbers.replaceAll(',', ', ');
}
