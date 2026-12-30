import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyClouds, GENERA } from '../src/cloudtype.js';

// Bodennebel in der Po-Ebene (ICON-D2, 29.12.2026 10 UTC, Level ausgedünnt).
// Das Kondensationsniveau liegt am Boden, die thermische Auslösung ist erfüllt.
const COL = {
  z: [10, 38, 77, 125, 181, 243, 311, 385, 464, 549, 639, 1285, 1965, 2607, 3345, 3969, 4660, 5426, 6277, 6900, 7571, 8297, 9088, 9954, 10908, 11972],
  p: [1002.2, 999, 993.9, 988.2, 981.4, 974, 965.9, 957.3, 948.1, 938.3, 928.2, 858, 789.7, 729.5, 664.9, 614, 561.3, 507.3, 452, 414.7, 377.5, 340.3, 303.1, 266.1, 229.5, 193.5],
  t: [1.6, 1.4, 1.1, 0.8, 4.1, 5.4, 7.4, 7.2, 7.1, 7, 7, 7.5, 4.8, 1.5, -3.8, -7.5, -12.4, -17.6, -24, -27.9, -31.4, -36.7, -42.8, -49.2, -56.4, -63],
  q: [4.27, 4.21, 4.15, 4.08, 5.21, 5.75, 5.43, 5.22, 5.54, 5.63, 5.24, 2.91, 2.14, 1.24, 0.87, 0.33, 0.28, 0.44, 0.75, 0.44, 0.27, 0.21, 0.13, 0.04, 0.01, 0.01],
  cc: [100, 100, 100, 100, 100, 86],
  qc: [0.441, 0.492, 0.552, 0.622, 0.456, 0.127],
};

/** Gattung der untersten Schicht, Bedeckung auf maxCover (%) gekappt. */
function lowest(maxCover) {
  const n = COL.z.length;
  const f = (a) => Float32Array.from({ length: n }, (_, k) => a[k] ?? 0);
  const one = (x) => Float32Array.of(x);
  const r = classifyClouds({
    cloud_cover: f(COL.cc.map((c) => Math.min(c, maxCover))), cloud_water: f(COL.qc), cloud_ice: f([]),
    specific_humidity: f(COL.q), temperature: f(COL.t), wind_w: f([]),
  }, { t2m: one(2), td2m: one(2), cape: one(0), ww: one(45), rate: one(0) },
  { orog: one(0), floor: one(0), zMsl: f(COL.z), p: f(COL.p), nLevels: n }, 1);
  return { short: GENERA[r.layers[0][0].genus].short, conv: r.layers[0][0].conv, shallow: r.stats.shallow };
}

test('Dichter Bodennebel ist Stratus, kein Cumulus humilis', () => {
  assert.deepEqual(lowest(100), { short: 'St', conv: 0, shallow: 0 });
});

test('Lockere flache Bewölkung bleibt thermischer Cumulus', () => {
  assert.deepEqual(lowest(50), { short: 'Cu', conv: 0.5, shallow: 1 });
});

test('Grenze: ab 85 % größter Bedeckung Schichtwolke', () => {
  assert.equal(lowest(84).short, 'Cu');
  assert.equal(lowest(85).short, 'St');
});
