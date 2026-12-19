import wasmBinary from 'zxing-wasm/reader/zxing_reader.wasm';
import { TransferReceiver } from './optical.js';
import { createDecoder, decodeImage } from './qr-decoder.js';
import { createMatrix, drawMatrix } from './qr-encoder.js';
import { encodeReplayRequest } from './replay-qr.js';
import { createZip, saveProject } from './export.js';
import { byId, cameraError, count, downloadBlob, showMessage } from './ui.js';

const video = byId('video');
const scan = byId('scan');
const reset = byId('reset');
const missing = byId('missing');
const showReplayQr = byId('show-replay-qr');
const replayRequest = byId('replay-request');
const replayQr = byId('replay-qr');
const save = byId('save');
const textResult = byId('text-result');
const guide = byId('guide');
const capture = document.createElement('canvas');
const context = capture.getContext('2d', { willReadFrequently: true });
const supportsFolderWriting = typeof window.showDirectoryPicker === 'function';
const supportsVideoFrames = typeof video.requestVideoFrameCallback === 'function';
const decoder = createDecoder(wasmBinary).catch(() => decodeImage);

let receiver = new TransferReceiver();
let project;
let receivedText;
let phase = 'idle';
let stream;
let frame;
let session = 0;
let lastRangesUpdate = -Infinity;
let rangesTimer;

const phaseLabels = {
  idle: ['Nonaktif', 'Mulai pindai', 'Pratinjau kamera muncul saat pemindaian dimulai.'],
  opening: ['Meminta izin', 'Membuka kamera…', 'Menunggu akses kamera.'],
  scanning: ['Aktif', 'Jeda pindai'],
  paused: ['Dijeda', 'Lanjut pindai', 'Kamera dijeda. Bagian yang terbaca tetap tersimpan.'],
  verifying: ['Nonaktif', 'Memeriksa data…', 'Semua bagian sudah dipindai.'],
  failed: ['Nonaktif', 'Pindai ulang', 'Transfer perlu dipindai ulang.'],
  done: ['Selesai', 'Pemindaian selesai', 'Proyek siap disimpan.'],
};

function setPhase(value) {
  phase = value;
  const [cameraLabel, buttonLabel, placeholder] = phaseLabels[value];
  byId('camera-status').textContent = cameraLabel;
  if (placeholder) byId('camera-placeholder').textContent = placeholder;
  scan.textContent = buttonLabel;
  scan.disabled = ['opening', 'verifying', 'done'].includes(value);
  reset.disabled = value === 'idle' && receiver.count === 0;
  if (value === 'paused') updateMissing();
}

function stopCamera() {
  if (supportsVideoFrames) video.cancelVideoFrameCallback(frame);
  else cancelAnimationFrame(frame);
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
  video.pause();
  video.srcObject = null;
  video.hidden = true;
  guide.hidden = true;
  byId('placeholder').hidden = false;
}

function updateProgress() {
  const { count: received, total } = receiver;
  byId('progress').max = total || 1;
  byId('progress').value = received;
  byId('progress-text').textContent = total ? `${count(received)} dari ${count(total)} bagian` : 'Menunggu QR pertama';
  byId('percent').textContent = total ? `${Math.floor(received / total * 100)}%` : '0%';
  const delay = 1000 - (performance.now() - lastRangesUpdate);
  if (received <= 1 || received === total || delay <= 0) updateMissing();
  else rangesTimer ??= setTimeout(updateMissing, delay);
}

function updateMissing() {
  clearTimeout(rangesTimer);
  rangesTimer = undefined;
  const pending = receiver.missingRanges();
  lastRangesUpdate = performance.now();
  byId('missing-box').hidden = !pending;
  if (missing.value !== pending) {
    missing.value = pending;
    byId('copy').textContent = 'Salin';
    if (!pending) setReplayQrVisible(false);
    else if (!replayRequest.hidden) drawReplayQr();
  }
}

function drawReplayQr() {
  const help = byId('replay-request-help');
  try {
    drawMatrix(replayQr, createMatrix(encodeReplayRequest(receiver.identity, missing.value)), 1);
    replayQr.hidden = false;
    help.textContent = 'Di pengirim, pilih Pindai QR daftar bagian dan arahkan kamera ke QR ini.';
  } catch {
    replayQr.hidden = true;
    help.textContent = 'Daftar terlalu panjang untuk satu QR. Lanjutkan pemindaian atau salin daftar ini.';
  }
}

function setReplayQrVisible(visible) {
  replayRequest.hidden = !visible;
  showReplayQr.setAttribute('aria-expanded', String(visible));
  showReplayQr.textContent = visible ? 'Sembunyikan QR' : 'Tampilkan QR';
  if (visible) drawReplayQr();
}

showReplayQr.addEventListener('click', () => {
  const wasHidden = replayRequest.hidden;
  updateMissing();
  setReplayQrVisible(wasHidden && Boolean(missing.value));
});

function resetTransfer() {
  session++;
  stopCamera();
  receiver = new TransferReceiver();
  project = undefined;
  receivedText = undefined;
  textResult.value = '';
  byId('text-export').hidden = true;
  byId('export').hidden = true;
  byId('files').replaceChildren();
  updateProgress();
  setPhase('idle');
  showMessage();
}

function resizeGuide() {
  if (!video.videoWidth || !video.videoHeight) return;
  const scale = Math.min(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight);
  guide.style.width = `${0.9 * scale * Math.min(video.videoWidth, video.videoHeight)}px`;
}

video.addEventListener('resize', resizeGuide);
new ResizeObserver(resizeGuide).observe(video);

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    showMessage('Kamera tidak tersedia di halaman ini. Buka penerima melalui HTTPS atau localhost di browser yang mendukung kamera.', true);
    return;
  }
  const current = ++session;
  setPhase('opening');
  showMessage();
  try {
    const decode = await decoder;
    if (current !== session) return;
    const selected = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 },
        advanced: [{ focusMode: 'continuous' }],
      },
    });
    // Coba aktifkan zoom kamera bila didukung untuk memperbesar area QR.
    for (const track of selected.getVideoTracks()) {
      const caps = track.getCapabilities?.();
      if (caps?.zoom) {
        const zoom = Math.min(caps.zoom.max, Math.max(caps.zoom.min, 2));
        try { await track.applyConstraints({ advanced: [{ zoom }] }); } catch {}
      }
    }
    if (current !== session) {
      selected.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = selected;
    video.srcObject = stream;
    await video.play();
    if (current !== session) return;
    video.hidden = false;
    guide.hidden = false;
    resizeGuide();
    byId('placeholder').hidden = true;
    setPhase('scanning');
    for (const track of stream.getVideoTracks()) {
      track.addEventListener('ended', () => {
        if (current !== session || phase !== 'scanning') return;
        stopCamera();
        setPhase('paused');
        showMessage('Kamera terputus. Pilih Lanjut pindai untuk menghubungkannya kembali.', true);
      }, { once: true });
    }
    scanFrames(current, decode);
  } catch (error) {
    if (current !== session) return;
    stopCamera();
    setPhase(receiver.total ? 'paused' : 'idle');
    showMessage(cameraError(error, 'Mulai pindai'), true);
  }
}

function scanFrames(current, decode) {
  let lastVideoTime = -1;
  let misses = 0;

  function schedule() {
    if (supportsVideoFrames) frame = video.requestVideoFrameCallback(next);
    else frame = requestAnimationFrame(next);
  }

  async function next() {
    if (current !== session || phase !== 'scanning') return;
    if (video.readyState >= 2 && video.videoWidth && (supportsVideoFrames || video.currentTime !== lastVideoTime)) {
      lastVideoTime = video.currentTime;
      try {
        const { videoWidth, videoHeight } = video;
        const fullFrame = misses >= 8 && misses % 3 === 2;
        const zoomed = !fullFrame && misses >= 3 && misses % 2 === 0;
        const side = Math.min(videoWidth, videoHeight);
        const baseSide = zoomed ? Math.round(side * 0.55) : side;
        const sourceWidth = fullFrame ? videoWidth : baseSide;
        const sourceHeight = fullFrame ? videoHeight : baseSide;
        const scale = Math.min(1, (fullFrame ? 1440 : (zoomed ? 1400 : 1000)) / Math.max(sourceWidth, sourceHeight));
        const width = Math.round(sourceWidth * scale);
        const height = Math.round(sourceHeight * scale);
        if (capture.width !== width || capture.height !== height) {
          capture.width = width;
          capture.height = height;
        }
        const x = (videoWidth - sourceWidth) / 2;
        const y = (videoHeight - sourceHeight) / 2;
        context.drawImage(video, x, y, sourceWidth, sourceHeight, 0, 0, width, height);
        const bytes = await decode(context.getImageData(0, 0, width, height));
        if (current !== session || phase !== 'scanning') return;
        if (bytes) {
          const before = receiver.count;
          const previousTotal = receiver.total;
          const result = receiver.add(bytes);
          misses = result === 'invalid' ? misses + 1 : 0;
          if (receiver.count !== before || receiver.total !== previousTotal || result === 'conflict') {
            updateProgress();
            showMessage(result === 'conflict' ? 'Dua QR berbeda memakai nomor bagian yang sama. Bagian itu akan dipindai ulang.' : '');
          }
          if (receiver.complete) {
            void verifyTransfer(current);
            return;
          }
        } else {
          misses++;
        }
      } catch (error) {
        if (current !== session || phase !== 'scanning') return;
        stopCamera();
        setPhase('paused');
        showMessage(`Pemindaian dijeda. ${error.message}`, true);
        return;
      }
    }
    schedule();
  }
  schedule();
}

function showProject(restored) {
  project = restored;
  byId('project-name').textContent = restored.root;
  byId('file-count').textContent = `${count(restored.files.length)} file siap disimpan.`;
  const preview = restored.files.slice(0, 200).map(({ path }) => {
    const item = document.createElement('li');
    item.textContent = path;
    return item;
  });
  byId('files').replaceChildren(...preview);
  const note = byId('file-list-note');
  note.hidden = restored.files.length <= preview.length;
  note.textContent = `Daftar menampilkan ${count(preview.length)} file pertama. ZIP berisi semua file.`;
  save.hidden = !supportsFolderWriting;
  byId('export').hidden = false;
}

async function verifyTransfer(current) {
  stopCamera();
  setPhase('verifying');
  showMessage('Memeriksa integritas data…');
  try {
    const restored = await receiver.restore();
    if (current !== session) return;
    setPhase('done');
    if (Array.isArray(restored.files)) {
      showProject(restored);
    } else {
      receivedText = restored.text;
      textResult.value = receivedText;
      byId('text-export').hidden = false;
      byId('camera-placeholder').textContent = 'Teks siap disalin.';
    }
    showMessage();
  } catch (error) {
    if (current !== session) return;
    setPhase('failed');
    showMessage(`Transfer belum bisa dipulihkan. ${error.message} Pilih Pindai ulang untuk memulai transfer baru.`, true);
  }
}

scan.addEventListener('click', () => {
  if (phase === 'scanning') {
    stopCamera();
    setPhase('paused');
    return;
  }
  if (phase === 'failed') resetTransfer();
  void startCamera();
});

reset.addEventListener('click', resetTransfer);
window.addEventListener('pagehide', () => {
  if (phase === 'opening' || phase === 'scanning') {
    session++;
    stopCamera();
    setPhase('paused');
  }
});

byId('copy').addEventListener('click', async () => {
  updateMissing();
  try {
    await navigator.clipboard.writeText(missing.value);
    byId('copy').textContent = 'Disalin';
  } catch {
    missing.focus();
    missing.select();
    showMessage('Nomor bagian sudah dipilih. Gunakan fitur salin di perangkatmu.');
  }
});

byId('copy-all').addEventListener('click', async () => {
  if (receivedText === undefined) return;
  const current = session;
  try {
    await navigator.clipboard.writeText(receivedText);
  } catch {
    if (current !== session) return;
    textResult.focus();
    textResult.select();
    if (!document.execCommand?.('copy')) {
      showMessage('Semua teks sudah dipilih. Gunakan fitur salin di perangkatmu.');
      return;
    }
  }
  if (current === session) showMessage('Semua teks disalin.');
});

byId('zip').addEventListener('click', async (event) => {
  if (!project) return;
  const currentProject = project;
  const button = event.currentTarget;
  button.disabled = true;
  showMessage('Menyiapkan ZIP…');
  try {
    const blob = await createZip(currentProject);
    if (project !== currentProject) return;
    downloadBlob(blob, `${currentProject.root}.zip`);
    showMessage();
  } catch (error) {
    if (project === currentProject) showMessage(`Gagal membuat ZIP. ${error.message}`, true);
  } finally {
    button.disabled = false;
  }
});

save.addEventListener('click', async () => {
  if (!project || !supportsFolderWriting) return;
  const currentProject = project;
  save.disabled = true;
  try {
    const destination = await window.showDirectoryPicker({ mode: 'readwrite' });
    if (project !== currentProject) return;
    reset.disabled = true;
    showMessage('Menyimpan file proyek…');
    await saveProject(currentProject, destination);
    showMessage(`Proyek tersimpan di ${destination.name}/${currentProject.root}.`);
  } catch (error) {
    if (error.name !== 'AbortError' && project === currentProject) {
      showMessage(`${error.message} Kamu masih bisa mengunduh ZIP.`, true);
    }
  } finally {
    save.disabled = false;
    reset.disabled = phase === 'idle';
  }
});
