import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rainProbability, rhFromDewpoint, codePhase, precipPhase } from '../src/precipphase.js';

const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('rainProbability nach Koistinen & Saltikoff (1998)', () => {
  // Exponent 0 bei T = 0, RH = 110 -> 0,5; Prüffall Oslo aus dem Konzeptpapier
  near(rainProbability(0, 110), 0.5, 1e-9);
  near(rainProbability(1.0, 96), 0.48);
  near(rainProbability(2.2, 88), 0.82);
  near(rainProbability(1.7, 86), 0.45);
  near(rainProbability(0.9, 91), 0.20);
  assert.ok(Number.isNaN(rainProbability(NaN, 90)));
  assert.ok(Number.isNaN(rainProbability(1, undefined)));
});

test('rhFromDewpoint', () => {
  near(rhFromDewpoint(10, 10), 100, 1e-9);
  near(rhFromDewpoint(20, 10), 52.5, 0.5);
  assert.ok(Number.isNaN(rhFromDewpoint(5, null)));
});

test('codePhase deckt den ICON-Codesatz ab', () => {
  for (const c of [0, 1, 2, 3, 45, 48]) assert.equal(codePhase(c), null);
  for (const c of [51, 53, 55, 61, 63, 65, 80, 81, 82]) assert.equal(codePhase(c), 'rain');
  for (const c of [71, 73, 75, 77, 85, 86]) assert.equal(codePhase(c), 'snow');
  for (const c of [56, 57, 66, 67]) assert.equal(codePhase(c), 'freezing');
  for (const c of [95, 96, 99]) assert.equal(codePhase(c), 'thunder');
  assert.equal(codePhase(null), null);
});

test('Prüffall Oslo (ICON-EU, 18.12.2026)', () => {
  assert.equal(precipPhase(61, { t2m: 1.0, rh2m: 96 }).phase, 'sleet');
  assert.equal(precipPhase(61, { t2m: 2.2, rh2m: 88 }).phase, 'rain');
  const h17 = precipPhase(71, { t2m: 1.7, rh2m: 86 });
  assert.equal(h17.phase, 'sleet');
  assert.equal(h17.codePhase, 'snow');
  assert.equal(precipPhase(71, { t2m: 0.9, rh2m: 91 }).phase, 'snow');
  assert.equal(precipPhase(71, { t2m: 0.5, rh2m: 96 }).phase, 'snow');
});

test('Regen-Code wird höchstens Schneeregen, Schnee-Code höchstens Schneeregen', () => {
  // P(Regen) ~ 0: trotzdem kein Schnee aus einem Regen-Code
  assert.equal(precipPhase(63, { t2m: -5, rh2m: 80 }).phase, 'sleet');
  // P(Regen) ~ 1: trotzdem kein Regen aus einem Schnee-Code
  assert.equal(precipPhase(73, { t2m: 8, rh2m: 95 }).phase, 'sleet');
});

test('Schneeschauer bleiben Schnee, Regenschauer werden abgeleitet', () => {
  for (const c of [85, 86]) {
    const r = precipPhase(c, { t2m: 3.5, rh2m: 80 });
    assert.ok(r.pRain > 0.3);
    assert.equal(r.phase, 'snow');
    assert.equal(r.showers, true);
  }
  assert.equal(precipPhase(80, { t2m: 1.0, rh2m: 96 }).phase, 'sleet');
});

test('gefrierend und Gewitter bleiben beim Code', () => {
  assert.equal(precipPhase(66, { t2m: 3, rh2m: 95 }).phase, 'freezing');
  assert.equal(precipPhase(95, { t2m: 0.5, rh2m: 95 }).phase, 'thunder');
});

test('ohne T/RH die Phase des Codes, ohne Niederschlag null', () => {
  const r = precipPhase(61);
  assert.equal(r.phase, 'rain');
  assert.ok(Number.isNaN(r.pRain));
  assert.equal(precipPhase(3, { t2m: 0, rh2m: 90 }).phase, null);
});

test('Taupunkt statt RH, Schauerkennung', () => {
  const r = precipPhase(80, { t2m: 1.0, td2m: 0.4 });
  near(r.pRain, rainProbability(1.0, rhFromDewpoint(1.0, 0.4)), 1e-12);
  assert.equal(r.showers, true);
  assert.equal(precipPhase(61, { t2m: 1 }).showers, false);
});

test('metarWeather schreibt Schneeregen als RASN/SNRA', async () => {
  const { metarWeather } = await import('../src/briefing.js');
  const sleet = { t2m: 1.0, rh2m: 96 }, cold = { t2m: -3, rh2m: 90 }, warm = { t2m: 6, rh2m: 90 };
  assert.equal(metarWeather(61, null, sleet), '-RASN');
  assert.equal(metarWeather(81, null, sleet), 'SHRASN');
  assert.equal(metarWeather(51, null, sleet), '-RASN');
  assert.equal(metarWeather(73, null, sleet), 'SNRA');
  assert.equal(metarWeather(85, null, sleet), '-SHSN');
  assert.equal(metarWeather(63, null, warm), 'RA');
  assert.equal(metarWeather(73, null, cold), 'SN');
  assert.equal(metarWeather(66, null, sleet), '-FZRA');
  assert.equal(metarWeather(61), '-RA', 'ohne Bodenwerte reiner Code');
  // GRAMET-Helfer mit Taupunkt aus der Spalte
  const { wxLabel } = await import('../src/gramet/derive.js');
  const surface = { wcode: [61, 61, NaN], t2m: [1.0, 6, 1], td2m: [0.4, 2, 1] };
  assert.equal(wxLabel(surface, 0), '-RASN');
  assert.equal(wxLabel(surface, 1), '-RA');
  assert.equal(wxLabel(surface, 2), 'N/A');
});
