/**
 * GRAMET-Meteogramm — Canvas-Renderer (anders als die SVG-Cross-Section:
 * Wolkenschraffur mit vielen Einzelstrichen ist auf Canvas günstiger).
 * Einstieg: `renderGramet(host, grid, view, state)`, `state = { zMin, zMax,
 * axis: "log"|"lin", activeRows, layerToggles, pathStop, terrain, maxHeightM,
 * profile, xAxis }`. `xAxis: "dist"` (nur Path-Modus) legt die X-Achse linear
 * in die zurückgelegte Strecke statt in die Zeit (s. `distMap`).
 * Höhenumschalter (axis/zMin/zMax) folgt demselben State/Mechanismus wie
 * `crosssection.js` (`settings.xsZoom`) — dieselbe Umschaltfläche bedient
 * beide Ansichten. `terrain`/`maxHeightM`/`profile` sind nur im Path-Modus
 * wirksam; `profile = { pos, z (m AMSL, NaN = Lücke), color?, label?,
 * speed? }` zeichnet ein Höhenprofil (z. B. die Trajektorie der Host-App) als
 * Linie in die Haupttafel (s. `drawProfile`); das optionale `speed` (m/s je
 * Profilpunkt, Groundspeed der Host-App) erscheint als eigene Zeile „GS"
 * (s. `groundSpeedRow`). `state.sea` (nur Path-Modus) hängt den Seeteil an:
 * Wellen, Strömung, Wassertemperatur, Tiefe (s. rows/sea.js).
 *
 * `state.look: "natural"` (sonst klassisch) ersetzt Himmel, Dunst, Wolken,
 * Niederschlag und Boden durch das beleuchtete Bild aus `natural/`; Linien,
 * Gefahren, Achsen, Zeilen, Hover und Cursor sind in beiden Ansichten
 * derselbe Code. Die Höhenachse ist dort immer linear. Das Bild kommt
 * nachträglich (`host.__gmReady`), scheitert es, meldet `state.onLookError`.
 *
 * HÖHENREFERENZ: Punkt-Modus plottet AGL (wie bisher), der PATH-Modus plottet
 * AMSL mit der Modell-Orographie als Silhouette in der Haupttafel (Ogimet-
 * Konvention) — s. Kommentar an `amslGrid()`/`drawModelTerrain()`. `zMin`/
 * `zMax` sind im Path-Modus entsprechend AMSL-Werte.
 *
 * Vereinfachung ggü. Plan: kein Offscreen-Cache für die Wolkentextur und kein
 * separates Overlay-Canvas fürs Hover-Fadenkreuz — jede State-Änderung baut
 * (wie bei `crosssection.js`) den ganzen Canvas neu auf, das ist bei
 * nt*nk im niedrigen 5-stelligen Bereich schnell genug (s. `texture.js`).
 * Hover zeigt die Werte als reines DOM-Overlay (Tooltip-Div), ohne
 * Fadenkreuz-Redraw.
 */

import { sampleAt } from "./grid.js";
import { contour, wxLabel } from "./derive.js";
import { drawClouds, cbCells, drawCbShafts, drawCbAnvils } from "./texture.js";
import { hashSeed, hashRand } from "./noise.js";
import { drawWindRow, WIND_ROW_HEIGHT, drawWindBarbOverlay } from "./rows/wind.js";
import { drawNumberRow, NUMBER_ROW_HEIGHT } from "./rows/numberRow.js";
import { seaRows, seaTip } from "./rows/sea.js";
import { niceLogHeights, niceTicks, fmtH } from "../crosssection.js";
import { CHART_PX_PER_HOUR } from "../windbarb.js";
import { fmtHeight, fmtWind, fmtTemp, fmtDir, windUnit, windToDisplay, tempUnit, tempToDisplay } from "../units.js";
import { metarWeather } from "../briefing.js";
import { chromeColors, nightAware } from "../theme.js";
import { wxHazardGlyph, WX_HAZARD_COLOR } from "../wwsymbols.js";
import { zoneTag, zHours, zMinutes, zDayKey, fmtDate as fmtZDate, fmtClock as fmtZClock } from "../timefmt.js";
import * as fog from "./hazards/fog.js";
import { TERRAIN_ATTRIBUTION } from "./terrain.js";

// Rahmenfarben (Schrift, Achsen, Gitter, Panelgrund): tags die bisherigen
// Werte, nachts aus den Grundwerten (meteokit/theme.js). Vor jedem Zeichnen
// über applyChrome() gesetzt. Die Hauptfläche selbst (Himmel, Wolken, Boden,
// Gefahren) ist fachlich und sieht in beiden Modi gleich aus.
let INK = "#0b0b0b", MUTED = "#52514e", GRID = "#d9d8d3", GRID_STRONG = "#c9c8c2";
function applyChrome() {
  const c = chromeColors({ ink: "#0b0b0b", muted: "#52514e", grid: "#d9d8d3", gridStrong: "#c9c8c2", paper: "#fcfcfb" });
  INK = c.ink; MUTED = c.muted; GRID = c.grid; GRID_STRONG = c.gridStrong;
  PANEL_BG = c.paper; CURSOR_COLOR = c.ink;
}
// Rechter Rand: Platz für die Beschriftungskästchen der Isothermen/Isotachen/
// Tropopause, die am rechten Ende ihrer Polylinie sitzen (also i. d. R. exakt
// auf `x.right`) -- mit dem alten 16 px wurden sie abgeschnitten.
// Die Zeitachse sitzt direkt unter der Hauptfläche (bzw. unter dem
// Bodenstreifen im Punkt-Modus), nicht erst unter den Bodenzeilen -- dort war
// der Bezug zur Wetterdarstellung zu weit weg (s. Feedback). Ihr Band ersetzt
// den früheren Abstand zwischen Hauptpanel und Zeilen: AXIS_H.point für die eine
// Textzeile von `drawTimeAxis`, AXIS_H.path für die zwei von `drawPathAxis`
// (verstrichene Zeit + Uhrzeit). BOT ist nur noch der Rand unter der letzten
// Bodenzeile.
const TOPAX = 22, BOT = 10, M = { l: 50, r: 52 };
const AXIS_H = { point: 18, path: 28 };

// Untergrenze der Hauptfläche. Ist im Container weniger Platz, wächst der
// Chart NICHT weiter nach unten zusammen, sondern der Rest wird gescrollt
// (`.body { overflow: auto }` in gramet-panel.css). Der Default passt zu einem
// bildschirmfüllenden Panel; eine Host-App, die das GRAMET in einen flachen
// Ausschnitt hängt (z. B. als angedocktes Fenster neben einer Karte), gibt
// über `state.minMainH` bzw. die Property `minMainHeight` der Komponente eine
// komfortablere Höhe vor und nimmt dafür vertikales Scrollen in Kauf --
// stauchen würde die Wetterdarstellung unlesbar machen.
const MIN_MAIN_H = 240;

// Positionscursor (s. `makeCursor`): Farbe für die Linie und für den Punkt,
// solange die Host-App keine eigene mitgibt; `*_REVEAL_PAD` ist der Rand, ab
// dem beim Nachscrollen neu zentriert wird.
let CURSOR_COLOR = "#0b0b0b";
const CURSOR_REVEAL_PAD = 48;

// `posclick` (s. `setupHover`): bis hierhin darf sich der Zeiger zwischen
// Drücken und Loslassen bewegen und gilt noch als Klick. Der Chart scrollt
// waagerecht -- eine Wischgeste darf nicht als Ortsangabe durchgehen.
const CLICK_SLOP_PX = 4;

// Die einzigen beiden Maße, die von der Containergröße abhängen. Als eigene
// Funktion, weil der ResizeObserver sie ohne Redraw auswerten können muss.
function dimsFor(host, { hours, rowsH, stripH, axisH, minMainH }) {
  const containerPw = Math.max(host.clientWidth || 0, 360) - M.l - M.r;
  return {
    pw: Math.max(hours * CHART_PX_PER_HOUR, containerPw),
    mainH: Math.max(minMainH, (host.clientHeight || 560) - TOPAX - stripH - axisH - rowsH - BOT),
  };
}

// Füllfarbe des mitscrollenden Achsenstreifens: deckend, damit der Chart beim
// horizontalen Scrollen darunter verschwindet (Panel-Hintergrund von #gramet).
let PANEL_BG = "#fcfcfb";

// Dunkleres Blau als im ersten Entwurf (das helle Himmelblau ließ die weiße
// Wolkenschraffur verschwinden) -- näher am Original-GRAMET-Kontrast.
const NIGHT_COLOR = "#050b1e", DAY_COLOR = "#2b5c93";

// Bodenstreifen unter dem Hauptpanel. Nur im PUNKT-Modus: GRAMET ist dort
// eine reine Punktprognose (ein Ort über die Zeit, nicht eine Route über den
// Raum) -- ein Geländeprofil ergibt dort keinen Sinn, die Höhe des einen
// Punkts ändert sich ja nicht. Statt einer Silhouette also ein schmaler,
// horizontaler Streifen direkt unter dem Hauptpanel (über der Zeitachse und
// den Zahlenzeilen) -- reine Bodenkontakt-Anzeige, kein Höhenprofil, verdrängt
// darum auch keine echten Daten (s. Feedback). Der PATH-Modus hat KEINEN
// Streifen mehr: das Gelände (Modell-Orographie) sitzt dort als Silhouette
// direkt in der Haupttafel (`drawModelTerrain`, AMSL-Achse -- Ogimet-
// Konvention, s. Feedback/Diskussion).
const GROUND_H = 14;

// Obergrenze der "Gesamthöhe": das Modell reicht bis ~20-22 km, oberhalb der
// Tropopause passiert für Luftfahrt/Drohnen aber nichts mehr -- die halbe
// Tafel bliebe leere Stratosphäre und drückte das Wettergeschehen in den
// unteren Rand (s. Feedback). Gezeigt wird deshalb bis knapp über die
// Tropopause: das Polster lässt überschießende Cb-Gipfel/Ambosse noch
// vollständig sichtbar (die durchstoßen die Tropopause um typisch einige
// hundert bis ~1500 m). Findet `derive.js` keine Tropopause (z. B. Gitter
// endet zu früh), greift der feste Deckel -- über typischen mittleren
// Breiten (11-12 km) und immer noch weit unter dem Modelldeckel.
const TROPOPAUSE_HEADROOM_M = 2500;
const FULL_RANGE_FALLBACK_TOP_M = 15000;
// Folgt derselben Tag/Nacht-Kurve wie der Himmel (`view.daylight`), damit
// Boden und Himmel zur selben Stunde gemeinsam dunkeln/hellen. Deutlich
// dunkler als eine "natürliche" Erdfarbe gewählt (nicht nur ein anderer
// Farbton, sondern spürbar geringere Leuchtdichte als NIGHT_COLOR/DAY_COLOR)
// -- mit einer nur leicht dunkleren Erdfarbe verschwamm der Boden mit dem
// Himmel zu ähnlich heller Fläche, die Horizontlinie blieb die einzige
// Trennung (s. Feedback).
const GROUND_NIGHT = "#0a0603", GROUND_DAY = "#afa488";
// Zieht den Bodenton zusätzlich Richtung Reifweiß, wenn `surface.t2m` <= 0 °C
// ist -- keine neue Datenquelle nötig, das Feld liegt in `grid.surface`
// ohnehin schon für die T/Taupunkt-Zeile bereit. Für Drohnenpiloten ist eine
// Frostnacht am Startpunkt relevant, das Signal soll also sichtbar sein.
const GROUND_FROST = "#dfe6ea";

// Hazard-Flächen als Kontur-Umriss (marching squares, s. `derive.js`
// `contour()`) statt Zellraster -- entspricht der GRAMET-Konvention aus dem
// Referenz-Screenshot (gestrichelt umrandete Fläche statt Pixelraster).
// icing: Grün (klassische Vereisungsfarbe), turbulence: Gelb->Orange->Rot
// (steigender Schweregrad), analog zur gelb umrandeten Fläche im Original.
const ICING_STYLES = { light: "#2e7d32", moderate: "#1b5e20", severe: "#0d3b10" };
const TURB_STYLES = { light: "#f9a825", moderate: "#ef6c00", severe: "#c62828" };
const HAZARD_LEVELS = { light: 1, moderate: 2, severe: 3 };

// Cb/TCU: sandfarbener Schaft + Amboss (Ellipsentechnik, s. `texture.js`), dazu
// als Kennzeichnung die WOLKENSYMBOLE DER BODENEINTRAGUNGSSYSTEMATIK (WMO-
// Schlüssel C_L) statt eines frei erfundenen Glyphs -- die kennt jeder
// Meteorologe von der Bodenkarte. Reine Strichzeichnung in Schwarz, wie auf
// der Karte; darunter ein weißer Halo, sonst geht der dünne Strich in der
// gefleckten Wolkentextur unter.
const CB_SYMBOL_INK = "#12161c";
const CB_SYMBOL_HALO = "rgba(255,255,255,0.9)";
// Vereisungssymbol bewusst in Rot statt im Cb-Schwarz -- hebt sich von der
// grünen Kontur-Füllung (ICING_STYLES) ab und markiert die Fläche als
// Warnung, dieselbe Rotstufe wie TURB_STYLES.severe (konsistente Alarmfarbe).
const ICING_SYMBOL_INK = "#c62828";
// Turbulenzsymbol nur in "severe"-Flächen (stärkste Stufe, analog Vereisung)
// -- dieselbe Rotstufe wie TURB_STYLES.severe, kein eigener Warnton nötig.
const TURB_SYMBOL_INK = "#c62828";

// Isothermen (rot/blau, gestrichelt) und Isotachen (violett, Strich-Punkt)
// bewusst in unterschiedlichen Farbfamilien UND unterschiedlichem Strich-
// muster -- vorher beide gestrichelt und in ähnlich stumpfen Tönen (Rot vs.
// Oliv), auf dem Tag/Nacht-Verlauf kaum zu trennen (s. Feedback).
const ISOTACH_COLOR = "#7b2fbf";
const ISOTACH_DASH = [7, 3, 1, 3];
// Abstand (px) der 0-°C-Linie über dem Boden bei FZLVL SFC: halbe Linien-
// breite inkl. Halo (1,4 + 1,6 px) plus Luft, damit sie ganz sichtbar bleibt.
const ISOTHERM_SFC_LIFT_PX = 2.5;
// Isentropen: eine dichte Linienschar, deshalb dünn, durchgezogen und in
// einer eigenen Farbfamilie (Gold) -- mit dunklem statt weißem Halo, sonst
// würde die Schar aus weißen Säumen den Himmel aufhellen. Gold bleibt auf
// dem dunkelblauen Tag/Nacht-Verlauf und auf der weißen Wolkentextur lesbar.
const ISENTROPE_COLOR = "#e8b730";
const ISENTROPE_HALO = "rgba(0,0,0,0.45)";
const ISENTROPE_LABEL_COLOR = "#8a6500";
// Modell-Vertikalwind `w` (m/s, positiv aufwärts) als Schattierung pro Zelle.
// Magenta/Cyan statt des üblichen Rot/Blau: Rot/Orange/Gelb ist schon die
// Turbulenz (TURB_STYLES), und Blau ginge auf dem blauen Tag/Nacht-Himmel
// unter. Deckkraft linear von 0 bei W_MIN_MS bis voll bei W_SAT_MS, darüber
// gesättigt -- ab der Schwelle statt ab 0, damit das Rauschen knapp darüber
// nicht schon eine sichtbare Grundfarbe bekommt. Skala an
// der tatsächlichen Größenordnung der Modell-w ausgerichtet (Stichprobe
// ICON-D2, Front Nordfriesland 2026-10-01): Hebung an der Front verbreitet
// 0,3-0,5 m/s, schmale Spitzen ~1 m/s, Grundrauschen überall +-0,1-0,2 m/s.
// Die erste Skala (sqrt bis 2 m/s, ab 0,05 m/s) machte die Front kaum
// sichtbar und färbte zugleich das Rauschen ein (s. Feedback). Stärkere
// Aufwinde (Konvektion, kräftige Bergwellen) sättigen jetzt -- gewollt, die
// sollen auffallen. Schwellen nicht kalibriert.
const W_UP_RGB = [230, 73, 128];
const W_DOWN_RGB = [34, 211, 238];
const W_MIN_MS = 0.1;
const W_SAT_MS = 0.5;
const W_MAX_ALPHA = 0.6;
// Stufe: 1 K (derive.js ISENTROPE_STEP_K) beim gezoomten Höhenbereich, bei
// "Gesamthöhe" (kein `state.zMax`) nur jede zweite -- dort wird die Schar
// oberhalb der Tropopause sonst zur Fläche (s. Feedback). Beschriftet und
// etwas kräftiger ist jedes Vielfache von ISENTROPE_MAJOR_K.
const ISENTROPE_FULL_RANGE_STEP_K = 2;
const ISENTROPE_MAJOR_K = 5;

/** Sicht fürs GRAMET, knapper als `metarVis` im Briefing (Meter, feste
 *  METAR-Rundung) -- hier ist die Spaltenbreite pro Stunde eng, daher km statt
 *  m und Dezimalstelle nur unterhalb 5 km, wo die Präzision für die
 *  VLOS-Einschätzung zählt (s. Feedback); ab 5 km reicht der volle km, ab
 *  10 km nur noch ">10". */
function fmtVisKm(m) {
  if (!Number.isFinite(m)) return "";
  if (m >= 10000) return ">10";
  const km = m / 1000;
  return km >= 5 ? String(Math.round(km)) : km.toFixed(1);
}

const ROW_DEFS = {
  wind: {
    height: WIND_ROW_HEIGHT, label: ["Wind", "10 m"],
    draw: (ctx, grid, view, x, top, h) => drawWindRow(ctx, grid, x, top, h),
  },
  // Zellen zeigen nur noch die nackte Zahl (kein " °C"/" km/h" pro Wert) --
  // die Einheit steht wie bei SLP schon im Zeilenlabel; erst das macht die
  // Werte schmal genug, um jede Stunde statt nur jede zweite zu plotten
  // (s. Feedback). `label` als Funktion, weil die Einheit vom Nutzer
  // umschaltbar ist (Einstellungen) und `ROW_DEFS` nur einmal gebaut wird.
  tempdew: {
    height: NUMBER_ROW_HEIGHT, label: () => ["T / Td", tempUnit()],
    draw: (ctx, grid, view, x, top, h) => drawNumberRow(ctx, grid.pos, x, top, h, [
      { values: grid.surface.t2m, fmt: (v) => String(Math.round(tempToDisplay(v))), color: "#c0392b" },
      { values: grid.surface.td2m, fmt: (v) => String(Math.round(tempToDisplay(v))), color: "#2980b9" },
    ]),
  },
  gust: {
    height: NUMBER_ROW_HEIGHT * 0.7, label: () => ["Böen 10 m", windUnit()],
    draw: (ctx, grid, view, x, top, h) => drawNumberRow(ctx, grid.pos, x, top, h, [
      { values: grid.surface.gust, fmt: (v) => String(Math.round(windToDisplay(v))), color: "#6a3d9a" },
    ]),
  },
  visibility: {
    height: NUMBER_ROW_HEIGHT * 0.7, label: ["Sicht", "km"],
    draw: (ctx, grid, view, x, top, h) => drawNumberRow(ctx, grid.pos, x, top, h, [
      { values: grid.surface.visibility, fmt: (v) => fmtVisKm(v), color: "#546e7a" },
    ]),
  },
  pressure: {
    height: NUMBER_ROW_HEIGHT * 0.7, label: ["SLP", "hPa"],
    draw: (ctx, grid, view, x, top, h) => drawNumberRow(ctx, grid.pos, x, top, h, [
      { values: grid.surface.pmsl, fmt: (v) => String(Math.round(v)), color: "#1a6b4a" },
    ]),
  },
  weather: {
    height: NUMBER_ROW_HEIGHT * 0.55, label: ["Wetter", "(METAR)"],
    draw: (ctx, grid, view, x, top, h) => drawWeatherRow(ctx, grid, view, x, top, h),
  },
};

/** Groundspeed-Zeile (Path-Modus): Werte der Host-App (`profile.speed`, m/s
 *  je Profilpunkt, NaN = unbekannt) an den Gitterspalten abgelesen, damit sie
 *  im selben Raster stehen wie die übrigen Zahlenzeilen. Abgeleitete Größe der
 *  Host-App (z. B. droneforecast: Winddreieck aus Eigengeschwindigkeit und
 *  Modellwind), keine Modellausgabe -- daher eigenes Label „GS".
 *  `profile.speedDecimals`: Nachkommastellen, wenn ganze Zahlen zu grob sind
 *  (Boot in der Strömung). */
function groundSpeedRow(profile) {
  return {
    height: NUMBER_ROW_HEIGHT * 0.7, label: () => ["GS", windUnit()],
    draw: (ctx, grid, view, x, top, h) => {
      const vals = Float32Array.from(grid.pos, (p) => interpAt(profile.pos, profile.speed, p));
      drawNumberRow(ctx, grid.pos, x, top, h, [
        { values: vals, fmt: (v) => fmtSpeed(windToDisplay(v), profile.speedDecimals), color: "#b5179e" },
      ]);
    },
  };
}

// m/s mit einer Nachkommastelle (Drohnentempi sind klein), sonst ganzzahlig.
function fmtSpeed(v, decimals) {
  if (decimals) return v.toFixed(decimals).replace(".", ",");
  return windUnit() === "m/s" ? v.toFixed(1) : String(Math.round(v));
}

// Reihenfolge wie im METAR-Meldungskopf: Wind/Böen, Sicht, WW (Wolken laufen
// nicht als eigene Zeile, sondern schon in der Hauptfläche mit), Temp/Taupunkt,
// Luftdruck (s. Feedback).
const DEFAULT_ROWS = ["wind", "gust", "visibility", "weather", "tempdew", "pressure"];

// Resize-Redraw: von GRAMET selbst besessener `ResizeObserver` auf `host`,
// statt (wie vorher) an einen globalen `window.resize`-Listener der
// App gekoppelt zu sein -- nötig, damit ein in eine fremde App eingebettetes
// GRAMET auch auf Container-Größenänderungen reagiert, die das Browserfenster
// selbst nicht betreffen (Sidebar-Toggle, Split-View o. Ä.). Guard gegen
// mehrfache Observer auf demselben Host: `renderGramet` wird schon heute
// wiederholt auf demselben `host` aufgerufen (Zoom-/Toggle-Änderungen in
// `app.js`s `renderGm()`) -- ohne Disconnect würden sich die Observer dabei
// aufsummieren und jede Größenänderung mehrfach neu zeichnen.
const RESIZE_DEBOUNCE_MS = 150;

// Naturansicht: Modul erst beim ersten Bedarf laden (Shader und Rauschen
// braucht nicht, wer klassisch bleibt).
let natural = null;
const loadNatural = async () => (natural ??= await import("./natural/index.js"));
// Bodenstreifen etwas höher als klassisch: er zeigt Schnee und Nässe.
const NATURAL_GROUND_H = 22;

export function renderGramet(host, grid, view, state = {}) {
  host.__gmObserver?.disconnect();

  // Zuletzt gezeichnete container-abhängige Maße und die Konstanten, aus
  // denen sie folgen -- vom ResizeObserver gelesen (s. dort).
  let lastFixed = null, lastDims = null;
  // Positionscursor: der Wert überlebt Redraws, das DOM dazu nicht (s. u.).
  let cursorPos = null, setCursor = null;

  function draw() {
    host.innerHTML = "";
    applyChrome();
    const { times, pos, nk } = grid;
    if (!times || times.length < 2) { host.textContent = "Keine Gitterdaten."; return null; }

    const isPath = grid.meta.mode === "path";
    // Zeilen als Definitionsliste: die festen aus ROW_DEFS plus -- nur im
    // Path-Modus und nur wenn die Host-App sie liefert -- die Groundspeed-
    // Zeile aus `profile.speed` (s. `groundSpeedRow`), ganz oben, weil sie
    // die Flugplanung betrifft und nicht die Wetterlage am Boden.
    const rows = (state.activeRows ?? DEFAULT_ROWS).filter((id) => ROW_DEFS[id]).map((id) => ROW_DEFS[id]);
    const isNatural = state.look === "natural";
    if (isPath && state.profile?.speed?.length && state.profile.speed.length === state.profile.pos?.length) rows.unshift(groundSpeedRow(state.profile));
    const sea = isPath && state.sea?.pos?.length ? state.sea : null;
    if (sea) rows.push(...seaRows(sea));
    // Path-Modus: AMSL-Projektion NUR fürs Rendering (`grid.z`/`view` bleiben
    // AGL, s. Kommentar an `amslGrid`) -- alle Zeichenfunktionen unten arbeiten
    // auf `rgrid`/`rview`, die Physik/Heuristik-Seite (Hover-Sampling)
    // weiter auf dem originalen `grid`.
    const rgrid = isPath ? amslGrid(grid) : grid;
    const rview = isPath ? amslViewOf(view, grid) : view;
    // Modell-Orographie als Funktion der Pfadposition -- Anker für alles, was
    // "über Grund" gemeint ist (Nebelschleier, Niederschlags-Bodenkontakt).
    const groundAt = isPath ? (p) => interpAt(grid.pos, grid.elevation, p) : null;
    // Log-Achse ergibt auf AMSL wenig Sinn (der log-Nullpunkt läge auf
    // Meereshöhe, nicht am Boden) -- Path-Modus default daher linear wie das
    // Ogimet-Original; ein explizites `state.axis` gewinnt weiterhin.
    // Naturansicht immer linear: gestauchte Wolken sähen nicht nach Wolken aus.
    const lin = isNatural || (state.axis ? state.axis === "lin" : isPath);
    let hMinData, hMaxData;
    if (isPath) {
      // AMSL-Spanne: tiefster Modell-Boden bis höchstes Level über allen
      // Spalten (die Level-Oberkante variiert mit der Orographie).
      let eMin = Infinity, topMax = -Infinity;
      for (let i = 0; i < times.length; i++) {
        const e = grid.elevation[i];
        if (Number.isFinite(e) && e < eMin) eMin = e;
        const t = rgrid.z[i * nk + nk - 1];
        if (Number.isFinite(t) && t > topMax) topMax = t;
      }
      // Kleines Polster unter dem tiefsten Boden: exakt bei eMin begänne die
      // Silhouette dort mit 0 px Höhe -- ein sichtbares Bodenband soll überall
      // bleiben (wie im Ogimet-Original). 4 % der Datenspanne, rein optisch.
      const span = Number.isFinite(topMax) && Number.isFinite(eMin) ? topMax - eMin : 0;
      hMinData = Math.max(0, (Number.isFinite(eMin) ? eMin : 0) - 0.04 * span);
      hMaxData = Number.isFinite(topMax) ? topMax : rgrid.z[nk - 1];
    } else {
      hMinData = Math.max(10, grid.z[0] || 10);
      hMaxData = grid.z[nk - 1];
    }
    // Leere Stratosphäre abschneiden (s. `TROPOPAUSE_HEADROOM_M`). Auf
    // `rview` gerechnet, damit im Path-Modus AMSL gegen AMSL verglichen wird.
    // Nie unter den Datenboden drücken -- ein Pfad über Hochgebirge könnte
    // sonst theoretisch einen Deckel unterhalb von `hMinData` bekommen.
    hMaxData = Math.max(hMinData + 100, Math.min(hMaxData, fullRangeTop(rview.tropopause)));
    // Naturansicht am Punkt ab Grund, der Boden schließt direkt an
    const zMin = isNatural && !isPath ? 0 : state.zMin ?? hMinData, zMax = state.zMax ?? hMaxData;
    // Path-Modus ohne Bodenstreifen -- das Gelände sitzt in der Haupttafel.
    const stripH = isPath ? 0 : isNatural ? NATURAL_GROUND_H : GROUND_H;
    const axisH = isPath ? AXIS_H.path : AXIS_H.point;

    // Spannweite in `pos`-Einheiten (Point-Modus: Sekunden = `times`-Spanne,
    // Path-Modus: verstrichene Sekunden seit Pfadbeginn) -- `CHART_PX_PER_HOUR`
    // bleibt der gemeinsame Dichte-Maßstab für beide Modi.
    const hours = Math.max(1, (pos[pos.length - 1] - pos[0]) / 3600);
    const rowsH = rows.reduce((s, def) => s + def.height, 0);
    // Ab hier hängen nur noch zwei Größen am Container -- gebündelt in
    // `dimsFor`, damit der ResizeObserver unten prüfen kann, ob sich
    // überhaupt etwas ändert, ohne den ganzen Chart neu zu zeichnen.
    lastFixed = { hours, rowsH, stripH, axisH, minMainH: state.minMainH ?? MIN_MAIN_H };
    const { pw, mainH } = (lastDims = dimsFor(host, lastFixed));

    const W = M.l + pw + M.r;
    const H = TOPAX + mainH + stripH + axisH + rowsH + BOT;
    const dpr = window.devicePixelRatio || 1;

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    canvas.className = "gm-canvas";
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    // X-Abbildung `pos` -> Pixel und zurück (`x.inv`). Alle Zeichen-, Hover-
    // und Cursorfunktionen rechnen weiter in `pos`; nur diese Abbildung
    // entscheidet, ob die Achse linear in der Zeit oder (Path-Modus,
    // `state.xAxis === "dist"`) linear in der zurückgelegten Strecke läuft.
    const p0 = pos[0], p1 = pos[pos.length - 1];
    const D = isPath && state.xAxis === "dist" ? distMap(grid, state.profile) : null;
    let x;
    if (D) {
      const d0 = D.at(p0), d1 = D.at(p1);
      x = (p) => M.l + (D.at(p) - d0) / (d1 - d0) * pw;
      x.inv = (px) => D.posOf(d0 + clamp((px - M.l) / pw, 0, 1) * (d1 - d0));
    } else {
      x = (p) => M.l + (p - p0) / (p1 - p0) * pw;
      x.inv = (px) => p0 + clamp((px - M.l) / pw, 0, 1) * (p1 - p0);
    }
    x.left = M.l; x.right = M.l + pw;
    x.dist = D; // null = Zeitachse

    const mainTop = TOPAX, mainBot = TOPAX + mainH;
    const y = makeYScale(mainTop, mainBot, zMin, zMax, lin);

    const toggles = state.layerToggles ?? {};
    if (!isNatural) drawBackground(ctx, rgrid, rview, x, y, mainTop, mainBot);
    // FG/BR/HZ gemeinsam als ein Schleier (s. `drawFogHaze`/`hazeColorAlpha`)
    // vor Wolken/Hazards/Niederschlag, damit die auf dem Schleier noch klar
    // lesbar bleiben statt darin zu verschwimmen.
    if (!isNatural) drawFogHaze(ctx, rgrid, rview, x, y, mainTop, mainBot, groundAt);
    // Zellzerlegung einmal ziehen: Schaft, Amboss und Symbol müssen auf demselben
    // Turm sitzen (s. `cbCells`).
    const cells = toggles.cb !== false ? cbCells(rgrid, rview.cb, x, y) : [];
    if (toggles.cb !== false && !isNatural) drawCbShafts(ctx, cells, x, y);
    if (toggles.clouds !== false && !isNatural) drawClouds(ctx, rgrid, view.cloudFrac, x, y);
    if (toggles.cb !== false) {
      if (!isNatural) drawCbAnvils(ctx, cells, x, y);
      // Türme außerhalb des Ausschnitts sind auf dessen Rand geklemmt: kein Symbol
      drawCbGlyphs(ctx, isNatural ? cells.filter((c) => c.yBot - c.yTop > 4) : cells);
    }
    const seed = hashSeed(`${grid.meta.lat},${grid.meta.lon},${grid.meta.elevation},${times[0]}`);
    if (toggles.precip !== false && !isNatural) drawPrecip(ctx, rview.precip, pos, x, y, seed, groundAt);
    // Vertikalwind opt-in (Default aus), ÜBER Wolken/Niederschlag, aber unter
    // den Hazards: zuerst lag er unter den Wolken, verschwand dann aber bei
    // dichter Bewölkung fast vollständig -- gerade bei Wellen mit Lenticularis-/
    // Föhnmauer-Bewölkung (s. Feedback, Testfall 24.09. Alpen). Die Wolken
    // werden dabei eingefärbt; wer w einschaltet, will es sehen.
    if (toggles.w) drawVerticalWind(ctx, rgrid, x, y);
    // Vereisung/Turbulenz bewusst ÜBER Wolken/Niederschlag: beides sind Gefahren-
    // hinweise, die auf der Wolke "aufsitzen" sollen, statt darunter zu verschwinden
    // -- die Kontur-Füllung ist transparent genug (s. `drawHazardArea`), dass die
    // Wolkentextur durchscheint.
    if (toggles.hazards !== false) {
      // Die Stufen liegen übereinander: in der Naturansicht dünner füllen, sonst
      // verschwindet darunter genau die Wolke, um die es geht.
      const hazardFill = isNatural ? "14" : "33";
      drawHazardArea(ctx, rgrid, rview.hazards.icing, ICING_STYLES, x, y, hazardFill);
      drawIcingSevereGlyphs(ctx, rgrid, rview.hazards.icing, x, y);
      drawHazardArea(ctx, rgrid, rview.hazards.turbulence, TURB_STYLES, x, y, hazardFill);
      drawTurbulenceSevereGlyphs(ctx, rgrid, rview.hazards.turbulence, x, y);
    }
    // Opt-in wie die Windfiedern (Default aus): die Linienschar belastet die
    // Hauptfläche zusätzlich. Unter Isothermen/Isotachen, damit die einzelnen
    // Schwellwertlinien obenauf bleiben.
    if (toggles.isentropes) {
      drawIsentropes(ctx, rview.isentropes, x, y, state.zMax == null ? ISENTROPE_FULL_RANGE_STEP_K : 1);
    }
    if (toggles.isotherms !== false) drawIsotherms(ctx, rview.isotherms, x, y);
    if (toggles.isotachs !== false) drawIsotachs(ctx, rview.isotachs, x, y);
    if (toggles.tropopause !== false) drawTropopause(ctx, rview.tropopause, x, y);

    // Windfiedern: opt-in (Default aus, s. settings.js), weil sie die ohnehin
    // volle Hauptfläche (Wolken/Hazards/Niederschlag) zusätzlich belasten --
    // deshalb das dämpfende Fade darunter, statt jedem Fähnchen einen eigenen
    // Halo zu geben (Test auf Wunsch, s. Feedback).
    // nRows=14 statt der Cross-Section-Vorgabe (7): GRAMETs Hauptfläche ist
    // ohne die feste Panelhöhe der Cross-Section i. d. R. deutlich höher,
    // doppelte Zeilenzahl bleibt darin noch überlappungsfrei (s. Feedback).
    if (toggles.windbarbs) {
      ctx.fillStyle = "rgba(255,255,255,0.6)";
      ctx.fillRect(x.left, mainTop, x.right - x.left, mainBot - mainTop);
      drawWindBarbOverlay(ctx, rgrid, x, y, { nRows: 14 });
    }

    // Path-Modus: Modell-Orographie als Silhouette in der Haupttafel (Ogimet-
    // Konvention) -- deckt ALLE bisherigen Inhaltslayer unterhalb des Modell-
    // Bodens ab (v. a. Niederschlagsvorhang-Überstand), deshalb erst hier,
    // nicht pro Layer einzeln geclippt. Darauf optional das ECHTE Gelände
    // (Mapterhorn, `state.terrain`) als Vergleichs-Overlay -- macht die
    // Modell/Real-Differenz (METHODIK 5b) sichtbar, ohne die Wetterdaten
    // anzufassen. Die Max-Flughöhen-Linie folgt dem echten Gelände, wenn es
    // eingeblendet ist (die 120-m-Regel zählt über REALEM Grund), sonst der
    // Modell-Orographie.
    const showRealTerrain = isPath && state.terrain && toggles.terrain !== false;
    if (isPath && isNatural) {
      // Den Boden selbst zeichnet das Bild (echtes Gelände, falls eingeschaltet,
      // sonst Modellgelände): hier nur die Linien darüber wegnehmen.
      clearGround(ctx, grid, showRealTerrain ? state.terrain : null, x, y, mainTop, mainBot);
      if (showRealTerrain) drawModelEdge(ctx, grid, x, y);
    } else if (isPath) {
      drawModelTerrain(ctx, grid, rview, x, y, mainBot);
      if (showRealTerrain) drawRealTerrainOverlay(ctx, state.terrain, x, y, mainBot);
    }
    if (isPath && state.maxHeightM) {
      drawCeiling(ctx, grid, showRealTerrain ? state.terrain : null, state.maxHeightM, x, y);
    }
    // FZRA/FZDZ/FZFG als rotes Warnsymbol am Boden -- ohne eigenen Schalter (Gefahr),
    // FZRA/FZDZ hängen am Niederschlags-, FZFG wie der Schleier an keinem Schalter.
    // Ganz zuletzt in der Hauptfläche, damit weder Linien noch (echtes)
    // Gelände das Symbol überdecken.
    drawFreezingGlyphs(ctx, grid, view, pos, x, y, groundAt, { precip: toggles.precip !== false });
    if (isPath && state.profile) {
      drawProfile(ctx, state.profile, x, y, mainTop, mainBot, zMin, zMax);
    }

    ctx.strokeStyle = MUTED; ctx.lineWidth = 1;
    ctx.strokeRect(x.left + 0.5, mainTop + 0.5, pw - 1, mainH - 1);
    drawHeightAxis(ctx, y, zMin, zMax, x, lin, isPath);
    if (isPath) pathGridLines(ctx, grid, x, mainTop, mainBot);
    else timeGridLines(ctx, times, x, mainTop, mainBot);
    // Path-Modus: sichtbares Ende, wenn der Pfad die Modell-Bbox verlassen hat
    // (s. `path.js` `fetchGridForPath`) -- kein stiller Abbruch. Point-Modus
    // übergibt `state.pathStop` nie, hier also ohne Wirkung.
    if (state.pathStop) drawPathStopMarker(ctx, x, mainTop, mainBot, state.pathStop.reason);
    if (!isPath && !isNatural) drawGround(ctx, grid, view, x, mainBot, stripH);

    // Zeitachse direkt unter Hauptfläche/Bodenstreifen, darunter die Zeilen.
    const axisTop = mainBot + stripH;
    if (isPath) drawPathAxis(ctx, grid, x, mainTop, axisTop);
    else drawTimeAxis(ctx, times, x, mainTop, axisTop);

    let rowTop = axisTop + axisH;
    let seaTop = Infinity;
    for (const def of rows) {
      if (def.sea && seaTop === Infinity) seaTop = rowTop;
      ctx.save();
      ctx.beginPath(); ctx.rect(x.left, rowTop, pw, def.height); ctx.clip();
      def.draw(ctx, grid, view, x, rowTop, def.height);
      ctx.restore();
      ctx.strokeStyle = GRID; ctx.lineWidth = 1;
      ctx.strokeRect(x.left + 0.5, rowTop + 0.5, pw - 1, def.height - 1);
      // Beschriftung im linken Randfeld (wie die Höhenachse), nicht über den
      // Werten -- dort war sie kaum lesbar (überlagert von Fiedern/Zahlen).
      drawRowLabel(ctx, typeof def.label === "function" ? def.label() : def.label, x.left - 4, rowTop, def.height);
      rowTop += def.height;
    }
    if (sea) { // Trennlinie zwischen Wetter und See
      ctx.strokeStyle = MUTED; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, seaTop + 0.5); ctx.lineTo(x.right, seaTop + 0.5); ctx.stroke();
    }
    // Unterkante der letzten Bodenzeile -- bis hierhin ist die X-Position
    // sinnvoll (Hover-Meldung und Cursorlinie).
    const chartBot = rowTop;

    ctx.fillStyle = INK; ctx.font = "bold 12px system-ui, sans-serif"; ctx.textAlign = "left";
    ctx.fillText("GRAMET", x.left, 13);
    if (isNatural) {
      ctx.fillStyle = MUTED; ctx.font = "10px system-ui, sans-serif";
      const note = "Illustration aus Modelldaten, einzelne Wolkenformen sind erfunden";
      const fits = ctx.measureText(note).width < W - x.left - 62;
      ctx.fillText(fits ? note : "Illustration, Wolkenformen erfunden", x.left + 58, 13);
      const image = { left: x.left, top: mainTop, width: pw, height: mainH + stripH };
      host.__gmReady = placeNatural(canvas, ctx, image, {
        grid, view, terrain: showRealTerrain ? state.terrain : null, sea, towers: toggles.cb !== false,
        posOf: D ? (f) => x.inv(M.l + f * pw) : null, fracOf: D ? (p) => (x(p) - M.l) / pw : null,
        axisKey: state.profile?.dist ?? grid, width: pw, height: image.height, groundPx: stripH, zMin, zMax, dpr,
      }, state.onLookError);
    } else host.__gmReady = Promise.resolve();

    const axis = makeStickyAxis(canvas, W, H, dpr);
    const plot = document.createElement("div");
    plot.className = "gm-plot";
    plot.append(axis, canvas);

    host.append(plot);
    // Attribution als DOM-Link (nicht Canvas-Text -- muss klickbar sein, s.
    // Mapterhorn-Lizenzbedingungen). Kein fester Einzelsatz möglich (die
    // Kacheln bündeln >130 regionale Quellen mit je eigener Lizenz), deshalb
    // Kurz-Credit mit Link auf die volle Liste statt Aufzählung inline.
    if (showRealTerrain) {
      const attribution = document.createElement("a");
      attribution.href = TERRAIN_ATTRIBUTION.url;
      attribution.target = "_blank";
      attribution.rel = "noopener noreferrer";
      attribution.textContent = TERRAIN_ATTRIBUTION.label;
      attribution.style.cssText = `display:block;font:10px system-ui,sans-serif;color:${MUTED};text-decoration:none;padding:2px 4px;`;
      host.append(attribution);
    }
    if (sea?.credit) {
      const credit = document.createElement("div");
      credit.textContent = sea.credit;
      credit.style.cssText = `font:10px system-ui,sans-serif;color:${MUTED};padding:2px 4px;`;
      host.append(credit);
    }
    setupHover(host, canvas, axis, grid, { x, y, mainTop, mainBot, chartBot, view, isPath, sea, seaTop, isNatural });
    // Cursor-Overlay neu aufbauen und den zuletzt gesetzten Wert wieder
    // anwenden: ein Redraw (Resize, Ebenenwechsel) wirft das ganze DOM weg,
    // die von der Host-App gesetzte Position soll das aber überleben.
    setCursor = makeCursor(plot, host, {
      x, y, grid, isPath, top: mainTop, bot: chartBot, zMin, zMax,
      profile: isPath ? state.profile : null,
    });
    setCursor(cursorPos);
    state.onRedraw?.(canvas);
    return canvas;
  }

  const canvas = draw();

  // Einstieg für die Komponente (s. gramet-panel.js `cursor`): Position setzen,
  // ohne neu zu zeichnen. `null` blendet den Cursor aus.
  host.__gmSetCursor = (pos, reveal = false) => {
    cursorPos = pos == null || !Number.isFinite(pos) ? null : pos;
    setCursor?.(cursorPos, reveal);
  };

  let resizeTimer = null;
  const ro = new ResizeObserver(() => {
    // Eine Größenänderung des Containers heißt nicht, dass der Chart anders
    // aussieht: sobald die Hauptfläche auf `minMainH` steht, lässt eine
    // weitere Höhenänderung alle Canvas-Maße unverändert (der Rest wird
    // gescrollt, s. `.body { overflow: auto }`). Genau der Fall tritt beim
    // Ziehen an einer Dock-Trennlinie im Sekundentakt ein -- ein voller
    // Redraw je Schritt wäre die teuerste Art, nichts zu tun.
    if (lastFixed && lastDims) {
      const d = dimsFor(host, lastFixed);
      if (d.pw === lastDims.pw && d.mainH === lastDims.mainH) return;
    }
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(draw, RESIZE_DEBOUNCE_MS);
  });
  ro.observe(host);
  host.__gmObserver = ro;

  return canvas;
}

// Naturbild UNTER das schon Gezeichnete legen ("destination-over"). Liegt es
// fertig vor (Ebenenwechsel, Export), geschieht das sofort, sonst zeigt die
// Fläche bis dahin ein schlichtes Himmelblau.
function placeNatural(canvas, ctx, { left, top, width, height }, req, onError) {
  const place = (img) => {
    ctx.save();
    ctx.globalCompositeOperation = "destination-over";
    ctx.drawImage(img, left, top, width, height);
    ctx.restore();
    canvas.style.background = "";
  };
  const ready = natural?.cached(req);
  if (ready) { place(ready); return Promise.resolve(); }
  canvas.style.background = `linear-gradient(${DAY_COLOR}, ${DAY_COLOR}) ${left}px ${top}px / ${width}px ${height}px no-repeat`;
  // Ein Redraw wirft die Zeichenfläche aus dem DOM: dann wartet niemand mehr
  return loadNatural().then((m) => m.paint(req, () => canvas.isConnected))
    .then((img) => { if (img) place(img); })
    .catch((e) => { if (canvas.isConnected) { console.warn("[GRAMET] Naturansicht:", e); onError?.(e); } });
}

// Der linke Randstreifen (Höhenachse + Zeilenbeschriftung) wird als Kopie der
// ersten `M.l` Pixel des fertigen Charts in ein eigenes, `position: sticky`
// gesetztes Canvas gespiegelt: beim horizontalen Scrollen bleibt die
// Beschriftung stehen, der Chart läuft darunter durch. Bewusst eine Kopie und
// kein eigener Zeichenpfad -- so bleibt genau ein Renderpfad, und das
// Haupt-Canvas enthält weiterhin alles (der PNG-Export braucht keine
// Sonderbehandlung).
function makeStickyAxis(canvas, W, H, dpr) {
  const axis = document.createElement("canvas");
  axis.className = "gm-axis";
  axis.width = Math.round(M.l * dpr);
  axis.height = Math.round(H * dpr);
  axis.style.width = `${M.l}px`;
  axis.style.height = `${H}px`;
  const actx = axis.getContext("2d");
  actx.scale(dpr, dpr);
  actx.fillStyle = PANEL_BG;
  actx.fillRect(0, 0, M.l, H);
  actx.drawImage(canvas, 0, 0, Math.round(M.l * dpr), canvas.height, 0, 0, M.l, H);
  // Negativer Rand: das Haupt-Canvas beginnt unter dem Streifen, die Summe der
  // Flex-Breiten bleibt damit W (kein zusätzlicher Scrollweg).
  canvas.style.marginLeft = `${-M.l}px`;
  return axis;
}

export function exportPng(canvas, nameParts) {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${nameParts.filter(Boolean).join("_")}.png`;
    a.click();
    URL.revokeObjectURL(url);
  });
}

// --- Skalen ------------------------------------------------------------------

function makeYScale(top, bot, hMin, hMax, lin) {
  const safeMin = Math.max(hMin, lin ? hMin : 1);
  const la = lin ? safeMin : Math.log(safeMin), lb = lin ? hMax : Math.log(hMax);
  const f = (h) => {
    const s = lin ? clamp(h, safeMin, hMax) : Math.log(clamp(h, safeMin, hMax));
    return bot - (s - la) / (lb - la) * (bot - top);
  };
  f.top = top; f.bot = bot;
  f.inv = (py) => {
    const frac = clamp((bot - py) / (bot - top), 0, 1);
    return lin ? hMin + frac * (hMax - hMin) : Math.exp(la + frac * (lb - la));
  };
  return f;
}

// --- Hintergrund (Tag/Nacht) --------------------------------------------------

function drawBackground(ctx, grid, view, x, y, top, bot) {
  const { pos } = grid;
  const span = x.right - x.left, h = bot - top;

  // Grundverlauf Tag/Nacht -- waagerecht, unverändert.
  const grad = ctx.createLinearGradient(x.left, 0, x.right, 0);
  let lastOff = -1;
  for (let i = 0; i < pos.length; i++) {
    let off = clamp((x(pos[i]) - x.left) / span, 0, 1);
    if (off <= lastOff) off = Math.min(1, lastOff + 1e-4);
    grad.addColorStop(off, mixHex(NIGHT_COLOR, DAY_COLOR, view.daylight[i]));
    lastOff = off;
  }
  ctx.fillStyle = grad;
  ctx.fillRect(x.left, top, span, h);

  // Senkrechte Tiefe: Zenit dunkler als Horizont, multiplikativ statt additiv
  // aufgetragen -- bei Nacht ist der Grundton schon fast schwarz, ein
  // additiver dunkler Schleier hätte dort nichts mehr zu vertiefen (unten
  // bliebe er sichtbar grau) und bei Tag hätte er den ganzen Himmel gleich
  // stark eingetrübt statt nur oben. Multiplikativ skaliert die Vertiefung
  // stattdessen mit dem, was schon da ist.
  //
  // An der tatsächlichen HÖHE festgemacht (`y.inv`), nicht an der Panel-
  // Pixelposition -- sonst hätte dieselbe Höhe in "Gesamthöhe" und "bis
  // Flughöhe" unterschiedliche Farbe, weil dort jeweils etwas anderes an der
  // Panel-Oberkante steht (s. Feedback). Dafür reicht ein simpler 2-Stopp-
  // Gradient nicht: `y.inv` ist bei log-Achse nichtlinear in der Pixel-
  // koordinate, also wird die Kurve wie beim Tag/Nacht-Verlauf aus vielen
  // Stopps abgetastet -- hier gleichmäßig über die PIXEL (nicht über die
  // Höhe), damit die Auflösung unabhängig vom aktuellen Zoomfenster reicht.
  const depth = ctx.createLinearGradient(0, top, 0, bot);
  const DEPTH_STEPS = 40;
  for (let s = 0; s <= DEPTH_STEPS; s++) {
    const py = top + h * s / DEPTH_STEPS;
    const alpha = DEPTH_MAX_ALPHA * depthAt(y.inv(py));
    depth.addColorStop(s / DEPTH_STEPS, `rgba(2,6,16,${alpha})`);
  }
  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = depth;
  ctx.fillRect(x.left, top, span, h);
  ctx.restore();
}

// Feste Referenzspanne für die Zenit-Verdunklung, bewusst UNABHÄNGIG von
// `grid.z`/`zMax` (s. Kommentar oben): 10 m (derselbe Bodenwert wie
// `hMinData` in `renderGramet`) bis 12000 m, grob Tropopausenniveau -- ab da
// ist der Himmel ohnehin schon fast im vollen Zenit-Ton, höher als in der
// Praxis gezeigt lohnt keine weitere Abstufung.
const DEPTH_REF_MIN = 10, DEPTH_REF_MAX = 12000;
const DEPTH_MAX_ALPHA = 0.55;
function depthAt(z) {
  return clamp((z - DEPTH_REF_MIN) / (DEPTH_REF_MAX - DEPTH_REF_MIN), 0, 1);
}

// --- Nebel/Dunst (FG/BR/HZ) ----------------------------------------------------
//
// Ein gemeinsamer Schleier für FG/BR/HZ, gezeichnet VOR der Wolkentextur;
// diese läuft bei FG unverändert mit (keine Maskierung, s. `hazeRange`).
//
// Zwei UNABHÄNGIGE Verläufe (waagerecht: welche Stunde/welcher Typ+welche
// Stärke, senkrecht: wie nah am Boden) lassen sich nicht in einem einzigen
// Canvas-Gradient kombinieren. Deshalb der Offscreen-Umweg (gleiche Technik
// wie die Zenit-Tiefe oben, nur mit vertauschten Rollen): zuerst waagerecht
// Farbe+Stärke je Stunde aufmalen (wie der Tag/Nacht-Grundverlauf in
// `drawBackground`, nur mit BR-/HZ-Farbe statt Nacht/Tag), danach per
// `destination-in` mit der senkrechten Form maskieren (Boden voll, oben
// auslaufend, s. `hazeRange`) -- an der tatsächlichen HÖHE festgemacht wie
// `DEPTH_REF_MAX` oben, nicht an Panel-Pixeln, sonst hätte dieselbe Höhe bei
// "Gesamthöhe" und "bis Flughöhe" unterschiedlich viel Schleier.
const HAZE_REF_MIN = 10, HAZE_REF_MAX = 400; // m AGL -- feste Schleierform ohne RH-Profil (s. `hazeRange`)
// Kräftiger als im ersten Entwurf (0.5/gedämpfte Baseline) -- BR/HZ waren
// dort kaum vom normalen Himmel zu unterscheiden (s. Feedback).
const HAZE_MAX_ALPHA = 0.7;
// BR/FG waren als fast identisches Weißlich-Grau (225,235,238 / 210,212,214)
// nur noch über die Opazität zu unterscheiden -- bei schwacher BR-Stärke
// (t nahe 0, s. u.) kaum von echtem FG zu trennen (s. Feedback). Jetzt zwei
// eigene Farbfamilien: BR bleibt beim kühlen, leicht bläulichen Diesig-Ton
// (feuchter Dunst), FG rückt Richtung neutrales, dichtes Grau (fast farblos,
// wie eine geschlossene Nebelwand) -- der Farbabstand bleibt so auch bei
// schwacher BR-Stärke sichtbar, nicht erst am Opazitätsunterschied.
const BR_COLOR = "195,215,232"; // kühles Blaugrau -- BR ist feucht (Diesigkeit)
const HZ_COLOR = "196,155,74";  // ockerfarben -- HZ simuliert trockenen Staubdunst
// FG läuft über denselben Schleier wie BR/HZ (gleiche Reichweite/Verlaufsform
// statt eines eigenen scharf konturierten Blocks, s. Feedback: der harte
// Umriss mit fixem 100-m-Fallback-Top passte weder farblich noch in der Höhe
// zum weichen 400-m-Verlauf von BR/HZ), zusätzlich zur eigenen Farbfamilie
// (s. o.) weiterhin mit deutlich höherer Opazität -- "man sieht buchstäblich
// nichts mehr" statt eines durchscheinenden Schleiers.
const FG_COLOR = "196,197,199"; // neutrales, dichtes Grau -- bewusst blaustichfrei, Gegenteil von BR
const FG_ALPHA = 0.92;

/** Schleierfarbe+-stärke einer Stunde. Sicht ist jetzt das primäre Kriterium
 *  (s. `hazards/fog.js`) -- Rampe daher an der Position innerhalb des
 *  Sichtweiten-Bands (FG_VIS_MAX_M..HAZE_VIS_MAX_M) festgemacht, nicht mehr
 *  an RH. Fehlt `visM` (Sicht nicht berechenbar, s. `grid.js` `gridVisibility()`), dient
 *  die Feuchte-Sichtschätzung `entry.visEst` aus `fog.js`. Baseline+Rampe statt reinem
 *  0..1-Verhältnis, damit "gerade eben BR/HZ" nicht schon fast unsichtbar
 *  ist -- rein optisch gewählt, nicht kalibriert. */
function hazeColorAlpha(entry, visM) {
  if (!entry) return null;
  if (entry.type === "FG") return { color: FG_COLOR, alpha: FG_ALPHA };
  if (!Number.isFinite(visM)) visM = entry.visEst; // Sicht nicht berechenbar: Feuchteschätzung aus fog.js
  const t = Number.isFinite(visM)
    ? clamp(1 - (visM - fog.FG_VIS_MAX_M) / (fog.HAZE_VIS_MAX_M - fog.FG_VIS_MAX_M), 0, 1)
    : 0.5;
  if (entry.type === "BR") return { color: BR_COLOR, alpha: HAZE_MAX_ALPHA * (0.65 + 0.35 * t) };
  if (entry.type === "HZ") return { color: HZ_COLOR, alpha: HAZE_MAX_ALPHA * (0.45 + 0.4 * t) };
  return null;
}

// --- Schleier-Reichweite je Stunde -------------------------------------------
//
// Die vertikale Ausdehnung kommt aus dem RH-Profil (`entry.haze`, s.
// `hazards/fog.js` `hazeLayer`): Volldeckung bis `full`, linear auslaufend
// bis `top`. Nur ohne `haze` (HZ, fehlende RH am Boden) gilt die feste Form
// HAZE_REF_MIN..HAZE_REF_MAX. Die Wolkentextur läuft bei FG unverändert mit
// (keine Maskierung, s. Feedback zum Variantenvergleich: so wird der
// Übergang Nebel -> Bewölkung sichtbar).

/** Schleier-Reichweite [voll bis, weg ab] (m AGL) einer Stunde, `null` ohne Befund. */
function hazeRange(entry) {
  if (!entry) return null;
  const hz = entry.haze;
  // `+ 1` nur gegen Division durch null in der Maske, falls die Schicht schon
  // am untersten Level endet -- bewusst keine Mindesthöhe.
  if (hz) return [hz.full, Math.max(hz.top, hz.full + 1)];
  return [HAZE_REF_MIN, HAZE_REF_MAX];
}

/** Reichweite als Funktion der Position `p`: linear zwischen den Stunden
 *  interpoliert; Stunden ohne Befund übernehmen die nächste mit Befund (dort
 *  ist der Schleier ohnehin transparent, s. `hazeColorAlpha`, es geht nur um
 *  den weichen Übergang am Rand einer Nebelphase). */
function hazeRangeAt(fogCols, pos) {
  const n = pos.length;
  const r = Array.from({ length: n }, (_, i) => hazeRange(fogCols?.[i]));
  for (let i = 1; i < n; i++) if (!r[i]) r[i] = r[i - 1];
  for (let i = n - 2; i >= 0; i--) if (!r[i]) r[i] = r[i + 1];
  const fallback = [HAZE_REF_MIN, HAZE_REF_MAX];
  return (p) => {
    let j = 0;
    while (j < n - 2 && pos[j + 1] < p) j++;
    const a = r[j] ?? fallback, b = r[j + 1] ?? a;
    const f = clamp((p - pos[j]) / ((pos[j + 1] - pos[j]) || 1), 0, 1);
    return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])];
  };
}

// `groundAt` (nur Path-Modus, sonst null): Modell-Geländehöhe in Achsen-
// Einheiten (AMSL) als Funktion der Pfadposition -- der Schleier ist an der
// Höhe ÜBER GRUND festgemacht (`hazeRange`) und muss dem Gelände folgen.
function drawFogHaze(ctx, grid, view, x, y, top, bot, groundAt = null) {
  const { pos } = grid;
  const span = x.right - x.left, h = bot - top;
  if (span <= 0 || h <= 0 || !view.fog) return;

  // Waagerecht: Farbe+Stärke je Stunde, wie der Tag/Nacht-Grundverlauf.
  const colorGrad = ctx.createLinearGradient(x.left, 0, x.right, 0);
  let lastOff = -1, anyHaze = false;
  for (let i = 0; i < pos.length; i++) {
    let off = clamp((x(pos[i]) - x.left) / span, 0, 1);
    if (off <= lastOff) off = Math.min(1, lastOff + 1e-4);
    const ca = hazeColorAlpha(view.fog[i], grid.surface?.visibility?.[i]);
    if (ca) anyHaze = true;
    colorGrad.addColorStop(off, ca ? `rgba(${ca.color},${ca.alpha})` : "rgba(0,0,0,0)");
    lastOff = off;
  }
  if (!anyHaze) return; // nichts zu zeichnen -- Offscreen-Aufwand sparen

  const dpr = window.devicePixelRatio || 1;
  const offCanvas = document.createElement("canvas");
  offCanvas.width = Math.max(1, Math.round(span * dpr));
  offCanvas.height = Math.max(1, Math.round(h * dpr));
  const octx = offCanvas.getContext("2d");
  octx.scale(dpr, dpr);
  octx.translate(-x.left, -top);

  octx.fillStyle = colorGrad;
  octx.fillRect(x.left, top, span, h);

  // Senkrecht: Form als Maske, an der tatsächlichen Höhe ÜBER GRUND
  // festgemacht (s. o.). Die Reichweite kann je Stunde verschieden sein
  // (aus dem RH-Profil, s. `hazeRange`), im Path-Modus folgt
  // sie zusätzlich dem Gelände -- beides kann ein einzelner Vertikalverlauf
  // nicht. Darum schmale Streifen mit je eigenem Verlauf in ein ZWEITES
  // Offscreen (source-over) malen und das einmal als Ganzes per destination-in
  // anwenden -- destination-in direkt je Streifen würde bei jedem Fill alles
  // AUSSERHALB des Streifens löschen (Compositing wirkt canvasweit).
  const HAZE_SHAPE_STEPS = 24;
  const STRIP_PX = 8;
  const rangeAt = hazeRangeAt(view.fog, pos);
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = offCanvas.width;
  maskCanvas.height = offCanvas.height;
  const mctx = maskCanvas.getContext("2d");
  mctx.scale(dpr, dpr);
  mctx.translate(-x.left, -top);
  for (let sx = x.left; sx < x.right; sx += STRIP_PX) {
    const w = Math.min(STRIP_PX, x.right - sx);
    const p = x.inv(sx + w / 2);
    const g = groundAt ? groundAt(p) : 0; // Punkt-Modus: Achse ist schon AGL
    const [full, zero] = rangeAt(p);
    const shape = mctx.createLinearGradient(0, top, 0, bot);
    for (let s = 0; s <= HAZE_SHAPE_STEPS; s++) {
      const py = top + h * s / HAZE_SHAPE_STEPS;
      const a = clamp(1 - (y.inv(py) - g - full) / (zero - full), 0, 1);
      shape.addColorStop(s / HAZE_SHAPE_STEPS, `rgba(0,0,0,${a})`);
    }
    mctx.fillStyle = shape;
    mctx.fillRect(sx, top, w, h);
  }
  octx.globalCompositeOperation = "destination-in";
  octx.save();
  octx.setTransform(1, 0, 0, 1, 0, 0);
  octx.drawImage(maskCanvas, 0, 0);
  octx.restore();

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.drawImage(offCanvas, x.left, top, span, h);
  ctx.restore();
}

// --- Boden ---------------------------------------------------------------------

// Schmaler Streifen direkt unter dem Hauptpanel, s. Kommentar an `GROUND_H`.
// Gleiche Verlaufstechnik wie `drawBackground` (ein Farbstopp je Zeitschritt),
// zusätzlich pro Stopp Richtung `GROUND_FROST` gezogen, wenn die Bodentemperatur
// an oder unter dem Gefrierpunkt liegt -- linear ausgereizt bis -5 °C, damit ein
// Streifen mit nur -0.5 °C nicht schon voll bereift wirkt.
const GROUND_FROST_SPAN = 5;

// Horizontaler Tag/Nacht-+Frost-Verlauf des Bodens -- gemeinsam für den
// Punkt-Modus-Streifen (`drawGround`) und die Path-Modus-Silhouette
// (`drawModelTerrain`), damit beide Modi denselben Bodenton sprechen.
function groundGradient(ctx, grid, view, x) {
  const { pos, surface } = grid;
  const span = x.right - x.left;
  const grad = ctx.createLinearGradient(x.left, 0, x.right, 0);
  let lastOff = -1;
  for (let i = 0; i < pos.length; i++) {
    let off = clamp((x(pos[i]) - x.left) / span, 0, 1);
    if (off <= lastOff) off = Math.min(1, lastOff + 1e-4);
    const dayNight = blend3(GROUND_NIGHT, GROUND_DAY, view.daylight[i]);
    const t2m = surface?.t2m?.[i];
    const frostT = Number.isFinite(t2m) ? clamp(-t2m / GROUND_FROST_SPAN, 0, 1) : 0;
    grad.addColorStop(off, rgbStr(blendRGB(dayNight, hex(GROUND_FROST), frostT)));
    lastOff = off;
  }
  return grad;
}

function drawGround(ctx, grid, view, x, top, h) {
  const span = x.right - x.left;
  ctx.fillStyle = groundGradient(ctx, grid, view, x);
  ctx.fillRect(x.left, top, span, h);

  // Horizontlinie: dunkler Kontaktschatten, wo der Himmel auf den Boden trifft.
  ctx.strokeStyle = "rgba(0,0,0,0.3)"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x.left, top + 0.5); ctx.lineTo(x.right, top + 0.5); ctx.stroke();
}

// --- AMSL-Projektion + Terrain (Path-Modus) ----------------------------------
//
// Der Path-Modus plottet die Haupttafel in AMSL (Ogimet-Konvention: Gelände
// als Silhouette im Diagramm), der Punkt-Modus weiterhin in AGL. WICHTIG:
// `grid.z` und alles in `derive.js`/`hazards/` BLEIBT AGL relativ zur
// Modell-Orographie -- die Physik-Heuristiken (Nebel-Tops, Wolkenbasis,
// Tropopausensuche ab 5000 m AGL, ...) hängen an dieser Bedeutung, und
// METHODIK 5b erklärt, warum eine Umreferenzierung der DATEN aufs echte
// Gelände physikalisch falsch wäre. Umgerechnet wird ausschließlich die
// RENDER-Geometrie: eine Zelle bei AGL h an Spalte i liegt bei
// AMSL h + grid.elevation[i] (Modell-Orographie der Spalte).

// Stützwert an Position `p`, linear zwischen `xs`-Stützstellen; außerhalb
// konstant. Zustandslos (anders als der frühere Cursor-Interpolator) -- wird
// auch für nicht-aufsteigende Abfolgen gebraucht (Polylinien-Konvertierung).
function interpAt(xs, ys, p) {
  if (!(xs.length > 1) || p <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) {
    if (xs[i] >= p) {
      const f = xs[i] > xs[i - 1] ? (p - xs[i - 1]) / (xs[i] - xs[i - 1]) : 0;
      return ys[i - 1] + f * (ys[i] - ys[i - 1]);
    }
  }
  return ys[xs.length - 1];
}

// AMSL-Kopie des Grids (nur `z` verschoben, alles andere per Referenz).
// WeakMap-Cache statt Neubau je draw(): `texture.js` cached die (teure)
// Wolkentextur am Grid-OBJEKT -- ein bei jedem Redraw neues Objekt würde
// diesen Cache wirkungslos machen.
const amslGridCache = new WeakMap();
function amslGrid(grid) {
  let g = amslGridCache.get(grid);
  if (g) return g;
  const { nk } = grid, nt = grid.times.length;
  const z = new Float32Array(grid.z.length);
  for (let i = 0; i < nt; i++) {
    for (let k = 0; k < nk; k++) z[i * nk + k] = grid.z[i * nk + k] + grid.elevation[i];
  }
  g = { ...grid, z };
  amslGridCache.set(grid, g);
  return g;
}

// AMSL-Kopie der View-Geometrie: alle Höhenangaben, die der Renderer direkt
// auf `y` legt (Polylinien, Niederschlags-Tops, Cb-Basis/-Oberrand), um die
// Modell-Orographie an ihrer Pfadposition verschieben. Indexbasierte Felder
// (daylight, cloudFrac, fog, hazards) bleiben unverändert per Referenz --
// die Hazard-Konturen entstehen erst im Renderer via `contour(rgrid, ...)`
// und erben die AMSL-Höhen von dort.
const amslViewCache = new WeakMap();
function amslViewOf(view, grid) {
  let v = amslViewCache.get(view);
  if (v) return v;
  const eAt = (p) => interpAt(grid.pos, grid.elevation, p);
  const cvtPl = (pl) => pl.map((pt) => ({ ...pt, z: pt.z + eAt(pt.t) }));
  v = {
    ...view,
    isotherms: view.isotherms.map(({ tempC, polylines }) => ({ tempC, polylines: polylines.map(cvtPl) })),
    isotachs: view.isotachs.map(({ kt, polylines }) => ({ kt, polylines: polylines.map(cvtPl) })),
    isentropes: view.isentropes.map(({ thetaK, polylines }) => ({ thetaK, polylines: polylines.map(cvtPl) })),
    tropopause: cvtPl(view.tropopause),
    precip: view.precip.map((e) => ({
      ...e,
      zTop: e.zTop + eAt(e.t),
      freezingZ: Number.isFinite(e.freezingZ) ? e.freezingZ + eAt(e.t) : e.freezingZ,
      // ±Infinity/NaN bleiben durch die Addition erhalten.
      snowZ: e.snowZ + eAt(e.t),
      mixBelowZ: e.mixBelowZ + eAt(e.t),
    })),
    cb: view.cb.map((c, i) => (c
      ? { ...c, base: c.base + grid.elevation[i], top: c.top + grid.elevation[i] }
      : null)),
  };
  amslViewCache.set(view, v);
  return v;
}

// Deckel der "Gesamthöhe": höchster Tropopausenpunkt der Tafel plus Polster,
// sonst der feste Rückfallwert (s. Konstanten oben). `line` ist die bereits
// projizierte Tropopausen-Polylinie aus `view`/`amslViewOf` -- damit stimmt
// die Bezugshöhe automatisch mit der gezeichneten Achse überein.
function fullRangeTop(line) {
  let top = -Infinity;
  for (const p of line ?? []) if (Number.isFinite(p.z) && p.z > top) top = p.z;
  return Number.isFinite(top) ? top + TROPOPAUSE_HEADROOM_M : FULL_RANGE_FALLBACK_TOP_M;
}

// Ruft `cb(i0, i1)` für jeden zusammenhängenden Abschnitt endlicher Werte auf
// -- Kachel-Lücken (`NaN`, s. `terrain.js`) unterbrechen Fläche/Linie, statt
// falsch durchgezogen zu werden.
function forEachFiniteRun(values, cb) {
  let start = null;
  for (let i = 0; i < values.length; i++) {
    if (Number.isFinite(values[i])) {
      if (start == null) start = i;
    } else if (start != null) {
      cb(start, i - 1);
      start = null;
    }
  }
  if (start != null) cb(start, values.length - 1);
}

function lastFiniteIndex(values) {
  for (let i = values.length - 1; i >= 0; i--) if (Number.isFinite(values[i])) return i;
  return null;
}

// Kontaktschatten-Linie zwischen Terrain und Atmosphäre als weißer Halo +
// dunkle Linie (statt eines einfachen halbtransparenten Schwarz) -- MUSS
// auch nachts sichtbar bleiben, wo Boden- (`GROUND_NIGHT`) und Himmelfarbe
// (`NIGHT_COLOR`) beide fast schwarz sind und eine reine Schwarz-auf-Schwarz-
// Linie darin verschwindet (s. Feedback). Gleiche Technik wie die AGL-
// Deckellinie unten.
function terrainEdgePath(pos, i0, i1, yOf, x) {
  const path = new Path2D();
  path.moveTo(x(pos[i0]), yOf(i0));
  for (let i = i0 + 1; i <= i1; i++) path.lineTo(x(pos[i]), yOf(i));
  return path;
}
function strokeTerrainEdge(ctx, path) {
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(255,255,255,0.65)"; ctx.lineWidth = 2.5; ctx.stroke(path);
  ctx.strokeStyle = "rgba(0,0,0,0.6)"; ctx.lineWidth = 1; ctx.stroke(path);
}

// Modell-Orographie als Silhouette in der Haupttafel (nur Path-Modus, AMSL-
// Achse): `grid.elevation` ist genau der Boden, auf dem die Wetterdaten
// stehen (`height_agl_level*` zählt von hier, s. METHODIK 5b) -- Wolken,
// Vorhänge und Level schließen also konstruktionsbedingt sauber an die
// Silhouette an. Eingefärbt mit demselben Tag/Nacht-+Frost-Verlauf wie der
// Punkt-Modus-Bodenstreifen (`groundGradient`). Läuft NACH allen Inhalts-
// layern (s. Aufrufstelle) -- ein Fill-Aufruf deckt alle Überstände ab,
// statt jeden Layer einzeln zu clippen.
function drawModelTerrain(ctx, grid, view, x, y, mainBot) {
  const { pos, elevation } = grid;
  ctx.fillStyle = groundGradient(ctx, grid, view, x);
  ctx.beginPath();
  ctx.moveTo(x(pos[0]), mainBot);
  for (let i = 0; i < pos.length; i++) ctx.lineTo(x(pos[i]), y(elevation[i]));
  ctx.lineTo(x(pos[pos.length - 1]), mainBot);
  ctx.closePath();
  ctx.fill();
  strokeTerrainEdge(ctx, terrainEdgePath(pos, 0, pos.length - 1, (i) => y(elevation[i]), x));
}

// Echtes Gelände (Mapterhorn, `terrain.js`) als VERGLEICHS-Overlay über der
// Modell-Silhouette -- AMSL auf AMSL, keine Umrechnung mehr nötig. Bewusst
// halbtransparent + gestrichelt statt deckend: es soll die Modell/Real-
// Differenz (METHODIK 5b, z. B. Zugspitze −500 m) sichtbar machen, nicht die
// Modellwelt ersetzen -- die Wetterdaten gelten weiterhin relativ zur
// Modell-Orographie. Wo das echte Gelände ÜBER der Modellkante liegt, steht
// die Füllung als durchscheinender Fels im "Modell-Himmel"; in Tälern
// (real unter Modell) läuft die gestrichelte Linie sichtbar durch die
// Modell-Silhouette. Kachel-Lücken (NaN) bleiben ausgespart -- lieber nichts
// behaupten als falsch zeichnen.
const REAL_TERRAIN_FILL = "rgba(46,36,24,0.35)";
function drawRealTerrainOverlay(ctx, terrain, x, y, mainBot) {
  const { pos, elevation } = terrain;
  forEachFiniteRun(elevation, (i0, i1) => {
    if (i1 === i0) return;
    ctx.beginPath();
    ctx.moveTo(x(pos[i0]), mainBot);
    for (let i = i0; i <= i1; i++) ctx.lineTo(x(pos[i]), y(elevation[i]));
    ctx.lineTo(x(pos[i1]), mainBot);
    ctx.closePath();
    ctx.fillStyle = REAL_TERRAIN_FILL;
    ctx.fill();

    // Gestrichelt (anders als die durchgezogene Modellkante), EIN Strich statt
    // Halo+Kernlinie -- ein Vergleichs-Overlay soll zurückhaltender wirken als
    // die Modellkante selbst (s. Feedback), der Halo machte die Linie zu
    // präsent. Heller, halbtransparenter Ton statt dunkler Kernfarbe: bleibt
    // so auf fast schwarzem Nachthimmel/-boden noch ablesbar, ganz ohne Halo.
    const path = terrainEdgePath(pos, i0, i1, (i) => y(elevation[i]), x);
    ctx.save();
    ctx.lineJoin = "round";
    ctx.setLineDash([5, 3]);
    ctx.strokeStyle = "rgba(216,210,198,0.2)"; ctx.lineWidth = 1.3; ctx.stroke(path);
    ctx.restore();
  });
  const last = lastFiniteIndex(elevation);
  if (last != null) {
    ctx.fillStyle = "#d8d2c6"; ctx.font = "600 9px system-ui, sans-serif";
    ctx.textAlign = "right"; ctx.textBaseline = "bottom";
    ctx.fillText("Gelände real", x(pos[last]) - 4, y(elevation[last]) - 3);
  }
}

// Naturansicht: alles unterhalb des gezeichneten Bodens ausradieren, damit
// Konturen und Windfiedern nicht über dem Gelände liegen.
function clearGround(ctx, grid, terrain, x, y, top, bot) {
  ctx.save();
  ctx.beginPath(); ctx.rect(x.left, top, x.right - x.left, bot - top); ctx.clip();
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath(); ctx.moveTo(x.left, bot);
  for (let px = x.left; px <= x.right; px++) {
    const p = x.inv(px), real = terrain ? interpSorted(terrain.pos, terrain.elevation, p) : NaN;
    ctx.lineTo(px, y(Number.isFinite(real) ? real : interpAt(grid.pos, grid.elevation, p)));
  }
  ctx.lineTo(x.right, bot); ctx.closePath(); ctx.fill();
  ctx.restore();
}

// Naturansicht mit echtem Gelände: die Modell-Orographie bleibt als Linie
// sichtbar, denn auf sie beziehen sich alle Wolkenhöhen.
function drawModelEdge(ctx, grid, x, y) {
  const { pos, elevation } = grid, last = pos.length - 1;
  const path = terrainEdgePath(pos, 0, last, (i) => y(elevation[i]), x);
  ctx.save();
  ctx.lineJoin = "round"; ctx.setLineDash([2, 4]);
  ctx.strokeStyle = "rgba(0,0,0,0.45)"; ctx.lineWidth = 3; ctx.stroke(path);
  ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = 1.4; ctx.stroke(path);
  ctx.setLineDash([]);
  ctx.font = "600 9px system-ui, sans-serif"; ctx.textAlign = "right"; ctx.textBaseline = "bottom";
  ctx.strokeStyle = "rgba(0,0,0,0.55)"; ctx.lineWidth = 2.5;
  const at = [x(pos[last]) - 4, y(elevation[last]) - 3];
  ctx.strokeText("Modellgelände", ...at);
  ctx.fillStyle = "#fff"; ctx.fillText("Modellgelände", ...at);
  ctx.restore();
}

// Max-Flughöhen-Deckellinie, terrainfolgend: dieselbe Optik wie
// `crosssection.js`s `flightLine` (weißer Halo + `#b5179e` gestrichelt).
// `maxHeightM` ist eine AGL-Angabe (`settings.maxHeight`) und zählt legal
// über REALEM Grund -- deshalb folgt die Linie dem Mapterhorn-Gelände, wenn
// es eingeblendet ist (`terrain`), sonst der Modell-Orographie als bester
// verfügbarer Näherung. Beides ist auf der AMSL-Achse eine simple Addition.
function drawCeiling(ctx, grid, terrain, maxHeightM, x, y) {
  const pos = terrain ? terrain.pos : grid.pos;
  const ground = terrain ? terrain.elevation : grid.elevation;
  ctx.save();
  ctx.lineJoin = "round";
  forEachFiniteRun(ground, (i0, i1) => {
    if (i1 === i0) return;
    const path = new Path2D();
    path.moveTo(x(pos[i0]), y(ground[i0] + maxHeightM));
    for (let i = i0 + 1; i <= i1; i++) path.lineTo(x(pos[i]), y(ground[i] + maxHeightM));
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 3; ctx.setLineDash([]); ctx.stroke(path);
    ctx.strokeStyle = "#b5179e"; ctx.lineWidth = 1.4; ctx.setLineDash([6, 3]); ctx.stroke(path);
  });
  ctx.setLineDash([]);
  const last = lastFiniteIndex(ground);
  if (last != null) {
    ctx.fillStyle = "#b5179e"; ctx.font = "600 10px system-ui, sans-serif";
    ctx.textAlign = "right"; ctx.textBaseline = "bottom";
    ctx.fillText(`Max. Flughöhe ${fmtH(maxHeightM)} AGL`, x(pos[last]) - 4, y(ground[last] + maxHeightM) - 4);
  }
  ctx.restore();
}

// Höhenprofil der Host-App (z. B. eine berechnete Trajektorie) als Linie in
// der Haupttafel -- nur Path-Modus, `profile.z` sind ABSOLUTE Höhen (m AMSL),
// anders als die Deckellinie also keine Boden-Addition. Durchgezogen statt
// gestrichelt, damit Profil und Ceiling unterscheidbar bleiben, wenn beide
// sichtbar sind. NaN-Werte (z. B. der erste Integrationspunkt einer
// Trajektorie ohne diagnostizierte Höhe) unterbrechen die Linie
// (`forEachFiniteRun`); Höhen außerhalb des sichtbaren Bereichs werden über
// `clipPolylineZ` GESCHNITTEN statt von `y()` an den Rand geklemmt (s.
// Kommentarblock "Höhen-Clipping" unten -- sonst Phantom-Flachlinie am
// Panelrand). Der Rect-Clip schneidet zusätzlich Profilpunkte hinter dem
// Chart-Ende ab: nach einem `pathStop` läuft der Pfad der Host-App weiter
// als das Wettergitter, `x()` würde diese Punkte sonst in den Rand zeichnen.
function drawProfile(ctx, profile, x, y, mainTop, mainBot, zMin, zMax) {
  const { pos, z } = profile;
  const color = profile.color || "#b5179e";
  ctx.save();
  ctx.beginPath();
  ctx.rect(x.left, mainTop, x.right - x.left, mainBot - mainTop);
  ctx.clip();
  ctx.lineJoin = "round";
  ctx.setLineDash([]);
  let labelAt = null;
  forEachFiniteRun(z, (i0, i1) => {
    if (i1 === i0) return;
    const pl = [];
    for (let i = i0; i <= i1; i++) pl.push({ t: pos[i], z: z[i] });
    for (const piece of clipPolylineZ(pl, zMin, zMax)) {
      const path = new Path2D();
      path.moveTo(x(piece[0].t), y(piece[0].z));
      for (let k = 1; k < piece.length; k++) path.lineTo(x(piece[k].t), y(piece[k].z));
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 3; ctx.stroke(path);
      ctx.strokeStyle = color; ctx.lineWidth = 1.8; ctx.stroke(path);
      // Label ans rechte Ende des am weitesten rechts endenden Teilstücks --
      // auch wenn dieses hinter dem Chartrand liegt (Pfad länger als das
      // Wettergitter, s. `pathStop`); die x-Position wird unten geklemmt.
      const end = piece[piece.length - 1];
      if (!labelAt || end.t > labelAt.t) labelAt = end;
    }
  });
  if (labelAt && profile.label) {
    ctx.fillStyle = color; ctx.font = "600 10px system-ui, sans-serif";
    ctx.textAlign = "right"; ctx.textBaseline = "bottom";
    ctx.fillText(profile.label, Math.min(x(labelAt.t), x.right) - 4, y(labelAt.z) - 4);
  }
  ctx.restore();
}

// --- Hazard-Flächen (Vereisung berechnet, s. hazards/icing.js; Turbulenz noch
// Stub -> zeichnet nichts) -----------------------------------------------------

// --- Höhen-Clipping (statt Klemmen) -------------------------------------------
//
// `y()` klemmt jeden Wert außerhalb [zMin, zMax] auf den jeweiligen Panelrand
// (s. `makeYScale`) -- für die Gelände-SILHOUETTE ist das genau richtig (ein
// Gipfel über der aktuellen Fensterobergrenze soll die Fläche bis zum Rand
// ausfüllen, s. `drawModelTerrain`). Für dünne LINIEN mit Randlabel
// (Isothermen/Isotachen/Tropopause) und für Hazard-Symbole wäre eine
// geklemmte Darstellung dagegen FALSCH: eine reale Isotherme bei 5000 m
// erschiene bei auf 300 m gezoomter Ansicht als waagerechte Linie MIT Label
// exakt am oberen Rand -- eine erfundene Information, kein Cutoff (s.
// Feedback: genau das passierte beim Testen des Path-Modus-Zooms). Diese
// Elemente werden deshalb VOR dem Zeichnen auf den sichtbaren Höhenbereich
// geschnitten (Liang-Barsky-artig für offene Linien, Sutherland-Hodgman für
// geschlossene Hazard-Flächen) -- ein Element, das ganz außerhalb liegt,
// verschwindet komplett, statt als Phantomlinie am Rand zu kleben.

// Offene {t,z}-Polylinie auf [zMin, zMax] zuschneiden. Kann in mehrere
// Teilstücke zerfallen (z. B. eine Isotherme, die den sichtbaren Bereich
// zweimal durchläuft) -- deshalb Array-von-Polylinien zurück, nicht eine.
function clipPolylineZ(pl, zMin, zMax) {
  if (pl.length < 2) return [];
  const inRange = (z) => z >= zMin && z <= zMax;
  const cross = (a, b, zb) => {
    const f = (zb - a.z) / (b.z - a.z);
    return { t: a.t + f * (b.t - a.t), z: zb };
  };
  // "Außerhalb" NICHT über ein striktes `<` gegen die jeweilige Grenze
  // bestimmen, sondern exakt komplementär zu `inRange` (inklusive Grenzen) --
  // sonst erkennt ein Punkt GENAU AUF der Grenze fälschlich eine Kreuzung
  // (er ist ja bereits inRange, "kreuzt" also nichts) und erzeugt ein
  // Nullstrecken-Phantomsegment.
  const belowMin = (z) => z < zMin, aboveMax = (z) => z > zMax;
  const out = [];
  let cur = inRange(pl[0].z) ? [pl[0]] : [];
  for (let i = 1; i < pl.length; i++) {
    const a = pl[i - 1], b = pl[i];
    // Schnittpunkte mit BEIDEN Grenzen prüfen und entlang der Strecke sortiert
    // abarbeiten -- deckt auch den (bei sehr engem Zoom mögliche) Fall ab, dass
    // eine einzelne Strecke den ganzen sichtbaren Bereich in einem Schritt
    // durchquert (a über zMax, b unter zMin oder umgekehrt).
    const crossings = [];
    if (belowMin(a.z) !== belowMin(b.z)) crossings.push({ f: (zMin - a.z) / (b.z - a.z), pt: cross(a, b, zMin) });
    if (aboveMax(a.z) !== aboveMax(b.z)) crossings.push({ f: (zMax - a.z) / (b.z - a.z), pt: cross(a, b, zMax) });
    crossings.sort((p, q) => p.f - q.f);
    for (const { pt } of crossings) {
      cur.push(pt);
      if (cur.length >= 2) out.push(cur);
      cur = [pt];
    }
    if (inRange(b.z)) cur.push(b); else cur = crossings.length ? [] : cur;
  }
  if (cur.length >= 2) out.push(cur);
  return out;
}

// Sutherland-Hodgman-Clipping einer (implizit geschlossenen) Kontur-Polylinie
// gegen [zMin, zMax] -- zweimal gegen je eine Halbebene. Anders als bei einer
// offenen Linie zerfällt eine Fläche beim Clippen nicht in mehrere Stücke
// (konvex genug für unsere Zwecke: eine einzelne Höhenspanne pro Spalte).
function clipPolygonZ(poly, zMin, zMax) {
  const half = (pts, keep, zb) => {
    if (pts.length < 2) return [];
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i], prev = pts[(i - 1 + pts.length) % pts.length];
      const curIn = keep(cur.z, zb), prevIn = keep(prev.z, zb);
      if (curIn) {
        if (!prevIn) {
          const f = (zb - prev.z) / (cur.z - prev.z);
          out.push({ t: prev.t + f * (cur.t - prev.t), z: zb });
        }
        out.push(cur);
      } else if (prevIn) {
        const f = (zb - prev.z) / (cur.z - prev.z);
        out.push({ t: prev.t + f * (cur.t - prev.t), z: zb });
      }
    }
    return out;
  };
  let p = half(poly, (z, zb) => z >= zb, zMin);
  p = half(p, (z, zb) => z <= zb, zMax);
  return p;
}

// Kontur-Umriss statt Zellraster: reicht die Schweregrad-Zeichenkette (none/
// light/moderate/severe) als Zahlenfeld an `contour()` (marching squares,
// dieselbe Funktion wie für die Isotachen) durch und zeichnet je Schwelle
// eine gestrichelt umrandete, leicht gefüllte Fläche -- wie im Referenz-
// Screenshot (gelb umrandete Fläche um den Amboss), nicht als Pixelraster.
// `contour()` polstert das Gitter am Rand (s. dort), damit Flächen, die eine
// Gitterkante durchgehend erfüllen (z. B. Turbulenz schon zur ersten Stunde
// oder am untersten Level), als geschlossene Polylinie zurückkommen, statt
// dass `closePath()` sie mit einer geraden Linie quer durchs Bild schließt.
function drawHazardArea(ctx, grid, hazardArr, styles, x, y, fillAlpha = "33") {
  const n = grid.times.length * grid.nk;
  const field = new Float32Array(n);
  for (let ix = 0; ix < n; ix++) field[ix] = HAZARD_LEVELS[hazardArr[ix]] || 0;
  const zMin = y.inv(y.bot), zMax = y.inv(y.top);

  for (const [level, key] of [[1, "light"], [2, "moderate"], [3, "severe"]]) {
    // Auf den sichtbaren Höhenbereich geschnitten (s. `clipPolygonZ`) -- eine
    // Fläche, die ganz außerhalb des aktuellen Zooms liegt, verschwindet damit
    // komplett, statt am Rand geklemmt eine Phantomfläche zu zeigen.
    const polylines = contour(grid, field, level - 0.5)
      .map((pl) => clipPolygonZ(pl, zMin, zMax))
      .filter((pl) => pl.length >= 3);
    if (!polylines.length) continue;
    const color = styles[key];
    for (const pl of polylines) {
      ctx.beginPath();
      pl.forEach((p, i) => {
        const px = x(p.t), py = y(p.z);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = `${color}${fillAlpha}`;
      ctx.fill();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = color; ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

// --- Vereisung: Symbol in "severe"-Flächen -----------------------------------

// Eigenes Konturfeld nur für "severe" (Schwellen s. hazards/icing.js): ein
// Symbol je zusammenhängender Fläche, an deren (Polylinien-)Schwerpunkt --
// analog zum Cb-Symbol (ein Symbol je Fläche/Zelle statt Textur-Streusaat),
// mit demselben Mindestabstand `GLYPH_MIN_GAP` gegen Überlappung bei
// mehreren knapp benachbarten Flächen.
function drawIcingSevereGlyphs(ctx, grid, hazardArr, x, y) {
  const n = grid.times.length * grid.nk;
  const field = new Float32Array(n);
  for (let ix = 0; ix < n; ix++) field[ix] = hazardArr[ix] === "severe" ? 1 : 0;
  const zMin = y.inv(y.bot), zMax = y.inv(y.top);
  // Geclippter Schwerpunkt statt roher Kontur -- eine Fläche, die ganz
  // außerhalb des Zooms liegt, bekommt kein Symbol (nichts sichtbar, wofür
  // eins stehen könnte); eine teilweise sichtbare bekommt eins innerhalb
  // des sichtbaren Ausschnitts statt am geklemmten Rand.
  const polylines = contour(grid, field, 0.5)
    .map((pl) => clipPolygonZ(pl, zMin, zMax))
    .filter((pl) => pl.length >= 3);
  const size = 20;
  const centers = polylines
    .map((pl) => ({
      cx: pl.reduce((s, p) => s + x(p.t), 0) / pl.length,
      cy: pl.reduce((s, p) => s + y(p.z), 0) / pl.length,
    }))
    .sort((a, b) => a.cx - b.cx);

  let lastX = -Infinity;
  for (const c of centers) {
    if (c.cx - lastX < size * GLYPH_MIN_GAP) continue;
    strokeSymbol(ctx, icingSeverePath(c.cx, c.cy, size), size, ICING_SYMBOL_INK);
    lastX = c.cx;
  }
}

/**
 * Starke Vereisung (Severe Icing). Kartensymbol: Ein weiter Bogen (U-Form),
 * der von zwei parallelen, vertikalen Linien geschnitten wird.
 */
function icingSeverePath(cx, cy, size) {
  const p = new Path2D();
  const w = size * 0.35;
  const curveTopY = cy - size * 0.25;

  // U-förmiger Bogen (mittels quadratischer Bezier-Kurve)
  p.moveTo(cx - w, curveTopY);
  // Kontrollpunkt liegt tiefer, um den schönen runden Bauch zu erzeugen
  p.quadraticCurveTo(cx, cy + size * 0.6, cx + w, curveTopY);

  // Parameter für die beiden vertikalen Linien
  const lineOffset = size * 0.08;
  const lineTopY = cy - size * 0.05;
  const lineBottomY = cy + size * 0.45;

  // Linke vertikale Linie
  p.moveTo(cx - lineOffset, lineTopY);
  p.lineTo(cx - lineOffset, lineBottomY);

  // Rechte vertikale Linie
  p.moveTo(cx + lineOffset, lineTopY);
  p.lineTo(cx + lineOffset, lineBottomY);

  return p;
}

// --- Turbulenz: Symbol in "severe"-Flächen -----------------------------------

// Wie `drawIcingSevereGlyphs` -- ein Symbol je zusammenhängender "severe"-
// Fläche (stärkste TFI-Kategorie) an deren Schwerpunkt, gleicher
// Mindestabstand. Leichtere Kategorien (light/moderate) bleiben reine
// Kontur-Farbfläche ohne Symbol, wie bei Vereisung.
function drawTurbulenceSevereGlyphs(ctx, grid, hazardArr, x, y) {
  const n = grid.times.length * grid.nk;
  const field = new Float32Array(n);
  for (let ix = 0; ix < n; ix++) field[ix] = hazardArr[ix] === "severe" ? 1 : 0;
  const zMin = y.inv(y.bot), zMax = y.inv(y.top);
  const polylines = contour(grid, field, 0.5)
    .map((pl) => clipPolygonZ(pl, zMin, zMax))
    .filter((pl) => pl.length >= 3);
  const size = 20;
  const centers = polylines
    .map((pl) => ({
      cx: pl.reduce((s, p) => s + x(p.t), 0) / pl.length,
      cy: pl.reduce((s, p) => s + y(p.z), 0) / pl.length,
    }))
    .sort((a, b) => a.cx - b.cx);

  let lastX = -Infinity;
  for (const c of centers) {
    if (c.cx - lastX < size * GLYPH_MIN_GAP) continue;
    strokeSymbol(ctx, turbulenceModeratePath(c.cx, c.cy, size), size, TURB_SYMBOL_INK);
    lastX = c.cx;
  }
}

/**
 * Mäßige Turbulenz (Moderate Turbulence), Standard-ICAO-SIGWX-Symbol.
 * Kartensymbol: Waagerechte Linie, die in der Mitte spitz nach oben verläuft
 * (Dach- bzw. Zacken-Form). Hier auf die stärkste TFI-Kategorie ("severe")
 * angewendet -- dasselbe Verfahren wie bei Vereisung, wo ebenfalls nur die
 * höchste Stufe ein Symbol bekommt, kein eigenes Glyph je Zwischenstufe.
 */
function turbulenceModeratePath(cx, cy, size) {
  const p = new Path2D();
  const w = size * 0.4;
  const baseY = cy + size * 0.2;
  const peakY = cy - size * 0.3;
  const peakHalfWidth = size * 0.15;

  // Durchgehender Linienzug von links nach rechts
  p.moveTo(cx - w, baseY);              // Startpunkt ganz links
  p.lineTo(cx - peakHalfWidth, baseY);  // Bis zum linken Fuß der Spitze
  p.lineTo(cx, peakY);                  // Hinauf zur Spitze (Apex)
  p.lineTo(cx + peakHalfWidth, baseY);  // Hinab zum rechten Fuß
  p.lineTo(cx + w, baseY);              // Endpunkt ganz rechts

  return p;
}

// --- Konvektion (TCU/Cb) — Klassifikation in derive.js, s. dort --------------

// Schaft: `drawCbShafts` (texture.js), vor den Wolken gezeichnet, damit die
// weißen Wolkenellipsen darüberliegen (wie im Referenz-GRAMET). Amboss und
// Symbol danach, sie sollen oben liegen.
//
// `kind` aus derive.js bestimmt das Symbol:
//   "cb"   -> C_L 9 (Cumulonimbus capillatus, mit Amboss)
//   "tcu"  -> C_L 3 (Cumulonimbus calvus, noch ohne Amboss)
//   "none" -> kein Symbol, nur der Schaft (Parcel-Rechnung deckt laut
//             Towering-Hürde nicht mal eine TCU -- ein per weather_code
//             erzwungener Schaft bleibt sichtbar, aber ohne unbelegtes Symbol)
// Streng nach Schlüssel wäre eine Cumulus congestus C_L 2; C_L 3 ist hier
// bewusst gesetzt (so vorgegeben) und passt zur Klassifikation in derive.js
// insofern, als eine ausgelöste, mächtige Zelle ohne vergletscherten Oberrand
// genau der calvus-Stufe entspricht.
// Ein Symbol je Zelle, nicht mehr je Stunde: seit `cbCells` die Läufe in
// einzelne Türme zerlegt, ist die Zelle die zeichnerische Einheit, und die
// Symbole verteilen sich mit den Türmen von selbst. Der Mindestabstand darunter
// ist nur noch die Rückfallebene für sehr schmale Stunden (langer
// Vorhersagezeitraum), wo die Türme selbst schon fast aneinanderstoßen.
const GLYPH_MIN_GAP = 1.4; // Vielfaches der Symbolgröße zwischen zwei Mitten

function drawCbGlyphs(ctx, cells) {
  let lastX = -Infinity;
  for (const c of cells) {
    if (c.kind === "none") continue;
    // Größer als der alte Glyph: die Kartensymbole sind reine Strichzeichnung,
    // unter ~22 px läuft der Halo in die Binnenform und der Umriss verklumpt.
    const size = Math.min(24, c.hw * 1.9);
    if (c.cx - lastX < size * GLYPH_MIN_GAP) continue;
    const cy = c.yTop + (c.yBot - c.yTop) * 0.45;
    strokeSymbol(ctx, c.kind === "cb" ? cl9Path(c.cx, cy, size) : cl3Path(c.cx, cy, size), size);
    lastX = c.cx;
  }
}

/**
 * C_L 9 — Cumulonimbus mit Amboss. Kartensymbol: Große Quellwolkenkuppel
 * auf flacher Basis, darüber ein waagerechter Ambossdeckel, dessen schräge 
 * Flanken direkt auf die Kuppel treffen (siehe image_e7b248.png).
 */
function cl9Path(cx, cy, size) {
  const R = size * 0.42;
  const baseY = cy + R * 0.5;
  const p = new Path2D();

  // Basis mit großer Kuppel (durchgehender Halbkreis)
  p.moveTo(cx - R, baseY);
  p.arc(cx, baseY, R, Math.PI, 0);
  p.lineTo(cx - R, baseY);

  // Amboss (umgedrehtes Trapez auf der Kuppel)
  const topW = R * 0.7;
  const topY = cy - R * 0.9;
  
  // Berührungspunkte der schrägen Ambossflanken auf der Kuppel
  const touchX = R * 0.48;
  const touchY = baseY - Math.sqrt(R * R - touchX * touchX);

  // Deckel und rechte Flanke zeichnen
  p.moveTo(cx - topW, topY);
  p.lineTo(cx + topW, topY);
  p.lineTo(cx + touchX, touchY);
  
  // Linke Flanke zeichnen
  p.moveTo(cx - topW, topY);
  p.lineTo(cx - touchX, touchY);

  return p;
}

/**
 * C_L 3 — Cumulonimbus calvus. Kartensymbol: Große Quellwolkenkuppel
 * auf flacher Basis. Darauf sitzt eine kleinere Kuppel, die durch eine
 * vertikale Linie vom Scheitel der großen bis zum Scheitel der kleinen
 * Kuppel halbiert wird (siehe image_e7aa63.png).
 */
function cl3Path(cx, cy, size) {
  const R = size * 0.42;
  const baseY = cy + R * 0.5;
  const p = new Path2D();

  // Große Basis-Kuppel
  p.moveTo(cx - R, baseY);
  p.arc(cx, baseY, R, Math.PI, 0);
  p.lineTo(cx - R, baseY);

  // Kleine Kuppel on top
  const r2 = R * 0.35; // Radius der aufgesetzten kleinen Kuppel
  
  // Die y-Koordinate, an der die Eckpunkte der kleinen Kuppel den großen Bogen berühren
  const smallCenterY = baseY - Math.sqrt(R * R - r2 * r2);

  // Bogen der kleinen Kuppel
  p.moveTo(cx - r2, smallCenterY);
  p.arc(cx, smallCenterY, r2, Math.PI, 0);

  // Vertikale Linie (Mast) exakt zwischen den beiden Scheitelpunkten
  const largeApexY = baseY - R;
  const smallApexY = smallCenterY - r2;

  p.moveTo(cx, largeApexY);
  p.lineTo(cx, smallApexY);

  return p;
}

// Zweimal stroken: erst breit in Weiß (Halo), dann schmal in Schwarz. Auf der
// gefleckten Schaft- bzw. Wolkentextur ist der Strich sonst kaum auszumachen.
// Der Halo wächst ADDITIV mit der Strichstärke, nicht proportional zur Größe:
// proportional (0.24*size) fraß er bei kleinen Symbolen die Binnenform auf --
// die Sanduhrtaille lief zu, die Kuppel wurde ein weißer Klecks.
function strokeSymbol(ctx, path, size, inkColor = CB_SYMBOL_INK) {
  ctx.save();
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  const ink = Math.max(1.2, size * 0.075);
  ctx.strokeStyle = CB_SYMBOL_HALO; ctx.lineWidth = ink + 2.2;
  ctx.stroke(path);
  ctx.strokeStyle = inkColor; ctx.lineWidth = ink;
  ctx.stroke(path);
  ctx.restore();
}

// --- Gefrierende Bodenwettererscheinungen (FZRA / FZDZ / FZFG) ------------------

// Rotes WMO-Wettersymbol (dieselbe Geometrie wie die Kartensymbole, s.
// `wxHazardGlyph()` in wwsymbols.js) je zusammenhängendem Lauf von Stunden mit
// FZRA, FZDZ bzw. FZFG -- ein Symbol je Ereignis, nicht je Stunde, analog zu den
// Cb-/Vereisungssymbolen. Auslöser ist das METAR-Label aus `metarWeather()`,
// nicht der rohe ww: FZFG kommt dort aus der Nebeldiagnose (Nebel bei Frost,
// auch ohne ww 48), und ein per Sicht widerlegtes ww 48 entfällt -- Glyph,
// Wetterzeile, Tooltip und Briefing zeigen so immer dasselbe.
// `weather_code` ist ein Bodenfeld, das Symbol sitzt deshalb knapp über dem
// Modellgrund: FZRA/FZDZ im unteren Teil des Vorhangs (mit dessen Zeitversatz, s.
// `PRECIP_TIME_SHIFT`), FZFG in der Mitte des Nebelschleiers (`hazeRange`).
// FZFG aus unsicherer Nebeldiagnose (`certain === false` in ALLEN Stunden des
// Laufs) wird wie in der Wetterzeile gedämpft gezeichnet.
const FZ_GLYPH_SIZE = 26;
function drawFreezingGlyphs(ctx, grid, view, pos, x, y, groundAt, { precip = true } = {}) {
  const wcode = grid.surface?.wcode;
  if (!wcode || pos.length < 2) return;
  const dt = pos[1] - pos[0];
  const kindAt = (i) => {
    if (!Number.isFinite(wcode[i])) return null;
    const label = wxLabel(grid.surface, i, fog.toPhenomenon(view.fog?.[i]));
    if (label === "FZFG") return "FZFG";
    if (label.endsWith("FZRA")) return "FZRA";
    if (label.endsWith("FZDZ")) return "FZDZ";
    return null;
  };
  const runs = [];
  for (let i = 0; i < pos.length; i++) {
    const kind = kindAt(i);
    if (!kind) continue;
    const last = runs[runs.length - 1];
    if (last && last.kind === kind && last.end === i - 1) last.end = i;
    else runs.push({ kind, start: i, end: i });
  }
  const size = FZ_GLYPH_SIZE;
  // FZRA und FZDZ teilen sich den Platz im Vorhang (Kollisionsschutz
  // gemeinsam), FZFG sitzt höher im Schleier und zählt getrennt.
  const lastX = { precip: -Infinity, fog: -Infinity };
  for (const r of runs) {
    const isPrecip = r.kind !== "FZFG";
    if (isPrecip && !precip) continue;
    const slot = isPrecip ? "precip" : "fog";
    const tMid = (pos[r.start] + pos[r.end]) / 2 - (isPrecip ? PRECIP_TIME_SHIFT * dt : 0);
    const cx = clamp(x(tMid), x.left + size / 2, x.right - size / 2);
    if (cx - lastX[slot] < size * GLYPH_MIN_GAP) continue;
    const hours = [];
    for (let i = r.start; i <= r.end; i++) hours.push(i);
    let wx = "FZFG", alpha = 1;
    if (isPrecip) {
      // Stärkste Stunde des Laufs bestimmt die Intensität (ein/zwei Tropfen).
      wx = hours.some((i) => metarWeather(wcode[i]) === r.kind) ? r.kind : `-${r.kind}`;
    } else if (hours.every((i) => view.fog?.[i]?.certain === false)) {
      alpha = 0.55;
    }
    // Bodenhöhe in Achsen-Einheiten (Path-Modus AMSL, Punkt-Modus AGL = 0).
    const g = groundAt ? groundAt(tMid) : 0;
    const [hzFull, hzZero] = hazeRange(view.fog?.[Math.round((r.start + r.end) / 2)]) ?? [HAZE_REF_MIN, HAZE_REF_MAX];
    const z = r.kind === "FZFG" ? g + (hzFull + hzZero) / 2 : g;
    // Im Zoom ohne sichtbaren Boden an die Unterkante rücken statt wegfallen:
    // die Gefahr gilt am Boden, das Symbol soll trotzdem zu sehen sein.
    // Punkt-Modus: Boden = Panelunterkante (wie beim Vorhang; y(0) ist auf
    // der Log-Achse nicht definiert).
    const groundY = groundAt ? Math.min(y(g), y.bot) : y.bot;
    let cy = r.kind === "FZFG" ? Math.min(y(z), groundY - size * 0.6) : groundY - size * 0.75;
    cy = clamp(cy, y.top + size / 2, y.bot - size / 2);
    drawHazardWx(ctx, cx, cy, wx, size, alpha);
    lastX[slot] = cx;
  }
}

// Zeichnet ein `wxHazardGlyph()` (34er-Raum) zentriert auf (cx, cy) -- Halo
// additiv zur Strichstärke wie `strokeSymbol`, aber schmaler (1,4 statt
// 2,2 px): die drei FZFG-Linien liegen nur ~4 px auseinander, ein breiterer
// Halo füllte die Zwischenräume und machte das Symbol zum weißen Balken.
function drawHazardWx(ctx, cx, cy, wx, size, alpha = 1) {
  const glyph = wxHazardGlyph(wx);
  if (!glyph) return;
  const k = size / 34;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx, cy);
  ctx.scale(k, k);
  ctx.translate(-17, -17);
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  const paths = glyph.strokes.map(({ d, w }) => [new Path2D(d), w]);
  for (const [color, grow] of [[CB_SYMBOL_HALO, 0.7 / k], [WX_HAZARD_COLOR, 0]]) {
    ctx.strokeStyle = color;
    for (const [path, w] of paths) {
      ctx.lineWidth = w + 2 * grow;
      ctx.stroke(path);
    }
    ctx.fillStyle = color;
    for (const [dx, dy, rr] of glyph.dots) {
      ctx.beginPath();
      ctx.arc(dx, dy, rr + grow, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  ctx.restore();
}

// --- Niederschlag --------------------------------------------------------------

// Symbolabstand in PIXELN — bewusst NICHT in Höhenmetern: die Höhenachse ist
// logarithmisch, gleich große Höhenschritte werden dadurch oben gestaucht und
// unten gedehnt. Bei fester Symbolzahl über die Höhe ballten sich die Symbole
// oben zusammen und rissen darunter kilometerweit auf (ein "-RA" zerfiel in
// Flocken oben, ein paar Tropfen, Lücke, ein Tropfen am Boden — s. Feedback).
// Über die Pixelachse verteilt bleibt der Vorhang in beiden Achsenmodi (log
// wie lin) optisch gleichmäßig. Dichte weiterhin aus der Intensität (mm/h);
// die Stufung ist grob und nicht kalibriert.
// tanh-Kennlinie statt linear, damit sich auch kräftiger Niederschlag noch
// abstuft (linear lief schon ab ~5 mm/h in den Minimalabstand und sah dann
// bei 5 wie bei 50 mm/h aus). RATE_SCALE = Rate, bei der ~76 % der Spanne
// ausgeschöpft sind. Stufung grob, nicht kalibriert.
const PRECIP_SPACING_MAX_PX = 30, PRECIP_SPACING_MIN_PX = 11, PRECIP_RATE_SCALE = 6;
function precipSpacingPx(rateMmH) {
  const r = Math.max(0, Number.isFinite(rateMmH) ? rateMmH : 0.5);
  const span = PRECIP_SPACING_MAX_PX - PRECIP_SPACING_MIN_PX;
  return PRECIP_SPACING_MAX_PX - span * Math.tanh(r / PRECIP_RATE_SCALE);
}

// Streuung der Symbole in ihrer Stundenspalte, damit der Vorhang nicht wie
// eine gezogene Linie wirkt (s. Wolkenschraffur, die schon so arbeitet).
// X als Anteil der Stundenspalte, Y als Anteil des Symbolabstands.
// X = 0,5 spreizt die Symbole über die GESAMTE Stundenspalte statt nur einen
// schmalen Bereich um die Mitte: `precipitation` ist eine Stundensumme über
// den ganzen Zeitraum, keine Momentaufnahme -- die Darstellung soll das
// widerspiegeln statt einen falschen zeitlichen Schwerpunkt zu suggerieren.
// Bei 0,5 berühren sich die Vorhänge benachbarter Stunden exakt an der
// Spaltengrenze (kein Überlapp, keine Lücke). Ein früherer, engerer Wert
// (0,30) hielt die Vorhänge bewusst optisch getrennt; das wurde zugunsten der
// wahrheitsgetreueren Verteilung aufgegeben (s. Feedback).
const PRECIP_JITTER_X = 0.5, PRECIP_JITTER_Y = 0.32;
const PRECIP_SIZE_MIN = 0.80, PRECIP_SIZE_SPAN = 0.45;

// Zeitliche Verschiebung des Vorhangs, als Anteil der Stundenspalte nach LINKS.
// Open-Meteo gibt `precipitation` als Summe der VORANGEHENDEN Stunde aus: der
// Wert am Zeitstempel t beschreibt t-1h..t. Am Zeitstempel gezeichnet stand der
// Vorhang also am rechten Rand seines Bezugszeitraums; 0,5 setzt ihn auf dessen
// Mitte. Bewusst als Stellschraube herausgezogen -- 0 stellt das alte Verhalten
// wieder her.
// Dasselbe gilt für `weather_code`: laut ICON Database Reference (docs/
// icon_database_main.pdf, Feld WW) beschreibt ww das "significant weather of
// the last hour", also denselben Zeitraum -- Vorhänge, die nur aus ww stammen
// (Menge unter der Schwelle, s. `precipEntries`), sind damit zu Recht
// mitverschoben. Vorbehalt: die GRIB-Parametertabelle derselben Referenz
// führt WW als `inst`; maßgeblich ist hier der ausdrückliche Beschreibungstext.
const PRECIP_TIME_SHIFT = 0.5;

// `groundAt` (nur Path-Modus, sonst null): der Vorhang endet dann am lokalen
// Modell-Boden (AMSL-Achse) statt an der Panelunterkante -- der Überstand
// unter die Geländelinie wird zusätzlich von `drawModelTerrain` abgedeckt.
function drawPrecip(ctx, entries, pos, x, y, seed, groundAt = null) {
  const dt = pos.length > 1 ? pos[1] - pos[0] : 3600;
  const colW = Math.max(1, x(pos[0] + dt) - x(pos[0]));
  ctx.save();
  for (const e of entries) {
    // Auf den Rahmen begrenzen: die erste Stunde rutscht sonst mit ihrem
    // halben Versatz links aus dem Chart in die Höhenachse.
    const cx = clamp(x(e.t - PRECIP_TIME_SHIFT * dt), x.left, x.right);
    // Punkt-Modus: knapp innerhalb des Rahmens (Vorhang endet am Boden).
    const pyBot = groundAt ? y(groundAt(e.t)) - 1 : y.bot - 4;
    const pyTop = Math.max(y.top, y(Math.max(0, e.zTop)));
    const span = pyBot - pyTop;
    // Abstand auf die Spanne einrasten, damit der Vorhang exakt von der
    // Wolkenoberkante bis zum Boden reicht (sonst bliebe oben bis zu ein
    // ganzer Symbolabstand frei und der Vorhang wirkte abgeschnitten).
    const steps = span > 0 ? Math.max(1, Math.round(span / precipSpacingPx(e.rate))) : 0;
    const step = steps > 0 ? span / steps : 0;
    // Stundenindex statt Schleifenzähler als Hash-Koordinate: jeder Vorhang
    // würfelt damit unabhängig von allen anderen. Mit einem fortlaufenden
    // PRNG-Strom (wie bei den Wolken) hinge das Muster einer Stunde daran, wie
    // viele Symbole die Stunden davor gezogen haben -- ändert sich deren
    // Symbolzahl (Höhenumschalter), verschöbe sich der ganze Rest mit.
    // Die Symbolzahl je Vorhang hängt weiterhin an der Höhenachse, ein
    // umgeschalteter Vorhang sieht also anders aus -- aber nur er.
    const col = Math.round((e.t - pos[0]) / dt);
    for (let s = 0; s <= steps; s++) {
      // Erstes und letztes Symbol NICHT vertikal versetzen: der Vorhang soll
      // weiterhin exakt an der Wolkenoberkante ansetzen und den Boden
      // erreichen (dieselbe Eigenschaft, die das Einrasten oben herstellt).
      const jy = (s === 0 || s === steps)
        ? 0
        : (hashRand(seed, col, s, 1) - 0.5) * 2 * PRECIP_JITTER_Y * step;
      const py = pyBot - s * step + jy;
      // Seitlich in der Spalte streuen, aber innerhalb des Chartrahmens
      // bleiben -- sonst rutschte die erste/letzte Stunde über die Höhenachse
      // bzw. in den rechten Rand mit den Linien-Labels.
      const jx = (hashRand(seed, col, s, 0) - 0.5) * 2 * PRECIP_JITTER_X * colW;
      const px = clamp(cx + jx, x.left + 3, x.right - 3);
      // Phase aus der Höhe, die dieses Pixel tatsächlich meint.
      const z = y.inv(py);
      // Oberhalb der Schneefallgrenze Schnee, darunter Regen; unterhalb
      // `mixBelowZ` (Schneeregen) abwechselnd. Die Grenzen kommen aus
      // `derive.js` `phaseHeights()` (Modellwetter + Feuchttemperatur) --
      // `type` entscheidet nur, wenn dort keine Grenze bestimmbar war.
      const snowHere = Number.isFinite(e.mixBelowZ) && z <= e.mixBelowZ
        ? s % 2 === 0
        : Number.isNaN(e.snowZ) ? e.type === "sn" : z > e.snowZ;
      const size = PRECIP_SIZE_MIN + hashRand(seed, col, s, 2) * PRECIP_SIZE_SPAN;
      const rot = hashRand(seed, col, s, 3);
      // Flocke: Drehung über 60° reicht, ein 3-Strich-Stern ist so periodisch.
      if (snowHere) drawAsterisk(ctx, px, py, 3.2 * size, rot * Math.PI / 3);
      else drawDash(ctx, px, py, 4.5 * size, rot);
    }
  }
  ctx.restore();
}
// Weißes Halo zuerst (wie bei den Isothermen/Isotachen), dann die eigentliche
// Farbe -- sonst geht das Symbol im dunkleren Himmelblau unter (s. Feedback).
const PRECIP_COLOR = "#134a7a";
function drawAsterisk(ctx, cx, cy, r, rot = 0) {
  for (const [stroke, width] of [["#fff", 2.6], [PRECIP_COLOR, 1.2]]) {
    ctx.strokeStyle = stroke; ctx.lineWidth = width;
    for (const deg of [0, 60, 120]) {
      const rad = deg * Math.PI / 180 + rot;
      ctx.beginPath();
      ctx.moveTo(cx - r * Math.cos(rad), cy - r * Math.sin(rad));
      ctx.lineTo(cx + r * Math.cos(rad), cy + r * Math.sin(rad));
      ctx.stroke();
    }
  }
}
// `tilt` in [0,1) variiert die Neigung des Tropfenstrichs (0.15..0.45 der
// Länge seitlich) -- gleichmäßig geneigte Striche lasen sich als Raster.
function drawDash(ctx, cx, cy, len, tilt = 0.5) {
  const dx = len * (0.15 + tilt * 0.3);
  for (const [stroke, width] of [["#fff", 2.8], [PRECIP_COLOR, 1.4]]) {
    ctx.strokeStyle = stroke; ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(cx - dx, cy - len * 0.5);
    ctx.lineTo(cx + dx, cy + len * 0.5);
    ctx.stroke();
  }
}

// --- Linien: Isothermen/Isotachen/Tropopause ---------------------------------

function drawPolyline(ctx, pl, x, y, color, dash, width = 1.4) {
  if (pl.length < 2) return;
  ctx.save();
  ctx.setLineDash(dash);
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#fff"; ctx.lineWidth = width + 1.6;
  pathFor(ctx, pl, x, y); ctx.stroke();
  ctx.strokeStyle = color; ctx.lineWidth = width;
  pathFor(ctx, pl, x, y); ctx.stroke();
  ctx.restore();
}
function pathFor(ctx, pl, x, y) {
  ctx.beginPath();
  pl.forEach((p, i) => {
    const px = x(p.t), py = y(p.z);
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
}
// `limitX` = rechte Kante, hinter die das Kästchen nicht laufen darf (CSS-
// Pixel). Vorher stand hier `ctx.canvas.width` -- das sind Geräte-Pixel
// (W * dpr), die Begrenzung hat also nie gegriffen.
function labelBox(ctx, px, py, text, color, limitX) {
  ctx.font = "10px system-ui, sans-serif"; ctx.textAlign = "start"; ctx.textBaseline = "middle";
  const w = ctx.measureText(text).width + 8;
  const bx = Math.min(px + 2, limitX - w - 2);
  ctx.fillStyle = "rgba(255,255,255,0.9)"; ctx.fillRect(bx, py - 8, w, 16);
  ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.strokeRect(bx, py - 8, w, 16);
  ctx.fillStyle = color; ctx.fillText(text, bx + 4, py);
}
function rightmost(polylines) {
  return polylines.reduce((a, b) => (b[b.length - 1].t > a[a.length - 1].t ? b : a));
}

function drawIsotherms(ctx, isotherms, x, y) {
  const zMin = y.inv(y.bot), zMax = y.inv(y.top);
  for (const { tempC, polylines: raw } of isotherms) {
    // Auf den sichtbaren Höhenbereich geschnitten (s. `clipPolylineZ`) --
    // sonst klebt eine Isotherme weit außerhalb des Zooms als Phantomlinie +
    // Label am Panelrand (s. Feedback).
    // Bodenpunkte ("FZLVL SFC", z = 0 AGL bzw. Geländehöhe) knapp ÜBER den
    // Boden heben: die Log-Achse beginnt über 0 und würde sie sonst
    // wegschneiden, und Bodenstreifen bzw. Geländesilhouette werden erst nach
    // den Isothermen gezeichnet und deckten die untere Linienhälfte ab.
    const sfcZ = (z) => y.inv(Math.min(y(z), y.bot) - ISOTHERM_SFC_LIFT_PX);
    const polylines = raw
      .map((pl) => pl.map((p) => (p.sfc ? { ...p, z: sfcZ(p.z) } : p)))
      .flatMap((pl) => clipPolylineZ(pl, zMin, zMax));
    if (!polylines.length) continue;
    const color = tempC === 0 ? "#1d4c8c" : "#7a1414";
    for (const pl of polylines) drawPolyline(ctx, pl, x, y, color, [5, 3]);
    const last = rightmost(polylines);
    const p = last[last.length - 1];
    labelBox(ctx, x(p.t), y(p.z), `${tempC}°C`, color, x.right + M.r);
  }
}
function drawIsotachs(ctx, isotachs, x, y) {
  const zMin = y.inv(y.bot), zMax = y.inv(y.top);
  for (const { kt, polylines: raw } of isotachs) {
    const polylines = raw.flatMap((pl) => clipPolylineZ(pl, zMin, zMax));
    if (!polylines.length) continue;
    for (const pl of polylines) drawPolyline(ctx, pl, x, y, ISOTACH_COLOR, ISOTACH_DASH, 1.7);
    const last = rightmost(polylines);
    const p = last[last.length - 1];
    labelBox(ctx, x(p.t), y(p.z), `${kt} kt`, ISOTACH_COLOR, x.right + M.r);
  }
}
// Eine Zelle je Gitterpunkt, begrenzt durch die Mitten zu den Nachbarspalten
// bzw. -leveln (im Path-Modus verschiebt sich die Säule mit dem Gelände, die
// Levelmitten werden deshalb pro Spalte bestimmt).
function drawVerticalWind(ctx, grid, x, y) {
  const { nk, pos } = grid, nt = pos.length;
  const mid = (a, b) => (a + b) / 2;
  for (let i = 0; i < nt; i++) {
    const x0 = x(i > 0 ? mid(pos[i - 1], pos[i]) : pos[i]);
    const x1 = x(i < nt - 1 ? mid(pos[i], pos[i + 1]) : pos[i]);
    if (!(x1 > x0)) continue;
    for (let k = 0; k < nk; k++) {
      const ix = i * nk + k;
      const w = grid.w[ix];
      if (!Number.isFinite(w) || Math.abs(w) < W_MIN_MS) continue;
      const zLo = k > 0 ? mid(grid.z[ix - 1], grid.z[ix]) : grid.z[ix];
      const zHi = k < nk - 1 ? mid(grid.z[ix], grid.z[ix + 1]) : grid.z[ix];
      const yTop = y(zHi), yBot = y(zLo);
      if (!(yBot > yTop)) continue;
      const a = W_MAX_ALPHA * Math.min((Math.abs(w) - W_MIN_MS) / (W_SAT_MS - W_MIN_MS), 1);
      const [r, g, b] = w > 0 ? W_UP_RGB : W_DOWN_RGB;
      ctx.fillStyle = `rgba(${r},${g},${b},${a.toFixed(3)})`;
      // +0.5 px Überlappung gegen Haarlinien zwischen Nachbarzellen.
      ctx.fillRect(x0, yTop, x1 - x0 + 0.5, yBot - yTop + 0.5);
    }
  }
}
function drawIsentropes(ctx, isentropes, x, y, stepK) {
  const zMin = y.inv(y.bot), zMax = y.inv(y.top);
  ctx.save();
  ctx.lineJoin = "round";
  for (const { thetaK, polylines: raw } of isentropes) {
    if (thetaK % stepK !== 0) continue;
    const polylines = raw.flatMap((pl) => clipPolylineZ(pl, zMin, zMax));
    if (!polylines.length) continue;
    const major = thetaK % ISENTROPE_MAJOR_K === 0;
    const width = major ? 1.4 : 0.8;
    for (const pl of polylines) {
      if (pl.length < 2) continue;
      ctx.strokeStyle = ISENTROPE_HALO; ctx.lineWidth = width + 1.2;
      pathFor(ctx, pl, x, y); ctx.stroke();
      ctx.strokeStyle = ISENTROPE_COLOR; ctx.lineWidth = width;
      pathFor(ctx, pl, x, y); ctx.stroke();
    }
    if (major) {
      const last = rightmost(polylines);
      const p = last[last.length - 1];
      labelBox(ctx, x(p.t), y(p.z), `${thetaK} K`, ISENTROPE_LABEL_COLOR, x.right + M.r);
    }
  }
  ctx.restore();
}
function drawTropopause(ctx, line, x, y) {
  const zMin = y.inv(y.bot), zMax = y.inv(y.top);
  const polylines = clipPolylineZ(line, zMin, zMax);
  if (!polylines.length) return;
  for (const pl of polylines) drawPolyline(ctx, pl, x, y, "#cc0000", []);
  const last = rightmost(polylines);
  const p = last[last.length - 1];
  labelBox(ctx, x(p.t), y(p.z), "Trop", "#cc0000", x.right + M.r);
}

// --- Achsen --------------------------------------------------------------------

function drawHeightAxis(ctx, y, hMin, hMax, x, lin, amsl = false) {
  const ticks = lin ? niceTicks(hMin, hMax, 6) : niceLogHeights(hMin, hMax);
  ctx.font = "10px system-ui, sans-serif"; ctx.textBaseline = "middle";
  for (const hM of ticks) {
    const py = y(hM);
    ctx.strokeStyle = GRID; ctx.globalAlpha = 0.6; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x.left, py); ctx.lineTo(x.right, py); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = MUTED; ctx.textAlign = "right";
    ctx.fillText(fmtH(hM), x.left - 4, py);
  }
  // Referenzniveau explizit ausweisen -- Path-Modus plottet AMSL, Punkt-Modus
  // AGL (s. Kopfkommentar); ohne Tag wäre die Achse mehrdeutig.
  ctx.fillStyle = MUTED; ctx.font = "600 8px system-ui, sans-serif"; ctx.textAlign = "right";
  ctx.fillText(amsl ? "AMSL" : "AGL", x.left - 4, y.top - 7);
}

// Zeilenbeschriftung im linken Randfeld (gleiche Spalte wie die Höhenachse),
// zweizeilig zentriert auf die Zeilenhöhe.
function drawRowLabel(ctx, lines, rightX, top, height) {
  ctx.font = "9px system-ui, sans-serif"; ctx.textAlign = "right"; ctx.textBaseline = "middle";
  ctx.fillStyle = MUTED;
  const lh = 11, cy = top + height / 2 - (lines.length - 1) * lh / 2;
  lines.forEach((line, i) => ctx.fillText(line, rightX, cy + i * lh));
}

function timeGridLines(ctx, times, x, top, bot) {
  let lastDay = null;
  for (let i = 0; i < times.length; i++) {
    const d = new Date(times[i] * 1000);
    if (zMinutes(d) !== 0) continue;
    const dayKey = zDayKey(d);
    if (dayKey !== lastDay) {
      lastDay = dayKey;
      ctx.strokeStyle = GRID_STRONG; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(x(times[i]), top); ctx.lineTo(x(times[i]), bot); ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

// Seit die Datenzeilen (Böen/Sicht/SLP/...) jede Stunde statt nur jede zweite
// zeigen (s. Feedback), sollte die Zeitachse mitziehen -- sonst lässt sich
// eine Zwischenstunde nicht mehr genau ablesen. Drei Stufen statt der
// bisherigen zwei (Datum/6-Stunden-Marken), damit 00/06/12/18 weiterhin das
// Auge führen und die neuen Zwischenstunden nicht gleichrangig konkurrieren:
// Datum (fett, am größten) > Hauptstunden 06/12/18 (fett, normal) >
// Zwischenstunden (dünn, klein, gedämpfte Farbe). Kollisionsschutz per
// Messung wie bei den Zahlenzeilen bräuchte es hier nicht -- die zweistelligen
// Stunden sind immer gleich breit und passen bei der aktuellen Stundenbreite
// (`CHART_PX_PER_HOUR`) auch im Kleinschriftgrad problemlos nebeneinander.
function drawTimeAxis(ctx, times, x, yTop, yBot) {
  let lastDay = null;
  ctx.textBaseline = "alphabetic";
  for (let i = 0; i < times.length; i++) {
    const d = new Date(times[i] * 1000);
    if (zMinutes(d) !== 0) continue;
    const h = zHours(d), dayKey = zDayKey(d);
    if (dayKey !== lastDay) {
      lastDay = dayKey;
      ctx.fillStyle = INK; ctx.font = "600 11px system-ui, sans-serif"; ctx.textAlign = "left";
      ctx.fillText(fmtZDate(d, { day: "2-digit", month: "2-digit" }), x(times[i]) + 3, yBot + 12);
    } else if (h === 6 || h === 12 || h === 18) {
      ctx.fillStyle = INK; ctx.font = "600 10px system-ui, sans-serif"; ctx.textAlign = "center";
      ctx.fillText(String(h).padStart(2, "0"), x(times[i]), yBot + 12);
    } else {
      ctx.fillStyle = MUTED; ctx.font = "8px system-ui, sans-serif"; ctx.textAlign = "center";
      ctx.fillText(String(h).padStart(2, "0"), x(times[i]), yBot + 11);
    }
  }
  // Punkt-Modus zeigt die vom Host per `setTimeZone` gewählte Anzeigezone
  // (loc/UTC, s. `timefmt.js`) -- Path-Modus bleibt unten in `drawPathAxis`
  // fest auf UTC (Zeitzonengrenze entlang des Pfads, s. dortiger Kommentar).
  // Sticky Rand-Tag wie AMSL/AGL (`drawHeightAxis`), bleibt beim horizontalen
  // Scrollen sichtbar, anders als die Tick-Beschriftungen.
  ctx.fillStyle = MUTED; ctx.font = "600 8px system-ui, sans-serif"; ctx.textAlign = "right";
  ctx.fillText(zoneTag(), x.left - 4, yBot + 12);
}

// --- Path-Achse (verstrichene Zeit seit Pfadbeginn, Path-Modus) -------------
//
// `grid.pos` ist im Path-Modus keine Kalenderzeit mehr (s. `path.js`
// `posOfPath`), sondern verstrichene Sekunden seit dem ersten Wegpunkt --
// `timeGridLines`/`drawTimeAxis` (Tages-/Stundengrenzen per `Date`) wären
// hier bedeutungslos. `niceTicks` (aus `crosssection.js`, dort für die
// Höhenachse) liefert stattdessen einfach runde Werte über die Spannweite.
const PATH_TICK_COUNT = 8;

function pathGridLines(ctx, grid, x, top, bot) {
  const { pos } = grid;
  const ticks = niceTicks(pos[0], pos[pos.length - 1], PATH_TICK_COUNT);
  ctx.strokeStyle = GRID_STRONG; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
  for (const t of ticks) {
    ctx.beginPath(); ctx.moveTo(x(t), top); ctx.lineTo(x(t), bot); ctx.stroke();
  }
  ctx.setLineDash([]);
}

// Zweizeilig: oben verstrichene Zeit (wie bisher), darunter die absolute
// Uhrzeit -- dieselbe Umrechnung wie im Hover-Cursor (s. `makeCursor`,
// "verstrichene Zeit UND Uhrzeit"), nur fest auf der Achse statt nur beim
// Zeigen. Ohne das ließ sich ein Tick nur relativ zum Pfadstart lesen; bei
// einem um Mitternacht startenden oder mehrere Stunden langen Pfad musste
// man den Bezug zur echten Uhrzeit erst im Kopf nachrechnen (s. Feedback).
// UTC statt Ortszeit -- ein Pfad kann eine Zeitzonengrenze überqueren, dann
// hätte "Ortszeit" keinen eindeutigen Bezugsort mehr (welcher Punkt des
// Pfads?). Passt außerdem zur restlichen App, die Zeiten default in UTC
// zeigt (s. `app.js` `timeheadlabel`); nur der Punkt-Modus (fester Ort, s.
// `drawTimeAxis`) macht die Ausnahme und zeigt Ortszeit.
function drawPathAxis(ctx, grid, x, yTop, yBot) {
  if (x.dist) { drawDistAxis(ctx, grid, x, yBot); return; }
  const { pos, times } = grid;
  const ticks = niceTicks(pos[0], pos[pos.length - 1], PATH_TICK_COUNT);
  ctx.textBaseline = "alphabetic"; ctx.textAlign = "center";
  let lastDay = null;
  for (const t of ticks) {
    ctx.fillStyle = INK; ctx.font = "600 10px system-ui, sans-serif";
    ctx.fillText(fmtElapsed(t), x(t), yBot + 11);

    const abs = interpAt(pos, times, t);
    if (!Number.isFinite(abs)) continue;
    const d = new Date(abs * 1000);
    const dayKey = d.toISOString().slice(0, 10);
    const hhmm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
    const changed = dayKey !== lastDay;
    lastDay = dayKey;
    ctx.fillStyle = MUTED; ctx.font = "9px system-ui, sans-serif";
    ctx.fillText(
      changed
        ? `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}. ${hhmm} UTC`
        : `${hhmm} UTC`,
      x(t), yBot + 23,
    );
  }
}

// Strecken-Achse (Path-Modus, `state.xAxis === "dist"`): oben die zurück-
// gelegte Strecke, darunter wie auf der Zeitachse die Uhrzeit (UTC) an genau
// dieser Stelle -- bei nicht konstanter Geschwindigkeit stehen die Uhrzeiten
// dann ungleichmäßig, und genau das soll sichtbar sein.
function drawDistAxis(ctx, grid, x, yBot) {
  const { pos, times } = grid;
  const D = x.dist;
  const d0 = D.at(pos[0]), d1 = D.at(pos[pos.length - 1]);
  const km = d1 - d0 >= 2000;
  const ticks = niceTicks(km ? d0 / 1000 : d0, km ? d1 / 1000 : d1, PATH_TICK_COUNT);
  ctx.textBaseline = "alphabetic"; ctx.textAlign = "center";
  let lastDay = null;
  for (const v of ticks) {
    const d = km ? v * 1000 : v;
    const p = D.posOf(d);
    const px = x(p);
    ctx.fillStyle = INK; ctx.font = "600 10px system-ui, sans-serif";
    ctx.fillText(fmtDist(d - d0), px, yBot + 11);
    const abs = interpAt(pos, times, p);
    if (!Number.isFinite(abs)) continue;
    const dt = new Date(abs * 1000);
    const dayKey = dt.toISOString().slice(0, 10);
    const hhmm = `${String(dt.getUTCHours()).padStart(2, "0")}:${String(dt.getUTCMinutes()).padStart(2, "0")}`;
    const changed = dayKey !== lastDay;
    lastDay = dayKey;
    ctx.fillStyle = MUTED; ctx.font = "9px system-ui, sans-serif";
    ctx.fillText(
      changed
        ? `${String(dt.getUTCDate()).padStart(2, "0")}.${String(dt.getUTCMonth() + 1).padStart(2, "0")}. ${hhmm} UTC`
        : `${hhmm} UTC`,
      px, yBot + 23,
    );
  }
}

// "850 m" / "12,5 km" -- Strecke seit Pfadbeginn.
function fmtDist(m) {
  if (m < 2000) return `${Math.round(m)} m`;
  const k = m / 1000;
  return `${(k < 20 ? k.toFixed(1) : String(Math.round(k))).replace(".", ",")} km`;
}

/**
 * Kumulierte Strecke als Funktion von `pos` (und zurück) für die Strecken-
 * Achse. Quelle bevorzugt `profile.dist` der Host-App (m je Profilpunkt --
 * folgt der echten, dichten Wegpunktliste, auch bei Kurven zwischen den
 * Wetterspalten); sonst aus den Gitterspalten-Koordinaten (`grid.lat/lon`,
 * Sehnen zwischen den Spalten, bei kurvigen Pfaden etwas zu kurz).
 * `null`, wenn sich keine Strecke ergibt (z. B. Pfad ohne Ortsänderung) --
 * dann bleibt die Zeitachse.
 */
function distMap(grid, profile) {
  let xs, ds;
  if (profile?.dist?.length && profile.dist.length === profile.pos?.length) {
    xs = profile.pos; ds = profile.dist;
  } else {
    xs = grid.pos;
    ds = new Float64Array(xs.length);
    for (let i = 1; i < xs.length; i++) {
      ds[i] = ds[i - 1] + haversineM(grid.lat[i - 1], grid.lon[i - 1], grid.lat[i], grid.lon[i]);
    }
  }
  if (!(ds[ds.length - 1] - ds[0] > 1)) return null;
  const at = (p) => interpSorted(xs, ds, p);
  // Umkehrung über die (monoton nicht fallende) Strecke; bei Stillstand
  // (gleiche Strecke über einen Zeitraum) gewinnt der erste Zeitpunkt.
  const posOf = (d) => interpSorted(ds, xs, d);
  return { at, posOf };
}

// Wie `interpAt`, aber binäre Suche -- die Strecken-Abbildung wird pro
// Pixelstreifen/Spalte aufgerufen, auf Profilen mit über tausend Punkten.
function interpSorted(xs, ys, p) {
  const n = xs.length;
  if (p <= xs[0]) return ys[0];
  if (p >= xs[n - 1]) return ys[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < p) lo = mid; else hi = mid;
  }
  const f = xs[hi] > xs[lo] ? (p - xs[lo]) / (xs[hi] - xs[lo]) : 0;
  return ys[lo] + f * (ys[hi] - ys[lo]);
}

function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// "+45 min" / "+2:15 h" -- verstrichene Zeit seit Pfadbeginn.
function fmtElapsed(sec) {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  if (h <= 0) return `+${m} min`;
  return m === 0 ? `+${h} h` : `+${h}:${String(m).padStart(2, "0")} h`;
}

// Uhrzeit für Tooltip und Cursor (s. `setupHover`, `makeCursor`) -- dieselbe
// Regel wie auf der Achse (`drawPathAxis`/`drawTimeAxis`): Path-Modus fest UTC
// (Zeitzonengrenze), Punkt-Modus in der vom Host gewählten Anzeigezone.
function fmtClock(sec, isPath) {
  if (isPath) {
    return new Date(sec * 1000).toLocaleString("de-DE", {
      weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC",
    }) + " UTC";
  }
  return fmtZClock(new Date(sec * 1000), { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

// Path-Modus: sichtbares Ende am rechten Chartrand, wenn der Pfad die
// Modell-Bbox verlassen hat und `fetchGridForPath` (path.js) deshalb keine
// weiteren Spalten mehr geholt hat -- `x.right` liegt exakt auf der letzten
// tatsächlich geplotteten Spalte (s. `x()`-Konstruktion: `p1 = pos[pos.length-1]`
// ist die letzte VOR dem Abbruch gefetchte Position).
function drawPathStopMarker(ctx, x, top, bot, reason) {
  const px = x.right;
  ctx.save();
  ctx.strokeStyle = "#b71c1c"; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
  ctx.beginPath(); ctx.moveTo(px, top); ctx.lineTo(px, bot); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "#b71c1c"; ctx.font = "600 10px system-ui, sans-serif"; ctx.textAlign = "right";
  ctx.textBaseline = "top";
  ctx.fillText(reason, px - 3, top + 3);
  ctx.restore();
}

// Naturansicht: Gattung der Schicht unter dem Zeiger. Sie bestimmt dort die
// Wolkenform und ist aus dem Modell abgeleitet, keine Modellausgabe.
function genusTip(isNatural, grid, view, i, hAgl) {
  if (!isNatural || !natural) return [];
  const L = natural.cloudForms(grid, view).layers[i].find((l) => l.short && hAgl >= l.base && hAgl <= l.top);
  return L ? [`${L.name} (abgeleitet) ${fmtHeight(L.base)} bis ${fmtHeight(L.top)} über Grund`] : [];
}

// --- Hover (DOM-Overlay) -------------------------------------------------------

function setupHover(host, canvas, axis, grid, info) {
  const { x, y, mainTop, mainBot, chartBot, view, isPath, sea, seaTop, isNatural } = info;
  host.style.position = host.style.position || "relative";
  const tip = document.createElement("div");
  tip.className = "gm-tip";
  tip.style.display = "none";
  host.append(tip);

  // Die gehoverte Pfadposition nach außen melden (`poshover`, detail
  // `{ pos, index }` bzw. `{ pos: null }` beim Verlassen). `pos` ist dieselbe
  // Größe wie `grid.pos` -- genau das, was eine Host-App in der Gegenrichtung
  // als `cursor` hereinreicht. Damit kann sie dieselbe Stelle anderswo zeigen
  // (etwa auf einer Karte), ohne die Chart-Geometrie zu kennen.
  // `composed`, damit das Event die Shadow-DOM-Grenze der Komponente verlässt.
  let lastEmitted;
  const emitPos = (pos, index) => {
    if (pos === null && lastEmitted === null) return; // kein Null-Dauerfeuer
    lastEmitted = pos;
    host.dispatchEvent(new CustomEvent("poshover", {
      bubbles: true, composed: true, detail: { pos, index: pos === null ? null : index },
    }));
  };

  // Über dem festen Achsenstreifen liegt kein sichtbarer Chart -- Tooltip aus,
  // sonst bliebe der letzte Wert stehen, sobald der Zeiger den Streifen
  // erreicht (der Streifen fängt die Pointer-Events ab).
  axis.addEventListener("pointerenter", () => { tip.style.display = "none"; emitPos(null); });

  // Chartpixel -> Position auf der X-Achse plus nächstliegende Datenspalte.
  function posAt(px) {
    const pos = x.inv(px);
    let index = 0, best = Infinity;
    for (let j = 0; j < grid.pos.length; j++) {
      const d = Math.abs(grid.pos[j] - pos);
      if (d < best) { best = d; index = j; }
    }
    return { pos, index };
  }

  // Klick meldet dieselbe Stelle als `posclick`. Bewusst ein eigenes Event und
  // nicht `poshover` mit Zusatzflag: eine Host-App hängt daran etwas
  // Verbindliches (droneforecast setzt die Masterzeit, an der Radar/Satellit
  // und die Flächenlayer hängen), und das darf eine Zeigerbewegung niemals
  // auslösen -- ein Klick ist eine Ansage, ein Hover eine Frage.
  let downAt = null;
  canvas.addEventListener("pointerdown", (e) => { downAt = { x: e.clientX, y: e.clientY }; });
  // Übernimmt der Browser den Zeiger fürs Scrollen (Wischen auf Touch), ist die
  // Geste keine Ortsangabe mehr -- Startpunkt verwerfen.
  canvas.addEventListener("pointercancel", () => { downAt = null; });
  canvas.addEventListener("click", (e) => {
    const from = downAt;
    downAt = null;
    // Gewischt statt geklickt (der Chart scrollt waagerecht) -> keine Ansage.
    if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > CLICK_SLOP_PX) return;
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    if (px < x.left || px > x.right || py < mainTop || py > chartBot) return;
    host.dispatchEvent(new CustomEvent("posclick", {
      bubbles: true, composed: true, detail: posAt(px),
    }));
  });

  canvas.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    const { pos: pGuess, index: i } = posAt(px);
    const inX = px >= x.left && px <= x.right;
    // Position auch über den Bodenzeilen melden: dort ist die Zeit genauso
    // eindeutig, nur der Höhen-Tooltip hätte nichts zu sagen.
    emitPos(inX && py >= mainTop && py <= chartBot ? pGuess : null, i);
    if (sea && inX && py >= seaTop && py <= chartBot) {
      const lines = seaTip(sea, pGuess);
      tip.innerHTML = [`<b>${fmtClock(grid.times[i], isPath)}</b>`, ...(lines.length ? lines : ["keine Seewerte"])].join("<br>");
      tip.style.display = "block";
      tip.style.left = `${px + 12}px`;
      tip.style.top = `${py - tip.offsetHeight - 8}px`; // nach oben: unter den Zeilen endet der Chart
      return;
    }
    if (py < mainTop || py > mainBot || !inX) { tip.style.display = "none"; return; }
    // Achsenwert ist im Path-Modus AMSL (s. `amslGrid`); gesampelt wird auf
    // dem AGL-Grid, also vorher die Modell-Orographie der Spalte abziehen.
    const h = y.inv(py);
    const hAgl = isPath ? h - grid.elevation[i] : h;
    if (isPath && hAgl < 0) {
      // Unterhalb des Modell-Bodens gibt es keine Wetterdaten -- ehrlich
      // sagen statt den untersten Levelwert als "Fels-Temperatur" anzuzeigen.
      tip.style.display = "block";
      tip.style.left = `${px + 12}px`;
      tip.style.top = `${py + 12}px`;
      tip.innerHTML = [
        `<b>${fmtClock(grid.times[i], isPath)}</b>`,
        `Höhe ${fmtHeight(h)} AMSL`,
        "unter Modell-Grund",
      ].join("<br>");
      return;
    }
    const s = sampleAt(grid, i, hAgl);
    const dir = s.dir;
    // WW gilt für den Boden (weather_code ist ein Oberflächenfeld), nicht für
    // die gehoverte Höhe -- daher explizit gekennzeichnet.
    const code = grid.surface?.wcode?.[i];
    const ww = Number.isFinite(code)
      ? `${wxLabel(grid.surface, i, fog.toPhenomenon(view.fog?.[i]))} (ww ${String(code).padStart(2, "0")})`
      : "N/A";
    // Menge ebenfalls Boden und wie ww rückwärtsgewandt: Open-Meteo gibt
    // `precipitation` als Summe der VORANGEHENDEN Stunde aus, ww beschreibt
    // laut ICON Database Reference das Wetter der letzten Stunde (s.
    // `PRECIP_TIME_SHIFT`). Beides nebeneinander, damit beim Kalibrieren sichtbar
    // wird, welches der beiden Signale den Vorhang ausgelöst hat (das Gate in
    // `precipEntries` ist ein ODER aus Menge > PRECIP_MIN_RATE und ww).
    // Zwei Nachkommastellen, weil die Schwelle bei 0,05 mm/h liegt.
    const mm = grid.surface?.precip?.[i];
    const cm = grid.surface?.snow?.[i];
    const num = (v, d = 2) => v.toLocaleString("de-DE", { maximumFractionDigits: d });
    const amount = Number.isFinite(mm) ? `${num(mm)} mm` : "N/A";
    const snow = Number.isFinite(cm) && cm > 0 ? ` · Schnee ${num(cm, 1)} cm` : "";
    tip.style.display = "block";
    tip.style.left = `${px + 12}px`;
    tip.style.top = `${py + 12}px`;
    tip.innerHTML = [
      `<b>${fmtClock(grid.times[i], isPath)}</b>`,
      isPath
        ? `Höhe ${fmtHeight(h)} AMSL · ${fmtHeight(hAgl)} über Modellgrund`
        : `Höhe ${fmtHeight(h)}`,
      `Temp ${fmtTemp(s.T - 273.15)}${Number.isFinite(s.p) ? ` · θ ${Math.round(s.T * Math.pow(1e5 / s.p, 0.2857))} K` : ""}`,
      `Wind ${fmtDir(dir)} ${fmtWind(s.spd)}${Number.isFinite(s.w) ? ` · w ${s.w >= 0 ? "+" : "−"}${num(Math.abs(s.w))} m/s` : ""}`,
      `Wolken ${Math.round((s.cloudFrac || 0) * 100)} %`,
      ...genusTip(isNatural, grid, view, i, hAgl),
      `WW (Boden) ${ww}`,
      `Nd (Vorstunde) ${amount}${snow}`,
    ].join("<br>");
  });
  canvas.addEventListener("pointerleave", () => { tip.style.display = "none"; emitPos(null); });
}

// --- Positionscursor ----------------------------------------------------------
//
// Gegenstück zu `poshover`: eine Host-App, die dieselbe Strecke noch anderswo
// zeigt (eine Karte, einen Zeitregler), reicht eine Position herein und
// bekommt sie hier als Linie -- im Path-Modus zusätzlich als Punkt AUF der
// Profilkurve, denn die Höhe gehört zur Trajektorie, nicht zum Mauszeiger.
//
// Bewusst als DOM-Overlay statt als Zeichenbefehl auf dem Canvas: ein Redraw
// zieht die komplette Renderkette nach (Wolkentextur, Hazards, Gelände) und
// wäre für eine Mauszeigerbewegung grotesk teuer.
function makeCursor(plot, scroller, { x, y, grid, isPath, top, bot, zMin, zMax, profile }) {
  const p0 = grid.pos[0], p1 = grid.pos[grid.pos.length - 1];
  const root = document.createElement("div");
  root.className = "gm-cursor";
  root.hidden = true;
  const dot = document.createElement("div");
  dot.className = "gm-cursor-dot";
  const label = document.createElement("div");
  label.className = "gm-cursor-label";
  root.append(dot, label);
  // In `.gm-plot` statt in den Scrollcontainer: dessen Inhaltsursprung ist
  // dank des negativen Randes am Canvas (s. `makeStickyAxis`) deckungsgleich
  // mit dem Canvas-Ursprung -- Chartpixel sind hier direkt CSS-Pixel.
  plot.append(root);
  root.style.top = `${top}px`;
  root.style.height = `${bot - top}px`;

  return function setCursor(pos, reveal = false) {
    if (pos == null || !Number.isFinite(pos) || pos < p0 || pos > p1) { root.hidden = true; return; }
    const px = x(pos);
    root.hidden = false;
    root.style.left = `${px}px`;

    // Punkt auf der Profilkurve. Liegt sie an dieser Stelle außerhalb des
    // gezeigten Höhenausschnitts, lieber keinen Punkt als einen, der am Rand
    // klebt und eine Höhe behauptet, die man nicht sieht.
    let z = NaN;
    if (profile?.pos?.length) z = interpAt(profile.pos, profile.z, pos);
    const showDot = Number.isFinite(z) && z >= zMin && z <= zMax;
    dot.hidden = !showDot;
    if (showDot) {
      dot.style.top = `${y(z) - top}px`;
      dot.style.background = profile.color || CURSOR_COLOR;
    }

    // Beschriftung: im Path-Modus verstrichene Zeit UND Uhrzeit -- die
    // X-Achse steht ganz unten und ist beim vertikalen Scrollen oft außer
    // Sicht (s. `MIN_MAIN_H`), deshalb trägt der Cursor sie mit sich.
    const t = interpAt(grid.pos, grid.times, pos);
    const clock = Number.isFinite(t) ? fmtClock(t, isPath) : "";
    label.textContent = !isPath ? clock
      : x.dist ? `${fmtDist(x.dist.at(pos) - x.dist.at(p0))} · ${clock}`
      : `${fmtElapsed(pos - p0)} · ${clock}`;

    // Waagerecht nachscrollen, wenn die Position außerhalb des sichtbaren
    // Ausschnitts liegt -- nur auf Wunsch (`reveal`), denn beim eigenen Hovern
    // wäre ein Scrollen unter dem Zeiger eine Zumutung. Links zusätzlich um
    // den Achsenstreifen eingerückt, der dort alles verdeckt.
    if (reveal && scroller) {
      const lo = scroller.scrollLeft + M.l + CURSOR_REVEAL_PAD;
      const hi = scroller.scrollLeft + scroller.clientWidth - CURSOR_REVEAL_PAD;
      if (px < lo || px > hi) {
        scroller.scrollLeft = clamp(
          px - scroller.clientWidth / 2, 0, scroller.scrollWidth - scroller.clientWidth,
        );
      }
    }
  };
}

// --- Helfer --------------------------------------------------------------------

// weather_code als METAR-nahes Kürzel (dieselbe Tabelle wie im Briefing) --
// "NSW"/"N/A" (kein signifikantes Wetter) wird wie im echten METAR weggelassen.
function drawWeatherRow(ctx, grid, view, x, top, height) {
  const { pos, surface } = grid;
  if (!surface?.wcode) return;
  ctx.font = "10px system-ui, sans-serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const cy = top + height / 2;
  // Kollisionsschutz an der gemessenen Labelbreite statt einer geschätzten
  // Fixbreite (vorher 30 px pauschal) -- kurze Kürzel wie "RA" passen so
  // enger als lange wie "FZFG", statt beide gleich zu behandeln (s. Feedback
  // zu den Zahlenzeilen, hier dieselbe Idee).
  let lastRight = -Infinity;
  for (let i = 0; i < pos.length; i++) {
    const code = surface.wcode[i];
    if (!Number.isFinite(code)) continue;
    const entry = view?.fog?.[i];
    const label = wxLabel(surface, i, fog.toPhenomenon(entry));
    if (label === "NSW" || label === "N/A") continue;
    const px = x(pos[i]);
    const w = ctx.measureText(label).width;
    if (px - w / 2 < lastRight + 4) continue;
    // Unsichere Befunde (RH-Fallback statt CLC/Kondensat, s. hazards/fog.js)
    // gedämpft statt in der vollen Warnfarbe -- Konfidenz-Konvention wie bei
    // der Wolkenbasislinie im Meteogramm (dort gestrichelt statt Farbe, hier
    // reicht Alpha, weil Text keine Linienart hat).
    ctx.globalAlpha = entry && entry.certain === false ? 0.55 : 1;
    ctx.fillStyle = nightAware(weatherColor(label));
    ctx.fillText(label, px, cy);
    ctx.globalAlpha = 1;
    lastRight = px + w / 2;
  }
}
function weatherColor(label) {
  if (label.includes("TS")) return "#b71c1c";
  if (label.includes("SN") || label.includes("SG")) return "#1565c0";
  if (label.includes("FZ")) return WX_HAZARD_COLOR; // wie die FZRA/FZDZ/FZFG-Glyphen in der Hauptfläche
  if (label === "FG") return "#616161";
  if (label === "BR") return "#78909c";
  if (label === "HZ") return "#8d6e63";
  return "#01579b";
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function mixHex(a, b, f) {
  const ca = hex(a), cb = hex(b), ff = clamp(f, 0, 1);
  const r = Math.round(ca[0] + (cb[0] - ca[0]) * ff);
  const g = Math.round(ca[1] + (cb[1] - ca[1]) * ff);
  const bl = Math.round(ca[2] + (cb[2] - ca[2]) * ff);
  return `rgb(${r},${g},${bl})`;
}
function hex(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
// RGB-Varianten von `mixHex`/`hex`, für den Bodenstreifen: dort wird in zwei
// Schritten gemischt (Tag/Nacht, dann Richtung Reif), `mixHex` nimmt aber nur
// Hex-Strings entgegen und liefert bereits einen "rgb(...)"-String zurück --
// den könnte man kein zweites Mal durch `hex()` parsen.
function blendRGB(a, b, f) {
  const ff = clamp(f, 0, 1);
  return [0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * ff));
}
function blend3(hexA, hexB, f) { return blendRGB(hex(hexA), hex(hexB), f); }
function rgbStr(c) { return `rgb(${c[0]},${c[1]},${c[2]})`; }
