import QRCode from 'qrcode';

export function createMatrix(bytes, version, correction = 'M') {
  return QRCode.create([{ mode: 'byte', data: bytes }], {
    errorCorrectionLevel: correction,
    version,
    // QRin payloads are compressed, so their bit patterns vary across frames.
    maskPattern: 4,
  }).modules;
}

export function drawMatrix(canvas, matrix, moduleSize) {
  const dimension = (matrix.size + 8) * moduleSize;
  canvas.width = dimension;
  canvas.height = dimension;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, dimension, dimension);
  context.fillStyle = '#000';
  for (let y = 0; y < matrix.size; y++) {
    for (let x = 0; x < matrix.size; x++) {
      if (matrix.data[y * matrix.size + x]) {
        context.fillRect((x + 4) * moduleSize, (y + 4) * moduleSize, moduleSize, moduleSize);
      }
    }
  }
}
