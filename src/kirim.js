import { collectProject } from './source.js';
import { encodeOpticalFrame, playbackOrder, prepareOpticalTransfer, QR_PROFILES } from './optical.js';
import { createMatrix, drawMatrix } from './qr-encoder.js';
import { parseRanges } from './ranges.js';
import { createZip } from './export.js';
import { byId, count, describeDuration, describeSize, downloadBlob, showMessage } from './ui.js';

const folderInput = byId('folder');
const pick = byId('pick');
const mode = byId('transfer-mode');
const zip = byId('zip');
const play = byId('play');
const speed = byId('speed');
const profile = byId('qr-profile');
const ranges = byId('ranges');
const stage = byId('qr-stage');
const canvas = byId('qr');
const fullscreen = byId('fullscreen');

let selection = [];
let zipProject;
let transfer;
let playback;
let position = 0;
let running = false;
let timer;
let deadline;
let matrix;
let qrVersion;
let displayedIndex = -1;

function setDisplayStatus(text) {
  byId('display-status').textContent = text;
}

function setTransferControls(enabled) {
  play.disabled = !enabled;
  fullscreen.disabled = !enabled;
  ranges.disabled = !enabled;
  byId('replay-button').disabled = !enabled;
}

function stopTimer() {
  clearTimeout(timer);
  running = false;
}

function clearTransfer() {
  stopTimer();
  zipProject = undefined;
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
  zip.disabled = true;
  for (const id of ['size', 'total', 'duration']) byId(id).textContent = '—';
  play.textContent = 'Mulai tayang';
  ranges.value = '';
  setTransferControls(false);
}

function updateSpeed() {
  byId('speed-value').textContent = `${speed.value} QR/detik`;
  if (transfer) byId('duration').textContent = describeDuration(Math.ceil(transfer.frameCount / Number(speed.value)));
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
  const dpr = window.devicePixelRatio;
  const pixelsPerModule = Math.max(1, Math.floor(width * dpr / modules));
  canvas.style.setProperty('--qr-size', `${modules * pixelsPerModule / dpr}px`);
}

function showFrame() {
  const index = playback.indices[position];
  if (index !== displayedIndex) {
    matrix = createMatrix(encodeOpticalFrame(transfer, index), qrVersion, QR_PROFILES[transfer.profile].correction);
    drawMatrix(canvas, matrix, 1);
    sizeCanvas();
    displayedIndex = index;
  }
  byId('frame').textContent = index < transfer.total
    ? `${count(index + 1)} / ${count(transfer.total)}`
    : `Cadangan ${count(index - transfer.total + 1)} / ${count(transfer.frameCount - transfer.total)}`;
  byId('placeholder').hidden = true;
  canvas.hidden = false;
}

function scheduleFrame(resetDeadline = false) {
  clearTimeout(timer);
  if (!running) return;
  const interval = 1000 / Number(speed.value);
  if (resetDeadline) deadline = performance.now() + interval;
  timer = setTimeout(() => {
    position = (position + 1) % playback.indices.length;
    showFrame();
    deadline += interval;
    if (deadline <= performance.now()) deadline = performance.now() + interval;
    scheduleFrame();
  }, Math.max(0, deadline - performance.now()));
}

function startPlayback() {
  showFrame();
  running = true;
  play.textContent = 'Jeda tayang';
  setDisplayStatus(playback.targeted
    ? `Mengulang ${count(playback.indices.length)} bagian pilihan.`
    : 'Menayangkan semua bagian secara berulang.');
  scheduleFrame(true);
}

pick.addEventListener('click', () => {
  if (!('webkitdirectory' in folderInput)) {
    showMessage('Browser ini belum mendukung pemilihan folder. Buka file ini di browser desktop seperti Chrome atau Edge.', true);
    return;
  }
  folderInput.value = '';
  folderInput.click();
});

async function prepareSelection() {
  clearTransfer();
  const includeAll = mode.value === 'full';
  zip.hidden = !includeAll;
  const selectedRoot = selection[0]?.webkitRelativePath.split('/')[0];
  byId('folder-name').textContent = selectedRoot || 'Belum ada folder';
  if (!selection.length) {
    setDisplayStatus('Pilih folder untuk menyiapkan QR.');
    showMessage();
    return;
  }
  pick.disabled = true;
  mode.disabled = true;
  profile.disabled = true;
  setDisplayStatus('Menyiapkan data proyek.');
  showMessage('Membaca file dan menerapkan .gitignore.');
  try {
    const { project, skipped } = await collectProject(selection, { includeAll });
    updateSkipped(skipped);
    if (!project) {
      throw new Error(includeAll
        ? 'Folder ini tidak memiliki file yang lolos filter.'
        : 'Folder ini tidak memiliki file teks yang bisa dikirim.');
    }
    if (includeAll) zipProject = project;
    byId('file-count').textContent = count(project.files.length);
    byId('summary').hidden = false;
    const selectedProfile = Number(profile.value);
    const prepared = await prepareOpticalTransfer(project, selectedProfile);
    const firstMatrix = createMatrix(encodeOpticalFrame(prepared, 0), undefined, QR_PROFILES[selectedProfile].correction);
    qrVersion = (firstMatrix.size - 17) / 4;
    transfer = prepared;
    byId('size').textContent = describeSize(transfer.gzip.length);
    byId('total').textContent = count(transfer.frameCount);
    updateSpeed();
    setTransferControls(true);
    setDisplayStatus('Siap. Buka penerima sebelum mulai tayang.');
    showMessage();
  } catch (error) {
    if (zipProject) {
      setDisplayStatus(`QR tidak tersedia. ${error.message} Proyek bisa diunduh sebagai ZIP.`);
      showMessage();
    } else {
      setDisplayStatus('Pilih folder untuk menyiapkan QR.');
      showMessage(error.message, true);
    }
  } finally {
    pick.disabled = false;
    mode.disabled = false;
    profile.disabled = false;
    zip.disabled = !zipProject;
  }
}

folderInput.addEventListener('change', () => {
  selection = Array.from(folderInput.files);
  void prepareSelection();
});

mode.addEventListener('change', () => {
  void prepareSelection();
});

profile.addEventListener('change', () => {
  speed.value = QR_PROFILES[Number(profile.value)].speed;
  updateSpeed();
  void prepareSelection();
});

zip.addEventListener('click', async () => {
  if (!zipProject) return;
  zip.disabled = true;
  pick.disabled = true;
  mode.disabled = true;
  profile.disabled = true;
  zip.textContent = 'Menyiapkan ZIP…';
  showMessage();
  try {
    const blob = await createZip(zipProject);
    downloadBlob(blob, `${zipProject.root}.zip`);
  } catch (error) {
    showMessage(`Gagal membuat ZIP. ${error.message}`, true);
  } finally {
    zip.textContent = 'Unduh ZIP';
    zip.disabled = false;
    pick.disabled = false;
    mode.disabled = false;
    profile.disabled = false;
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
    playback = { indices: playbackOrder(transfer), targeted: false };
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
      : playbackOrder(transfer);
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
  scheduleFrame(true);
});
fullscreen.hidden = !document.fullscreenEnabled;
fullscreen.addEventListener('click', async () => {
  try {
    await stage.requestFullscreen();
    if (!running) play.click();
  } catch (error) {
    showMessage(`Gagal membuka layar penuh. ${error.message}`, true);
  }
});
new ResizeObserver(sizeCanvas).observe(stage);
