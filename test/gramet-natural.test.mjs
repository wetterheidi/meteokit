// Naturansicht des GRAMET, Rechenteil (gramet/natural/fields.js): Boden aus
// echtem oder Modellgelände, Achse nach Strecke, Wasser aus dem Seeteil.
import test from "node:test";
import assert from "node:assert/strict";
import { buildFields, NZ } from "../src/gramet/natural/fields.js";

const NT = 5, NK = 12;
/** Route über 4 Stunden, eine Wolke (80 %) nur in Spalte 1 zwischen 1 und 3 km. */
function route() {
  const n = NT * NK, f = () => new Float32Array(n);
  const g = {
    meta: { mode: "path", lat: 48, lon: 11 }, nk: NK,
    times: Array.from({ length: NT }, (_, i) => 1.8e9 + i * 3600), pos: Float64Array.from({ length: NT }, (_, i) => i * 3600),
    lat: new Float32Array(NT).fill(48), lon: Float32Array.from({ length: NT }, (_, i) => 11 + i * 0.1),
    elevation: Float32Array.from([500, 600, 700, 800, 900]),
    z: f(), T: f(), p: f(), qw: f(), qi: f(), u: f(), v: f(),
    surface: { visibility: new Float32Array(NT).fill(20000), t2m: new Float32Array(NT).fill(10), wcode: new Float32Array(NT) },
  };
  const cloudFrac = f();
  for (let i = 0; i < NT; i++) for (let k = 0; k < NK; k++) {
    const ix = i * NK + k, z = 10 + k * 500;
    g.z[ix] = z; g.T[ix] = 288 - 0.0065 * z; g.p[ix] = 101325 * Math.exp(-z / 8000);
    if (i === 1 && z > 1000 && z < 3000) { cloudFrac[ix] = 0.8; g.qw[ix] = 2e-4; }
  }
  const view = { cloudFrac, cb: [], precip: [], fog: [], cloudBase: new Float32Array(NT).fill(NaN), daylight: new Float32Array(NT).fill(1) };
  return { g, view };
}
const col = (F, row, x, c) => F.cols[(row * F.nx + x) * 4 + c];
/** Bildanteil (0..1) der Spalte mit der meisten Wolke */
function cloudAt(F) {
  let best = 0, at = 0;
  for (let x = 0; x < F.nx; x++) { let s = 0; for (let j = 0; j < NZ; j++) s += F.cloud[(j * F.nx + x) * 4]; if (s > best + 1e-6) { best = s; at = x; } }
  return at / (F.nx - 1);
}

test("Boden: ohne echtes Gelände das Modellgelände, sonst das echte, Lücken aus dem Modell", () => {
  const { g, view } = route();
  const off = buildFields(g, view), last = off.nx - 1;
  assert.deepEqual([col(off, 7, 0, 3), col(off, 7, last, 3)], [500, 900]);
  const terrain = { pos: g.pos, elevation: Float32Array.from([1500, 1500, 1500, 1500, 1500]) };
  const on = buildFields(g, view, { terrain });
  assert.equal(col(on, 7, 0, 3), 1500);
  assert.equal(col(on, 7, 0, 2), 500, "Bezug der Wolkenhöhen bleibt das Modellgelände");
  const none = buildFields(g, view, { terrain: { pos: g.pos, elevation: new Float32Array(NT).fill(NaN) } });
  assert.equal(col(none, 7, last, 3), 900);
});

test("X-Achse: Wolke sitzt an ihrer Stelle, auch bei Strecke statt Zeit", () => {
  const { g, view } = route(), span = g.pos.at(-1);
  assert.ok(Math.abs(cloudAt(buildFields(g, view)) - 0.25) < 0.01);
  // Strecke wächst quadratisch mit der Zeit: Spalte 1 (1/4 der Zeit) bei 1/16
  const F = buildFields(g, view, { posOf: (f) => Math.sqrt(f) * span, fracOf: (p) => (p / span) ** 2 });
  assert.ok(Math.abs(cloudAt(F) - 1 / 16) < 0.01);
});

test("Boden als Wasser nur, wo der Seeteil Tiefe meldet", () => {
  const { g, view } = route();
  const F = buildFields(g, view, { sea: { pos: Array.from(g.pos), depth: [-1, NaN, 5, 5, 5] } });
  const blue = (x) => col(F, 6, x, 2) > col(F, 6, x, 0);
  assert.equal(blue(0), false);
  assert.equal(blue(F.nx - 1), true);
});
