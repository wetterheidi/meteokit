/**
 * Fröstl-Parameter: welche konvektive Erscheinung ein Profil hergibt, WENN die
 * Auslösetemperatur erreicht wird. Kriterien sind die Temperatur an der
 * Wolkenobergrenze (EL vom CCL aus) und die Mächtigkeit über der
 * Nullgradgrenze; sieben Stufen von −SHRA bis +TSRAGR.
 *
 * Portiert aus dem tlogp (`sounding_data/om/index.html`, Abschnitte „CCL und
 * Auslösetemperatur“ und „Fröstl-Index“); ändert sich dort etwas, hier
 * nachziehen. Vergleich mit dem Originalcode: test/froestl.test.mjs.
 *
 * NICHT dieselbe Rechnung wie gramet/hazards/convection.js: Thermodynamik und
 * CCL sind gleich, aber das EL ist hier wie im tlogp der UNTERSTE
 * Nulldurchgang des Auftriebs über dem CCL. Das GRAMET nimmt das höchste
 * Niveau mit Auftrieb, also über Sperrschichten hinweg.
 *
 * Profil: Niveaus vom Boden aufwärts, { p (hPa), z (m), t (°C), td (°C) }. z in
 * beliebigem, aber einheitlichem Bezug — es zählt nur der Abstand EL zu 0 °C.
 */

import { mixingRatio, tempFromMixingRatio, dryAdiabatT, moistStep } from "./gramet/hazards/convection.js";

const KELVIN = 273.15;
const FT_PER_M = 3.28084;
const ML_DEPTH_HPA = 100;
const DP_STEP_HPA = 5;

/** Stufen, stärkste zuerst: T an der Obergrenze ≤ tTop (°C) und Mächtigkeit
 *  über 0 °C ≥ depthFt. `level` 7 … 1. +TSRAGR verlangt T < −55. */
export const FROESTL_CLASSES = [
  { level: 7, id: "+TSRAGR", text: "heftiges Gewitter", tTop: -55, strict: true, depthFt: 27000 },
  { level: 6, id: "TSRAGR", text: "starkes Gewitter", tTop: -45, depthFt: 22000 },
  { level: 5, id: "TSRA", text: "mäßiges Gewitter", tTop: -35, depthFt: 17000 },
  { level: 4, id: "-TSRA", text: "leichtes Gewitter", tTop: -25, depthFt: 12000 },
  { level: 3, id: "+SHRA", text: "starker Schauer", tTop: -20, depthFt: 9000 },
  { level: 2, id: "SHRA", text: "mäßiger Schauer", tTop: -15, depthFt: 7000 },
  { level: 1, id: "-SHRA", text: "leichter Schauer", tTop: -10, depthFt: 5000 },
];

export function froestlClass(tTopC, depthFt) {
  return FROESTL_CLASSES.find((c) => (c.strict ? tTopC < c.tTop : tTopC <= c.tTop) && depthFt >= c.depthFt) ?? null;
}

/**
 * Profil aus Modelllevel-Reihen (Boden zuerst): Druck (hPa), T (°C),
 * spezifische Feuchte (g/kg). Taupunkt über Wasser wie im tlogp, Höhe
 * hydrostatisch über dem untersten Level (gleiche Stufen wie mit den Höhen
 * des Modells, 249 Profile, 23.12.2026). Lücken fallen heraus.
 */
export function profileFromLevels(p, t, q) {
  const L = [];
  let z = 0, tvPrev = 0;
  for (let i = 0; i < p.length; i++) {
    if (p[i] == null || t[i] == null || q[i] == null || (L.length && p[i] >= L[L.length - 1].p)) continue;
    const w = q[i] / 1000;
    const ln = Math.log(Math.max((w * p[i] * 100) / (0.622 + w * 0.378), 0.01) / 611.2);
    const tv = (t[i] + KELVIN) * (1 + 0.608 * w);
    if (L.length) z += (287.05 / 9.80665) * ((tv + tvPrev) / 2) * Math.log(L[L.length - 1].p / p[i]);
    tvPrev = tv;
    L.push({ p: p[i], z, t: t[i], td: Math.max(-99, (243.5 * ln) / (17.67 - ln)) });
  }
  return L;
}

/** Druckgewichtetes Mischungsverhältnis der untersten 100 hPa. */
function mixedLayerW(L) {
  const floor = L[0].p - ML_DEPTH_HPA;
  let sum = 0, dpSum = 0;
  for (let i = 0; i < L.length - 1 && L[i].p >= floor; i++) {
    const dp = L[i].p - Math.max(L[i + 1].p, floor);
    sum += ((mixingRatio(L[i].td, L[i].p) + mixingRatio(L[i + 1].td, L[i + 1].p)) / 2) * dp;
    dpSum += dp;
  }
  return sum / dpSum;
}

function findCcl(L, w) {
  let prev = null;
  for (const l of L) {
    const d = l.t - tempFromMixingRatio(w, l.p);
    if (d <= 0) {
      if (!prev) return { p: l.p, t: l.t, z: l.z };
      const f = prev.d / (prev.d - d);
      const mix = (k) => prev.l[k] + f * (l[k] - prev.l[k]);
      return { p: mix("p"), t: mix("t"), z: mix("z") };
    }
    prev = { d, l };
  }
  return null;
}

function moistTo(tK, p0, p) {
  while (p0 > p) {
    const dp = Math.min(DP_STEP_HPA, p0 - p);
    tK = moistStep(tK, p0, -dp);
    p0 -= dp;
  }
  return tK;
}

/** Virtueller Temperaturüberschuss (K) des Pakets gegenüber dem Niveau. */
function excess(l, tPclK) {
  const wEnv = l.td == null ? 0 : mixingRatio(l.td, l.p);
  return tPclK * (1 + 0.608 * mixingRatio(tPclK - KELVIN, l.p)) - (l.t + KELVIN) * (1 + 0.608 * wEnv);
}

/**
 * @param {{p:number,z:number,t:number,td:number|null}[]} L  Profil, Boden zuerst
 * @returns {null | { cls, cclP, cclZ, cclT, taC, elP, elZ, elT, iso0Z, depthFt, capped }}
 *   cls Eintrag aus FROESTL_CLASSES oder null (nichts), taC Auslösetemperatur.
 *   Ohne CCL null. Ohne Auftrieb über dem CCL sind elP/elZ/elT null, ohne
 *   Nullgradgrenze (Boden ≤ 0 °C) iso0Z und depthFt; cls dann null.
 *   capped: Auftrieb bis zum obersten Niveau, das EL liegt also höher; das
 *   oberste Niveau gilt als Mindesthöhe (der tlogp zeigt dann nichts).
 */
export function froestl(L) {
  if (L.length < 3) return null;
  const w = mixedLayerW(L);
  if (!Number.isFinite(w)) return null;
  const ccl = findCcl(L, w);
  if (!ccl) return null;
  const taC = dryAdiabatT(ccl.t + KELVIN, ccl.p, L[0].p) - KELVIN;

  let iso0Z = null;
  for (let i = 0; i < L.length - 1; i++) {
    if (L[i].t >= 0 && L[i + 1].t < 0) {
      iso0Z = L[i].z + (L[i].t / (L[i].t - L[i + 1].t)) * (L[i + 1].z - L[i].z);
      break;
    }
  }

  // Unterster Vorzeichenwechsel + → − oberhalb des ersten Niveaus mit Auftrieb
  let tK = ccl.t + KELVIN, pCur = ccl.p, prev = null, el = null, capped = false;
  for (let i = 1; i < L.length; i++) {
    const l = L[i];
    if (l.p > ccl.p) continue;
    tK = moistTo(tK, pCur, l.p);
    pCur = l.p;
    const d = excess(l, tK);
    if (d > 0) prev = { d, l };
    else if (prev) {
      const f = prev.d / (prev.d - d);
      const mix = (k) => prev.l[k] + f * (l[k] - prev.l[k]);
      el = { p: mix("p"), z: mix("z"), t: mix("t") };
      break;
    }
  }
  if (!el && prev) { el = prev.l; capped = true; }

  const depthFt = el && iso0Z != null ? Math.max(0, (el.z - iso0Z) * FT_PER_M) : null;
  return {
    cls: depthFt == null ? null : froestlClass(el.t, depthFt),
    cclP: ccl.p, cclZ: ccl.z, cclT: ccl.t, taC,
    elP: el?.p ?? null, elZ: el?.z ?? null, elT: el?.t ?? null, iso0Z, depthFt, capped,
  };
}
