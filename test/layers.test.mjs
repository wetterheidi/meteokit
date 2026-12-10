import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLayerBus } from '../src/layers.js';

const tick = () => new Promise((r) => setTimeout(r, 30));

test('publish erreicht die Karte, request liefert den gehaltenen Stand', async () => {
  const ch = 'test-layers-' + Math.random();
  const tool = createLayerBus({ app: 'tool', channel: ch });
  tool.publish('traj', { n: 1 });
  const karte = createLayerBus({ app: 'karte', channel: ch });
  const got = [];
  karte.onLayer((k, d) => got.push([k, d]));
  karte.request();
  await tick();
  assert.deepEqual(got, [['traj', { n: 1 }]]);
  tool.publish('traj', null);
  await tick();
  assert.deepEqual(got.at(-1), ['traj', null]);
  karte.request();
  await tick();
  assert.equal(got.length, 2, 'zurückgezogener Layer wird nicht mehr geliefert');
  tool.close(); karte.close();
});

test('send/on für kurze Nachrichten, eigene Nachrichten kommen nicht zurück', async () => {
  const ch = 'test-layers-' + Math.random();
  const a = createLayerBus({ channel: ch }), b = createLayerBus({ channel: ch });
  const ga = [], gb = [];
  a.on('cursor', (p) => ga.push(p));
  b.on('cursor', (p) => gb.push(p));
  a.send('cursor', { s: 5 });
  await tick();
  assert.deepEqual(ga, []);
  assert.deepEqual(gb, [{ s: 5 }]);
  a.close(); b.close();
});

test('close zieht eigene Layer zurück', async () => {
  const ch = 'test-layers-' + Math.random();
  const a = createLayerBus({ channel: ch }), b = createLayerBus({ channel: ch });
  const got = [];
  b.onLayer((k, d) => got.push([k, d]));
  a.publish('x', [1]);
  a.close();
  await tick();
  assert.deepEqual(got, [['x', [1]], ['x', null]]);
  b.close();
});
