import test from 'node:test';
import assert from 'node:assert/strict';
import { thinLine } from '../src/gpx.js';

const track = Array.from({ length: 5000 }, (_, i) => ({ lat: 48 + i * 1e-4, lon: 11 + 0.1 * Math.sin(i / 300) }));

test('thinLine: kurze Linien bleiben unverändert', () => {
  const p = track.slice(0, 50);
  assert.equal(thinLine(p, 200), p);
});

test('thinLine: hält die Grenze, Enden und Form', () => {
  const out = thinLine(track, 200);
  assert.ok(out.length <= 200 && out.length > 20, String(out.length));
  assert.equal(out[0], track[0]);
  assert.equal(out.at(-1), track.at(-1));
  assert.ok(Math.max(...out.map((p) => p.lon)) > 11.0999);
});

test('thinLine: geschlossene Runde bleibt erhalten', () => {
  const loop = Array.from({ length: 1001 }, (_, i) => ({ lat: 48 + 0.1 * Math.sin((i / 1000) * 2 * Math.PI), lon: 11 + 0.1 * Math.cos((i / 1000) * 2 * Math.PI) }));
  assert.ok(thinLine(loop, 40).length > 10);
});
