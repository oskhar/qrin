import jsQR from 'jsqr';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

export function decodeImage(image) {
  const result = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' });
  return result ? Uint8Array.from(result.binaryData) : null;
}

export async function createDecoder(wasmBinary) {
  await prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true });
  const options = {
    formats: ['QRCode'], maxNumberOfSymbols: 1, tryInvert: false, tryDownscale: false, textMode: 'Hex',
  };
  return async (image) => (await readBarcodes(image, options))[0]?.bytes ?? null;
}
