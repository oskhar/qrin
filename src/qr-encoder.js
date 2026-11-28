import QRCode from 'qrcode';

export function createMatrix(bytes, version) {
  return QRCode.create([{ mode: 'byte', data: bytes }], { errorCorrectionLevel: 'M', version }).modules;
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
