import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gridFromColumn } from '../src/gramet/index.js';
import { deriveView } from '../src/gramet/derive.js';

/** Künstliche gesättigte Säule: T linear mit der Höhe (6,5 K/km), überall
 *  gleiches Wetter über drei Stunden. Liefert den Niederschlagseintrag. */
function precipFor(code, t2m, amount = 5) {
  const zs = Array.from({ length: 40 }, (_, k) => 10 + k * 300), n = 3;
  const t0 = Date.UTC(2026, 6, 1, 12) / 1000, time = [0, 1, 2].map((i) => t0 + i * 3600);
  const lv = (f) => zs.map((z) => Array(n).fill(f(z)));
  const tAt = (z) => t2m - 0.0065 * z, pAt = (z) => 1013 * Math.exp(-z / 8000);
  const qSat = (z) => { const T = tAt(z), e = 6.112 * Math.exp((17.62 * T) / (243.12 + T)); return (0.622 * e) / (pAt(z) - 0.378 * e); };
  const col = {
    time, nLevels: zs.length, elevation: 100, model: 'icon_d2', pmsl: Array(n).fill(1013),
    h: lv((z) => z), t: lv(tAt), p: lv(pAt), rh: lv(() => 100), q: lv(qSat),
    u: lv(() => 3), v: lv(() => 0), w: lv(() => 0), qw: lv(() => 0), qi: lv(() => 0),
    clc: lv((z) => (z > 1000 && z < 9000 ? 100 : 0)),
  };
  const s = (v) => Array(n).fill(v);
  const surface = { time, vars: {
    temperature_2m: s(t2m), dew_point_2m: s(t2m), weather_code: s(code), precipitation: s(amount), snowfall: s(0), cape: s(500),
  } };
  return deriveView(gridFromColumn(col, surface, 48, 11)).precip[1];
}

test('Hagelgewitter (96/99, "TSGR") ist kein Schneegriesel: Regen unter der Schneefallgrenze', () => {
  for (const code of [96, 99]) {
    const p = precipFor(code, 15);
    assert.equal(p.type, 'ra', `Code ${code}`);
    // 0 °C bei 15 °C und 6,5 K/km: rund 2300 m
    assert.ok(p.snowZ > 2000 && p.snowZ < 2600, `Code ${code}: snowZ ${p.snowZ}`);
  }
});

test('Hagelgewitter und Gewitter mit Regen (95) haben dieselbe Schneefallgrenze', () => {
  assert.equal(precipFor(96, 15).snowZ, precipFor(95, 15).snowZ);
});

test('Hagelgewitter bei durchgehendem Frost: Flocken bis zum Boden', () => {
  assert.equal(precipFor(96, -5).snowZ, -Infinity);
});

test('Schnee (73), Schneegriesel (77) und Schneeschauer (85) bleiben Schnee bis zum Boden', () => {
  for (const code of [73, 77, 85]) {
    const p = precipFor(code, -2);
    assert.equal(p.type, 'sn', `Code ${code}`);
    assert.equal(p.snowZ, -Infinity, `Code ${code}`);
  }
});
