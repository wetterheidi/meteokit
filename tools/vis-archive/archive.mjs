/** Gemeinsame Helfer von analyze.mjs und compare-metar.mjs (Archiv lesen, Säulen bauen). */

import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

// Tage mit unvollständigen DWD-Läufen: Modellflächen und Sichtfeld passen
// dort nicht zusammen (DWD-Störung 10.–12.10.2026). Mit --exclude-days ""
// lassen sie sich wieder einbeziehen.
export const DEFAULT_EXCLUDE_DAYS = ["2026-10-10", "2026-10-11", "2026-10-12"];

export async function readRows(dir) {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".csv")).sort();
  const rows = [];
  for (const f of files) {
    const [head, ...lines] = (await readFile(join(dir, f), "utf8")).trim().split("\n");
    const cols = head.split(",");
    for (const l of lines) {
      const vals = l.split(",");
      const r = {};
      cols.forEach((c, i) => {
        r[c] = c === "station" || c === "time" || c === "vis_source" ? vals[i] : vals[i] === "" ? NaN : Number(vals[i]);
      });
      rows.push(r);
    }
  }
  return rows;
}

export function nLevels(row) {
  let n = 0;
  while (`temperature_k${n}` in row) n++;
  return n;
}

export function columnFromRow(r, nl, useLevelPrecip = true) {
  const levels = [];
  for (let k = 0; k < nl; k++) {
    levels.push({
      z: r[`height_agl_k${k}`],
      p: r[`pressure_k${k}`] * 100,
      T: r[`temperature_k${k}`] + 273.15,
      qv: r[`specific_humidity_k${k}`] / 1000,
      qc: r[`cloud_water_k${k}`] / 1000,
      qi: r[`cloud_ice_k${k}`] / 1000,
      u: r[`wind_u_component_k${k}`] / 3.6,
      v: r[`wind_v_component_k${k}`] / 3.6,
      clc: r[`cloud_cover_k${k}`] / 100,
      // qr/qs/qg (ICON-D2 ab 2026-11-09), NaN -> Bodenraten-Ersatz bzw. 0
      ...(useLevelPrecip ? {
        qr: r[`rain_water_k${k}`] / 1000, qs: r[`snow_water_k${k}`] / 1000, qg: r[`graupel_water_k${k}`] / 1000,
      } : {}),
    });
  }
  return { levels, time: Date.parse(`${r.time}:00Z`), lat: r.grid_lat, lon: r.grid_lon };
}

// Bodenraten [mm/h] für hydroFromSurfaceRates: nur gitterskalig (`rain` =
// rain_gsp, `snowfall` = snow_gsp · 0,7 cm, s. docs/SICHTWEITE.md). Die
// Werte sind Summen der vorangehenden Stunde; ICON nutzt Momentanwerte zur
// Zeit t, daher wahlweise die Stunde davor, danach oder das Mittel.
export function ratesFor(r, nx, timing) {
  const at = (x) => ({ rain: x?.rain ?? NaN, snow: (x?.snowfall ?? NaN) / 0.7 });
  const a = at(r), b = at(nx);
  const pick = (k) => {
    if (timing === "now") return a[k];
    if (timing === "next") return b[k];
    if (!Number.isFinite(b[k])) return a[k];
    return timing === "min" ? Math.min(a[k], b[k]) : (a[k] + b[k]) / 2;
  };
  return { rain: pick("rain"), snow: pick("snow") };
}

export function median(xs) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
