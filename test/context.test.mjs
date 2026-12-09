import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContextSync, contextFromSearch, contextToSearch, normalizePatch } from '../src/context.js';

const wait = ms => new Promise(r => setTimeout(r, ms));
const CH = () => `test-${Math.random()}`;

test('URL hin und zurück', () => {
  const s = '?lat=47.9&lon=11.3&elev=610&label=Platz&t=2026-12-03T06:00Z&run=icon-d2:2026120300&hmin=0&hmax=500&href=AGL';
  const ctx = contextFromSearch(s);
  assert.deepEqual(ctx.point, { lat: 47.9, lon: 11.3, elev: 610, label: 'Platz' });
  assert.equal(ctx.time, '2026-12-03T06:00:00Z');
  assert.deepEqual(ctx.run, { model: 'icon-d2', init: '2026-12-03T00:00:00Z' });
  assert.deepEqual(ctx.heightRange, { min: 0, max: 500, ref: 'AGL' });
  assert.deepEqual(contextFromSearch(contextToSearch(ctx)), ctx);
});

test('fremde URL-Parameter bleiben erhalten, ungültige Felder werden verworfen', () => {
  assert.match(contextToSearch({ point: { lat: 1, lon: 2 } }, '?expert=1'), /expert=1/);
  const ctx = contextFromSearch('?lat=999&lon=11&t=2026-12-03T06:00Z');
  assert.equal(ctx.point, undefined);
  assert.equal(ctx.time, '2026-12-03T06:00:00Z');
});

test('normalizePatch rundet und prüft', () => {
  assert.deepEqual(normalizePatch({ point: { lat: '47.123456', lon: 11 } }).point, { lat: 47.1235, lon: 11 });
  assert.throws(() => normalizePatch({ heightRange: { min: 500, max: 0 } }));
});

test('Änderung in Tab A kommt in Tab B an, ohne Echo', async () => {
  const channel = CH();
  const a = createContextSync({ app: 'meteomap', channel, throttleMs: 10 });
  const b = createContextSync({ app: 'tlogp', channel, throttleMs: 10 });
  const seenA = [], seenB = [];
  a.onChange((c, i) => seenA.push(i));
  b.onChange((c, i) => seenB.push(i));
  a.set({ point: { lat: 47.9, lon: 11.3 } });
  await wait(60);
  assert.deepEqual(b.get().point, { lat: 47.9, lon: 11.3 });
  assert.deepEqual(seenB, [{ changed: ['point'], source: 'meteomap' }]);
  assert.deepEqual(seenA, [{ changed: ['point'], source: 'local' }]);
  a.close(); b.close();
});

test('neuer Tab übernimmt laufenden Kontext (hello/state)', async () => {
  const channel = CH();
  const a = createContextSync({ app: 'a', channel, throttleMs: 10 });
  a.set({ time: '2026-12-03T06:00Z' });
  await wait(30);
  const c = createContextSync({ app: 'c', channel, initial: { time: '2026-01-01T00:00Z' } });
  await wait(60);
  assert.equal(c.get().time, '2026-12-03T06:00:00Z');
  a.close(); c.close();
});

test('initialWins: Deep-Link setzt sich durch', async () => {
  const channel = CH();
  const a = createContextSync({ app: 'a', channel, throttleMs: 10 });
  a.set({ time: '2026-12-03T06:00Z' });
  await wait(30);
  const c = createContextSync({ app: 'c', channel, throttleMs: 10, initial: { time: '2026-12-04T12:00Z' }, initialWins: true });
  await wait(60);
  assert.equal(a.get().time, '2026-12-04T12:00:00Z');
  assert.equal(c.get().time, '2026-12-04T12:00:00Z');
  a.close(); c.close();
});

test('follow aus: Änderungen werden gesammelt und beim Einschalten nachgeliefert', async () => {
  const channel = CH();
  const a = createContextSync({ app: 'a', channel, throttleMs: 10 });
  const b = createContextSync({ app: 'b', channel, follow: false });
  const seen = [];
  b.onChange((c, i) => seen.push(i));
  a.set({ point: { lat: 1, lon: 2 } });
  await wait(60);
  assert.equal(seen.length, 0);
  b.follow = true;
  assert.deepEqual(seen, [{ changed: ['point'], source: 'resume' }]);
  a.close(); b.close();
});

test('schnelle Änderungen werden zu einer Nachricht zusammengefasst', async () => {
  const channel = CH();
  const a = createContextSync({ app: 'a', channel, throttleMs: 40 });
  const b = createContextSync({ app: 'b', channel });
  let n = 0;
  b.onChange(() => n++);
  for (let h = 0; h < 10; h++) a.set({ time: Date.UTC(2026, 11, 3, h) });
  await wait(100);
  assert.equal(n, 1);
  assert.equal(b.get().time, '2026-12-03T09:00:00Z');
  a.close(); b.close();
});

test('eingebettet: zentraler Schalter der Hülle steuert das Folgen', async () => {
  const channel = CH();
  const { COCKPIT_CHANNEL } = await import('../src/context.js');
  const shell = new BroadcastChannel(COCKPIT_CHANNEL);
  let asked = 0;
  shell.onmessage = ({ data }) => { if (data?.type === 'follow?') { asked++; shell.postMessage({ type: 'follow', on: false }); } };
  const a = createContextSync({ app: 'a', channel, throttleMs: 10 });
  const b = createContextSync({ app: 'b', channel, embedded: true, follow: true });
  assert.equal(b.embedded, true);
  await wait(40);
  assert.equal(asked, 1);
  assert.equal(b.follow, false);
  const seen = [];
  b.onChange((c, i) => seen.push(i.source));
  a.set({ point: { lat: 3, lon: 4 } });
  await wait(60);
  assert.deepEqual(seen, []);
  shell.postMessage({ type: 'follow', on: true });
  await wait(30);
  assert.equal(b.follow, true);
  assert.deepEqual(seen, ['resume']);
  a.close(); b.close(); shell.close();
});

test('isEmbedded liest ?embed', async () => {
  const { isEmbedded } = await import('../src/context.js');
  assert.equal(isEmbedded('?embed=1&lat=1'), true);
  assert.equal(isEmbedded('?lat=1'), false);
});

test('path: Strecke prüfen, runden, nicht in der URL', async () => {
  const p = normalizePatch({ path: { id: 'L1', points: [[48.123456789, 11.5], { lat: 48.2, lon: 11.6 }] } });
  assert.deepEqual(p.path, { points: [{ lat: 48.12346, lon: 11.5 }, { lat: 48.2, lon: 11.6 }], id: 'L1' });
  assert.equal(normalizePatch({ path: null }).path, null);
  assert.throws(() => normalizePatch({ path: { points: [[48, 11]] } }));
  assert.equal(contextToSearch({ path: p.path, time: '2026-12-09T12:00:00Z' }), '?t=2026-12-09T12%3A00Z');
});

test('path kommt im anderen Tab an', async () => {
  const a = createContextSync({ app: 'a', throttleMs: 0, channel: 'test-path', embedded: false });
  const b = createContextSync({ app: 'b', throttleMs: 0, channel: 'test-path', embedded: false });
  const got = [];
  b.onChange((ctx, { changed }) => { if (changed.includes('path')) got.push(ctx.path); });
  a.set({ path: { points: [[1, 2], [3, 4]] } });
  await new Promise(r => setTimeout(r, 60));
  assert.equal(got.length, 1);
  assert.equal(got[0].points.length, 2);
  a.close(); b.close();
});
