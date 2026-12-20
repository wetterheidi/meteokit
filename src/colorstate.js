/**
 * Color State für viele Punkte mit möglichst wenigen Feldern
 * (`meteokit/colorstate`, für Kartenlayer). Rechnet dasselbe wie
 * `visibilitySeries()` + `colorState()` auf der vollen Säule, fragt aber nur
 * ab, was in das Ergebnis eingeht:
 *  - Hydrometeore, Feuchte, Windscherung: nur die untersten drei Flächen,
 *  - Stabilität (invfac): T, p, q der obersten Fläche unter 540 m (k950),
 *  - Wolkenbasis: Bedeckungsgrad bis über 2500 ft, darüber ist sie BLU.
 * Welche Flächen das sind, hängt vom Gelände ab; die Höhen sind zeitlich fest
 * und werden einmal für eine Stunde geholt. Geprüft 2026-12-20 gegen die volle
 * Säule, s. docs/SICHTWEITE.md 2.
 *
 * Ablauf: `colorStateHeightVars` (eine Stunde) → `colorStateNeeds` je Punkt →
 * `colorStateVars` je Block ähnlicher Punkte → `colorStateSeries` je Punkt.
 * Flächen zählen hier von unten: k = 0 ist die unterste.
 */
import { COLOR_STATES, colorState } from "./clouds.js";
import { precipLevelVars, visibilitySeries } from "./visibility.js";

const H950_M = 540.3130233;                 // wie in visibility.js
const BLU_BASE_M = COLOR_STATES[0].minBaseM;
const K_FULL = 3;                           // untere Flächen mit allen Feldern

/** Wert in `rank`, wenn zu der Stunde Daten fehlen. */
export const NO_COLOR_STATE = 255;

/** Namen der Höhenfelder; ICON-D2 liegt über Bergen enger (bis k = 20 nötig). */
export function colorStateHeightVars(nLevels, modelKey) {
  const n = modelKey === "icon_d2" ? 28 : 18;
  return Array.from({ length: n }, (_, k) => `height_agl_level${nLevels - k}`);
}

/** Nötige Flächen eines Punkts aus seinen Höhen (m AGL, von unten). */
export function colorStateNeeds(heights) {
  let k950 = 0;
  heights.forEach((z, k) => { if (z < H950_M) k950 = k; });
  const k = heights.findIndex((z) => z >= BLU_BASE_M);
  return { k950, kBase: k < 0 ? heights.length - 1 : k };
}

/**
 * Feldnamen für einen Block von Punkten (Vereinigung ihres Bedarfs), ohne
 * qr/qs/qg: die liefert `precipLevelVars()`, getrennt, damit man ohne sie
 * wiederholen kann.
 */
export function colorStateVars(nLevels, needs) {
  const lv = (name, k) => `${name}_level${nLevels - k}`;
  const vars = new Set(["rain", "snowfall", lv("relative_humidity", 0)]);
  for (let k = 0; k < K_FULL; k++) {
    for (const f of ["temperature", "pressure", "specific_humidity", "cloud_water", "cloud_ice", "cloud_cover"]) vars.add(lv(f, k));
  }
  for (const k of [0, 2]) { vars.add(lv("wind_u_component", k)); vars.add(lv("wind_v_component", k)); }
  let top = 0;
  for (const { k950, kBase } of needs) {
    for (const f of ["temperature", "pressure", "specific_humidity"]) vars.add(lv(f, k950));
    top = Math.max(top, kBase);
  }
  for (let k = K_FULL; k <= top; k++) vars.add(lv("cloud_cover", k));
  return [...vars];
}
export { precipLevelVars as colorStatePrecipVars };

/**
 * Color State je Stunde.
 * @param {object} hourly   Open-Meteo-Antwort mit `time` (Unix-Sekunden)
 * @param {number[]} heights  Höhen des Punkts (m AGL, von unten)
 * @param {number} nLevels  Flächenzahl des Modells
 * @param {{ lat: number, lon: number, model: string }} pos
 * @returns {{ rank: Uint8Array, estimated: Uint8Array }}  Rang wie
 *   `COLOR_STATES[].idx` (0 = BLU … 6 = RED) oder `NO_COLOR_STATE`;
 *   `estimated` = 1, wo die Sicht nur aus der Feuchte geschätzt ist
 */
export function colorStateSeries(hourly, heights, nLevels, { lat, lon, model }) {
  const { k950, kBase } = colorStateNeeds(heights);
  const { time } = hourly;
  const T = time.length;
  const nVis = Math.min(Math.max(k950 + 2, K_FULL), heights.length);
  const series = (name, k, f, fallback = NaN) => {
    const a = hourly[`${name}_level${nLevels - k}`];
    return Array.from({ length: T }, (_, i) => (a?.[i] == null ? fallback : a[i] * f));
  };
  const levels = (n, fn) => Array.from({ length: n }, (_, k) => fn(k));
  // Flächen dazwischen gehen nur mit ihrer Höhe ein; die Sichtrechnung
  // verlangt dort aber endliche Werte.
  const used = (k) => k < K_FULL || k === k950;
  const mid = (name, f, filler) => (k) => (used(k) ? series(name, k, f) : Array(T).fill(filler));
  const h = levels(heights.length, (k) => Array(T).fill(heights[k]));
  const clc = levels(kBase + 1, (k) => series("cloud_cover", k, 1));
  const t = levels(nVis, mid("temperature", 1, 0));
  const wind = (name) => levels(nVis, (k) => (k === 0 || k === 2 ? series(name, k, 1 / 3.6) : Array(T).fill(0)));
  const low = (name) => levels(K_FULL, (k) => series(name, k, 1e-3));
  const { vis } = visibilitySeries({
    time, h, t, clc,
    p: levels(nVis, mid("pressure", 1, 900)), q: levels(nVis, mid("specific_humidity", 1e-3, 0.003)),
    qw: low("cloud_water"), qi: low("cloud_ice"), u: wind("wind_u_component"), v: wind("wind_v_component"),
    qr: low("rain_water"), qs: low("snow_water"), qg: low("graupel_water"),
  }, { rain: hourly.rain, snowfall: hourly.snowfall }, { lat, lon, model });

  const col = { nLevels: kBase + 1, model, h, clc, t, rh: [series("relative_humidity", 0, 1)] };
  const rank = new Uint8Array(T).fill(NO_COLOR_STATE), estimated = new Uint8Array(T);
  for (let i = 0; i < T; i++) {
    if (!clc.every((a) => Number.isFinite(a[i]))) continue; // Lücke ist nicht „wolkenfrei“
    const cs = colorState(col, i, vis[i]);
    if (!cs) continue;
    rank[i] = cs.state.idx;
    if (cs.visEstimated) estimated[i] = 1;
  }
  return { rank, estimated };
}
