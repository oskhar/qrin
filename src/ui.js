export const byId = (id) => document.getElementById(id);
export const number = new Intl.NumberFormat('id-ID');
export const count = (value) => number.format(value);

export function showMessage(text = '', error = false) {
  const status = byId('status');
  status.textContent = text;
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
