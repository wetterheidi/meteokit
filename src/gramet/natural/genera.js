/**
 * Naturansicht: Wolkengattungen (`../../cloudtype.js`, dieselbe Diagnose wie in
 * 3DWx) auf die Spalten des GRAMET-Gitters angewendet und in das übersetzt, was
 * der Shader braucht. Die Gattung begründet nur den CHARAKTER der Wolke; wo ein
 * einzelnes Element steht, bleibt erfunden. Schwellen nicht kalibriert.
 */
import { classifyClouds, GENERA } from "../../cloudtype.js";
import { convectionColumns } from "../derive.js";

const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const FLOOR_RADIUS_M = 10000; // Umkreis für den Talboden, wie in cloudtype.js
/** Thermischer flacher Cumulus (Konvektivität 0,5) mit so viel Bedeckung ist
 *  keiner: Bei Nebel und Hochnebel liegt das Kondensationsniveau am Boden, die
 *  Auslösung ist dann trivial erfüllt. Zwischen beiden Werten gleitend. */
const CU_COVER = [0.6, 0.85];

/** Schleier nur, wo auch DIESE Höhe (fast) geschlossen ist. Die Diagnose vergibt
 *  ihn je Schicht; der lockere Ober- und Unterrand würde sonst zur vollen Decke
 *  und der Querschnitt zeigte mehr Wolke, als das Modell dort hat. */
const DECK_COVER = [0.6, 0.95];

const cache = new WeakMap();

/**
 * @returns {{ cf, cu, kind, fine, base: Float32Array (nt·nk), layers }}
 *   cf:   Bedeckung 0…1, bei Quellwolken unter dem Maximum aufgefüllt (flache Basis)
 *   cu:   Quellwolke 0…1
 *   kind: −1 zellig (Sc, Ac, Cc) … 0 glatt (St) … +1 durchgehender Schleier (As, Ns, Cs)
 *   fine: Elementgröße, 0 grob (Sc, mächtiger Cu) … 1 fein (Ac, Cc, Cu humilis)
 *   base: Untergrenze der Schicht (m über Modellgrund)
 *   layers[i]: [{ short, name, base, top }] von unten, m über Modellgrund
 */
export function cloudForms(grid, view) {
  const hit = cache.get(grid);
  if (hit) return hit;
  const nt = grid.times.length, nk = grid.nk, N = nt * nk;
  const scaled = (a, f) => Float32Array.from(a, f);
  const orog = Float32Array.from({ length: nt }, (_, i) => (Number.isFinite(grid.elevation?.[i]) ? grid.elevation[i] : 0));
  const s = grid.surface;
  const r = classifyClouds({
    cloud_cover: scaled(view.cloudFrac, (x) => x * 100),
    cloud_water: scaled(grid.qw, (x) => x * 1e3), cloud_ice: scaled(grid.qi, (x) => x * 1e3),
    specific_humidity: scaled(grid.qv, (x) => x * 1e3), temperature: scaled(grid.T, (x) => x - 273.15), wind_w: grid.w,
  }, { t2m: s.t2m, td2m: s.td2m, cape: s.cape, ww: s.wcode, rate: s.precip }, {
    orog, floor: valleyFloor(grid, orog), nLevels: nk,
    zMsl: Float32Array.from({ length: N }, (_, ix) => grid.z[ix] + orog[Math.floor(ix / nk)]),
    p: scaled(grid.p, (x) => x / 100),
  }, nt, convectionColumns(grid));

  const out = { cf: Float32Array.from(view.cloudFrac), cu: new Float32Array(N), kind: new Float32Array(N), fine: new Float32Array(N), base: new Float32Array(N), layers: [] };
  for (let i = 0; i < nt; i++) {
    const o = i * nk;
    out.layers.push(r.layers[i].map((L) => {
      const base = L.base - orog[i], top = L.top - orog[i], depth = top - base;
      let short = GENERA[L.genus].short, peak = -1, thermal = 0;
      const ks = [];
      for (let k = 0; k < nk; k++) if (grid.z[o + k] >= base && grid.z[o + k] <= top) { ks.push(k); if (peak < 0 || out.cf[o + k] > out.cf[o + peak]) peak = k; }
      if (peak < 0) return { short, name: GENERA[L.genus].name, base, top };
      const max = out.cf[o + peak], cf0 = ks.map((k) => out.cf[o + k]);
      if (L.conv < 0.6) thermal = smooth(CU_COVER[0], CU_COVER[1], max);
      ks.forEach((k, n) => {
        const ix = o + k;
        // Oben vereiste Quellwolken fasern aus
        const cu = smooth(0.3, 0.5, r.conv[ix]) * (1 - thermal) * (1 - 0.7 * smooth(0.85, 1, r.ice[ix]));
        out.cu[ix] = cu;
        out.kind[ix] = (r.sheet[ix] * smooth(DECK_COVER[0], DECK_COVER[1], cf0[n]) - Math.min(1, r.cell[ix] / 0.8)) * (1 - cu);
        const cells = 1 - smooth(Math.log2(600), Math.log2(1600), Math.log2(Math.max(1, r.elem[ix] * 6000)));
        out.fine[ix] = cells * (1 - cu) + cu * (1 - smooth(500, 2000, depth));
        out.base[ix] = base;
        if (k < peak) out.cf[ix] = cf0[n] + (max - cf0[n]) * cu;
      });
      if (short === "Cu" && thermal > 0.5) short = base < 400 && depth <= 1000 ? "St" : "Sc";
      return { short, name: GENERA.find((g) => g.short === short).name, base, top };
    }));
  }
  cache.set(grid, out);
  return out;
}

/** Tiefstes Modellgelände im Umkreis: Etagen zählen über dem Tal, nicht über dem
 *  Gipfel. Auf der Route nur entlang der Linie bekannt. */
function valleyFloor(grid, orog) {
  if (grid.meta.mode !== "path") return orog;
  return orog.map((_, i) => {
    let m = Infinity;
    for (let j = 0; j < orog.length; j++) {
      const dx = (grid.lon[j] - grid.lon[i]) * Math.cos((grid.lat[i] * Math.PI) / 180), dy = grid.lat[j] - grid.lat[i];
      if (Math.hypot(dx, dy) * 111195 <= FLOOR_RADIUS_M) m = Math.min(m, orog[j]);
    }
    return m;
  });
}
