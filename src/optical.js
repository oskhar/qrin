import {
  compressProject, crc32, decodeUtf8, decompressArchive, encodeUtf8, formatMissingRanges,
  GZIP_LIMIT, JSON_LIMIT, PROJECT_FILE_LIMIT, Receiver as LegacyReceiver, sameBytes, sha256, validateProjectPaths,
} from './protocol.js';
import { createParityShard, GROUP_SIZE, MAX_PARITY, recoverData } from './parity.js';

const v2 = { magic: encodeUtf8('QRN2'), indexBytes: 2, archiveLimit: JSON_LIMIT, gzipLimit: GZIP_LIMIT };
const archiveLimit = PROJECT_FILE_LIMIT + JSON_LIMIT + 4;
const v3 = {
  magic: encodeUtf8('QRN3'), indexBytes: 4, archiveLimit,
  gzipLimit: archiveLimit + 1024 ** 2,
};
const formats = { [v2.magic[3]]: v2, [v3.magic[3]]: v3 };
export const QR_PROFILES = [
  { partSize: 1024, correction: 'M', speed: 5 },
  { partSize: 2752, correction: 'L', speed: 12 },
];

function getOpticalFormat(bytes) {
  const format = formats[bytes[3]];
  return format && sameBytes(bytes.subarray(0, 4), format.magic) ? format : undefined;
}

function makeArchive(metadata, contents) {
  const totalSize = contents.reduce((size, file) => size + file.size, 0);
  if (totalSize > PROJECT_FILE_LIMIT) throw new Error('Isi transfer melebihi batas 100 MiB untuk transfer QR.');
  const manifest = encodeUtf8(JSON.stringify(metadata));
  if (manifest.length > JSON_LIMIT) throw new Error('Metadata transfer melebihi batas 16 MiB.');
  const header = new Uint8Array(4);
  new DataView(header.buffer).setUint32(0, manifest.length);
  return new Blob([header, manifest, ...contents]);
}

async function readArchive(archive) {
  const invalid = 'Paket transfer tidak valid.';
  if (archive.size < 5) throw new Error(invalid);
  const header = await archive.slice(0, 4).arrayBuffer();
  const manifestLength = new DataView(header).getUint32(0);
  let offset = 4 + manifestLength;
  if (manifestLength > JSON_LIMIT || offset > archive.size || archive.size - offset > PROJECT_FILE_LIMIT) {
    throw new Error(invalid);
  }
  const manifest = new Uint8Array(await archive.slice(4, offset).arrayBuffer());
  const metadata = JSON.parse(decodeUtf8(manifest));
  if (metadata?.kind === 'text') {
    const bytes = new Uint8Array(await archive.slice(offset).arrayBuffer());
    if (!bytes.length) throw new Error(invalid);
    return { text: decodeUtf8(bytes) };
  }
  const { root, files } = validateProjectPaths(metadata);
  const entries = files.map(({ path, size }) => {
    if (!Number.isSafeInteger(size) || size < 0 || size > archive.size - offset) throw new Error(invalid);
    const blob = archive.slice(offset, offset + size);
    offset += size;
    return { path, blob };
  });
  if (offset !== archive.size) throw new Error(invalid);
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

async function prepareArchiveTransfer(archive, profile) {
  const gzip = await compressProject(archive, v3);
  const format = archive.size <= v2.archiveLimit && gzip.length <= v2.gzipLimit ? v2 : v3;
  return { ...layout(gzip.length, profile), digest: await sha256(gzip), gzip, format };
}

export async function prepareOpticalTransfer(project, profile) {
  const { root, files } = validateProjectPaths(project);
  const contents = files.map(({ blob, text }) => blob ?? new Blob([text]));
  const manifest = { root, files: files.map(({ path }, index) => ({ path, size: contents[index].size })) };
  return prepareArchiveTransfer(makeArchive(manifest, contents), profile);
}

export async function prepareTextTransfer(text, profile) {
  if (!text.length) throw new Error('Masukkan teks untuk menyiapkan QR.');
  return prepareArchiveTransfer(makeArchive({ kind: 'text' }, [new Blob([text])]), profile);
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

function opticalPayload({ gzip, partSize, total }, index) {
  if (index < total) return gzip.subarray(index * partSize, (index + 1) * partSize);
  const parity = index - total;
  const start = Math.floor(parity / MAX_PARITY) * GROUP_SIZE;
  const data = Array.from({ length: Math.min(GROUP_SIZE, total - start) }, (_, slot) => {
    const offset = (start + slot) * partSize;
    return gzip.subarray(offset, offset + partSize);
  });
  return createParityShard(data, parity % MAX_PARITY, partSize);
}

export function encodeOpticalFrame(transfer, index) {
  const { length, profile, frameCount, digest, format } = transfer;
  if (!Number.isInteger(index) || index < 0 || index >= frameCount) throw new RangeError('Nomor QR di luar transfer.');
  const payload = opticalPayload(transfer, index);
  const profileOffset = 8 + format.indexBytes;
  const crcOffset = profileOffset + 33;
  const headerSize = crcOffset + 4;
  const bytes = new Uint8Array(headerSize + payload.length);
  const header = new DataView(bytes.buffer);
  bytes.set(format.magic);
  header.setUint32(4, length);
  if (format.indexBytes === 4) header.setUint32(8, index);
  else header.setUint16(8, index);
  header.setUint8(profileOffset, profile);
  bytes.set(digest, profileOffset + 1);
  header.setUint32(crcOffset, crc32(bytes.subarray(0, crcOffset), payload));
  bytes.set(payload, headerSize);
  return bytes;
}

function decodeFrame(bytes) {
  const format = getOpticalFormat(bytes);
  if (!format) return null;
  const profileOffset = 8 + format.indexBytes;
  const crcOffset = profileOffset + 33;
  const headerSize = crcOffset + 4;
  if (bytes.length <= headerSize) return null;
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = header.getUint32(4);
  const profile = header.getUint8(profileOffset);
  const index = format.indexBytes === 4 ? header.getUint32(8) : header.getUint16(8);
  if (!length || length > format.gzipLimit || !QR_PROFILES[profile]) return null;
  const transfer = layout(length, profile);
  const { total, frameCount, partSize } = transfer;
  const payload = bytes.subarray(headerSize);
  const expected = index < total ? Math.min(partSize, length - index * partSize) : partSize;
  if (index >= frameCount || payload.length !== expected ||
      crc32(bytes.subarray(0, crcOffset), payload) !== header.getUint32(crcOffset)) return null;
  return { transfer, index, payload, format, digest: bytes.subarray(profileOffset + 1, crcOffset) };
}

class OpticalReceiver {
  transfer;
  parts = new Set();
  groups = new Map();
  restoration;

  store(index, payload) {
    const { gzip, partSize } = this.transfer;
    const stored = gzip.subarray(index * partSize, (index + 1) * partSize);
    stored.set(payload.subarray(0, stored.length));
    this.parts.add(index);
    return stored;
  }

  add(bytes) {
    const frame = decodeFrame(bytes);
    if (!frame) return 'invalid';
    const { index, payload, digest, format } = frame;
    this.transfer ??= { ...frame.transfer, digest: digest.slice(), format, gzip: new Uint8Array(frame.transfer.length) };
    const { total, length, profile } = this.transfer;
    if (format !== this.transfer.format || length !== frame.transfer.length || profile !== frame.transfer.profile ||
        !sameBytes(digest, this.transfer.digest)) return 'other';
    if (this.count === total) return 'duplicate';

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
      group.data[slot] = this.store(index, payload);
      group.count++;
    } else {
      const slot = (index - total) % MAX_PARITY;
      if (group.checks.has(slot)) return 'duplicate';
      group.checks.set(slot, payload.slice());
    }

    if (group.count < groupSize && group.count + group.checks.size >= groupSize) {
      for (const [slot, recovered] of recoverData(group.data, group.checks)) {
        this.store(start + slot, recovered);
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
    const { gzip, digest, format } = this.transfer;
    this.restoration ??= decompressArchive(gzip, digest, format.archiveLimit).then(readArchive).then((project) => {
      this.transfer.gzip = undefined;
      this.groups.clear();
      return project;
    });
    return this.restoration;
  }
}

export class TransferReceiver {
  receiver;

  add(bytes) {
    if (this.receiver) return this.receiver.add(bytes);
    const receiver = getOpticalFormat(bytes) ? new OpticalReceiver() : new LegacyReceiver();
    const result = receiver.add(bytes);
    if (result !== 'invalid') this.receiver = receiver;
    return result;
  }

  get total() { return this.receiver?.total ?? 0; }
  get count() { return this.receiver?.count ?? 0; }
  get complete() { return this.total > 0 && this.count === this.total; }
  get identity() {
    const transfer = this.receiver?.transfer;
    if (transfer) return { digest: transfer.digest, profile: transfer.profile };
  }

  missingRanges() { return this.receiver?.missingRanges() ?? ''; }
  restore() { return this.receiver.restore(); }
}
