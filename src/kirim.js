import wasmBinary from 'zxing-wasm/reader/zxing_reader.wasm';
import { collectProject, replaceUnreadable } from './source.js';
import { encodeOpticalFrame, playbackOrder, prepareOpticalTransfer, prepareTextTransfer, QR_PROFILES } from './optical.js';
import { createDecoder, decodeImage } from './qr-decoder.js';
import { createMatrix, drawMatrix } from './qr-encoder.js';
import { parseRanges } from './ranges.js';
import { decodeReplayRequest } from './replay-qr.js';
import { createZip } from './export.js';
import { byId, cameraError, count, describeDuration, describeSize, downloadBlob, showMessage } from './ui.js';

const folderInput = byId('folder');
const pick = byId('pick');
const mode = byId('transfer-mode');
const textInput = byId('text-input');
const zip = byId('zip');
const play = byId('play');
const speed = byId('speed');
const profile = byId('qr-profile');
const ranges = byId('ranges');
const scanReplay = byId('scan-replay-qr');
const replayScanLabel = scanReplay.textContent;
const replayCamera = byId('replay-camera');
const video = replayCamera.querySelector('video');
const capture = document.createElement('canvas');
const captureContext = capture.getContext('2d', { willReadFrequently: true });
const stage = byId('qr-stage');
const canvas = byId('qr');
const fullscreen = byId('fullscreen');

let selection = [];
let unreadable;
const repair = byId('repair');
const replacement = byId('replacement');
repair.addEventListener('click', () => {
  replacement.value = '';
  replacement.click();
});
replacement.addEventListener('change', () => {
  const copy = replacement.files[0];
  if (!copy || !unreadable) return;
  try {
    selection = replaceUnreadable(selection, unreadable, copy);
    void prepareSelection();
  } catch (error) {
    showMessage(error.message, true);
  }
});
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
let replayScan;
let decoder;

function setDisplayStatus(text) {
  byId('display-status').textContent = text;
}

function setTransferControls(enabled) {
  play.disabled = !enabled;
  fullscreen.disabled = !enabled;
  ranges.disabled = !enabled;
  scanReplay.disabled = !enabled;
  byId('replay-button').disabled = !enabled;
}

function setSourceBusy(busy) {
  pick.disabled = busy;
  mode.disabled = busy;
  profile.disabled = busy;
  textInput.readOnly = busy;
}

function stopTimer() {
  clearTimeout(timer);
  running = false;
}

function clearTransfer() {
  stopReplayScan();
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

function stopReplayScan() {
  if (!replayScan) return;
  clearTimeout(replayScan.timer);
  replayScan.stream?.getTracks().forEach((track) => track.stop());
  replayScan = undefined;
  video.pause();
  video.srcObject = null;
  replayCamera.hidden = true;
  scanReplay.textContent = replayScanLabel;
  scanReplay.setAttribute('aria-expanded', 'false');
}

function scanReplayFrame(current, decode) {
  async function next() {
    if (replayScan !== current) return;
    try {
      if (video.readyState >= 2 && video.videoWidth) {
        const scale = Math.min(1, 1440 / Math.max(video.videoWidth, video.videoHeight));
        const width = Math.round(video.videoWidth * scale);
        const height = Math.round(video.videoHeight * scale);
        if (capture.width !== width || capture.height !== height) {
          capture.width = width;
          capture.height = height;
        }
        captureContext.drawImage(video, 0, 0, width, height);
        const bytes = await decode(captureContext.getImageData(0, 0, width, height));
        if (replayScan !== current) return;
        if (bytes) {
          try {
            const value = decodeReplayRequest(bytes, transfer);
            if (value) {
              ranges.value = value;
              stopReplayScan();
              showMessage('Daftar bagian diisi dari QR. Pilih Putar ulang untuk menayangkannya.');
              ranges.focus();
              return;
            }
            showMessage('Arahkan kamera ke QR daftar bagian yang ditampilkan penerima.');
          } catch (error) {
            console.error('[KR] Daftar tayang ulang gagal', error);
            showMessage(error.message, true);
          }
        }
      }
    } catch (error) {
      console.error('[KR] Pindai QR gagal', error);
      if (replayScan !== current) return;
      stopReplayScan();
      showMessage(`Pemindaian gagal. ${error.message}`, true);
      return;
    }
    current.timer = setTimeout(next, 100);
  }
  void next();
}

async function startReplayScan() {
  if (!navigator.mediaDevices?.getUserMedia) {
    showMessage('Kamera tidak tersedia. Buka pengirim melalui HTTPS atau localhost di browser yang mendukung kamera.', true);
    return;
  }
  const current = {};
  replayScan = current;
  scanReplay.textContent = 'Batalkan pindai';
  showMessage('Menunggu akses kamera.');
  try {
    decoder ??= createDecoder(wasmBinary).catch(() => decodeImage);
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    if (replayScan !== current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    current.stream = stream;
    for (const track of stream.getVideoTracks()) {
      track.addEventListener('ended', () => {
        if (replayScan !== current) return;
        stopReplayScan();
        showMessage('Kamera terputus. Pilih Pindai QR daftar bagian untuk menghubungkannya kembali.', true);
      }, { once: true });
    }
    video.srcObject = stream;
    await video.play();
    const decode = await decoder;
    if (replayScan !== current) return;
    replayCamera.hidden = false;
    scanReplay.setAttribute('aria-expanded', 'true');
    showMessage('Arahkan kamera ke QR daftar bagian yang ditampilkan penerima.');
    scanReplayFrame(current, decode);
  } catch (error) {
    console.error('[KR] Buka kamera gagal', error);
    if (replayScan !== current) return;
    stopReplayScan();
    showMessage(cameraError(error, replayScanLabel), true);
  }
}

scanReplay.addEventListener('click', () => {
  if (replayScan) {
    stopReplayScan();
    showMessage();
  } else if (transfer) {
    void startReplayScan();
  }
});
window.addEventListener('pagehide', stopReplayScan);

function updateSpeed() {
  byId('speed-value').textContent = `${speed.value} QR/detik`;
  if (transfer) byId('duration').textContent = describeDuration(Math.ceil(transfer.frameCount / Number(speed.value)));
}

function updateSkipped(skipped) {
  const reasons = [
    [skipped.ignored, 'aturan .gitignore'],
    [skipped.git, 'metadata .git'],
    [skipped.binary, 'nonteks atau encoding tidak didukung'],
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

function setPreparedTransfer(prepared) {
  const firstMatrix = createMatrix(encodeOpticalFrame(prepared, 0), undefined, QR_PROFILES[prepared.profile].correction);
  qrVersion = (firstMatrix.size - 17) / 4;
  transfer = prepared;
  byId('size').textContent = describeSize(transfer.gzip.length);
  byId('total').textContent = count(transfer.frameCount);
  byId('summary').hidden = false;
  updateSpeed();
  setTransferControls(true);
  setDisplayStatus('Siap. Buka penerima sebelum mulai tayang.');
  showMessage();
}

async function prepareSelection() {
  unreadable = null;
  repair.hidden = true;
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
  setSourceBusy(true);
  setDisplayStatus('Menyiapkan data proyek.');
  showMessage('Membaca file dan menerapkan .gitignore.');
  try {
    const { project, skipped } = await collectProject(selection, { includeAll });
    updateSkipped(skipped);
    console.info('[KR] Hasil pemilihan folder', { selectedRoot, includeAll, selected: selection.length, included: project?.files.length ?? 0, skipped });
    if (!project) {
      throw new Error(includeAll
        ? 'Folder ini tidak memiliki file yang lolos filter.'
        : 'Folder ini tidak memiliki file teks yang bisa dikirim.');
    }
    if (includeAll) zipProject = project;
    byId('file-count').textContent = count(project.files.length);
    byId('summary').hidden = false;
    setPreparedTransfer(await prepareOpticalTransfer(project, Number(profile.value)));
  } catch (error) {
    console.error('[KR] Siapkan folder gagal', error);
    if (error.unreadable) {
      unreadable = error.unreadable;
      repair.hidden = false;
      setDisplayStatus('Salin file ke folder pendek tanpa mengubah namanya, lalu pilih salinannya.');
      showMessage(error.message, true);
    } else if (zipProject) {
      setDisplayStatus(`QR tidak tersedia. ${error.message} Proyek bisa diunduh sebagai ZIP.`);
      showMessage();
    } else {
      setDisplayStatus('Pilih folder untuk menyiapkan QR.');
      showMessage(error.message, true);
    }
  } finally {
    setSourceBusy(false);
    zip.disabled = !zipProject;
  }
}

function resetTextTransfer() {
  clearTransfer();
  play.disabled = !textInput.value;
  fullscreen.disabled = play.disabled;
  setDisplayStatus('Tempel teks, lalu pilih Mulai tayang.');
  showMessage();
}

async function preparePastedText() {
  setSourceBusy(true);
  play.disabled = true;
  fullscreen.disabled = true;
  setDisplayStatus('Menyiapkan QR dari teks.');
  try {
    setPreparedTransfer(await prepareTextTransfer(textInput.value, Number(profile.value)));
  } catch (error) {
    console.error('[KR] Siapkan teks gagal', error);
    resetTextTransfer();
    showMessage(error.message, true);
  } finally {
    setSourceBusy(false);
  }
}

function updateSource() {
  const pastedText = mode.value === 'paste';
  byId('folder-source').hidden = pastedText;
  byId('text-source').hidden = !pastedText;
  byId('file-metric').hidden = pastedText;
  if (pastedText) { repair.hidden = true; resetTextTransfer(); }
  else void prepareSelection();
}

folderInput.addEventListener('change', () => {
  selection = Array.from(folderInput.files);
  if (mode.value !== 'paste') void prepareSelection();
});

mode.addEventListener('change', updateSource);
textInput.addEventListener('input', resetTextTransfer);

profile.addEventListener('change', () => {
  speed.value = QR_PROFILES[Number(profile.value)].speed;
  updateSpeed();
  updateSource();
});

zip.addEventListener('click', async () => {
  if (!zipProject) return;
  zip.disabled = true;
  setSourceBusy(true);
  zip.textContent = 'Menyiapkan ZIP…';
  showMessage();
  try {
    const blob = await createZip(zipProject);
    downloadBlob(blob, `${zipProject.root}.zip`);
  } catch (error) {
    console.error('[KR] Unduh ZIP gagal', error);
    showMessage(`Gagal membuat ZIP. ${error.message}`, true);
  } finally {
    zip.textContent = 'Unduh ZIP';
    zip.disabled = false;
    setSourceBusy(false);
  }
});

play.addEventListener('click', async () => {
  if (!transfer && mode.value === 'paste') await preparePastedText();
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
    stopReplayScan();
    playback = { indices, targeted: Boolean(value) };
    position = 0;
    showMessage();
    startPlayback();
  } catch (error) {
    console.error('[KR] Tayang ulang gagal', error);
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
    console.error('[KR] Layar penuh gagal', error);
    showMessage(`Gagal membuka layar penuh. ${error.message}`, true);
  }
});
new ResizeObserver(sizeCanvas).observe(stage);
updateSource();
