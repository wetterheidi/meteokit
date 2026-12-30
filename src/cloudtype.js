/**
 * Wolkengattungen. Entstanden in 3DWx (Phase P0, s. dortiges README
 * „Wolkengattungen“), seit 2026-12-29 hier: 3DWx und die GRAMET-Naturansicht
 * (gramet/natural/genera.js) nutzen dieselbe Diagnose. „Shader“ und
 * cloudLayer.js meinen im Folgenden den von 3DWx.
 *
 * ACHTUNG: wolkerl-tiles (Serverkacheln für 3DWx) enthält eine Übertragung nach
 * Python. Jede Änderung an Schwellen oder Formeln muss dort nachgezogen werden.
 *
 * Grundsatz: Die Physik setzt die Parameter, das Rauschen später nur die Lage
 * der Wolkenelemente. Deshalb entstehen hier vor allem STETIGE Größen je
 * Punkt und Level, die zwischen den Stunden gemischt werden können:
 *
 *  - ice:  Eisanteil des Kondensats 0…1. Wo ICON gitterskaliges Kondensat
 *          liefert, aus QI/(QC+QI); sonst wie in data.js aus der Temperatur
 *          (linear zwischen 0 °C und −38 °C).
 *  - conv: Konvektivität 0…1, das Maximum aus
 *          1. den Konvektionsspalten des GRAMET (meteokit `convectionColumns`,
 *             unverändert genutzt): Cb 1, TCU 0,85, Schaft ohne Symbol 0,6,
 *             jeweils zwischen Basis und Oberrand;
 *          2. thermisch ausgelöster flacher Cumulus, den die GRAMET-Spalte
 *             bewusst auslässt (Mächtigkeit unter 1500 m): 0,5 zwischen CCL
 *             und dem verdünnten EL;
 *          3. Aufwind im Level, gewichtet mit der Schichtung (θe): Hebung in
 *             potentiell labiler Luft ist eingelagerte oder abgehobene
 *             Konvektion, in stabiler Luft eher eine Welle (Lenticularis);
 *          4. Schichten der Gattung Cb: 1 (Amboss, s. towerForm in cloudLayer.js).
 *
 * Die Gattung selbst wird nur abgeleitet (Anzeige, Falschfarben): je Spalte
 * zusammenhängende Wolkenschichten, getrennt auch dort, wo die Konvektivität
 * die Schwelle 0,5 kreuzt, dann eine Entscheidung nach Etage, Mächtigkeit,
 * Bedeckung und Eisanteil. Ein Code lässt sich nicht zwischen Stunden mischen,
 * deshalb tragen die stetigen Größen die spätere Optik.
 *
 * ICON-D2 rechnet tiefe Konvektion explizit (Cb steht in QC/QI/w), flache
 * parametrisiert (Cu nur im Bedeckungsgrad). Für Cu humilis/mediocris liefert
 * daher erst die Parcel-Rechnung Basis und Oberrand.
 *
 * Läuft auch in Node (keine Abhängigkeit von config.js), s. 3DWx tools/cloudtype_check.mjs.
 */

import { convectionColumns, TRIGGER_EXCESS_K } from "./gramet/derive.js";

/** Anteil flüssiger Phase: 1 ab 0 °C, 0 unter −38 °C, linear dazwischen. */
export function liquidFraction(tC) {
  return Math.min(1, Math.max(0, (tC + 38) / 38));
}

/** Ab diesem Kondensat (g/kg) gilt eine Zelle als "aufgelöst" (ICON liefert QC/QI). */
export const Q_RESOLVED = 1e-3;

const KELVIN = 273.15;

/** Gattungen mit Code (Index), Kürzel, Name und Falschfarbe (sRGB 0…1). */
export const GENERA = [
  { short: "", name: "keine Zuordnung", color: [0.55, 0.55, 0.55] },
  { short: "St", name: "Stratus", color: [0.62, 0.62, 0.70] },
  { short: "Sc", name: "Stratocumulus", color: [0.35, 0.55, 0.95] },
  { short: "Cu", name: "Cumulus", color: [1.0, 0.85, 0.15] },
  { short: "Cb", name: "Cumulonimbus", color: [0.95, 0.15, 0.15] },
  { short: "Ns", name: "Nimbostratus", color: [0.30, 0.30, 0.45] },
  { short: "As", name: "Altostratus", color: [0.25, 0.75, 0.55] },
  { short: "Ac", name: "Altocumulus", color: [0.55, 0.95, 0.35] },
  { short: "Ci", name: "Cirrus", color: [0.85, 0.45, 0.95] },
  { short: "Cs", name: "Cirrostratus", color: [0.65, 0.35, 0.80] },
  { short: "Cc", name: "Cirrocumulus", color: [1.0, 0.55, 0.85] },
];
const G = Object.fromEntries(GENERA.map((g, i) => [g.short || "none", i]));

// ---- Schwellen (Vorgaben, nicht kalibriert; an den Fällen zu prüfen) --------

/** Ab diesem Bedeckungsgrad gehört ein Level zu einer Wolkenschicht. */
const F_LAYER = 0.05;
/** Lücken bis hierhin (m) trennen keine Schichten (wie in PRECIP_FS). */
const GAP_M = 300;
/**
 * Auch ein deutliches Bedeckungsminimum trennt Schichten: mindestens GAP_M
 * dick, Bedeckung unter SPLIT_ABS und unter SPLIT_REL der Maxima darunter und
 * darüber (je bis SPLIT_WIN_M entfernt). Es wird eine eigene Schicht. Am
 * 09.11.2026 über Altenstadt lag zwischen der Sc-Decke (bis 72 %) und einer
 * Eiswolke ab 5 km ein 1,6 km dicker Schleier mit 10–25 %; ohne die Trennung
 * wurde alles ein Ns, gemeldet waren Sc und darüber As.
 */
const SPLIT_ABS = 0.35;
const SPLIT_REL = 0.4;
const SPLIT_WIN_M = 3000;
/** Konvektive Schichten verbinden sich über größere Lücken (m). */
const CONV_GAP_M = 800;
/** Lose Schicht direkt unter Quellwolken (unter dieser Bedeckung) zählt zu ihnen. */
const FRACTUS_COVER = 0.5;
/** Ab hier gilt ein Level als konvektiv. */
const CONV_MIN = 0.5;
/** Konvektivität aus den GRAMET-Spalten je Symbol. */
const CONV_KIND = { cb: 1.0, tcu: 0.85, none: 0.6 };
/** Thermisch ausgelöster flacher Cumulus (CCL bis verdünntes EL). */
const CONV_SHALLOW = 0.5;
/** Ab dieser größten Bedeckung (%) im Quellbereich ist es kein flacher Cumulus
 *  mehr, sondern eine Schichtwolke: In Nebel und Hochnebel liegt das
 *  Kondensationsniveau am Boden oder in der Decke, die Auslösung ist dann
 *  trivial erfüllt. Geschätzt, nicht kalibriert. */
const SHALLOW_COVER_MAX = 85;
/** Aufwind (m/s), ab dem der Level-Beitrag beginnt bzw. voll ist. */
const W_START = 0.5;
const W_FULL = 2.5;
/**
 * Etagen nach Basis über Grund (m), wie CLOUD_BAND_* in clouds.js.
 * „Grund“ ist hier der Talboden der Umgebung (s. regionalFloor), nicht das
 * Modellgelände der Spalte: Im geglätteten Gebirge liegt das bis über 2 km
 * hoch, und eine Schicht in 3–5 km NN hieß über der Zugspitze Sc, daneben
 * über Garmisch As.
 */
const LOW_MAX = 2000;
const HIGH_MIN = 6500;
/** Darunter zählt eine eisige Schicht auch schon als hoch. */
const HIGH_ICE_MIN = 5000;
/** Stratus: Basis unter dieser Höhe über Grund und höchstens so mächtig. */
const ST_BASE_MAX = 400;
const ST_DEPTH_MAX = 1000;
/** Nimbostratus: so mächtig, Basis unter dieser Höhe über Grund. */
const NS_DEPTH = 2500;
const NS_BASE_MAX = 2500;
/** Altostratus statt Altocumulus ab dieser Mächtigkeit. */
const AS_DEPTH = 1500;
/**
 * … oder ab dieser Stabilität in der Schicht (dθe/dz, K/km). Ac entsteht durch
 * Umwälzung, die braucht eine labile oder neutrale Schicht. In der Warmfront am
 * 23.10.2026 waren die dünnen Schichten auf mittlerer Höhe meist stabil
 * (Median +1,5 K/km) und gehörten zur As-Decke, die zelligen Sc in der
 * Deutschen Bucht labil (−1,7 K/km).
 */
const AC_STAB_MAX = 1.5;
/** Zelligkeit von Sc und Ac: voll bis STAB_CELL[0], weg ab STAB_CELL[1] (K/km); der Rest wird Decke. */
const STAB_CELL = [0.5, 2.5];
/** Cirrostratus statt Cirrus ab diesem mittleren Bedeckungsgrad. */
const CS_COVER = 0.8;
/**
 * Hohe Schichten (P3). Decke (Cs-Schleier) stufenlos über den mittleren
 * Bedeckungsgrad CS_SHEET eingeblendet (seit P4 auch für As, Ns und
 * stabile Sc/Ac, dort über den größten, s. SHEET), Mitte bei CS_COVER: Ein Sprung bei
 * 0,8 gäbe zwischen benachbarten Spalten eine Kante.
 * Cirrocumulus entsteht wie Ac durch Umwälzung in einer dünnen, labilen
 * Schicht und enthält (noch) unterkühltes Wasser; reiner Eis-Cirrus über
 * labiler Schicht bleibt faserig (Generatorzellen des Ci uncinus). Gewicht
 * des Wassers: voll bis Eisanteil CC_ICE[0], weg ab CC_ICE[1]; der Dicke:
 * voll bis CC_DEPTH[0], weg ab CC_DEPTH[1] (m); Labilität wie STAB_CELL.
 * In den Testfällen erfüllen das 0–10 % der Ci (Cc ist die seltenste Gattung).
 * Cc ab einer Zelligkeit von CC_CELL.
 */
const CS_SHEET = [0.65, 0.9];
const CC_ICE = [0.9, 0.99];
const CC_DEPTH = [800, 1500];
const CC_CELL = 0.4;
/** Cumulus-Arten nach Mächtigkeit (m). */
const CU_HUMILIS_MAX = 1000;
/** Cb auch ohne GRAMET-Symbol: so mächtig und so kalt oben. */
const CB_DEPTH = 4000;
const CB_TOP_C = -20;

// ---- Form der Schichtwolken (P2) --------------------------------------------

/**
 * Zelligkeit je Gattung 0…1: wie stark die Schicht in Einzelelemente
 * (Ballen, Walzen, Flocken) zerfällt. Sc und Ac entstehen durch Umwälzung in
 * der Schicht (Abkühlung an der Oberseite durch Ausstrahlung), deshalb Zellen;
 * St, As und Ns sind gehobene, stabil geschichtete Decken und bleiben glatt.
 * Konvektive Gattungen (Cu, Cb) formt später P4, sie bleiben hier 0. Hohe
 * Schichten s. highShape; Cc aus konvektiven Schichten bekommt den Wert hier.
 */
const CELLULAR = { St: 0.15, Sc: 0.75, Ac: 0.85, Cc: 0.9 };
/**
 * Decke je Gattung 0…1: Die Bedeckung des Levels gilt dort nicht als
 * Flächenanteil (so viel Fläche voll Wolke, der Rest leer), sondern als Dichte
 * eines durchgehenden Schleiers. As und Ns sind gehobene Decken über Hunderte
 * Kilometer; ein As mit 30 % Bedeckung ist ein dünner Schleier (translucidus),
 * kein Feld aus Ballen. Bei der Flächendeutung wurde er genau das.
 * Das gilt aber nur für eine (fast) geschlossene Schicht: Die Decke wird über
 * den größten Bedeckungsgrad der Schicht eingeblendet, Grenzen CS_SHEET (P4,
 * Fall 13.11. Büsum). Der größte, nicht der mittlere wie beim Cs: Dicke Ns
 * sind innen geschlossen, an Ober- und Unterrand aber locker (Warmfront
 * 23.10.: größte Bedeckung im Median 0,93, mittlere 0,7). Vorher wurde jeder As mit 37 %
 * Bedeckung zu einem durchgehenden Schleier, und weil seine optische Dicke die
 * des ganzen Kondensats ist (Massenerhalt), war der Himmel trotz 50 % Blau
 * (Webcam) und 64 % Gesamtbedeckung im Modell fast ganz zu. Darunter bleibt
 * der Flächenanteil, also Lücken.
 */
const SHEET = { As: 1, Ns: 1 };
/**
 * Elementbreite (m) je Gattung, aus der Schichtdicke (ELEM_PER_DEPTH-fach)
 * und begrenzt auf den typischen Bereich: Sc-Ballen 0,8–3 km, Ac 0,4–1,2 km,
 * Cc 0,2–0,6 km (nach den Sehwinkeln der WMO-Definitionen: Sc über 5°, Ac 1–5°,
 * Cc unter 1°, in den typischen Höhen). Glatte Gattungen bekommen große Werte,
 * sie zerfallen ohnehin kaum. Ci und Cs wie Cc: Ihre Zelligkeit (s. highShape)
 * ist die eines angehenden Cc.
 */
const ELEM_RANGE = {
  Sc: [800, 3000], Ac: [400, 1200], Cc: [200, 600], Ci: [200, 600], Cs: [200, 600],
  St: [2000, 6000], As: [2000, 6000], Ns: [3000, 6000],
};
const ELEM_PER_DEPTH = 4;
/** Elementbreite im Klassenvolumen: 0…1 entspricht 0…ELEM_MAX_M. */
export const ELEM_MAX_M = 6000;
/** Massenausgleich im Klassenvolumen: 0…1 entspricht 0…COMP_MAX. */
export const COMP_MAX = 8;

/**
 * Form der Zellen, dieselben Formeln wie im Shader (cloudLayer.js density),
 * hier für den Massenausgleich. nc: Zellrauschen (0 Kern, 1 Rand),
 * r: Bedeckung des Levels / größte der Schicht, cover: größte Bedeckung.
 *  - Horizontal: Zelle, wo nc unter der Schwelle für `cover` liegt.
 *  - Vertikal: nur wo das Level nahe am Schichtmaximum liegt, zum Zellrand
 *    hin höhere Schwelle (dünner, oben gewölbt). Echte Sc- und Ac-Schichten
 *    sind 200–600 m dick, im Modell verschmiert die Diffusion sie über
 *    mehrere Level; mit der ganzen Schicht wurden aus den Zellen Säulen.
 *  - Dichte zum Zellrand hin geringer (von unten das hell-dunkle Muster).
 */
export const OCC_T0 = 0.45;
export const OCC_NC = 0.3;
export const OCC_W = 0.15;
export const COV_W = 0.12;
export function cellForm(nc, r, cover) {
  const cov = smoothstep(0.1 + 0.75 * nc - COV_W, 0.1 + 0.75 * nc + COV_W, cover);
  const t = OCC_T0 + OCC_NC * nc;
  const occ = smoothstep(t - OCC_W, t + OCC_W, r);
  return (cov * occ * (1 - 0.4 * nc)) / 0.8;
}

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Relative Feuchte (%) über Wasser aus q (g/kg), p (hPa), T (°C). */
function rhWater(qGkg, pHpa, tC) {
  const q = qGkg / 1000;
  const e = (q * pHpa) / (0.622 + 0.378 * q);
  const es = 6.112 * Math.exp((17.62 * tC) / (243.12 + tC));
  return (100 * e) / es;
}

/**
 * Level einer Spalte (Offset o) in einem deutlichen Bedeckungsminimum, s.
 * SPLIT_ABS. Nur Abschnitte von mindestens GAP_M Dicke zählen.
 */
function weakLevels(cc, z, o, nk) {
  const f = (k) => Math.max(0, cc[o + k] || 0) / 100;
  const cand = new Array(nk).fill(false);
  for (let k = 0; k < nk; k++) {
    const fk = f(k);
    if (fk < F_LAYER || fk >= SPLIT_ABS) continue;
    let below = 0, above = 0;
    for (let j = k - 1; j >= 0 && z[o + k] - z[o + j] <= SPLIT_WIN_M; j--) below = Math.max(below, f(j));
    for (let j = k + 1; j < nk && z[o + j] - z[o + k] <= SPLIT_WIN_M; j++) above = Math.max(above, f(j));
    cand[k] = fk < SPLIT_REL * Math.min(below, above);
  }
  const out = new Array(nk).fill(false);
  for (let k = 0; k < nk; ) {
    if (!cand[k]) { k++; continue; }
    let e = k;
    while (e + 1 < nk && cand[e + 1]) e++;
    const lo = k > 0 ? (z[o + k - 1] + z[o + k]) / 2 : 0;
    const hi = e < nk - 1 ? (z[o + e] + z[o + e + 1]) / 2 : z[o + e];
    if (hi - lo >= GAP_M) for (let j = k; j <= e; j++) out[j] = true;
    k = e + 1;
  }
  return out;
}

/** Umkreis (m) für den Talboden der Umgebung. */
const FLOOR_RADIUS_M = 10000;

/**
 * Talboden der Umgebung je Punkt: kleinstes Modellgelände im Umkreis
 * FLOOR_RADIUS_M (Rechteck, getrennt nach Zeilen und Spalten). Im Flachland
 * gleich dem Gelände selbst.
 * @param orog Gelände je Punkt (m NN), zeilenweise Süd→Nord, je Zeile West→Ost
 * @param dxM, dyM Gitterweite in m (Ost, Nord)
 */
export function regionalFloor(orog, nx, ny, dxM, dyM) {
  const rx = Math.max(0, Math.round(FLOOR_RADIUS_M / dxM));
  const ry = Math.max(0, Math.round(FLOOR_RADIUS_M / dyM));
  const tmp = new Float32Array(nx * ny);
  const out = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      let m = Infinity;
      for (let d = Math.max(0, i - rx); d <= Math.min(nx - 1, i + rx); d++) m = Math.min(m, orog[j * nx + d]);
      tmp[j * nx + i] = m;
    }
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      let m = Infinity;
      for (let d = Math.max(0, j - ry); d <= Math.min(ny - 1, j + ry); d++) m = Math.min(m, tmp[d * nx + i]);
      out[j * nx + i] = m;
    }
  }
  return out;
}

/**
 * Stabilität der Schicht k0…k1 einer Spalte (Offset o): dθe/dz in K/km
 * zwischen unterstem und oberstem Level, bei nur einem Level mit den Nachbarn.
 */
function layerStability(thE, z, o, k0, k1, nk) {
  if (k1 <= k0) { k0 = Math.max(0, k0 - 1); k1 = Math.min(nk - 1, k1 + 1); }
  return ((thE[k1] - thE[k0]) / Math.max(1, z[o + k1] - z[o + k0])) * 1000;
}

/** Äquivalent-potentielle Temperatur (K), Näherung nach Bolton ohne LCL-Term. */
function thetaE(tC, qGkg, pHpa) {
  const T = tC + KELVIN;
  const r = qGkg / 1000 / Math.max(1e-6, 1 - qGkg / 1000);
  return T * Math.pow(1000 / pHpa, 0.2854) * Math.exp((2.5e6 * r) / (1004 * T));
}

/**
 * Gitter im Format von meteokit/gramet/grid.js, die Gitterpunkte als „Zeiten“
 * (wie in haze.js). k = 0 unten; T in K, q in kg/kg, p in Pa, z m über Grund.
 */
function toMeteokitGrid(v, surf, geom, n) {
  const nk = geom.nLevels;
  const N = n * nk;
  const z = new Float32Array(N), T = new Float32Array(N), qv = new Float32Array(N);
  const qw = new Float32Array(N), qi = new Float32Array(N), clc = new Float32Array(N);
  const rh = new Float32Array(N), p = new Float32Array(N), w = new Float32Array(N);
  const u = new Float32Array(N), vv = new Float32Array(N);
  const nan = new Float32Array(N).fill(NaN);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < nk; k++) {
      const ix = i * nk + k;
      z[ix] = geom.zMsl[ix] - geom.orog[i];
      T[ix] = v.temperature[ix] + KELVIN;
      qv[ix] = v.specific_humidity[ix] / 1000;
      qw[ix] = Math.max(0, v.cloud_water[ix] || 0) / 1000;
      qi[ix] = Math.max(0, v.cloud_ice[ix] || 0) / 1000;
      clc[ix] = v.cloud_cover[ix];
      p[ix] = geom.p[ix] * 100;
      rh[ix] = rhWater(v.specific_humidity[ix], geom.p[ix], v.temperature[ix]);
      w[ix] = v.wind_w?.[ix] ?? NaN;
      u[ix] = v.wind_u_component?.[ix] ?? 0;
      vv[ix] = v.wind_v_component?.[ix] ?? 0;
    }
  }
  const col = (a) => a ?? new Float32Array(n).fill(NaN);
  const surface = {
    t2m: col(surf?.t2m), td2m: col(surf?.td2m), cape: col(surf?.cape), wcode: col(surf?.ww),
    visibility: new Float32Array(n).fill(NaN), precip: col(surf?.rate),
    rainRate: new Float32Array(n).fill(NaN), snowRate: new Float32Array(n).fill(NaN),
  };
  const idx = Float64Array.from({ length: n }, (_, i) => i);
  return {
    meta: { model: "icon_d2", mode: "point" },
    times: idx, pos: idx, nk,
    z, T, u, v: vv, w, qv, qw, qi, clc, rh, p, qr: nan, qs: nan, qg: nan,
    surface, derived: null,
  };
}

/**
 * Form einer hohen, nicht konvektiven Schicht (P3), s. CS_SHEET und CC_ICE.
 * @param L {ice, stab, cover, base, top}
 * @returns {{cell, sheet}}
 */
function highShape(L) {
  const liquid = 1 - smoothstep(CC_ICE[0], CC_ICE[1], L.ice);
  const unstable = 1 - smoothstep(STAB_CELL[0], STAB_CELL[1], L.stab);
  const thin = 1 - smoothstep(CC_DEPTH[0], CC_DEPTH[1], L.top - L.base);
  const cell = CELLULAR.Cc * liquid * unstable * thin;
  return { cell, sheet: smoothstep(CS_SHEET[0], CS_SHEET[1], L.cover) * (1 - cell) };
}

/**
 * Gattung einer Schicht.
 * @param L {base, top (m über Grund), baseRef (Basis über dem Talboden der Umgebung, für die Etagen), conv, cover, ice, tTop, stab (dθe/dz, K/km), kind, surfaceBased}
 */
function classifyLayer(L) {
  const H = L.top - L.base;
  if (L.conv >= CONV_MIN) {
    const deepCold = H >= CB_DEPTH && L.tTop <= CB_TOP_C;
    if (L.surfaceBased || L.baseRef < LOW_MAX) {
      if (L.kind === "cb" || deepCold) return { g: G.Cb };
      const species = L.kind === "tcu" ? "congestus" : H < CU_HUMILIS_MAX ? "humilis" : "mediocris";
      return { g: G.Cu, species };
    }
    if (L.baseRef < HIGH_MIN) return deepCold ? { g: G.Cb } : { g: G.Ac, species: "castellanus" };
    return { g: G.Cc };
  }
  if (H >= NS_DEPTH && L.baseRef < NS_BASE_MAX) return { g: G.Ns };
  const high = L.baseRef >= HIGH_MIN || (L.baseRef >= HIGH_ICE_MIN && L.ice >= 0.9);
  if (high) {
    if (highShape(L).cell >= CC_CELL) return { g: G.Cc };
    return { g: L.cover >= CS_COVER ? G.Cs : G.Ci };
  }
  if (L.baseRef >= LOW_MAX) return { g: H >= AS_DEPTH || L.stab >= AC_STAB_MAX ? G.As : G.Ac };
  return { g: L.base < ST_BASE_MAX && H <= ST_DEPTH_MAX ? G.St : G.Sc };
}

/**
 * Diagnose einer Stunde.
 * @param v Felder je Punkt × Level (unten→oben): cloud_cover (%), cloud_water,
 *          cloud_ice, specific_humidity (g/kg), temperature (°C), wind_w (m/s)
 * @param surf Bodenfelder dieser Stunde je Punkt oder null:
 *          {t2m, td2m (°C), cape, ww, rate (mm/h)}
 * @param geom {orog, zMsl, p (hPa), nLevels, floor (Talboden der Umgebung, m NN, s. regionalFloor; ohne: orog)}
 * @param convection Ergebnis von `convectionColumns`, falls der Aufrufer es für
 *          dieselben Spalten schon hat (GRAMET); sonst hier gerechnet
 * @returns {{ice, conv, cell, sheet, cover, elem, comp: Float32Array, genus: Uint8Array, layers: Array, stats, ms}}
 *   layers[i]: Schichten der Spalte i, unten→oben, Höhen in m über NN.
 *   Form der Schichtwolken (s. cellForm und cloudLayer.js density), je Level
 *   aus der nächsten Schicht, damit die lineare Interpolation an Basis und
 *   Oberkante nicht gegen 0 läuft:
 *   cell:  Zelligkeit 0…1 (über 1,5–2,5 km Schichtdicke ausgeblendet),
 *   sheet: Decke 0…1 (s. SHEET),
 *   cover: größter Bedeckungsgrad der Schicht (maximale Überlappung der Level),
 *          so viel Fläche decken die Zellen ab,
 *   elem:  Elementbreite / ELEM_MAX_M,
 *   comp:  Massenausgleich / COMP_MAX: Wolke der Schicht (Σ Bedeckung · Dicke)
 *          geteilt durch die Wolke, die cellForm daraus macht. Die Säule
 *          enthält so viel Wolke wie gemeldet, nur anders verteilt.
 *   tower: {base, top (m NN), cover, fill} je Level aus der nächsten
 *          konvektiven Schicht (P4, Türme): größte Bedeckung und mittlere
 *          Bedeckung über die Schichtdicke geteilt durch die größte. Ohne
 *          konvektive Schicht in der Spalte 0.
 */
export function classifyClouds(v, surf, geom, n, convection = null) {
  const t0 = performance.now();
  const nk = geom.nLevels;
  const N = n * nk;
  const grid = toMeteokitGrid(v, surf, geom, n);
  const cc = convection ?? convectionColumns(grid);

  const ice = new Float32Array(N);
  const conv = new Float32Array(N);
  const genus = new Uint8Array(N);
  const cell = new Float32Array(N);
  const cover = new Float32Array(N);
  const elemA = new Float32Array(N);
  const sheet = new Float32Array(N);
  const comp = new Float32Array(N);
  const tBase = new Float32Array(N);
  const tTop = new Float32Array(N);
  const tCover = new Float32Array(N);
  const tFill = new Float32Array(N);
  const layers = new Array(n);
  const stats = { genus: new Array(GENERA.length).fill(0), cb: { cb: 0, tcu: 0, none: 0 }, shallow: 0, tropopause: 0 };
  const thE = new Float32Array(nk);

  for (let i = 0; i < n; i++) {
    const o = i * nk;
    const cb = cc.cb[i];
    const pc = cc.conv[i];
    if (cb) stats.cb[cb.kind]++;
    if (Number.isFinite(cc.tropopause[i])) stats.tropopause++;
    const shallow = !cb && pc && Number.isFinite(pc.taC) && pc.tSfcC >= pc.taC - TRIGGER_EXCESS_K
      && Number.isFinite(pc.cclZ) && pc.elZDiluted > pc.cclZ;
    // Bereich des flachen Cumulus und seine größte Bedeckung (s. SHALLOW_COVER_MAX)
    const inShallow = (z) => shallow && z >= pc.cclZ - 100 && z <= pc.elZDiluted + 200;
    let shallowCover = 0;
    for (let k = 0; k < nk; k++) if (inShallow(grid.z[o + k])) shallowCover = Math.max(shallowCover, v.cloud_cover[o + k] || 0);
    const cumulus = shallow && shallowCover < SHALLOW_COVER_MAX;
    if (cumulus) stats.shallow++;
    for (let k = 0; k < nk; k++) thE[k] = thetaE(v.temperature[o + k], v.specific_humidity[o + k], geom.p[o + k]);

    for (let k = 0; k < nk; k++) {
      const ix = o + k;
      const zAgl = grid.z[ix];
      const tC = v.temperature[ix];
      const qc = Math.max(0, v.cloud_water[ix] || 0);
      const qi = Math.max(0, v.cloud_ice[ix] || 0);
      ice[ix] = qc + qi >= Q_RESOLVED ? qi / (qc + qi) : 1 - liquidFraction(tC);

      let c = 0;
      if (cb && zAgl >= cb.base - 100 && zAgl <= cb.top + 300) c = CONV_KIND[cb.kind] ?? CONV_KIND.none;
      else if (cumulus && inShallow(zAgl)) c = CONV_SHALLOW;
      const w = v.wind_w?.[ix];
      if (Number.isFinite(w) && w > W_START) {
        const k0 = Math.max(0, k - 1), k1 = Math.min(nk - 1, k + 1);
        const dThE = ((thE[k1] - thE[k0]) / Math.max(1, grid.z[o + k1] - grid.z[o + k0])) * 1000; // K/km
        const stab = dThE <= 0 ? 1 : dThE < 3 ? 0.6 : 0.3;
        c = Math.max(c, 0.8 * stab * smoothstep(W_START, W_FULL, w));
      }
      conv[ix] = c;
    }

    // Schichten: zusammenhängende Level mit Wolke, getrennt an Lücken > GAP_M,
    // an deutlichen Bedeckungsminima (s. SPLIT_ABS) und dort, wo die
    // Konvektivität die Schwelle kreuzt.
    const weak = weakLevels(v.cloud_cover, grid.z, o, nk);
    const out = [];
    let cur = null;
    for (let k = 0; k < nk; k++) {
      const ix = o + k;
      const f = Math.max(0, v.cloud_cover[ix] || 0) / 100;
      if (f < F_LAYER) continue;
      const isConv = conv[ix] >= CONV_MIN;
      const zLo = k > 0 ? (grid.z[ix - 1] + grid.z[ix]) / 2 : 0;
      const zHi = k < nk - 1 ? (grid.z[ix] + grid.z[ix + 1]) / 2 : grid.z[ix];
      const gap = cur ? zLo - cur.top : Infinity;
      if (!cur || gap > GAP_M || isConv !== cur.isConv || weak[k] !== cur.weak) {
        if (cur) out.push(cur);
        cur = { k0: k, k1: k, base: zLo, top: zHi, isConv, weak: weak[k], sumF: 0, sumIce: 0, nF: 0, conv: 0, maxF: 0, sumFdz: 0 };
      }
      cur.k1 = k;
      cur.top = zHi;
      cur.sumF += f;
      cur.sumIce += f * ice[ix];
      cur.nF++;
      cur.conv = Math.max(cur.conv, conv[ix]);
      cur.maxF = Math.max(cur.maxF, f);
      cur.sumFdz += f * (zHi - zLo);
    }
    if (cur) out.push(cur);

    // Zusammenführen: Ein Turm hat im 2,2-km-Gitter stellenweise kaum
    // Bedeckung, zerfiele sonst an jeder Lücke in „Cb + Ac + Cc“. Lose Fetzen
    // direkt unter einer Quellwolke (fractus, pannus) gehören zu ihr.
    const merged = [];
    for (const L of out) {
      const prev = merged[merged.length - 1];
      const gap = prev ? L.base - prev.top : Infinity;
      const towers = prev?.isConv && L.isConv && gap <= CONV_GAP_M;
      const scud = prev && !prev.isConv && L.isConv && gap <= GAP_M && prev.sumF / prev.nF < FRACTUS_COVER;
      if (towers || scud) {
        prev.isConv = true;
        prev.k1 = L.k1;
        prev.top = L.top;
        prev.sumF += L.sumF;
        prev.sumIce += L.sumIce;
        prev.nF += L.nF;
        prev.conv = Math.max(prev.conv, L.conv);
        prev.maxF = Math.max(prev.maxF, L.maxF);
        prev.sumFdz += L.sumFdz;
      } else {
        merged.push(L);
      }
    }

    const orog = geom.orog[i];
    layers[i] = merged.map((L) => {
      const L2 = {
        base: L.base, top: L.top, conv: L.conv, cover: L.sumF / L.nF, ice: L.sumIce / Math.max(L.sumF, 1e-6),
        tTop: v.temperature[o + L.k1],
        stab: layerStability(thE, grid.z, o, L.k0, L.k1, nk),
        baseRef: L.base + geom.orog[i] - (geom.floor?.[i] ?? geom.orog[i]),
        kind: cb && L.base <= cb.top && L.top >= cb.base ? cb.kind : null,
        surfaceBased: Boolean((cb && L.base <= cb.base + 300) || (shallow && L.base <= pc.cclZ + 300)),
      };
      const { g, species } = classifyLayer(L2);
      // Lücken bis GAP_M gehören zur Schicht und bekommen ihre Gattung mit,
      // sonst bliebe die Falschfarbe zwischen zwei Levels grau.
      for (let k = L.k0; k <= L.k1; k++) genus[o + k] = g;
      // Cb ist voll konvektiv, auch wenn die GRAMET-Spalte nur TCU oder kein
      // Symbol meldet und die Gattung aus Mächtigkeit und Kälte folgt (deepCold
      // in classifyLayer). Daran hängt der Amboss (s. towerForm in cloudLayer.js).
      if (g === G.Cb) for (let k = L.k0; k <= L.k1; k++) conv[o + k] = Math.max(conv[o + k], CONV_KIND.cb);
      stats.genus[g]++;
      const short = GENERA[g].short;
      const D = L.top - L.base;
      const [eMin, eMax] = ELEM_RANGE[short] ?? [2000, 6000];
      L.elem = Math.min(eMax, Math.max(eMin, ELEM_PER_DEPTH * D));
      // Stabile Sc und Ac wälzen nicht um: Zellen weg, dafür Decke.
      const stable = short === "Sc" || short === "Ac" ? smoothstep(STAB_CELL[0], STAB_CELL[1], L2.stab) : 0;
      L.cell = (CELLULAR[short] ?? 0) * (1 - smoothstep(1500, 2500, D)) * (1 - stable);
      L.sheet = (SHEET[short] ?? stable) * smoothstep(CS_SHEET[0], CS_SHEET[1], L.maxF);
      const high = short === "Ci" || short === "Cs" || short === "Cc";
      if (high && L.conv < CONV_MIN) ({ cell: L.cell, sheet: L.sheet } = highShape(L2));
      // Massenausgleich: Wolke, die cellForm aus der Schicht macht (Mittel über
      // die gleichverteilten Zellrauschwerte), gegen die gemeldete
      let formed = 0;
      for (let k = L.k0; k <= L.k1; k++) {
        const ix = o + k;
        const r = Math.max(0, v.cloud_cover[ix] || 0) / 100 / Math.max(L.maxF, 0.01);
        const dz = (k < nk - 1 ? grid.z[ix + 1] : grid.z[ix]) - (k > 0 ? grid.z[ix - 1] : 0);
        let m = 0;
        for (let j = 0; j < 16; j++) m += cellForm((j + 0.5) / 16, r, L.maxF);
        formed += (m / 16) * L.maxF * dz / 2;
      }
      L.comp = Math.min(COMP_MAX, L.sumFdz / Math.max(formed, 1e-6));
      return {
        genus: g, species, base: L.base + orog, top: L.top + orog,
        ice: L2.ice, conv: L.conv, cover: L2.cover, tTop: L2.tTop, stab: L2.stab,
      };
    });

    // Form je Level aus der nächsten Schicht (in ihr: aus ihr selbst)
    for (let k = 0; k < nk; k++) {
      const ix = o + k;
      let best = null;
      let dBest = Infinity;
      for (const L of merged) {
        const d = k < L.k0 ? L.k0 - k : k > L.k1 ? k - L.k1 : 0;
        if (d < dBest) { dBest = d; best = L; }
      }
      if (!best) continue;
      cell[ix] = best.cell;
      sheet[ix] = best.sheet;
      cover[ix] = best.maxF;
      elemA[ix] = best.elem / ELEM_MAX_M;
      comp[ix] = best.comp / COMP_MAX;
    }

    // Türme (P4) je Level aus der nächsten konvektiven Schicht, s. TOWER in
    // cloudLayer.js: Basis und Oberrand (m NN), größte Bedeckung und Füllung
    // (mittlere Bedeckung über die Schichtdicke / größte).
    const convL = merged.filter((L) => L.isConv);
    for (let k = 0; k < nk && convL.length; k++) {
      const ix = o + k;
      let best = null;
      let dBest = Infinity;
      for (const L of convL) {
        const d = k < L.k0 ? L.k0 - k : k > L.k1 ? k - L.k1 : 0;
        if (d < dBest) { dBest = d; best = L; }
      }
      const D = Math.max(1, best.top - best.base);
      tBase[ix] = best.base + orog;
      tTop[ix] = best.top + orog;
      tCover[ix] = best.maxF;
      tFill[ix] = Math.min(1, best.sumFdz / D / Math.max(best.maxF, 0.01));
    }
  }
  return {
    ice, conv, cell, sheet, cover, elem: elemA, comp, genus, layers, stats,
    tower: { base: tBase, top: tTop, cover: tCover, fill: tFill }, ms: performance.now() - t0,
  };
}

/** Phase in Worten aus dem Eisanteil. */
export function phaseName(ice) {
  return ice < 0.1 ? "Wasser" : ice > 0.9 ? "Eis" : "Mischphase";
}
