/**
 * Seeteil des GRAMET (nur Path-Modus): Zeilen unter den Bodenzeilen für eine
 * Fahrt auf dem Wasser. Die Werte beschafft die Host-App:
 *
 * sea = {
 *   pos,                      Pfadpositionen (Sekunden seit Start) der Werte
 *   hs, waveTo, period,       Wellen: Höhe m, wohin °, Periode s
 *   wavelength,               m
 *   relative,                 "vorn" | "seite" | "achtern" | null je Position
 *   currentKt, currentTo,     Strömung: kt, wohin °
 *   opposing,                 true = Strom gegen Wind
 *   sst,                      °C
 *   depth,                    Wassertiefe m, <= 0 Land oder Watt, NaN unbekannt
 *   notes: { wave, current, sst, depth },   Text statt Werten (lädt, reicht nur bis …)
 *   limits: { waveM, currentKt },             Grenzwerte (sonst SEA_LIMITS)
 *   substitute: { wave, current, sst },       je Position Name der Ersatzquelle
 *                             oder null; Ersatzabschnitte werden schraffiert
 *   credit,                   Quellenzeile unter dem Chart
 * }
 * NaN/null = kein Wert (Land, außerhalb von Gebiet oder Zeitraum) → leer.
 */
import { SEA_LIMITS, seaLevel } from "../../sea.js";
import { isDarkTheme, nightAware } from "../../theme.js";
import { tempUnit, tempToDisplay } from "../../units.js";

const FONT = "11px system-ui, sans-serif";
const FONT_BOLD = "bold 11px system-ui, sans-serif";
// unkritisch / Annäherung / kritisch. Rot deckend wie die stärkste Gefahr in
// der Hauptfläche, die anderen nur getönt: kritisch soll herausstechen.
const LEVEL_FILL = ["rgba(46,125,50,0.20)", "rgba(249,168,37,0.38)", "#c62828"];
const WATER = ["#8fc1e3", "#2f6f9f"], LAND = ["#b9a67e", "#8a784f"]; // [Tag, Nacht]

const limitsOf = (sea) => ({ ...SEA_LIMITS, ...sea.limits });
const num = (v, d = 1) => v.toFixed(d).replace(".", ",");
/** Knapp über dem Grenzwert mit zweiter Nachkommastelle: ein rotes „1,0“ sähe
 *  nach einem Fehler aus. */
const numAt = (v, limit) => num(v, v > limit && num(v) === num(limit) ? 2 : 1);
const ink = (level) => (level === 2 ? "#ffffff" : isDarkTheme() ? "#e8eefa" : "#0b1220");

/** Grenze zwischen den Nachbarwerten: jeder Wert gilt bis zur halben Strecke. */
function edges(sea, x) {
  const px = Array.from(sea.pos, (p) => x(p));
  return px.map((v, i) => [
    i ? (px[i - 1] + v) / 2 : v,
    i < px.length - 1 ? (v + px[i + 1]) / 2 : v,
  ]);
}

/** Zusammenhängende Abschnitte mit gleichem Schlüssel: [{ key, i0, i1, x0, x1 }] */
function runs(sea, x, keyOf) {
  const e = edges(sea, x), out = [];
  for (let i = 0; i < e.length; i++) {
    const key = keyOf(i), last = out[out.length - 1];
    if (last && last.key === key) { last.i1 = i; last.x1 = e[i][1]; }
    else out.push({ key, i0: i, i1: i, x0: e[i][0], x1: e[i][1] });
  }
  return out;
}

/** Pfeil in Laufrichtung (0° = Nord = oben), Mitte auf (cx, cy) */
function arrow(ctx, cx, cy, to, color, len = 12) {
  ctx.save();
  ctx.translate(cx, cy); ctx.rotate(to * Math.PI / 180);
  ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(0, len / 2); ctx.lineTo(0, -len / 2 + 3); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, -len / 2 - 1); ctx.lineTo(3.4, -len / 2 + 4.5); ctx.lineTo(-3.4, -len / 2 + 4.5); ctx.closePath(); ctx.fill();
  ctx.restore();
}

/** Gefärbtes Band mit Zahl und Richtungspfeil (Wellen, Strömung). Das Band
 *  zeigt jeden Wert, auch wenn für die Zahl dazwischen kein Platz ist; je
 *  kritischem Abschnitt steht mindestens der höchste Wert. */
function levelRow(ctx, sea, x, top, h, bandH, values, dirs, limit, substitute) {
  const level = (i) => seaLevel(values[i], limit);
  for (const r of runs(sea, x, level)) {
    if (r.key < 0) continue;
    ctx.fillStyle = LEVEL_FILL[r.key];
    ctx.fillRect(r.x0, top, r.x1 - r.x0, bandH);
  }
  hatch(ctx, sea, x, top, bandH, substitute);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const W = 44, taken = [];
  const put = (i) => {
    const px = clampX(x(sea.pos[i]), x, W / 2);
    if (taken.some((t) => Math.abs(t - px) < W)) return;
    taken.push(px);
    const l = level(i), color = ink(l);
    ctx.font = l === 2 ? FONT_BOLD : FONT;
    ctx.fillStyle = color;
    ctx.fillText(numAt(values[i], limit), px - 7, top + bandH / 2 + 0.5);
    if (Number.isFinite(dirs[i])) arrow(ctx, px + 11, top + bandH / 2, dirs[i], color);
  };
  for (const r of runs(sea, x, level)) {
    if (r.key !== 2) continue;
    let max = r.i0;
    for (let i = r.i0; i <= r.i1; i++) if (values[i] > values[max]) max = i;
    put(max);
  }
  for (let i = 0; i < sea.pos.length; i++) if (level(i) >= 0) put(i);
}

/** Ersatzquelle: Abschnitt schraffieren, damit gröbere Werte nicht wie die
 *  der Hauptquelle aussehen. Liegt unter den Zahlen. */
function hatch(ctx, sea, x, top, h, names) {
  if (!names) return;
  for (const r of runs(sea, x, (i) => !!names[i])) {
    if (!r.key) continue;
    ctx.save();
    ctx.beginPath(); ctx.rect(r.x0, top, r.x1 - r.x0, h); ctx.clip();
    ctx.strokeStyle = isDarkTheme() ? "rgba(232,238,250,0.30)" : "rgba(11,18,32,0.24)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let px = r.x0 - h; px < r.x1; px += 7) { ctx.moveTo(px, top + h); ctx.lineTo(px + h, top); }
    ctx.stroke();
    ctx.restore();
  }
}

const clampX = (px, x, pad) => Math.min(x.right - pad, Math.max(x.left + pad, px));

function textRow(ctx, sea, x, top, h, values, fmt, color, minGap = 34) {
  ctx.font = FONT; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillStyle = nightAware(color);
  let last = -Infinity;
  for (let i = 0; i < sea.pos.length; i++) {
    const px = clampX(x(sea.pos[i]), x, 14);
    if (!Number.isFinite(values[i]) || px - last < minGap) continue;
    ctx.fillText(fmt(values[i]), px, top + h / 2 + 0.5);
    last = px;
  }
}

const has = (a) => a.some((v) => Number.isFinite(v));
const REL = { vorn: "von vorn", seite: "von der Seite", achtern: "von achtern" };
const REL_SHORT = { vorn: "vorn", seite: "seitl.", achtern: "acht." };

/** Zeile zeichnen oder, ohne jeden Wert, den Hinweis der Host-App */
function orNote(key, valuesKey, draw) {
  return (ctx, sea, x, top, h) => {
    if (has(sea[valuesKey])) return draw(ctx, sea, x, top, h);
    const note = sea.notes?.[key];
    if (!note) return;
    ctx.font = FONT; ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillStyle = nightAware("#546e7a");
    ctx.fillText(note, x.left + 8, top + h / 2);
  };
}

function drawRelative(ctx, sea, x, top, h) {
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.font = FONT;
  for (const r of runs(sea, x, (i) => sea.relative[i])) {
    if (!r.key) continue;
    const w = r.x1 - r.x0;
    ctx.fillStyle = isDarkTheme() ? "rgba(143,193,227,0.16)" : "rgba(47,111,159,0.12)";
    ctx.fillRect(r.x0 + 0.5, top + 2, Math.max(1, w - 1), h - 4);
    const text = [REL[r.key], REL_SHORT[r.key]].find((t) => ctx.measureText(t).width + 6 <= w);
    if (!text) continue;
    ctx.fillStyle = ink(0);
    ctx.fillText(text, (r.x0 + r.x1) / 2, top + h / 2 + 0.5);
  }
}

const CURRENT_BAND = 24;
function drawCurrent(ctx, sea, x, top, h) {
  levelRow(ctx, sea, x, top, h, CURRENT_BAND, sea.currentKt, sea.currentTo, limitsOf(sea).currentKt, sea.substitute?.current);
  // Strom gegen Wind: eigener Streifen darunter, unabhängig von der Stärke
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.font = "9px system-ui, sans-serif";
  for (const r of runs(sea, x, (i) => !!sea.opposing[i])) {
    if (!r.key) continue;
    const y0 = top + CURRENT_BAND + 1, hh = h - CURRENT_BAND - 2;
    ctx.fillStyle = "#ef6c00";
    ctx.fillRect(r.x0, y0, Math.max(2, r.x1 - r.x0), hh);
    if (ctx.measureText("gegen Wind").width + 6 > r.x1 - r.x0) continue;
    ctx.fillStyle = "#ffffff";
    ctx.fillText("gegen Wind", (r.x0 + r.x1) / 2, y0 + hh / 2 + 0.5);
  }
}

function drawDepth(ctx, sea, x, top, h) {
  const night = isDarkTheme() ? 1 : 0;
  const max = Math.max(5, ...sea.depth.filter(Number.isFinite)) * 1.1;
  const surf = top + 5, bot = top + h;
  const e = edges(sea, x);
  sea.depth.forEach((d, i) => {
    if (!Number.isFinite(d)) return;
    const [x0, x1] = e[i];
    const y = d > 0 ? surf + (d / max) * (bot - surf) : top + 1;
    ctx.fillStyle = WATER[night];
    if (d > 0) ctx.fillRect(x0, surf, x1 - x0 + 0.5, y - surf);
    ctx.fillStyle = LAND[night];
    ctx.fillRect(x0, y, x1 - x0 + 0.5, bot - y);
  });
  // Zahlen: zuerst flachste und tiefste Stelle, dann auffüllen
  ctx.font = "10px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
  const wet = [...sea.depth.keys()].filter((i) => sea.depth[i] >= 0.1);
  if (!wet.length) return;
  const by = [...wet].sort((a, b) => sea.depth[a] - sea.depth[b]);
  const taken = [];
  for (const i of [by[by.length - 1], by[0], ...wet]) {
    const px = clampX(x(sea.pos[i]), x, 12);
    if (taken.some((t) => Math.abs(t - px) < 46)) continue;
    taken.push(px);
    const text = sea.depth[i] < 10 ? num(sea.depth[i]) : String(Math.round(sea.depth[i]));
    ctx.lineWidth = 2.5; ctx.strokeStyle = "rgba(255,255,255,0.85)"; ctx.lineJoin = "round";
    ctx.strokeText(text, px, bot - 2);
    ctx.fillStyle = "#0b1220"; ctx.fillText(text, px, bot - 2);
  }
}

/** Zeilendefinitionen wie ROW_DEFS in render.js, an `sea` gebunden */
export function seaRows(sea) {
  const row = (height, label, draw) =>
    ({ height, label, sea: true, draw: (ctx, grid, view, x, top, h) => draw(ctx, sea, x, top, h) });
  return [
    row(26, ["Wellen", "m"], orNote("wave", "hs", (ctx, s, x, top, h) =>
      levelRow(ctx, s, x, top, h, h, s.hs, s.waveTo, limitsOf(s).waveM, s.substitute?.wave))),
    row(18, ["Periode s"], (ctx, s, x, top, h) => textRow(ctx, s, x, top, h, s.period, (v) => num(v), "#546e7a")),
    row(18, ["Länge m"], (ctx, s, x, top, h) => textRow(ctx, s, x, top, h, s.wavelength, (v) => String(Math.round(v)), "#546e7a")),
    row(20, ["See", "z. Kurs"], drawRelative),
    row(38, ["Strömung", "kt"], orNote("current", "currentKt", drawCurrent)),
    row(18, () => [`Wasser ${tempUnit()}`], orNote("sst", "sst", (ctx, s, x, top, h) => {
      hatch(ctx, s, x, top + 1, h - 2, s.substitute?.sst);
      textRow(ctx, s, x, top, h, s.sst, (v) => String(Math.round(tempToDisplay(v))), "#2980b9");
    })),
    row(52, ["Tiefe", "m"], orNote("depth", "depth", drawDepth)),
  ];
}

const dir3 = (d) => String(Math.round(d) % 360).padStart(3, "0") + "°";

/** Tooltip-Zeilen für eine Pfadposition */
export function seaTip(sea, pos) {
  let i = 0;
  for (let k = 1; k < sea.pos.length; k++) if (Math.abs(sea.pos[k] - pos) < Math.abs(sea.pos[i] - pos)) i = k;
  const f = Number.isFinite, out = [];
  const limits = limitsOf(sea);
  const from = (key) => { const n = sea.substitute?.[key]?.[i]; if (n) out.push(`<i>Ersatz: ${n}</i>`); };
  const crit = (v, limit) => (seaLevel(v, limit) === 2 ? " · <b>kritisch</b>" : "");
  if (f(sea.hs[i])) {
    out.push(`Wellen ${numAt(sea.hs[i], limits.waveM)} m${f(sea.waveTo[i]) ? ` aus ${dir3(sea.waveTo[i] + 180)}` : ""}${crit(sea.hs[i], limits.waveM)}`);
    if (f(sea.period[i])) out.push(`Periode ${num(sea.period[i])} s${f(sea.wavelength[i]) ? ` · Länge ${Math.round(sea.wavelength[i])} m` : ""}`);
    if (sea.relative[i]) out.push(`See ${REL[sea.relative[i]]}`);
    from("wave");
  }
  if (f(sea.currentKt[i])) {
    out.push(`Strömung ${numAt(sea.currentKt[i], limits.currentKt)} kt${f(sea.currentTo[i]) ? ` nach ${dir3(sea.currentTo[i])}` : ""}${crit(sea.currentKt[i], limits.currentKt)}`);
    if (sea.opposing[i]) out.push("Strom gegen Wind: steilere See");
    from("current");
  }
  if (f(sea.sst[i])) { out.push(`Wasser ${num(tempToDisplay(sea.sst[i]))} ${tempUnit()}`); from("sst"); }
  if (f(sea.depth[i])) out.push(sea.depth[i] > 0 ? `Tiefe ${num(sea.depth[i])} m` : "über Kartennull (Land oder Watt)");
  return out;
}
