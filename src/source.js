import ignore from 'ignore';
import { decodeUtf8, encodeUtf8, isGitMetadata, JSON_LIMIT, validateName } from './protocol.js';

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

async function readFile(file, path) {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new Error(`Gagal membaca ${path}. Pilih ulang folder dan coba lagi.`);
  }
}

async function isLargeFileText(file, path) {
  const reader = file.stream().getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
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
  } catch {
    throw new Error(`Gagal membaca ${path}. Pilih ulang folder dan coba lagi.`);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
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
      skipped.git++;
      continue;
    }
    if (file.type === 'inode/symlink') {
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

  let documentSize = encodeUtf8(JSON.stringify({ root, files: [] })).length;
  async function visit(node, prefix, rules) {
    const ignoreFile = node.files.get('.gitignore');
    if (ignoreFile) {
      const bytes = await readFile(ignoreFile, `${prefix}.gitignore`);
      rules = ignore({ ignorecase: false }).add(rules).add(scopedRules(bytes, prefix));
    }
    for (const [name, file] of node.files) {
      const path = prefix + name;
      if (rules.ignores(byteString(encodeUtf8(path)))) {
        skipped.ignored++;
        continue;
      }
      validateName(name);
      if (includeAll) {
        files.push({ path, blob: file });
        continue;
      }
      if (file.size > JSON_LIMIT) {
        if (await isLargeFileText(file, path)) {
          throw new Error(`${path} melebihi batas 16 MiB sebelum kompresi.`);
        }
        skipped.binary++;
        continue;
      }
      const bytes = await readFile(file, path);
      let text;
      try {
        if (!bytes.includes(0)) text = decodeUtf8(bytes);
      } catch {
        // File yang gagal didekode diperlakukan sebagai data nonteks.
      }
      if (text === undefined) {
        skipped.binary++;
        continue;
      }
      const entry = { path, text };
      documentSize += encodeUtf8(JSON.stringify(entry)).length + (files.length ? 1 : 0);
      if (documentSize > JSON_LIMIT) throw new Error('Data proyek melebihi batas 16 MiB sebelum kompresi.');
      files.push(entry);
    }
    for (const [name, child] of node.directories) {
      const path = `${prefix}${name}/`;
      if (rules.ignores(byteString(encodeUtf8(path)))) {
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

export async function encodeProjectFiles({ root, files }) {
  let documentSize = encodeUtf8(JSON.stringify({ root, files: [] })).length + files.length - 1;
  for (const { path, blob } of files) {
    documentSize += encodeUtf8(JSON.stringify({ path, base64: '' })).length + 4 * Math.ceil(blob.size / 3);
    if (documentSize > JSON_LIMIT) throw new Error('Data proyek melebihi batas 16 MiB sebelum kompresi.');
  }

  const entries = [];
  for (const { path, blob } of files) {
    const bytes = await readFile(blob, path);
    entries.push({ path, base64: btoa(byteString(bytes)) });
  }
  return { root, files: entries };
}
