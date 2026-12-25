import { BlobReader, BlobWriter, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js/lib/zip-core-native.js';
import { encodeUtf8 } from './protocol.js';

function fileBytes({ text, base64 }) {
  if (base64 === undefined) return encodeUtf8(text);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < bytes.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export async function createZip(project) {
  const writer = new ZipWriter(new BlobWriter('application/zip'), {
    useWebWorkers: false,
  });
  for (const file of project.files) {
    const name = `${project.root}/${file.path}`;
    if (encodeUtf8(name).length > 65535) throw new Error(`Path terlalu panjang untuk ZIP. ${name}`);
    const reader = file.blob ? new BlobReader(file.blob) : new Uint8ArrayReader(fileBytes(file));
    try {
      await writer.add(name, reader);
    } catch (error) {
      throw new Error(`ZIP gagal untuk ${name} (${file.blob?.size ?? reader.size} byte). ${error.name}: ${error.message}`, { cause: error });
    }
  }
  return writer.close();
}

async function isMissing(open) {
  try {
    await open();
    return false;
  } catch (error) {
    if (error.name === 'NotFoundError') return true;
    if (error.name === 'TypeMismatchError') return false;
    throw error;
  }
}

export async function saveProject(project, destination) {
  if (!await isMissing(() => destination.getDirectoryHandle(project.root))) {
    throw new Error(`Sudah ada entri bernama ${project.root} di folder tujuan. Pilih lokasi lain.`);
  }
  const root = await destination.getDirectoryHandle(project.root, { create: true });
  const directories = new Map([['', root]]);
  for (const entry of project.files) {
    const { path } = entry;
    try {
      const segments = path.split('/');
      const filename = segments.pop();
      let parent = root;
      let relative = '';
      for (const segment of segments) {
        relative = relative ? `${relative}/${segment}` : segment;
        if (!directories.has(relative)) {
          if (!await isMissing(() => parent.getDirectoryHandle(segment))) throw new Error('Nama folder bertabrakan.');
          directories.set(relative, await parent.getDirectoryHandle(segment, { create: true }));
        }
        parent = directories.get(relative);
      }
      if (!await isMissing(() => parent.getFileHandle(filename))) throw new Error('Nama file bertabrakan.');
      const file = await parent.getFileHandle(filename, { create: true });
      const writable = await file.createWritable();
      try {
        await writable.write(entry.blob ?? fileBytes(entry));
        await writable.close();
      } catch (error) {
        await writable.abort().catch(() => {});
        throw error;
      }
    } catch (error) {
      throw new Error(`Gagal menyimpan ${path}. Hasil parsial ada di ${destination.name}/${project.root}. ${error.message}`);
    }
  }
}
