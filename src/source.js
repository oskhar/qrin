import ignore from 'ignore';
import { decodeUtf8, encodeUtf8, isGitMetadata, JSON_LIMIT, PROJECT_FILE_LIMIT, validateName } from './protocol.js';

function directory() {
  return { files: new Map(), directories: new Map(), fileCount: 0 };
}

// Git matches wildcards against bytes. Map each byte to one JS code unit so
// a wildcard also counts non-ASCII path bytes correctly in the matcher.
function byteString(bytes) {
  let value = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    value += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return value;
}

function scopedRules(bytes, directoryPath) {
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const content = byteString(bytes.subarray(hasBom ? 3 : 0));
  const prefix = byteString(encodeUtf8(directoryPath)).replace(/[\[\]*?]/g, '\\$&');
  return content.split(/\r?\n/).flatMap((line) => {
    const rule = line.split('\0', 1)[0];
    if (!rule || /^\s+$/.test(rule) || rule.startsWith('#')) return [];
    if (!prefix) return [rule];
    const negative = rule.startsWith('!');
    const pattern = negative ? rule.slice(1) : rule;
    if (!pattern || /^\s+$/.test(pattern)) return [];
    const body = pattern.endsWith('/') ? pattern.slice(0, -1) : pattern;
    const relative = body.includes('/') || pattern.startsWith('/');
    const anchored = relative ? pattern.replace(/^\//, '') : `**/${pattern}`;
    return anchored ? [`${negative ? '!' : ''}${prefix}${anchored}`] : [];
  });
}

function reportRead(file, method, error) {
  const details = {
    path: file.webkitRelativePath, size: file.size, type: file.type,
    lastModified: file.lastModified, method, name: error.name,
    message: error.message, stack: error.stack, browser: globalThis.navigator?.userAgent
  };
  console.error('[KR] Gagal membaca file', JSON.stringify(details), error);
  const missing = error.name === 'NotFoundError' ||
    error.errors?.some(cause => cause.name === 'NotFoundError');
  if (missing) {
    const root = details.path.split('/')[0];
    const failure = new Error(`Browser tidak menemukan file saat dibaca. Pastikan file masih ada dan tersedia offline. ` +
      `Di Windows, path lengkap mungkin terlalu panjang. Coba salin proyek ke C:\\${root} lalu pilih ulang folder itu. ` +
      `Path relatif (${details.path.length} karakter): ${details.path} (NotFoundError).`, { cause: error });
    failure.unreadable = file;
    return failure;
  }
  return new Error(`Gagal membaca ${details.path} (${error.name}: ${error.message}). Periksa izin dan pilih ulang folder. Lihat Console untuk detail.`, { cause: error });
}

async function readFile(file) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length !== file.size) throw new Error(`Hanya terbaca ${bytes.length} byte`);
    return bytes;
  } catch (error) {
    console.warn('[KR] arrayBuffer gagal, mencoba stream', file.webkitRelativePath, error);
    try {
      const bytes = new Uint8Array(await new Response(file.stream()).arrayBuffer());
      if (bytes.length !== file.size) throw new Error(`Hanya terbaca ${bytes.length} byte`);
      return bytes;
    } catch (cause) {
      throw reportRead(file, 'stream', new AggregateError([error, cause],
        `arrayBuffer: ${error.name}: ${error.message}, stream: ${cause.name}: ${cause.message}`));
    }
  }
}

// Keep legacy Java sources byte-for-byte. For NUL-containing input require
// a UTF-16 BOM or the alternating zero bytes of ASCII Java syntax.
function isJavaSource(bytes) {
  if (!bytes.includes(0)) return !bytes.some(b => b < 32 && ![9, 10, 12, 13].includes(b));
  if (bytes.length % 2) return false;
  const bom = bytes[0] === 255 && bytes[1] === 254 || bytes[0] === 254 && bytes[1] === 255;
  for (const encoding of ['utf-16le', 'utf-16be']) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      if (!/[\x00-\x08\x0b\x0e-\x1f]/.test(text) && (bom || /[a-zA-Z]{2}/.test(text))) return true;
    } catch {
      // Try the other byte order.
    }
  }
  return false;
}

async function isLargeFileText(file) {
  let reader;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    reader = file.stream().getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (value?.includes(0)) return false;
      try {
        decoder.decode(value, { stream: !done });
      } catch {
        return false;
      }
      if (done) return true;
    }
  } catch (error) {
    throw reportRead(file, 'stream', error);
  } finally {
    await reader?.cancel().catch(() => {});
    reader?.releaseLock();
  }
}

export async function collectProject(selection, { includeAll = false } = {}) {
  const tree = directory();
  let root;
  const skipped = { git: 0, ignored: 0, binary: 0, symlink: 0 };
  const files = [];

  for (const file of selection) {
    const [name, ...segments] = file.webkitRelativePath.split('/');
    validateName(name);
    if (!segments.length || (root !== undefined && name !== root)) {
      throw new Error('Pilih satu folder proyek melalui pemilih folder.');
    }
    root = name;
    if (segments.some(isGitMetadata)) {
      if (/\.java$/i.test(file.webkitRelativePath)) console.info('[KR] Metadata Git', file.webkitRelativePath);
      skipped.git++;
      continue;
    }
    if (file.type === 'inode/symlink') {
      console.info('[KR] Symlink dilewati', file.webkitRelativePath);
      skipped.symlink++;
      continue;
    }
    const filename = segments.pop();
    let node = tree;
    node.fileCount++;
    for (const segment of segments) {
      if (!node.directories.has(segment)) node.directories.set(segment, directory());
      node = node.directories.get(segment);
      node.fileCount++;
    }
    node.files.set(filename, file);
  }

  let textSize = 0;
  let snapshotSize = 0;
  async function visit(node, prefix, rules) {
    const ignoreFile = node.files.get('.gitignore');
    if (ignoreFile) {
      const bytes = await readFile(ignoreFile);
      rules = ignore({ ignorecase: false }).add(rules).add(scopedRules(bytes, prefix));
    }
    for (const [name, file] of node.files) {
      const path = prefix + name;
      if (rules.ignores(byteString(encodeUtf8(path)))) {
        console.info('[KR] Dilewati oleh .gitignore', root + '/' + path);
        skipped.ignored++;
        continue;
      }
      validateName(name);
      if (includeAll) {
        // Keep large ZIP-only projects streaming, but identify read failures
        // before the QR compressor combines the individual files.
        snapshotSize += file.size;
        const blob = snapshotSize <= PROJECT_FILE_LIMIT ? new Blob([await readFile(file)]) : file;
        files.push({ path, blob });
        continue;
      }
      let entry = { path, blob: file };
      const java = /\.java$/i.test(name);
      if (file.size > JSON_LIMIT && (!java || file.size > PROJECT_FILE_LIMIT)) {
        if (!await isLargeFileText(file)) {
          console.warn('[KR] File besar dilewati (NUL atau UTF-8 tidak valid)', file.webkitRelativePath, file.size);
          skipped.binary++;
          continue;
        }
      } else {
        const bytes = await readFile(file);
        let text;
        try {
          if (!bytes.includes(0)) text = decodeUtf8(bytes);
        } catch {
          // File yang gagal didekode diperlakukan sebagai data nonteks.
        }
        if (text === undefined) {
          if (java && isJavaSource(bytes)) {
            console.info('[KR] Java non-UTF-8 dikirim dengan byte asli', file.webkitRelativePath, file.size);
            entry = { path, blob: new Blob([bytes]) };
          } else {
            console.warn('[KR] Dilewati dalam mode teks', file.webkitRelativePath, file.size,
              bytes.includes(0) ? 'Mengandung byte NUL' : 'UTF-8 tidak valid');
            skipped.binary++;
            continue;
          }
        } else {
          entry = { path, text };
        }
      }
      textSize += file.size;
      if (textSize > PROJECT_FILE_LIMIT) throw new Error('Total ukuran file melebihi batas 100 MiB untuk transfer QR.');
      files.push(entry);
    }
    for (const [name, child] of node.directories) {
      const path = `${prefix}${name}/`;
      if (rules.ignores(byteString(encodeUtf8(path)))) {
        console.info('[KR] Dilewati oleh .gitignore', root + '/' + path);
        skipped.ignored += child.fileCount;
        continue;
      }
      validateName(name);
      await visit(child, path, rules);
    }
  }
  await visit(tree, '', ignore({ ignorecase: false }));
  if (!files.length) return { project: null, skipped };
  files.sort((left, right) => left.path < right.path ? -1 : Number(left.path > right.path));
  return { project: { root, files }, skipped };
}


// A fresh file selection can point to a readable copy outside the long project path.
export function replaceUnreadable(selection, original, copy) {
  const path = original.webkitRelativePath;
  const name = path.split('/').pop();
  if (copy.name !== name || !selection.includes(original)) {
    throw new Error(`Pilih file bernama ${name} untuk menggantikan ${path}.`);
  }
  if (original.size && copy.size !== original.size) throw new Error('Ukuran salinan berbeda.');
  const replacement = copy.slice(0, copy.size, copy.type);
  Object.assign(replacement, { webkitRelativePath: path, lastModified: copy.lastModified });
  return selection.map(file => file === original ? replacement : file);
}
