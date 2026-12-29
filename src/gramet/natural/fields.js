/**
 * Naturansicht, Rechenteil: aus GRAMET-Gitter + `deriveView()`
 * werden optische Felder für den Shader (gl.js). Reine CPU-Rechnung,
 * kein DOM, damit sie sich in Node prüfen lässt.
 *
 * WAS IST MODELL, WAS IST ANNAHME
 *  - Modell: Bedeckung (clc), Wolkenwasser/-eis (qw/qi), Temperatur, Sicht,
 *    Niederschlagsrate und -phase, Sonnenstand (gerechnet).
 *  - Annahme (NICHT kalibriert): Tropfenradius 10 µm, Eisteilchenradius 40 µm;
 *    Wassergehalt dort, wo das Modell Bedeckung, aber kein Kondensat führt
 *    (`fallbackCondensate`); Wolkengattung je Schicht (`genera.js`), aus ihr
 *    Quell-, Zellen- oder Schleierform; Form der Konvektionstürme.
 *  - Illustration: jede einzelne Wolkenkontur (Rauschen im Shader).
 */
import { iceFraction } from "../../clouds.js";
import { sunAltitude } from "../../astro.js";
import { cloudForms } from "./genera.js";

export const Z_TOP = 16000;      // m AGL, Oberrand der Feldtextur
export const Z_POW = 1.7;        // z = Z_TOP * s^Z_POW, feiner am Boden
export const NZ = 192;
const SUB = 8;                   // Stützstellen je Gitterintervall
const KELVIN = 273.15;

// Extinktion β [1/m] je g/m³: 1,5 / (ρ · r_eff)
export const BETA_WATER = 0.15;  // r_eff 10 µm
export const BETA_ICE = 0.041;   // r_eff 40 µm
// Zweistrom-Näherung: diffuse Transmission 1 / (1 + 0,75 (1-g) τ), g = 0,85
const DIFFUSE = 0.75 * 0.15;

const MIN_CF = 0.03;             // darunter zeichnet auch das Modellfeld nichts
const MIN_CONDENSATE = 1e-3;     // g/m³ in der Wolke; darunter gilt "kein Kondensat"

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, f) => a + (b - a) * f;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

/** Ersatz-Wassergehalt (g/m³ IN der Wolke): 40 % des adiabatischen Werts über
 *  der Schichtuntergrenze, gemischtphasig nach `iceFraction`. */
function fallbackCondensate(tC, aboveBaseM) {
  const ice = iceFraction(tC);
  const lwc = clamp(0.0018 * aboveBaseM * 0.4, 0.04, 0.5);
  const iwc = clamp(0.04 * Math.exp(0.045 * (tC + 15)), 0.002, 0.05);
  return { lwc: lwc * (1 - ice), iwc: iwc * ice };
}

/** Säulenwerte je Modelllevel einer Stunde. */
function columnOptics(grid, i, forms, useFallback, stats) {
  const { nk } = grid, o = i * nk;
  const out = { z: [], cf: [], lwc: [], iwc: [], T: [], cu: [], kind: [], fine: [], base: [] };
  let base = NaN;
  for (let k = 0; k < nk; k++) {
    const ix = o + k, z = grid.z[ix], T = grid.T[ix], p = grid.p[ix];
    if (!Number.isFinite(z) || !Number.isFinite(T)) continue;
    const cf = clamp(fin(forms.cf[ix]), 0, 1);
    const rho = fin(p, 101325 * Math.exp(-z / 8000)) / (287 * T);
    let lwc = 0, iwc = 0;
    if (cf >= MIN_CF) {
      if (!Number.isFinite(base)) base = z;
      // Gittermittel -> Gehalt in der Wolke
      lwc = (fin(grid.qw[ix]) * rho * 1e3) / Math.max(cf, 0.1);
      iwc = (fin(grid.qi[ix]) * rho * 1e3) / Math.max(cf, 0.1);
      if (z < 13000) stats.cloudy++;
      if (lwc + iwc < MIN_CONDENSATE) {
        if (z < 13000) stats.empty++;
        if (useFallback) ({ lwc, iwc } = fallbackCondensate(T - KELVIN, z - base));
      }
    } else base = NaN;
    out.z.push(z); out.cf.push(lwc + iwc > 0 ? cf : 0); out.lwc.push(lwc); out.iwc.push(iwc);
    out.T.push(T - KELVIN);
    for (const key of FORM) out[key].push(forms[key][ix]);
  }
  return out;
}

/** Formgrößen aus genera.js, wie der Gehalt mit der Bedeckung gewichtet. */
const FORM = ["cu", "kind", "fine", "base"];
const IN_CLOUD = ["lwc", "iwc", ...FORM];

/** Säule auf das feste Höhenraster interpolieren. */
function resample(c) {
  const r = Object.fromEntries(["cf", "T", ...IN_CLOUD].map((key) => [key, new Float32Array(NZ)]));
  let k = 0;
  for (let j = 0; j < NZ; j++) {
    const z = zOf(j);
    while (k < c.z.length - 2 && c.z[k + 1] < z) k++;
    const f = clamp((z - c.z[k]) / Math.max(1, c.z[k + 1] - c.z[k]), 0, 1);
    for (const key of ["cf", "T"]) r[key][j] = mix(c[key][k], c[key][k + 1], f);
    // Gehalt mit der Bedeckung gewichtet mitteln: am Rand soll die Wolke
    // schmaler, nicht dünner werden.
    const wa = c.cf[k] * (1 - f), wb = c.cf[k + 1] * f, w = wa + wb;
    for (const key of IN_CLOUD) r[key][j] = w > 1e-4 ? (c[key][k] * wa + c[key][k + 1] * wb) / w : 0;
  }
  return r;
}
export const zOf = (j) => Z_TOP * Math.pow((j + 0.5) / NZ, Z_POW);

// --- Himmel und Licht ----------------------------------------------------------

// Lineare RGB-Werte für Zenit, Horizont, Direktlicht. Von Hand gesetzt, keine
// Strahlungsrechnung. Bewusst nur Tag und Nacht mit stufenlosem Übergang wie
// im klassischen GRAMET: eine farbige Dämmerung wurde auf der Zeitachse zum
// senkrechten Farbband. Nachts aufgehellt ("Mondlicht" ohne Bezug zur echten
// Mondphase), sonst wäre die halbe Darstellung schwarz.
const NIGHT = { zenith: [0.010, 0.018, 0.045], horizon: [0.026, 0.042, 0.080], sun: [0.300, 0.350, 0.460] };
const DAY = { zenith: [0.060, 0.195, 0.550], horizon: [0.400, 0.590, 0.800], sun: [2.450, 2.200, 1.850] };

/** @param day 0 Nacht .. 1 Tag, aus `view.daylight` (dieselbe Kurve wie im
 *  klassischen GRAMET) */
export function skyAt(day) {
  // In Gamma 2,2 mischen, damit der Übergang fürs Auge gleichmäßig läuft
  const m = (k) => NIGHT[k].map((v, c) => Math.pow(mix(Math.pow(v, 1 / 2.2), Math.pow(DAY[k][c], 1 / 2.2), day), 2.2));
  return { zenith: m("zenith"), horizon: m("horizon"), sun: m("sun") };
}

/** Lichtrichtung im Bild. Punkt: Blick nach Süden, vormittags Licht von links
 *  (Ost), nachmittags von rechts. Route: Sonnenrichtung auf den Kurs `dir`
 *  (Einheitsvektor Ost, Nord) projiziert. Die Sonne ist zum Betrachter hin
 *  verlegt, damit die Wolken nicht im Gegenlicht stehen, und nie flacher als
 *  14° dargestellt. */
function lightDir(elev, tSec, lat, lon, day, dir) {
  const H = (((tSec / 3600 + lon / 15) % 24) - 12) / 12 * Math.PI;
  let along = Math.sin(H);
  if (dir) {
    const doy = (tSec / 86400) % 365.25, dec = -0.409 * Math.cos((2 * Math.PI * (doy + 10)) / 365.25), phi = (lat * Math.PI) / 180;
    const e = -Math.cos(dec) * Math.sin(H), n = Math.cos(phi) * Math.sin(dec) - Math.sin(phi) * Math.cos(dec) * Math.cos(H);
    along = (e * dir[0] + n * dir[1]) / Math.max(Math.hypot(e, n), 1e-6);
  }
  const at = (e, x) => { const h = Math.cos(e); return [x * h * 0.85, Math.sin(e), -h * Math.sqrt(1 - x * x * 0.72)]; };
  const sun = at((Math.max(14, elev) * Math.PI) / 180, along), moon = at(Math.PI / 4, 0.35);
  return sun.map((v, c) => mix(moon[c], v, day)); // gleitend, der Shader normiert
}

// --- Zusammenbau -----------------------------------------------------------------

/**
 * @param terrain echtes Gelände { pos, elevation } oder null = Modellgelände
 * @param sea     Seeteil der Host-App oder null (färbt den Boden als Wasser)
 * @param posOf   Bildanteil 0..1 -> `grid.pos`, `fracOf` die Umkehrung; ohne
 *   beide läuft die X-Achse linear in `grid.pos`
 * @returns {{ nx, nz, cloud: Float32Array (cf, lwc, iwc, cu),
 *   light: Float32Array (diffuse Transmission, kind, fine, base in km),
 *   cols: Float32Array (COL_ROWS Zeilen à nx RGBA), stats }}
 */
export const COL_ROWS = 8;
export function buildFields(grid, view, { fallback = true, towers = true, terrain = null, sea = null, posOf = null, fracOf = null } = {}) {
  const nt = grid.times.length, isPath = grid.meta.mode === "path";
  // Route: feiner, weil auch das Geländeprofil in diesem Raster liegt
  const nx = isPath ? Math.min(2048, Math.max(1025, (nt - 1) * SUB + 1)) : (nt - 1) * SUB + 1;
  const p0 = grid.pos[0], span = grid.pos[nt - 1] - p0;
  const at = locate(grid.pos, nx, posOf ?? ((f) => p0 + span * f));
  const forms = cloudForms(grid, view);
  const stats = { cloudy: 0, empty: 0, towers: 0 };
  const hours = [];
  for (let i = 0; i < nt; i++) hours.push(resample(columnOptics(grid, i, forms, fallback, stats)));
  softenForms(hours);

  const cloud = new Float32Array(nx * NZ * 4), light = new Float32Array(nx * NZ * 4);
  for (let x = 0; x < nx; x++) {
    const [i, f] = at[x];
    const a = hours[i], b = hours[i + 1];
    for (let j = 0; j < NZ; j++) {
      const o = (j * nx + x) * 4;
      const wa = a.cf[j] * (1 - f), wb = b.cf[j] * f, w = wa + wb;
      cloud[o] = w;
      cloud[o + 1] = w > 1e-4 ? (a.lwc[j] * wa + b.lwc[j] * wb) / w : 0;
      cloud[o + 2] = w > 1e-4 ? (a.iwc[j] * wa + b.iwc[j] * wb) / w : 0;
      const blend = (key) => (w > 1e-4 ? (a[key][j] * wa + b[key][j] * wb) / w : 0);
      cloud[o + 3] = blend("cu");
      light[o + 1] = blend("kind"); light[o + 2] = blend("fine"); light[o + 3] = blend("base") / 1000;
    }
  }
  if (towers) addTowers(cloud, light, nx, hours, view.cb, stats, Array.from(grid.pos, fracOf ?? ((p) => (p - p0) / span)));

  // Licht von oben: mittlere optische Dicke über dem Punkt
  for (let x = 0; x < nx; x++) {
    let tau = 0;
    for (let j = NZ - 1; j >= 0; j--) {
      const o = (j * nx + x) * 4;
      const dz = Z_TOP * (Math.pow((j + 1) / NZ, Z_POW) - Math.pow(j / NZ, Z_POW));
      const dTau = cloud[o] * (BETA_WATER * cloud[o + 1] + BETA_ICE * cloud[o + 2]) * dz;
      light[o] = 1 / (1 + DIFFUSE * (tau + dTau / 2));
      tau += dTau;
    }
  }
  blurLight(light, nx, Math.max(2, Math.round((0.6 * (nx - 1)) / (nt - 1))));
  return { nx, nz: NZ, cloud, light, cols: buildColumns(grid, view, nx, at, terrain, sea), stats };
}

/** Die Gattung springt von Stunde zu Stunde (Sc, Cu, Sc …), wenn eine Schwelle
 *  knapp verfehlt wird. Formgrößen deshalb mit den Nachbarspalten 1-2-1 mitteln,
 *  gewichtet mit der Bedeckung; die Basis bleibt, wie sie ist. */
function softenForms(hours) {
  const keys = ["cu", "kind", "fine"];
  const old = hours.map((h) => Object.fromEntries(keys.map((key) => [key, h[key].slice()])));
  hours.forEach((h, i) => {
    for (let j = 0; j < NZ; j++) {
      let w = 0; const sum = [0, 0, 0];
      for (let d = -1; d <= 1; d++) if (hours[i + d]) {
        const g = hours[i + d].cf[j] * (d ? 1 : 2);
        w += g; keys.forEach((key, n) => { sum[n] += old[i + d][key][j] * g; });
      }
      if (w > 1e-4) keys.forEach((key, n) => { h[key][j] = sum[n] / w; });
    }
  });
}

/** Texturspalten liegen gleichmäßig im BILD, die Gitterspalten einer Route
 *  nicht unbedingt: je Texturspalte [Gitterindex, Anteil zur nächsten]. */
function locate(pos, nx, posOf) {
  let i = 0;
  return Array.from({ length: nx }, (_, x) => {
    const p = posOf(x / (nx - 1));
    while (i < pos.length - 2 && pos[i + 1] < p) i++;
    return [i, clamp((p - pos[i]) / (pos[i + 1] - pos[i]), 0, 1)];
  });
}

/** Stückweise linear, NaN-Lücken übersprungen. */
function interp(xs, ys, p) {
  let a = -1, b = -1;
  for (let i = 0; i < xs.length; i++) if (Number.isFinite(ys[i])) { if (xs[i] <= p) a = i; else { b = i; break; } }
  if (a < 0) return b < 0 ? NaN : ys[b];
  return b < 0 ? ys[a] : mix(ys[a], ys[b], (p - xs[a]) / (xs[b] - xs[a]));
}

/** Diffuses Licht kommt auch von der Seite: waagerecht über rund ±1 Gitterspalte mitteln
 *  (zweimal Kastenfilter), sonst wirft jede Wolke einen Schatten mit
 *  senkrechter Kante. */
function blurLight(light, nx, r) {
  const row = new Float32Array(nx);
  for (let j = 0; j < NZ; j++) for (let pass = 0; pass < 2; pass++) {
    for (let x = 0; x < nx; x++) {
      let s = 0, n = 0;
      for (let d = -r; d <= r; d++) if (x + d >= 0 && x + d < nx) { s += light[(j * nx + x + d) * 4]; n++; }
      row[x] = s / n;
    }
    for (let x = 0; x < nx; x++) light[(j * nx + x) * 4] = row[x];
  }
}

/** Konvektionsspalten (`view.cb`, dieselbe Diagnose wie im klassischen GRAMET)
 *  als Türme eintragen: das Gitter löst sie nicht auf. Breite/Form Annahme.
 *  Der Rand läuft weich aus, damit das Rauschen im Shader die Kontur formt
 *  (Blumenkohl statt glatter Säule). Breiten in Gitterspalten.
 *  `at`: Lage der Gitterspalten im Bild, 0..1. */
function addTowers(cloud, light, nx, hours, cb, stats, at) {
  const unit = Math.max(1 / (at.length - 1), 1 / 48), per = (nx - 1) * unit; // Texturspalten je Einheit
  const bump = (v) => { const i = Math.floor(v), f = smooth(0, 1, v - i); return mix(hash(i), hash(i + 1), f); };
  (cb ?? []).forEach((c, i) => {
    if (!c || !(c.top > c.base)) return;
    stats.towers++;
    const mid = at[i] / unit, isCb = c.kind === "cb";
    const halfW = 0.55 + 0.2 * hash(i + 50), reach = isCb ? 2.6 : halfW * 1.4;
    const x0 = Math.max(0, Math.ceil((mid - reach) * per)), x1 = Math.min(nx - 1, Math.floor((mid + reach) * per));
    for (let x = x0; x <= x1; x++) {
      const dx = Math.abs(x / per - mid);
      // Mehrere Kuppen: Oberrand schwankt waagerecht, beim Cb deckelt die Tropopause
      const top = c.base + (c.top - c.base) * (isCb ? 1 : 1 - 0.22 * bump((x / per) * 4.3 + i * 7));
      for (let j = 0; j < NZ; j++) {
        const z = zOf(j), h = (z - c.base) / (top - c.base);
        if (h < 0 || h > 1.03) continue;
        const w = halfW * (0.80 + 0.35 * bump(h * 5 + i * 3)) * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, h - 0.45) / 0.58, 3)));
        const tower = isCb && h > 0.9 ? 0 : 0.94 * (1 - smooth(w * 0.55, w * 1.2 + 0.03, dx));
        // Amboss: oben glatt an der Tropopause, Unterseite steigt nach außen an
        const under = 0.80 + 0.13 * smooth(0.4, reach, dx);
        const anvil = isCb ? 0.96 * smooth(under - 0.03, under + 0.03, h) * (1 - smooth(0.97, 1.02, h)) * (1 - smooth(reach * 0.55, reach, dx)) : 0;
        const cf = Math.max(tower, anvil);
        const o = (j * nx + x) * 4;
        if (cf < 0.03 || cf < cloud[o]) continue;
        const ice = iceFraction(hours[i].T[j]), isAnvil = anvil > tower;
        cloud[o] = cf;
        cloud[o + 1] = Math.max(cloud[o + 1], isAnvil ? 0 : clamp(0.0018 * (z - c.base) * 0.35, 0.1, 0.9) * (1 - ice));
        cloud[o + 2] = Math.max(cloud[o + 2], isAnvil ? mix(0.12, 0.03, dx / reach) : 0.6 * ice);
        cloud[o + 3] = isAnvil ? 0.35 : 1;
        light[o + 1] = light[o + 2] = 0; light[o + 3] = isAnvil ? 0 : c.base / 1000;
      }
    }
  });
}

/** Wasser laut Seeteil der Host-App (`sea.depth` > 0, s. rows/sea.js). Ohne
 *  Seeteil ist nichts über Land und Wasser bekannt: dann Land. */
function onWater(sea, p) {
  if (!sea?.depth?.length) return false;
  let best = 0;
  for (let i = 1; i < sea.pos.length; i++) if (Math.abs(sea.pos[i] - p) < Math.abs(sea.pos[best] - p)) best = i;
  return sea.depth[best] > 0;
}

/** Niederschlagseinträge je Stunde (Index wie `grid.times`, sonst null);
 *  `hail`: Gewitter mit Hagel laut Wettercode 96/99. */
export function precipByHour(grid, view) {
  const byT = new Map(view.precip.map((p) => [p.t, p]));
  return Array.from(grid.pos, (t, i) => {
    const p = byT.get(t);
    return p ? { ...p, hail: grid.surface.wcode[i] === 96 || grid.surface.wcode[i] === 99 } : null;
  });
}

/** Spaltenwerte (eine Textur mit COL_ROWS Zeilen):
 *  0 Zenit rgb, Sternenlicht | 1 Horizont rgb | 2 Direktlicht rgb
 *  3 Lichtrichtung xyz | 4 Dunst β[1/m], voll bis, weg ab, trocken(HZ)
 *  5 Niederschlag Rate[mm/h], Oberkante, Schneegrenze, Schneeregen bis
 *  6 Boden rgb | 7 Neigung des Niederschlags (Wind, m/s), deren Mittel,
 *  Modellgelände und gezeichnetes Gelände (m AMSL; Punktmodus beide 0) */
function buildColumns(grid, view, nx, at, terrain, sea) {
  const isPath = grid.meta.mode === "path";
  const dirs = isPath ? Array.from(grid.times, (_, i) => {
    const a = Math.max(0, i - 1), b = Math.min(grid.times.length - 1, i + 1);
    const e = (grid.lon[b] - grid.lon[a]) * Math.cos((grid.lat[i] * Math.PI) / 180), n = grid.lat[b] - grid.lat[a], l = Math.hypot(e, n) || 1;
    return [e / l, n / l];
  }) : null;
  const nt = grid.times.length, s = grid.surface;
  const cols = new Float32Array(nx * COL_ROWS * 4);
  const entries = precipByHour(grid, view);
  const precip = [], haze = [], ground = [], tilt = [];
  let snowCover = 0, wet = 0, vis = 40000;
  for (let i = 0; i < nt; i++) {
    const p = entries[i];
    const h = (v, d) => (v === -Infinity ? -1000 : fin(v, d)); // Schnee auch im Tal unter Modellgrund
    // Sichtbar wird Niederschlag erst unter der Wolke: Oberkante ist die
    // Basis, nicht p.zTop. Bei tiefer oder aufliegender Wolke mindestens 2000 m,
    // sonst bliebe vom Niederschlag nichts zu sehen.
    const from = Number.isFinite(view.cloudBase[i]) ? Math.min(p?.zTop ?? 0, Math.max(view.cloudBase[i] + 300, 2000)) : p?.zTop;
    precip.push(p ? [p.rate, from, h(p.snowZ, p.type === "sn" ? -1000 : 20000), h(p.mixBelowZ, 0)] : null);
    vis = fin(s.visibility[i], vis);
    const fog = view.fog?.[i], hz = fog?.haze;
    haze.push([3.0 / clamp(vis, 60, 80000), hz ? hz.full : 150, hz ? Math.max(hz.top, hz.full + 60) : 1500, fog?.type === "HZ" ? 1 : 0]);
    const t2 = fin(s.t2m[i], 10), snow = p && p.snowZ === -Infinity;
    snowCover = clamp(snowCover + (snow ? p.rate * 0.35 : 0) - (t2 > 1 ? 0.03 * (t2 - 1) : 0), 0, 1);
    wet = clamp(wet * 0.7 + (p && !snow ? 0.6 : 0), 0, 1);
    // Auf der Route sind die Spalten verschiedene Orte: nichts aufsummieren
    if (isPath) { snowCover = snow ? clamp(0.5 + p.rate * 0.3, 0, 1) : 0; wet = p && !snow ? 0.7 : 0; }
    const white = Math.max(snowCover, t2 <= 0 ? 0.35 : 0);
    const dry = [0.13, 0.15, 0.065], wetC = [0.045, 0.06, 0.05], snowC = [0.72, 0.76, 0.82];
    ground.push(onWater(sea, grid.pos[i]) ? [0.018, 0.055, 0.085] : dry.map((v, c) => mix(mix(v, wetC[c], wet), snowC[c], white)));
    // Punkt: Blick nach Süden, Westwind weht im Bild nach links. Route: nach
    // rechts ist Kursrichtung.
    const wx = i * grid.nk + Math.min(8, grid.nk - 1);
    tilt.push(dirs ? -fin(grid.u[wx] * dirs[i][0] + grid.v[wx] * dirs[i][1]) : fin(grid.u[wx]));
  }
  // Die unterste Schicht liegt oft knapp um die Bedeckungsschwelle, die Basis
  // springt dann stundenweise um Kilometer und der Niederschlag bekäme Spitzen.
  // Deshalb höchstens das 1,3-Fache der niedrigsten Oberkante im Umfeld (±3 h).
  const tops = precip.map((p, i) => (p ? Math.min(p[1], 1.3 * Math.min(...precip.slice(Math.max(0, i - 3), i + 4).filter(Boolean).map((q) => q[1]))) : 0));
  precip.forEach((p, i) => { if (p) p[1] = tops[i]; });
  // Leere Stunden übernehmen Höhen der Nachbarn (Rate 0), sonst wandert die
  // Schneegrenze beim Interpolieren durchs Bild.
  for (let i = 0; i < nt; i++) if (!precip[i]) {
    const n = view.precip.length ? view.precip.reduce((a, b) => (Math.abs(b.t - grid.pos[i]) < Math.abs(a.t - grid.pos[i]) ? b : a)) : null;
    const q = n ? precip[grid.pos.indexOf(n.t)] : null;
    precip[i] = q ? [0, q[1], q[2], q[3]] : [0, 0, 20000, 0];
  }
  const tiltMean = tilt.reduce((a, b) => a + b, 0) / nt;
  const groundAt = (x, i, f) => {
    if (!isPath) return [0, 0];
    const model = mix(grid.elevation[i], grid.elevation[i + 1], f);
    const real = terrain ? interp(terrain.pos, terrain.elevation, mix(grid.pos[i], grid.pos[i + 1], f)) : NaN;
    return [model, fin(real, model)];
  };
  const put = (row, x, v) => cols.set(v, (row * nx + x) * 4);
  for (let x = 0; x < nx; x++) {
    const [i, f] = at[x];
    const lerp = (a) => a[i].map((v, c) => mix(v, a[i + 1][c], f));
    const t = mix(grid.times[i], grid.times[i + 1], f), lat = grid.lat[i], lon = grid.lon[i];
    const elev = sunAltitude(t * 1000, lat, lon), day = mix(view.daylight[i], view.daylight[i + 1], f), sky = skyAt(day);
    put(0, x, [...sky.zenith, 1 - day]);
    put(1, x, [...sky.horizon, 0]);
    put(2, x, [...sky.sun, elev]);
    put(3, x, [...lightDir(elev, t, lat, lon, day, dirs?.[i]), 0]);
    put(4, x, lerp(haze));
    put(5, x, lerp(precip));
    put(6, x, [...lerp(ground), 0]);
    put(7, x, [mix(tilt[i], tilt[i + 1], f), tiltMean, ...groundAt(x, i, f)]);
  }
  return cols;
}
