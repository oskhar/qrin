export function parseRanges(value, total) {
  const indices = new Set();
  for (const token of value.trim().split(/[,\s]+/)) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(token);
    if (!match) throw new Error('Masukkan nomor atau rentang seperti 3, 8-12, 20.');
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (first < 1 || last < first || last > total) {
      throw new Error(`Gunakan rentang menaik antara 1 dan ${total}.`);
    }
    for (let number = first; number <= last; number++) indices.add(number - 1);
  }
  return [...indices].sort((a, b) => a - b);
}
