import {
  compressProject, crc32, decodeUtf8, decompressProject, encodeUtf8, formatMissingRanges,
  GZIP_LIMIT, Receiver as LegacyReceiver, sameBytes, sha256, validateProjectPaths,
} from './protocol.js';
import { createParity, GROUP_SIZE, MAX_PARITY, recoverData } from './parity.js';

const magic = encodeUtf8('QRN2');
const HEADER_SIZE = 47;
export const QR_PROFILES = [
  { partSize: 1024, correction: 'M', speed: 5 },
  { partSize: 2752, correction: 'L', speed: 12 },
];

function makeArchive(project) {
  const { root, files } = validateProjectPaths(project);
  const contents = files.map(({ blob, text }) => blob ?? new Blob([text]));
  const manifest = encodeUtf8(JSON.stringify({
    root,
    files: files.map(({ path }, index) => ({ path, size: contents[index].size })),
  }));
  const header = new Uint8Array(4);
  new DataView(header.buffer).setUint32(0, manifest.length);
  return new Blob([header, manifest, ...contents]);
}

function readArchive(data) {
  const invalid = 'Paket file proyek tidak valid.';
  if (data.length < 5) throw new Error(invalid);
  const manifestLength = new DataView(data.buffer, data.byteOffset).getUint32(0);
  let offset = 4 + manifestLength;
  if (offset > data.length) throw new Error(invalid);
  const { root, files } = validateProjectPaths(JSON.parse(decodeUtf8(data.subarray(4, offset))));
  const archive = new Blob([data]);
  const entries = files.map(({ path, size }) => {
    if (!Number.isSafeInteger(size) || size < 0 || size > data.length - offset) throw new Error(invalid);
    const blob = archive.slice(offset, offset + size);
    offset += size;
    return { path, blob };
  });
  if (offset !== data.length) throw new Error(invalid);
  return { root, files: entries };
}

function layout(length, profile) {
  const { partSize } = QR_PROFILES[profile];
  const total = Math.ceil(length / partSize);
  const groups = Math.ceil(total / GROUP_SIZE);
  const lastGroup = total - (groups - 1) * GROUP_SIZE;
  const lastParity = total > 1 ? Math.ceil(lastGroup / 2) : 0;
  const frameCount = total + (groups - 1) * MAX_PARITY + lastParity;
  return { length, profile, partSize, total, groups, frameCount };
}

export async function prepareOpticalTransfer(project, profile) {
  const gzip = await compressProject(makeArchive(project));
  const transfer = { ...layout(gzip.length, profile), digest: await sha256(gzip), gzip, parity: [] };
  const { total, groups, frameCount, partSize } = transfer;
  for (let group = 0; group < groups; group++) {
    const start = group * GROUP_SIZE;
    const data = Array.from({ length: Math.min(GROUP_SIZE, total - start) }, (_, index) => {
      const offset = (start + index) * partSize;
      return gzip.subarray(offset, offset + partSize);
    });
    const parityCount = Math.min(MAX_PARITY, frameCount - total - group * MAX_PARITY);
    transfer.parity.push(...createParity(data, parityCount, partSize));
  }
  return transfer;
}

export function playbackOrder({ groups, total, frameCount }) {
  const order = [];
  // Interleave groups so a run of missed camera frames affects several groups.
  for (const [base, stride, end] of [[0, GROUP_SIZE, total], [total, MAX_PARITY, frameCount]]) {
    for (let row = 0; row < stride; row++) {
      for (let column = 0; column < groups; column++) {
        const group = (column + row) % groups;
        const index = base + group * stride + row;
        if (index < end) order.push(index);
      }
    }
  }
  return order;
}

export function encodeOpticalFrame(transfer, index) {
  const { gzip, length, profile, partSize, total, frameCount, digest, parity } = transfer;
  if (!Number.isInteger(index) || index < 0 || index >= frameCount) throw new RangeError('Nomor QR di luar transfer.');
  const offset = index * partSize;
  const payload = index < total ? gzip.subarray(offset, offset + partSize) : parity[index - total];
  const bytes = new Uint8Array(HEADER_SIZE + payload.length);
  const header = new DataView(bytes.buffer);
  bytes.set(magic);
  header.setUint32(4, length);
  header.setUint16(8, index);
  header.setUint8(10, profile);
  bytes.set(digest, 11);
  header.setUint32(43, crc32(bytes.subarray(0, 43), payload));
  bytes.set(payload, HEADER_SIZE);
  return bytes;
}

function decodeFrame(bytes) {
  if (bytes.length <= HEADER_SIZE || !sameBytes(bytes.subarray(0, 4), magic)) return null;
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = header.getUint32(4);
  const profile = header.getUint8(10);
  const index = header.getUint16(8);
  if (!length || length > GZIP_LIMIT || !QR_PROFILES[profile]) return null;
  const transfer = layout(length, profile);
  const { total, frameCount, partSize } = transfer;
  const payload = bytes.subarray(HEADER_SIZE);
  const expected = index < total ? Math.min(partSize, length - index * partSize) : partSize;
  if (index >= frameCount || payload.length !== expected ||
      crc32(bytes.subarray(0, 43), payload) !== header.getUint32(43)) return null;
  return { transfer, index, payload, digest: bytes.subarray(11, 43) };
}

class OpticalReceiver {
  transfer;
  parts = new Map();
  groups = new Map();

  add(bytes) {
    const frame = decodeFrame(bytes);
    if (!frame) return 'invalid';
    const { index, payload, digest } = frame;
    this.transfer ??= { ...frame.transfer, digest: digest.slice() };
    const { total, length, profile, partSize } = this.transfer;
    if (length !== frame.transfer.length || profile !== frame.transfer.profile ||
        !sameBytes(digest, this.transfer.digest)) return 'other';

    const isData = index < total;
    const groupIndex = isData ? Math.floor(index / GROUP_SIZE) : Math.floor((index - total) / MAX_PARITY);
    const start = groupIndex * GROUP_SIZE;
    const groupSize = Math.min(GROUP_SIZE, total - start);
    let group = this.groups.get(groupIndex);
    if (!group) {
      group = { data: Array(groupSize).fill(null), checks: new Map(), count: 0 };
      this.groups.set(groupIndex, group);
    }
    if (group.count === groupSize) return 'duplicate';

    if (isData) {
      const slot = index - start;
      if (group.data[slot]) return 'duplicate';
      group.data[slot] = payload.slice();
      this.parts.set(index, group.data[slot]);
      group.count++;
    } else {
      const slot = (index - total) % MAX_PARITY;
      if (group.checks.has(slot)) return 'duplicate';
      group.checks.set(slot, payload.slice());
    }

    if (group.count < groupSize && group.count + group.checks.size >= groupSize) {
      for (const [slot, recovered] of recoverData(group.data, group.checks)) {
        const partIndex = start + slot;
        const size = Math.min(partSize, length - partIndex * partSize);
        this.parts.set(partIndex, recovered.subarray(0, size));
        group.count++;
      }
    }
    if (group.count === groupSize) group.checks.clear();
    return 'added';
  }

  get total() { return this.transfer.total; }
  get count() { return this.parts.size; }

  missingRanges() {
    return formatMissingRanges(this.total, this.parts);
  }

  async restore() {
    if (this.count !== this.total) throw new Error('Masih ada bagian yang belum diterima.');
    const { length, partSize, digest } = this.transfer;
    const gzip = new Uint8Array(length);
    for (const [index, payload] of this.parts) gzip.set(payload, index * partSize);
    return readArchive(await decompressProject(gzip, digest));
  }
}

export class TransferReceiver {
  receiver;

  add(bytes) {
    if (this.receiver) return this.receiver.add(bytes);
    const receiver = sameBytes(bytes.subarray(0, 4), magic) ? new OpticalReceiver() : new LegacyReceiver();
    const result = receiver.add(bytes);
    if (result !== 'invalid') this.receiver = receiver;
    return result;
  }

  get total() { return this.receiver?.total ?? 0; }
  get count() { return this.receiver?.count ?? 0; }
  get complete() { return this.total > 0 && this.count === this.total; }

  missingRanges() { return this.receiver?.missingRanges() ?? ''; }
  restore() { return this.receiver.restore(); }
}
