#!/usr/bin/env node
/**
 * Vergleich der eigenen Sicht (und der ICON-Sicht, solange es sie gab) mit
 * den archivierten METARs.
 *
 *   node compare-metar.mjs --data DIR
 *
 * Der rohe Vergleich misst vor allem den Vorhersagefehler des Modells, nicht
 * die Sichtformel. Deshalb zusätzlich "passend": nur Stunden, in denen das
 * gemessene Wetter zum vorhergesagten passt (MATCH). Nebel, Dunst und
 * Wolkenuntergrenze gehören bewusst NICHT zu den Kriterien: sie hängen direkt
 * an der Sicht, die Auswahl würde das Ergebnis vorwegnehmen.
 *
 * METAR zur vollen Stunde ± 15 min, Sicht auf 10 km begrenzt (9999/CAVOK).
 */

import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { iconVisibility, hydroFromSurfaceRates, precipFitFor, SUBGRID_FIT } from "../../src/visibility.js";
import { DEFAULT_EXCLUDE_DAYS, readRows, nLevels, columnFromRow, ratesFor, median } from "./archive.mjs";

const CAP = 10000;
const HOUR = 36e5;
// Höchstabstand Modell–METAR (T, Td ganzzahlig gemeldet; Wind in kt)
const MATCH = { dT: 1.5, dSpread: 1, dWind: 5, wet: 0.1 };
const V_SNOW = [0.2, 0.3, 0.45, 0.6];
const PRECIP = /^(?:[-+]|VC)?(?:SH|TS|FZ|BL|DR|MI)*((?:DZ|RA|SN|SG|PL|GR|GS|UP)+)$/;

const iso = (t) => new Date(t).toISOString().slice(0, 16);
const bodyOf = (raw) => raw.split(/ (?:TEMPO|BECMG|NOSIG|RMK)\b/)[0];

function metarVis(body) {
  if (/\bCAVOK\b/.test(body)) return CAP;
  const m = body.match(/(?:KT|MPS)(?: \d{3}V\d{3})? (\d{4})(?:NDV)?\b/);
  return m ? (m[1] === "9999" ? CAP : Math.min(Number(m[1]), CAP)) : NaN;
}

/** "none" | "rain" | "snow" (auch Schneeregen) | "other" */
function metarPrecip(body) {
  const codes = body.split(" ").filter((w) => !/^(?:VC|BL|DR)/.test(w)).map((w) => w.match(PRECIP)?.[1]).filter(Boolean).join("");
  if (!codes) return "none";
  if (/SN|SG/.test(codes)) return "snow";
  return /RA|DZ/.test(codes) ? "rain" : "other";
}

async function readMetars(dir) {
  const obs = new Map();
  for (const f of (await readdir(dir)).filter((x) => x.endsWith(".jsonl")).sort()) {
    for (const l of (await readFile(join(dir, f), "utf8")).split("\n")) {
      if (!l) continue;
      const o = JSON.parse(l);
      const body = bodyOf(o.rawOb);
      const vis = metarVis(body);
      const t = o.obsTime * 1000, h = Math.round(t / HOUR) * HOUR, dt = Math.abs(t - h);
      if (!Number.isFinite(vis) || dt > HOUR / 4) continue;
      const key = `${o.icaoId}|${iso(h)}`;
      if (obs.has(key) && obs.get(key).dt <= dt) continue;
      obs.set(key, { vis, dt, T: o.temp, Td: o.dewp, wind: o.wspd, precip: metarPrecip(body) });
    }
  }
  return obs;
}

function matches(r, nx, o) {
  if (![o.T, o.Td, o.wind].every(Number.isFinite) || !nx) return false;
  if (Math.abs(r.temperature_2m - o.T) > MATCH.dT) return false;
  if (Math.abs((r.temperature_2m - r.dew_point_2m) - (o.T - o.Td)) > MATCH.dSpread) return false;
  if (Math.abs(r.wind_speed_10m / 1.852 - o.wind) > MATCH.dWind) return false;
  const snow = Math.max(r.snowfall, nx.snowfall) > 0;
  const wet = Math.max(r.precipitation, nx.precipitation) >= MATCH.wet;
  if (o.precip === "none") return !wet;
  if (o.precip === "snow") return wet && snow;
  return o.precip === "rain" && wet && !snow;
}

function score(xs, f, th) {
  let hit = 0, miss = 0, fa = 0;
  for (const x of xs) {
    const c = f(x) < th, o = x.obs.vis < th;
    if (c && o) hit++; else if (o) miss++; else if (c) fa++;
  }
  const pct = (a, b) => (b ? ((100 * a) / b).toFixed(0) : "–").padStart(3);
  return `<${th}: n_obs=${hit + miss} POD${pct(hit, hit + miss)} FAR${pct(fa, hit + fa)} ` +
    `Bias ${hit + miss ? ((hit + fa) / (hit + miss)).toFixed(2) : "–"}`;
}

function line(name, xs, f) {
  if (xs.length) console.log(`  ${name.padEnd(30)} n=${String(xs.length).padStart(6)} | ${[5000, 1500, 800].map((t) => score(xs, f, t)).join(" | ")}`);
}

function ratio(xs, f) {
  const q = xs.map((x) => f(x) / x.obs.vis).sort((a, b) => a - b);
  return [0.25, 0.5, 0.75].map((p) => q[Math.floor(p * q.length)].toFixed(2)).join(" / ");
}

async function main() {
  const i = process.argv.indexOf("--data");
  const data = i > 0 ? process.argv[i + 1] : null;
  if (!data) throw new Error("--data DIR fehlt");
  const obs = await readMetars(join(data, "metar"));

  for (const model of ["icon_d2", "icon_eu"]) {
    const rows = (await readRows(join(data, model))).filter((r) => !DEFAULT_EXCLUDE_DAYS.includes(r.time.slice(0, 10)));
    const nl = nLevels(rows[0]);
    const byKey = new Map(rows.map((r) => [`${r.station}|${r.time}`, r]));
    const fit = precipFitFor(model);
    const all = [];
    for (const r of rows) {
      const o = obs.get(`${r.station}|${r.time}`);
      if (!o) continue;
      const nx = byKey.get(`${r.station}|${iso(Date.parse(`${r.time}:00Z`) + HOUR)}`);
      const col = columnFromRow(r, nl);
      const run = (p) => {
        col.hydro = hydroFromSurfaceRates(ratesFor(r, nx, "min"), p);
        return Math.min(iconVisibility(col, { variant: 3, subgrid: SUBGRID_FIT }).vis, CAP);
      };
      let calc;
      try { calc = run(fit); } catch { continue; } // unvollständige Säule
      if (!Number.isFinite(calc)) continue;
      const snow = o.precip === "snow" && Math.max(r.snowfall, nx?.snowfall ?? 0) > 0;
      all.push({ day: r.time.slice(0, 10), obs: o, calc, icon: Math.min(r.visibility, CAP), snow,
        match: matches(r, nx, o), vs: snow ? V_SNOW.map((vSnow) => run({ ...fit, vSnow })) : null });
    }
    console.log(`\n== ${model}`);
    for (const [label, sel] of [["alle", all], ["passend", all.filter((x) => x.match)]]) {
      const withVis = sel.filter((x) => Number.isFinite(x.icon)), noVis = sel.filter((x) => !Number.isFinite(x.icon));
      line(`${label}, mit VIS: ICON`, withVis, (x) => x.icon);
      line(`${label}, mit VIS: eigene`, withVis, (x) => x.calc);
      line(`${label}, ohne VIS: eigene`, noVis, (x) => x.calc);
      for (const [n, part] of [["mit VIS", withVis], ["ohne VIS", noVis]]) {
        const s = part.filter((x) => x.snow);
        if (!s.length) { console.log(`    Schnee, ${n}: n=0`); continue; }
        console.log(`    Schnee, ${n}: n=${s.length}, ${new Set(s.map((x) => x.day)).size} Tage, Median METAR ${median(s.map((x) => x.obs.vis))} m; ` +
          `Sicht/METAR Q1 / Median / Q3: eigene ${ratio(s, (x) => x.calc)}${n === "mit VIS" ? `, ICON ${ratio(s, (x) => x.icon)}` : ""}`);
        if (model !== "icon_d2") V_SNOW.forEach((v, j) => console.log(`      vSnow ${v}: ${ratio(s, (x) => x.vs[j])}`));
      }
    }
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
