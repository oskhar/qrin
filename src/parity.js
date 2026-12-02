export const GROUP_SIZE = 16;
export const MAX_PARITY = 8;

const field = new Uint8Array(512);
const logarithm = new Uint8Array(256);
for (let index = 0, value = 1; index < 255; index++) {
  field[index] = value;
  logarithm[value] = index;
  value <<= 1;
  if (value > 255) value ^= 0x11d;
}
for (let index = 255; index < field.length; index++) field[index] = field[index - 255];

const products = Array.from({ length: 256 }, (_, left) => {
  const row = new Uint8Array(256);
  if (left) {
    for (let right = 1; right < 256; right++) row[right] = field[logarithm[left] + logarithm[right]];
  }
  return row;
});

const reciprocal = (number) => field[255 - logarithm[number]];

// A Cauchy matrix over GF(256) makes every square subset invertible.
const coefficient = (parity, data) => reciprocal((GROUP_SIZE + parity) ^ data);

function addScaled(target, source, factor) {
  const row = products[factor];
  for (let index = 0; index < source.length; index++) target[index] ^= row[source[index]];
}

export function createParity(data, parityCount, size) {
  return Array.from({ length: parityCount }, (_, parity) => {
    const result = new Uint8Array(size);
    data.forEach((shard, index) => addScaled(result, shard, coefficient(parity, index)));
    return result;
  });
}

export function recoverData(data, checks) {
  const missing = [];
  data.forEach((shard, index) => {
    if (!shard) missing.push(index);
  });
  if (!missing.length || checks.size < missing.length) return [];

  const rows = Array.from(checks).slice(0, missing.length).map(([parity, payload]) => {
    const bytes = payload.slice();
    data.forEach((shard, index) => {
      if (shard) addScaled(bytes, shard, coefficient(parity, index));
    });
    return { coefficients: Uint8Array.from(missing, (index) => coefficient(parity, index)), bytes };
  });

  for (let column = 0; column < rows.length; column++) {
    const pivotIndex = rows.findIndex((row, index) => index >= column && row.coefficients[column]);
    const pivot = rows[pivotIndex];
    rows[pivotIndex] = rows[column];
    rows[column] = pivot;
    const scale = products[reciprocal(pivot.coefficients[column])];
    pivot.coefficients = pivot.coefficients.map((value) => scale[value]);
    pivot.bytes = pivot.bytes.map((value) => scale[value]);
    rows.forEach((row, index) => {
      const factor = row.coefficients[column];
      if (index === column || !factor) return;
      addScaled(row.coefficients, pivot.coefficients, factor);
      addScaled(row.bytes, pivot.bytes, factor);
    });
  }
  return missing.map((index, column) => [index, rows[column].bytes]);
}
