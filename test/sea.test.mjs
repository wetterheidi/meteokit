// Tests für src/sea.js (node --test)
import { test } from "node:test";
import assert from "node:assert/strict";
import { SEA_LIMITS, seaLevel, seaRelative, windAgainstCurrent, wavelengthM } from "../src/sea.js";

test("kritisch erst ÜBER dem Grenzwert", () => {
  assert.deepEqual([NaN, 0.49, 0.5, 1, 1.01].map((v) => seaLevel(v, SEA_LIMITS.waveM)), [-1, 0, 1, 1, 2]);
});

test("See relativ zum Kurs (Wellenrichtung = wohin)", () => {
  assert.equal(seaRelative(90, 270), "vorn");     // Kurs Ost, Wellen laufen nach West
  assert.equal(seaRelative(90, 90), "achtern");
  assert.equal(seaRelative(90, 180), "seite");
  assert.equal(seaRelative(350, 190), "vorn");    // über Nord hinweg
  assert.equal(seaRelative(NaN, 10), null);
});

test("Strom gegen Wind: Wind woher, Strom wohin", () => {
  assert.equal(windAgainstCurrent(1, 270, 8, 270), true);   // Westwind, Strom setzt nach West
  assert.equal(windAgainstCurrent(1, 90, 8, 270), false);   // gleiche Richtung
  assert.equal(windAgainstCurrent(0.3, 270, 8, 270), false);
  assert.equal(windAgainstCurrent(1, 270, 3, 270), false);
  assert.equal(windAgainstCurrent(1, 10, 8, 350), true);
});

test("Wellenlänge: Tiefwasser gT²/2π, im Flachen kürzer", () => {
  assert.ok(Math.abs(wavelengthM(4, 500) - 24.98) < 0.05);
  assert.ok(wavelengthM(4, 2) < 20);
  assert.ok(Number.isNaN(wavelengthM(4, NaN)));
});
