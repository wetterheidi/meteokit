import test from "node:test";
import assert from "node:assert/strict";
import { bandCoverage, cloudCeiling } from "../src/clouds.js";

const H = [10, 60, 300, 1000, 1900, 3000, 5000, 7000, 9000, 11000, 13000];
const col = (clc, h = H) => ({ nLevels: h.length, h: h.map((v) => [v]), clc: clc.map((v) => [v]) });

test("mächtige Wolke zählt in jedem berührten Stockwerk", () => {
  assert.deepEqual(bandCoverage(col([0, 0, 40, 100, 100, 90, 80, 60, 0, 0, 0]), 0), { low: 1, mid: 0.9, high: 0.6 });
});
test("getrennte Schichten bleiben in ihrem Stockwerk", () => {
  assert.deepEqual(bandCoverage(col([0, 0, 0, 50, 0, 0, 0, 0, 30, 0, 0]), 0), { low: 0.5, mid: 0, high: 0.3 });
});
test("Nebel zählt nicht, die Schicht darüber schon", () => {
  assert.deepEqual(bandCoverage(col([100, 100, 100, 0, 0, 70, 0, 0, 0, 0, 0]), 0), { low: 0, mid: 0.7, high: 0 });
});
test("mit fog zählt Nebel als tiefe Wolke", () => {
  assert.deepEqual(bandCoverage(col([100, 100, 100, 0, 0, 70, 0, 0, 0, 0, 0]), 0, { fog: true }), { low: 1, mid: 0.7, high: 0 });
});
test("aufliegende Wolke bis ins mittlere Stockwerk ist kein Nebel", () => {
  assert.deepEqual(bandCoverage(col([100, 100, 100, 100, 100, 80, 0, 0, 0, 0, 0]), 0), { low: 1, mid: 0.8, high: 0 });
});
test("unter FEW, über capM und Lücken zählen nicht", () => {
  assert.deepEqual(bandCoverage(col([0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 100]), 0), { low: 0, mid: 0, high: 0 });
  const h = [...H]; h[3] = NaN;
  assert.deepEqual(bandCoverage(col([0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0], h), 0), { low: 0, mid: 0, high: 0 });
});
test("Ceiling überspringt eine aufliegende Schicht, mit fog zählt sie", () => {
  const c = col([100, 100, 0, 0, 0, 100, 0, 0, 0, 0, 0]);
  assert.ok(cloudCeiling(c, 0).baseM > 1900);
  assert.equal(cloudCeiling(c, 0, { fog: true }).baseM, 10);
  assert.equal(cloudCeiling(col(H.map(() => 0)), 0, { fog: true }), null);
});
