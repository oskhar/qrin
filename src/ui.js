export const byId = (id) => document.getElementById(id);
export const number = new Intl.NumberFormat('id-ID');
export const count = (value) => number.format(value);

export function cameraError(error, buttonLabel) {
  switch (error.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return `Izin kamera ditolak. Izinkan kamera lewat pengaturan situs di browser, lalu pilih ${buttonLabel} lagi.`;
    case 'NotFoundError':
      return 'Tidak ada kamera yang tersedia. Hubungkan atau aktifkan kamera, lalu coba lagi.';
    case 'NotReadableError':
      return 'Kamera tidak bisa dibuka. Tutup aplikasi lain yang memakai kamera, lalu coba lagi.';
    default:
      return `Gagal membuka kamera. ${error.message}`;
  }
}

export function showMessage(text = '', error = false) {
  const status = byId('status');
  if (status.textContent !== text) status.textContent = text;
  status.hidden = !text;
  status.classList.toggle('error', error);
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function describeSize(bytes) {
  if (bytes < 1024) return `${count(bytes)} B`;
  const unit = bytes >= 1024 ** 2 ? 'MiB' : 'KiB';
  const value = bytes / (unit === 'MiB' ? 1024 ** 2 : 1024);
  return `${number.format(Math.round(value * 10) / 10)} ${unit}`;
}

export function describeDuration(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remaining = seconds % 60;
  return [hours && `${hours} jam`, minutes && `${minutes} mnt`, (remaining || !hours && !minutes) && `${remaining} dtk`]
    .filter(Boolean).join(' ');
}
