import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { BlobReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js/lib/zip-core-native.js';
import {
  crc32, decodePart, decodeUtf8, encodePart, encodeUtf8, GZIP_LIMIT, HEADER_SIZE, JSON_LIMIT,
  PART_SIZE, prepareTransfer, PROJECT_FILE_LIMIT, Receiver, validateProject
} from '../src/protocol.js';
import { encodeOpticalFrame, playbackOrder, prepareOpticalTransfer, prepareTextTransfer, QR_PROFILES, TransferReceiver } from '../src/optical.js';
import { collectProject, replaceUnreadable } from '../src/source.js';
import { createMatrix, drawMatrix } from '../src/qr-encoder.js';
import { createDecoder, decodeImage } from '../src/qr-decoder.js';
import { createZip, saveProject } from '../src/export.js';
import { parseRanges } from '../src/ranges.js';
import { decodeReplayRequest, encodeReplayRequest } from '../src/replay-qr.js';

function file(path, data, type = '') {
  return Object.assign(new Blob([data], { type }), { webkitRelativePath: `proyek/${path}` });
}

test('filter .gitignore bertingkat mengikuti hasil Git, termasuk induk yang dimasukkan kembali', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'qrin-git-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', root]);
  const fixtures = {
    '.gitignore': '\ufeff*.log\r\nblocked/\r\npkg/open/\r\nsecret.txt\r\n/root.txt\r\n\\#catatan\r\nspasi\\ \r\n??.tmp\r\n',
    'root.txt': '',
    '#catatan': '',
    'spasi ': '',
    'é.tmp': '',
    '漢.tmp': '',
    'blocked/.gitignore': '!wanted.txt\n',
    'blocked/wanted.txt': '',
    'pkg/.gitignore': '!open/\n!secret.txt\n/cache/\n*.snap\n!keep.log\n',
    'pkg/open/file.txt': '',
    'pkg/open/bad.log': '',
    'pkg/keep.log': '',
    'pkg/root.txt': '',
    'pkg/sub/keep.log': '',
    'pkg/sub/secret.txt': '',
    'pkg/cache/nested.txt': '',
    'pkg/sub/cache/nested.txt': '',
    'pkg/sub/file.snap': '',
    'lib[1]/.gitignore': 'tmp/\n!ok.log\n',
    'lib[1]/child/tmp/file.txt': '',
    'lib[1]/child/ok.log': '',
    'lib1/child/tmp/file.txt': '',
    'lib1/child/ok.log': '',
    'BESAR.LOG': '',
  };
  for (const [path, contents] of Object.entries(fixtures)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), contents);
  }
  execFileSync('git', ['-C', root, 'add', '-f', 'root.txt']);
  const ignored = execFileSync('git', [
    '-C', root, '-c', 'core.excludesFile=/dev/null', '-c', 'core.ignoreCase=false',
    'check-ignore', '--no-index', '-z', '--stdin',
  ], { input: `${Object.keys(fixtures).join('\0')}\0`, encoding: 'utf8' }).split('\0');
  const { project, skipped } = await collectProject([
    ...Object.entries(fixtures).map(([path, contents]) => file(path, contents)),
    file('.git/config', 'excluded'), file('worktree/.git', 'excluded'), file('raw.bin', Uint8Array.of(0, 255)),
    file('invalid.txt', Uint8Array.of(0xc3, 0x28)), file('link.txt', '', 'inode/symlink'),
  ]);
  assert.deepEqual(project.files.map(({ path }) => path), Object.keys(fixtures).filter((path) => !ignored.includes(path)).sort());
  assert.deepEqual(skipped, { git: 2, ignored: ignored.length - 1, binary: 2, symlink: 1 });
});

test('checksum standar, urutan acak, duplikat, bagian rusak dan transfer berbeda', async () => {
  const text = Array.from({ length: 150 }, (_, index) => createHash('sha256').update(String(index)).digest('hex')).join('\r\n');
  const project = { root: 'proyek', files: [
    { path: 'src/☕️.txt ', text: '\ufeffBaris pertama\r\n' + text },
    { path: 'kosong.txt', text: '' }
  ] };
  const transfer = await prepareTransfer(project);
  const parts = Array.from({ length: transfer.total }, (_, index) => encodePart(transfer, index));
  assert.ok(parts.length >= 6);
  assert.equal(crc32(encodeUtf8('123456789')), 0xcbf43926);
  assert.equal(decodePart(parts[0]).payload.length, PART_SIZE);
  const receiver = new TransferReceiver();
  assert.equal(receiver.add(parts[3]), 'added');
  assert.equal(receiver.add(parts[3]), 'duplicate');
  assert.equal(receiver.missingRanges(), `1-3, 5-${parts.length}`);

  const other = await prepareTransfer({ ...project, root: 'berbeda' });
  assert.equal(receiver.add(encodePart(other, 0)), 'other');
  const damaged = parts[0].slice();
  damaged[HEADER_SIZE] ^= 1;
  assert.equal(receiver.add(damaged), 'invalid');
  assert.equal(receiver.add(parts[0].slice(0, -1)), 'invalid');
  assert.equal(receiver.count, 1);

  const conflict = parts[3].slice();
  conflict[HEADER_SIZE] ^= 1;
  new DataView(conflict.buffer).setUint32(48, crc32(conflict.subarray(0, 48), conflict.subarray(HEADER_SIZE)));
  assert.equal(receiver.add(conflict), 'conflict');
  assert.equal(receiver.count, 0);
  for (const part of parts.toReversed()) receiver.add(part);
  assert.equal(receiver.missingRanges(), '');
  assert.deepEqual(await receiver.restore(), project);

  const zip = new ZipReader(new BlobReader(await createZip(project)), { useWebWorkers: false });
  const entries = new Map((await zip.getEntries()).map((entry) => [entry.filename, entry]));
  for (const { path, text: original } of project.files) {
    const entry = entries.get(`proyek/${path}`);
    assert.ok(entry);
    const bytes = await entry.getData(new Uint8ArrayWriter());
    assert.deepEqual(bytes, encodeUtf8(original));
  }
  assert.equal(decodeUtf8(encodeUtf8(project.files[0].text)), project.files[0].text);
  await zip.close();
});

test('mode lengkap mempertahankan byte gambar di ZIP pengirim dan hasil pindai', async () => {
  const image = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0, 0xff);
  const fixtures = [
    file('.gitignore', 'private/\n'),
    file('src/index.txt', '\ufeffHalo\r\n'),
    file('img/logo.png', image, 'image/png'),
    file('kosong', ''),
    file('private/hidden.png', image),
    file('.git/config', 'metadata'),
    file('link.png', '', 'inode/symlink'),
  ];

  const { project: textOnly } = await collectProject(fixtures);
  assert.deepEqual(textOnly.files.map(({ path }) => path), ['.gitignore', 'kosong', 'src/index.txt']);

  const { project, skipped } = await collectProject(fixtures, { includeAll: true });
  assert.deepEqual(skipped, { git: 1, ignored: 1, binary: 0, symlink: 1 });
  const transfer = await prepareOpticalTransfer(project, 1);
  const receiver = new TransferReceiver();
  for (const index of playbackOrder(transfer)) receiver.add(encodeOpticalFrame(transfer, index));

  for (const source of [project, await receiver.restore()]) {
    const zip = new ZipReader(new BlobReader(await createZip(source)), { useWebWorkers: false });
    try {
      const entries = await zip.getEntries();
      assert.deepEqual(entries.map(({ filename }) => filename), [
        'proyek/.gitignore', 'proyek/img/logo.png', 'proyek/kosong', 'proyek/src/index.txt',
      ]);
      for (const entry of entries) {
        const original = fixtures.find(({ webkitRelativePath }) => webkitRelativePath === entry.filename);
        assert.deepEqual(await entry.getData(new Uint8ArrayWriter()), new Uint8Array(await original.arrayBuffer()));
      }
    } finally {
      await zip.close();
    }
  }
});

test('log yang ditempel dipulihkan sebagai teks dengan baris dan spasi asli', async () => {
  const lines = Array.from({ length: 64 }, (_, index) => createHash('sha256').update(String(index)).digest('hex'));
  const log = `  ERROR ⛔ <node>\r\n\tStack trace\n\n${lines.join('\n')}\n  `;
  await assert.rejects(prepareTextTransfer('', 0), /Masukkan teks/);
  const transfer = await prepareTextTransfer(log, 0);
  assert.ok(transfer.total > 1);

  const receiver = new TransferReceiver();
  for (const index of playbackOrder(transfer).reverse()) {
    if (index !== 0) receiver.add(encodeOpticalFrame(transfer, index));
  }
  assert.ok(receiver.complete);
  assert.deepEqual(await receiver.restore(), { text: log });
});

test('file lengkap yang melebihi batas QR tetap bisa masuk ZIP lokal', async () => {
  const chunk = new Blob([new Uint8Array(1024 * 1024)]);
  const contents = new Blob([...Array(PROJECT_FILE_LIMIT / chunk.size).fill(chunk), Uint8Array.of(255)]);
  const { project } = await collectProject([file('besar.bin', contents)], { includeAll: true });
  await assert.rejects(prepareOpticalTransfer(project, 1), /100 MiB/);
  const zip = new ZipReader(new BlobReader(await createZip(project)), { useWebWorkers: false });
  try {
    const [entry] = await zip.getEntries();
    assert.equal(entry.filename, 'proyek/besar.bin');
    assert.equal(entry.uncompressedSize, contents.size);
  } finally {
    await zip.close();
  }
});

test('QRN3 menerima tepat 100 MiB dan nomor bingkai di atas 65535', async () => {
  const chunk = new Blob(['x'.repeat(1024 * 1024)]);
  const contents = new Blob(Array(PROJECT_FILE_LIMIT / chunk.size).fill(chunk));
  const { project } = await collectProject([file('besar.txt', contents)]);
  const transfer = await prepareOpticalTransfer(project, 0);
  assert.equal(decodeUtf8(encodeOpticalFrame(transfer, 0).subarray(0, 4)), 'QRN3');
  const receiver = new TransferReceiver();
  for (const index of playbackOrder(transfer)) receiver.add(encodeOpticalFrame(transfer, index));
  const [restored] = (await receiver.restore()).files;
  assert.equal(restored.path, 'besar.txt');
  assert.equal(restored.blob.size, PROJECT_FILE_LIMIT);
  assert.equal(await restored.blob.slice(-8).text(), 'xxxxxxxx');

  const largeIndex = 65536;
  const length = (largeIndex + 1) * transfer.partSize;
  const wideFrame = encodeOpticalFrame({
    ...transfer, length, gzip: new Uint8Array(length), total: largeIndex + 1,
    frameCount: largeIndex + 1 + Math.ceil((largeIndex + 1) / 2),
  }, largeIndex);
  const wideReceiver = new TransferReceiver();
  assert.equal(wideReceiver.add(wideFrame), 'added');
  assert.equal(wideReceiver.missingRanges(), '1-65536');
});

test('1 MiB pulih dalam satu putaran cepat dengan QR hilang dan CRC rusak', async () => {
  const original = randomBytes(1024 * 1024);
  const transfer = await prepareOpticalTransfer({ root: 'proyek', files: [
    { path: 'foto.bin', blob: new Blob([original]) },
    { path: 'README.txt', text: '\ufeffHalo\r\n' },
  ] }, 1);
  const order = playbackOrder(transfer);
  const damaged = encodeOpticalFrame(transfer, order[0]);
  damaged[damaged.length - 1] ^= 1;
  assert.equal(order.length, transfer.frameCount);
  assert.equal(new Set(order).size, order.length);
  assert.ok(order.length / QR_PROFILES[1].speed < 50);

  const receiver = new TransferReceiver();
  assert.equal(receiver.add(damaged), 'invalid');
  assert.equal(receiver.total, 0);
  for (const [position, index] of order.entries()) {
    if (position % 8 !== 0 && (position < 38 || position >= 50)) receiver.add(encodeOpticalFrame(transfer, index));
  }
  assert.equal(receiver.missingRanges(), '');
  const restored = await receiver.restore();
  assert.deepEqual(Buffer.from(await restored.files[0].blob.arrayBuffer()), original);
  assert.deepEqual(new Uint8Array(await restored.files[1].blob.arrayBuffer()), encodeUtf8('\ufeffHalo\r\n'));

  const replay = new TransferReceiver();
  for (const index of order) {
    if (index >= 9) replay.add(encodeOpticalFrame(transfer, index));
  }
  assert.equal(replay.missingRanges(), '1-9');
  replay.add(encodeOpticalFrame(transfer, 0));
  assert.ok(replay.complete);
  assert.deepEqual(Buffer.from(await (await replay.restore()).files[0].blob.arrayBuffer()), original);
});

function encodedTransfer(gzip, digest = createHash('sha256').update(gzip).digest()) {
  const transfer = { gzip, total: Math.ceil(gzip.length / PART_SIZE), digest };
  const receiver = new Receiver();
  for (let index = 0; index < transfer.total; index++) {
    receiver.add(encodePart(transfer, index));
  }
  return receiver;
}

test('batas transfer dan hasil dekompresi, SHA-256, serta validasi path', async () => {
  const invalidPaths = ['../file', './file', '/file', 'file//a', 'C:/file', 'a\\b', '.git/config', 'a\0b'];
  for (const path of invalidPaths) {
    assert.throws(() => validateProject({ root: 'proyek', files: [{ path, text: '' }] }));
  }
  for (const paths of [['a', 'a/b'], ['a/b', 'a'], ['a', 'a']]) {
    assert.throws(() => validateProject({ root: 'proyek', files: paths.map((path) => ({ path, text: '' })) }));
  }
  for (const data of [{ base64: 'x' }, { base64: 'A!==' }, { base64: 'AAAA', text: '' }]) {
    assert.throws(() => validateProject({ root: 'proyek', files: [{ path: 'logo.png', ...data }] }), /tidak valid/);
  }
  const receiver = encodedTransfer(gzipSync('data'), new Uint8Array(32));
  await assert.rejects(receiver.restore(), /SHA-256/);
  await assert.rejects(encodedTransfer(gzipSync(Buffer.alloc(JSON_LIMIT + 1))).restore(), /16 MiB/);
  await assert.rejects(prepareTransfer({ root: 'proyek', files: [{ path: 'besar', text: 'a'.repeat(JSON_LIMIT) }] }), /16 MiB/);
  const oversizedHeader = encodePart({ gzip: new Uint8Array(GZIP_LIMIT + 1), total: 8193, digest: new Uint8Array(32) }, 0);
  assert.equal(decodePart(oversizedHeader), null);
});

test('pemindai WebAssembly membaca QR padat dan pemindai cadangan membaca QR lama', async () => {
  const canvas = {
    getContext() {
      const canvas = this;
      let shade;
      return {
        set fillStyle(color) { shade = color === '#fff' ? 255 : 0; },
        fillRect(x, y, width, height) {
          canvas.data ??= new Uint8ClampedArray(canvas.width * canvas.height * 4);
          for (let row = y; row < y + height; row++) {
            const start = (row * canvas.width + x) * 4;
            canvas.data.fill(shade, start, start + width * 4);
            for (let alpha = start + 3; alpha < start + width * 4; alpha += 4) canvas.data[alpha] = 255;
          }
        }
      };
    }
  };
  const bytes = Uint8Array.from({ length: HEADER_SIZE + PART_SIZE }, (_, index) => (index * 31) & 255);
  drawMatrix(canvas, createMatrix(bytes), 5);
  assert.deepEqual(decodeImage(canvas), bytes);

  canvas.data = undefined;
  const dense = Uint8Array.from({ length: 47 + QR_PROFILES[1].partSize }, (_, index) => (index * 31) & 255);
  drawMatrix(canvas, createMatrix(dense, undefined, QR_PROFILES[1].correction), 3);
  const wasm = await readFile(new URL(import.meta.resolve('zxing-wasm/reader/zxing_reader.wasm')));
  const decode = await createDecoder(wasm);
  assert.deepEqual(await decode(canvas), dense);
});

test('rentang penggunaan ulang dinormalisasi dan divalidasi', () => {
  assert.deepEqual(parseRanges('3, 1-4, 8 10', 10), [0, 1, 2, 3, 7, 9]);
  for (const value of ['0', '1-20', '4-3', 'a', '1-']) assert.throws(() => parseRanges(value, 10));
});

test('QR tayang ulang membawa bagian yang terlewat dan hanya berlaku untuk transfer yang sama', async () => {
  const project = { root: 'proyek', files: [{ path: 'a.bin', blob: new Blob([randomBytes(10000)]) }] };
  const transfer = await prepareOpticalTransfer(project, 1);
  const receiver = new TransferReceiver();
  receiver.add(encodeOpticalFrame(transfer, 1));
  const request = encodeReplayRequest(receiver.identity, receiver.missingRanges());
  assert.equal(decodeReplayRequest(request, transfer), '1, 3-4');
  assert.equal(decodeReplayRequest(encodeOpticalFrame(transfer, 0), transfer), null);
  assert.throws(() => decodeReplayRequest(request, { ...transfer, profile: 0 }), /transfer lain/);
  assert.throws(() => decodeReplayRequest(request, { ...transfer, digest: randomBytes(32) }), /transfer lain/);
  assert.throws(() => decodeReplayRequest(encodeReplayRequest(transfer, '5'), transfer), /antara 1 dan 4/);
});

test('ekspor folder memakai path apa adanya dan menolak root yang sudah ada', async () => {
  const root = await mkdtemp(join(tmpdir(), 'qrin-save-'));
  const createHandle = (fullPath) => ({
    name: fullPath.split('/').at(-1),
    async getDirectoryHandle(name, { create } = {}) {
      const path = join(fullPath, name);
      if (create) await mkdir(path);
      else {
        try {
          if (!(await stat(path)).isDirectory()) throw new DOMException('', 'TypeMismatchError');
        }
        catch (error) {
          if (error.code === 'ENOENT') throw new DOMException('', 'NotFoundError');
          throw error;
        }
      }
      return createHandle(path);
    },
    async getFileHandle(name, { create } = {}) {
      if (!create) throw new DOMException('', 'NotFoundError');
      return {
        async createWritable() {
          return {
            write: async (data) => writeFile(join(fullPath, name), data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data),
            close: async () => {},
          };
        }
      };
    }
  });
  try {
    const project = { root: 'proyek', files: [
      { path: 'src/a.txt', text: '\ufeffisi\r\n' },
      { path: 'img/logo.png', base64: 'AP8=' },
      { path: 'img/banner.png', blob: new Blob([Uint8Array.of(255, 0)]) },
    ] };
    await saveProject(project, createHandle(root));
    assert.deepEqual(new Uint8Array(await readFile(join(root, 'proyek/src/a.txt'))), encodeUtf8(project.files[0].text));
    assert.deepEqual(new Uint8Array(await readFile(join(root, 'proyek/img/logo.png'))), Uint8Array.of(0, 255));
    assert.deepEqual(new Uint8Array(await readFile(join(root, 'proyek/img/banner.png'))), Uint8Array.of(255, 0));
    const existingDestination = { getDirectoryHandle: async () => ({}) };
    await assert.rejects(saveProject(project, existingDestination), /Sudah ada/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('interface Java UTF-8, Windows-1252 dan UTF-16 tetap identik setelah transfer', async () => {
  const source = '// café\r\npublic interface Service {}';
  const originals = [encodeUtf8(source), Buffer.from(source, 'latin1'), Buffer.from(source, 'utf16le')];
  const { project, skipped } = await collectProject([
    ...originals.map((bytes, i) => file(`soa/${i}/Service.java`, bytes)),
    file('binary.java', Uint8Array.of(0, 0, 0))
  ]);
  assert.equal(skipped.binary, 1);
  const transfer = await prepareOpticalTransfer(project, 0);
  const receiver = new TransferReceiver();
  for (const index of playbackOrder(transfer)) receiver.add(encodeOpticalFrame(transfer, index));
  const restored = await receiver.restore();
  assert.equal(restored.files.length, originals.length);
  for (const [i, entry] of restored.files.entries()) {
    assert.deepEqual(new Uint8Array(await entry.blob.arrayBuffer()), new Uint8Array(originals[i]));
  }
});

test('KR mencoba stream dan melaporkan path serta penyebab jika kedua metode gagal', async t => {
  const input = file('soa/Api.java', 'interface Api {}');
  input.arrayBuffer = async () => { throw new DOMException('locked', 'NotReadableError'); };
  input.stream = () => new Blob(['interface Api {}']).stream();
  t.mock.method(console, 'warn', () => {});
  const log = t.mock.method(console, 'error', () => {});
  const { project } = await collectProject([input]);
  assert.equal(project.files[0].text, 'interface Api {}');
  input.stream = () => { throw new Error('stream failed'); };
  for (const includeAll of [false, true]) {
    await assert.rejects(collectProject([input], { includeAll }), /soa\/Api.java.*NotReadableError.*stream failed/);
  }
  assert.equal(log.mock.callCount(), 2);
  assert.equal(JSON.parse(log.mock.calls[0].arguments[1]).path, input.webkitRelativePath);
});

test('KR membedakan file kosong dari file yang tidak ditemukan saat dibaca', async t => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  const input = file('src/Service.java', '');
  const { project } = await collectProject([input]);
  assert.equal(project.files[0].text, '');
  input.arrayBuffer = async () => { throw new DOMException('missing', 'NotFoundError'); };
  input.stream = () => { throw new TypeError('Failed to fetch'); };
  for (const includeAll of [false, true]) {
    await assert.rejects(collectProject([input], { includeAll }), error => {
      assert.ok(error.message.includes('C:\\proyek'));
      assert.ok(error.message.includes(input.webkitRelativePath));
      assert.equal(error.unreadable, input);
      assert.equal(error.cause.errors[0].name, 'NotFoundError');
      return true;
    });
  }
});

test('pemulihan file nol byte mempertahankan path asli dan isi salinan', async () => {
  const path = 'src/' + 'folder/'.repeat(32) + 'Service.java';
  const original = file(path, '');
  const copy = Object.assign(new Blob(['class Service {}']), { name: 'Service.java' });
  assert.throws(() => replaceUnreadable([original], original, { name: 'Other.java' }));
  const selection = replaceUnreadable([original], original, copy);
  for (const includeAll of [false, true]) {
    const { project } = await collectProject(selection, { includeAll });
    assert.equal(project.files[0].path, path);
    const entry = project.files[0];
    assert.equal(includeAll ? await entry.blob.text() : entry.text, 'class Service {}');
  }
});
