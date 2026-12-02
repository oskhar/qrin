import { build } from 'esbuild';
import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const css = await readFile('src/style.css', 'utf8');

async function licenses(inputs) {
  const packages = new Set(Object.keys(inputs).map((input) => {
    const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input);
    return match?.[1];
  }).filter(Boolean));
  const notices = [];
  for (const folder of [...packages].sort()) {
    const files = await readdir(folder);
    const manifest = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'));
    const legal = files.filter((name) => /^(licen[cs]e|copying|notice)([.-]|$)/i.test(name));
    for (const name of legal) {
      notices.push(`${manifest.name} ${manifest.version} · ${name}\n${await readFile(join(folder, name), 'utf8')}`);
    }
    if (manifest.name === 'zxing-wasm') {
      notices.push(await readFile('licenses/zxing-reader.txt', 'utf8'));
    }
    if (!legal.length) {
      const readme = files.find((name) => /^readme\./i.test(name));
      const contents = readme ? await readFile(join(folder, readme), 'utf8') : '';
      const notice = contents.match(/^#{1,6} License\s*\n[\s\S]+/im)?.[0];
      if (!notice) throw new Error(`Berkas lisensi ${manifest.name} tidak ditemukan di ${dirname(folder)}.`);
      notices.push(`${manifest.name} ${manifest.version}\n${notice}`);
    }
  }
  return notices.join('\n\n').replaceAll('--', '—');
}

for (const [name, entry] of [['kr', 'kirim'], ['tr', 'terima']]) {
  const result = await build({
    entryPoints: [`src/${entry}.js`],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2020',
    loader: { '.wasm': 'binary' },
    minify: true,
    legalComments: 'inline',
    metafile: true,
    write: false,
  });
  const script = result.outputFiles[0].text.trimEnd();
  const template = await readFile(`src/${name}.html`, 'utf8');
  const legal = await licenses(result.metafile.inputs);
  const html = template
    .replace('<!-- STYLE -->', () => `\n${css}`)
    .replace('<!-- SCRIPT -->', () => script)
    .replace('</html>', () => `<!-- Third-party licenses\n${legal}\n-->\n</html>`);
  const temporary = `.${name}.${process.pid}.html.tmp`;
  await writeFile(temporary, html);
  await rename(temporary, `${name}.html`);
}
