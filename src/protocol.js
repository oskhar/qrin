export const PART_SIZE = 512;
export const HEADER_SIZE = 52;
export const GZIP_LIMIT = 4 * 1024 * 1024;
export const JSON_LIMIT = 16 * 1024 * 1024;
export const PROJECT_FILE_LIMIT = 100 * 1024 * 1024;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const magic = encoder.encode('QRN1');
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) {
    crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return crc;
});

export const encodeUtf8 = (text) => encoder.encode(text);
export const decodeUtf8 = (bytes) => decoder.decode(bytes);
export const isGitMetadata = (name) => {
  const lower = name.toLowerCase();
  return lower === '.git' || lower === '.gitlab' || lower === '.gitlab-ci.yml';
};

export function validateName(name) {
  if (typeof name !== 'string' || !name || name === '.' || name === '..' ||
      /[\/\\\u0000\uD800-\uDFFF]/u.test(name) || /^[a-z]:/i.test(name) || isGitMetadata(name)) {
    throw new Error('Nama file atau folder tidak valid.');
  }
}

function isBase64(value) {
  return typeof value === 'string' && value.length % 4 === 0 &&
    !/[^A-Za-z0-9+/]/.test(value.replace(/={1,2}$/, ''));
}

export function validateProjectPaths(project) {
  if (!project || typeof project !== 'object' || !Array.isArray(project.files) || !project.files.length) {
    throw new Error('Daftar file proyek tidak valid atau kosong.');
  }
  validateName(project.root);
  const filePaths = new Set();
  const directories = new Set();
  for (const file of project.files) {
    if (!file || typeof file.path !== 'string') {
      throw new Error('Path atau isi file proyek tidak valid.');
    }
    const segments = file.path.split('/');
    segments.forEach(validateName);
    if (filePaths.has(file.path) || directories.has(file.path)) {
      throw new Error(`Path ganda atau konflik file dan folder pada ${file.path}.`);
    }
    filePaths.add(file.path);
    let directory = '';
    for (const segment of segments.slice(0, -1)) {
      directory = directory ? `${directory}/${segment}` : segment;
      if (filePaths.has(directory)) {
        throw new Error(`Konflik file dan folder pada ${directory}.`);
      }
      directories.add(directory);
    }
  }
  return project;
}

export function validateProject(project) {
  validateProjectPaths(project);
  for (const { path, text, base64 } of project.files) {
    const validContent = base64 === undefined
      ? typeof text === 'string' && !/[\u0000\uD800-\uDFFF]/u.test(text)
      : text === undefined && isBase64(base64);
    if (!validContent) throw new Error(`Isi file proyek tidak valid. ${path}`);
  }
  return project;
}

export function sameBytes(first, second) {
  return first.length === second.length && first.every((byte, index) => byte === second[index]);
}

export function crc32(...chunks) {
  let crc = 0xffffffff;
  for (const bytes of chunks) {
    for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export async function sha256(bytes) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Verifikasi SHA-256 memerlukan browser modern. Coba buka halaman melalui localhost atau HTTPS.');
  }
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

async function readChunks(stream, limit, message) {
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        throw new Error(message);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return { chunks, size };
}

async function readLimited(stream, limit, message) {
  const { chunks, size } = await readChunks(stream, limit, message);
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export async function compressProject(blob, { archiveLimit = JSON_LIMIT, gzipLimit = GZIP_LIMIT } = {}) {
  if (blob.size > archiveLimit) {
    throw new Error(`Data proyek melebihi batas ${Math.floor(archiveLimit / 1024 ** 2)} MiB sebelum kompresi.`);
  }
  if (typeof CompressionStream !== 'function') throw new Error('Browser ini belum mendukung kompresi gzip.');
  const stream = blob.stream().pipeThrough(new CompressionStream('gzip'));
  return readLimited(stream, gzipLimit, `Data proyek melebihi batas ${Math.floor(gzipLimit / 1024 ** 2)} MiB setelah kompresi.`);
}

async function verifiedGzipStream(gzip, digest) {
  if (!sameBytes(digest, await sha256(gzip))) throw new Error('Verifikasi SHA-256 gagal.');
  if (typeof DecompressionStream !== 'function') throw new Error('Browser ini belum mendukung dekompresi gzip.');
  let offset = 0;
  const stream = new ReadableStream({
    pull(controller) {
      const chunk = gzip.subarray(offset, offset + 64 * 1024);
      controller.enqueue(chunk);
      offset += chunk.length;
      if (offset === gzip.length) controller.close();
    },
  });
  return stream.pipeThrough(new DecompressionStream('gzip'));
}

async function decompressProject(gzip, digest) {
  const stream = await verifiedGzipStream(gzip, digest);
  return readLimited(stream, JSON_LIMIT, 'Data hasil dekompresi melebihi batas 16 MiB.');
}

export async function decompressArchive(gzip, digest, archiveLimit) {
  const stream = await verifiedGzipStream(gzip, digest);
  const message = `Data hasil dekompresi melebihi batas ${Math.floor(archiveLimit / 1024 ** 2)} MiB.`;
  const { chunks } = await readChunks(stream, archiveLimit, message);
  return new Blob(chunks);
}

export async function prepareTransfer(project) {
  const data = encodeUtf8(JSON.stringify(validateProject(project)));
  const gzip = await compressProject(new Blob([data]));
  const digest = await sha256(gzip);
  return { gzip, digest, total: Math.ceil(gzip.length / PART_SIZE) };
}

export function encodePart(transfer, index) {
  const { gzip, digest, total } = transfer;
  if (!Number.isInteger(index) || index < 0 || index >= total) throw new RangeError('Nomor bagian di luar transfer.');
  const payload = gzip.subarray(index * PART_SIZE, (index + 1) * PART_SIZE);
  const bytes = new Uint8Array(HEADER_SIZE + payload.length);
  const header = new DataView(bytes.buffer);
  bytes.set(magic);
  header.setUint32(4, index);
  header.setUint32(8, total);
  header.setUint32(12, gzip.length);
  bytes.set(digest, 16);
  header.setUint32(48, crc32(bytes.subarray(0, 48), payload));
  bytes.set(payload, HEADER_SIZE);
  return bytes;
}

export function decodePart(bytes) {
  if (bytes.length <= HEADER_SIZE || bytes.length > HEADER_SIZE + PART_SIZE ||
      !sameBytes(bytes.subarray(0, 4), magic)) return null;
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const index = header.getUint32(4);
  const total = header.getUint32(8);
  const length = header.getUint32(12);
  if (length === 0 || length > GZIP_LIMIT || total !== Math.ceil(length / PART_SIZE) || index >= total) return null;
  const payload = bytes.subarray(HEADER_SIZE);
  if (payload.length !== Math.min(PART_SIZE, length - index * PART_SIZE) ||
      header.getUint32(48) !== crc32(bytes.subarray(0, 48), payload)) return null;
  return { index, total, length, digest: bytes.subarray(16, 48), payload };
}

export function formatMissingRanges(total, parts) {
  const ranges = [];
  for (let start = 0; start < total;) {
    if (parts.has(start)) {
      start++;
      continue;
    }
    let end = start;
    while (end + 1 < total && !parts.has(end + 1)) end++;
    ranges.push(start === end ? String(start + 1) : `${start + 1}-${end + 1}`);
    start = end + 1;
  }
  return ranges.join(', ');
}

export class Receiver {
  transfer = null;
  parts = new Map();

  add(bytes) {
    const part = decodePart(bytes);
    if (!part) return 'invalid';
    if (!this.transfer) {
      const { length, total, digest } = part;
      this.transfer = { length, total, digest: digest.slice() };
    }
    const { length, total, digest } = this.transfer;
    if (part.length !== length || part.total !== total || !sameBytes(part.digest, digest)) return 'other';
    const previous = this.parts.get(part.index);
    if (previous) {
      if (sameBytes(part.payload, previous)) return 'duplicate';
      this.parts.delete(part.index);
      return 'conflict';
    }
    this.parts.set(part.index, part.payload.slice());
    return 'added';
  }

  get total() { return this.transfer?.total ?? 0; }
  get count() { return this.parts.size; }
  get complete() { return this.total > 0 && this.count === this.total; }

  missingRanges() {
    return formatMissingRanges(this.total, this.parts);
  }

  async restore() {
    if (!this.complete) throw new Error('Masih ada bagian yang belum diterima.');
    const { length, digest } = this.transfer;
    const gzip = new Uint8Array(length);
    for (const [index, payload] of this.parts) gzip.set(payload, index * PART_SIZE);
    const data = await decompressProject(gzip, digest);
    return validateProject(JSON.parse(decodeUtf8(data)));
  }
}
