import { collectProject } from './source.js';
import { encodePart, prepareTransfer } from './protocol.js';
import { createMatrix, drawMatrix } from './qr-encoder.js';
import { parseRanges } from './ranges.js';
import { byId, count, describeDuration, describeSize, showMessage } from './ui.js';

const folderInput = byId('folder');
const pick = byId('pick');
const play = byId('play');
const speed = byId('speed');
const ranges = byId('ranges');
const stage = byId('qr-stage');
const canvas = byId('qr');

let transfer;
let playback;
let position = 0;
let running = false;
let timer;
let matrix;
let qrVersion;
let displayedIndex = -1;

function setDisplayStatus(text) {
  byId('display-status').textContent = text;
}

function setTransferControls(enabled) {
  play.disabled = !enabled;
  ranges.disabled = !enabled;
  byId('replay-button').disabled = !enabled;
}

function stopTimer() {
  clearTimeout(timer);
  running = false;
}

function clearTransfer() {
  stopTimer();
  transfer = undefined;
  playback = undefined;
  position = 0;
  matrix = undefined;
  qrVersion = undefined;
  displayedIndex = -1;
  canvas.hidden = true;
  byId('placeholder').hidden = false;
  byId('frame').textContent = '—';
  byId('summary').hidden = true;
  byId('skipped').hidden = true;
  play.textContent = 'Mulai tayang';
  ranges.value = '';
  setTransferControls(false);
}

function updateSpeed() {
  byId('speed-value').textContent = `${speed.value} QR/detik`;
  if (transfer) byId('duration').textContent = describeDuration(Math.ceil(transfer.total / Number(speed.value)));
}

function updateSkipped(skipped) {
  const reasons = [
    [skipped.ignored, 'aturan .gitignore'],
    [skipped.git, 'metadata .git'],
    [skipped.binary, 'nonteks'],
    [skipped.symlink, 'symlink']
  ].filter(([amount]) => amount > 0);
  const text = reasons.length
    ? `Dilewati ${reasons.map(([amount, reason]) => `${count(amount)} ${reason}`).join(', ')}.`
    : 'Semua file yang ditemukan lolos filter.';
  byId('skipped').textContent = text;
  byId('skipped').hidden = false;
}

function sizeCanvas() {
  if (!matrix) return;
  const modules = matrix.size + 8;
  const width = Math.max(modules, Math.min(stage.clientWidth - 18, stage.clientHeight - 18));
  const cssScale = Math.max(1, Math.floor(width / modules));
  const pixelScale = Math.max(3, Math.round(cssScale * window.devicePixelRatio));
  canvas.style.setProperty('--qr-size', `${modules * cssScale}px`);
  drawMatrix(canvas, matrix, pixelScale);
}

function showFrame() {
  const index = playback.indices[position];
  if (index !== displayedIndex) {
    matrix = createMatrix(encodePart(transfer, index), qrVersion);
    sizeCanvas();
    displayedIndex = index;
  }
  byId('frame').textContent = `${count(index + 1)} / ${count(transfer.total)}`;
  byId('placeholder').hidden = true;
  canvas.hidden = false;
}

function scheduleFrame() {
  clearTimeout(timer);
  if (!running) return;
  timer = setTimeout(() => {
    position = (position + 1) % playback.indices.length;
    showFrame();
    scheduleFrame();
  }, 1000 / Number(speed.value));
}

function startPlayback() {
  showFrame();
  running = true;
  play.textContent = 'Jeda tayang';
  setDisplayStatus(playback.targeted
    ? `Mengulang ${count(playback.indices.length)} bagian pilihan.`
    : 'Menayangkan semua bagian secara berulang.');
  scheduleFrame();
}

pick.addEventListener('click', () => {
  if (!('webkitdirectory' in folderInput)) {
    showMessage('Browser ini belum mendukung pemilihan folder. Buka file ini di browser desktop seperti Chrome atau Edge.', true);
    return;
  }
  folderInput.value = '';
  folderInput.click();
});

folderInput.addEventListener('change', async () => {
  const selection = Array.from(folderInput.files);
  clearTransfer();
  pick.disabled = true;
  const selectedRoot = selection[0]?.webkitRelativePath.split('/')[0];
  byId('folder-name').textContent = selectedRoot || 'Belum ada folder';
  setDisplayStatus('Menyiapkan data proyek.');
  showMessage('Membaca file dan menerapkan .gitignore.');
  try {
    const { project, skipped } = await collectProject(selection);
    updateSkipped(skipped);
    if (!project) throw new Error('Folder ini tidak memiliki file teks yang bisa dikirim.');
    const prepared = await prepareTransfer(project);
    const firstMatrix = createMatrix(encodePart(prepared, 0));
    qrVersion = (firstMatrix.size - 17) / 4;
    transfer = prepared;
    byId('file-count').textContent = count(project.files.length);
    byId('size').textContent = describeSize(transfer.gzip.length);
    byId('total').textContent = count(transfer.total);
    byId('summary').hidden = false;
    updateSpeed();
    setTransferControls(true);
    setDisplayStatus('Siap. Buka penerima sebelum mulai tayang.');
    showMessage();
  } catch (error) {
    setDisplayStatus('Pilih folder untuk menyiapkan QR.');
    showMessage(error.message, true);
  } finally {
    pick.disabled = false;
  }
});

play.addEventListener('click', () => {
  if (!transfer) return;
  if (running) {
    stopTimer();
    play.textContent = 'Lanjut tayang';
    setDisplayStatus('Tayangan dijeda. QR saat ini masih bisa dipindai.');
    return;
  }
  if (!playback) {
    playback = { indices: Array.from({ length: transfer.total }, (_, index) => index), targeted: false };
  }
  showMessage();
  startPlayback();
});

byId('replay').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!transfer) return;
  try {
    const value = ranges.value.trim();
    const indices = value
      ? parseRanges(value, transfer.total)
      : Array.from({ length: transfer.total }, (_, index) => index);
    playback = { indices, targeted: Boolean(value) };
    position = 0;
    showMessage();
    startPlayback();
  } catch (error) {
    showMessage(error.message, true);
  }
});

speed.addEventListener('input', () => {
  updateSpeed();
  scheduleFrame();
});
new ResizeObserver(sizeCanvas).observe(stage);
