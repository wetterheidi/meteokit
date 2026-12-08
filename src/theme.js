// Tag/Nacht für die wetterheidi-Tools (Grundwerte: meteokit/src/theme.css).
//
// Jedes Tool hat seinen eigenen Mechanismus (data-theme, body.day-mode, …).
// bindTheme() hält ihn mit `data-wh-theme` auf <html> im Gleichklang, damit
// die Grundwerte mitwechseln. Eingebettet in die Hülle (?embed=1) bestimmt
// die Hülle den Modus zentral (Kanal COCKPIT_CHANNEL, {type:'theme', mode}
// und Nachfrage {type:'theme?'}); der eigene Schalter des Tools wird dann
// ausgeblendet.

import { COCKPIT_CHANNEL, isEmbedded } from './context.js';

export const THEMES = ['dark', 'light'];

/** Grundwerte setzen: data-wh-theme auf <html>. */
export function setWhTheme(mode, root = document.documentElement) {
  root.dataset.whTheme = mode === 'light' ? 'light' : 'dark';
}

/**
 * @param {object}   o
 * @param {Function} o.get        () => 'light' | 'dark'  – aktueller Modus des Tools
 * @param {Function} o.set        (mode) => void          – Modus im Tool setzen
 *                                (eigener Mechanismus, Knopfbeschriftung, Speichern)
 * @param {Element[]} [o.watch]   Elemente, deren Attribute sich beim Umschalten
 *                                ändern (Standard: <html> und <body>)
 * @param {Element}  [o.toggle]   eigener Schalter des Tools (eingebettet ausgeblendet)
 * @param {boolean}  [o.embedded] Standard: isEmbedded()
 * @returns {{ mode: string, embedded: boolean, close(): void }}
 */
export function bindTheme({ get, set, watch, toggle, embedded = isEmbedded() }) {
  const html = document.documentElement;
  const mirror = () => setWhTheme(get());
  mirror();

  // Tool schaltet selbst um → Grundwerte nachziehen
  const obs = new MutationObserver(mirror);
  for (const el of watch ?? [html, document.body]) {
    if (el) obs.observe(el, { attributes: true, attributeFilter: ['class', 'data-theme'] });
  }

  let ctl = null;
  if (embedded) {
    if (toggle) toggle.style.display = 'none';
    if (typeof BroadcastChannel === 'function') {
      ctl = new BroadcastChannel(COCKPIT_CHANNEL);
      ctl.addEventListener('message', ({ data: m }) => {
        if (m?.type === 'theme' && THEMES.includes(m.mode) && m.mode !== get()) set(m.mode);
      });
      ctl.postMessage({ type: 'theme?' });
    }
  }

  return {
    get mode() { return get(); },
    embedded,
    close() { obs.disconnect(); ctl?.close(); },
  };
}

// --- Für Zeichenroutinen (Canvas/SVG) ------------------------------------------
//
// Diagramme zeichnen mit festen Farben statt CSS. Tags bleiben sie exakt wie
// bisher (die übergebenen Tagesfarben), nachts kommen Rahmen/Schrift/Gitter
// aus den Grundwerten. Ohne data-wh-theme (Seite ohne Tag/Nacht) gilt Tag.

/** true, wenn auf <html> der Nachtmodus der Grundwerte aktiv ist. */
export function isDarkTheme(root = document.documentElement) {
  return root?.dataset?.whTheme === 'dark';
}

/** Token-Wert lesen (leer → fallback). */
export function whToken(name, fallback, root = document.documentElement) {
  if (!root || typeof getComputedStyle !== 'function') return fallback;
  return getComputedStyle(root).getPropertyValue(name).trim() || fallback;
}

/**
 * Rahmenfarben für Diagramme. `day` sind die bisherigen Tagesfarben des
 * Diagramms (werden tags unverändert zurückgegeben); nachts gelten die
 * Grundwerte.
 * @param {{ink?:string, muted?:string, grid?:string, gridStrong?:string,
 *          paper?:string, glass?:string, halo?:string}} day
 */
export function chromeColors(day = {}) {
  const d = {
    ink: '#0b0b0b', muted: '#52514e', grid: '#d9d8d3', gridStrong: '#c9c8c2',
    paper: '#fcfcfb', glass: 'rgba(252,252,251,0.97)', halo: '#ffffff', ...day,
  };
  if (!isDarkTheme()) return d;
  const surface = whToken('--wh-surface', '#0b0d12');
  return {
    ink: whToken('--wh-text', '#ffffff'),
    muted: whToken('--wh-text-2', '#b4bfd4'),
    grid: whToken('--wh-border', '#2a3040'),
    gridStrong: whToken('--wh-border-strong', '#3d455c'),
    paper: surface,
    glass: surface,
    halo: whToken('--wh-bg', '#030406'),
  };
}

// Fachliche Linien-/Zahlenfarben, die auf dunklem Grund zu dunkel wären:
// nachts eine hellere Variante derselben Farbe (gleiche Bedeutung).
const NIGHT_VARIANTS = {
  '#c0392b': '#ff8a7a', // Temperatur
  '#2980b9': '#6db8f0', // Taupunkt
  '#6a3d9a': '#b99ae6', // Böen
  '#546e7a': '#a7bcc6', // Sicht
  '#1a6b4a': '#5cc496', // Luftdruck
  '#b5179e': '#ec7fdb', // Groundspeed / Flughöhe
  '#0b1220': '#e8eefa', // Windfiedern, Standardtinte
  '#1a7a1a': '#4fc24f', // Regen
  '#6b5f45': '#c2b393', // Wolkenbasis / Gelände
  '#134a7a': '#6aa6dc', // Niederschlag
  '#7a1414': '#ff7b6b', // Isothermen
  '#1d4c8c': '#79a8ec', // 0-°C-Linie
  '#7c3aed': '#a98bf5', // gefrierend
  // Wetterzeile (METAR-Kürzel)
  '#b71c1c': '#ff7b7b', '#1565c0': '#6ea8f5', '#616161': '#b8b8b8',
  '#78909c': '#a9bcc6', '#8d6e63': '#c9a99b', '#01579b': '#5fb0f0',
};

/** Nachts die helle Variante einer fachlichen Farbe (sonst unverändert). */
export function nightAware(color) {
  if (!isDarkTheme() || typeof color !== 'string') return color;
  return NIGHT_VARIANTS[color.toLowerCase()] ?? color;
}

/**
 * fn() im Tag-Look ausführen (z. B. für Exporte: Briefing, PNG) und danach
 * den vorherigen Modus wiederherstellen. fn muss synchron zeichnen.
 */
export function withDayTheme(fn, root = document.documentElement) {
  const prev = root.dataset.whTheme;
  if (prev !== 'dark') return fn();
  root.dataset.whTheme = 'light';
  try { return fn(); } finally { root.dataset.whTheme = prev; }
}

/**
 * cb(mode) bei jedem echten Wechsel von data-wh-theme (Diagramme neu zeichnen).
 * Ein kurzer Tag-Ausflug über withDayTheme() löst nichts aus.
 * @returns {() => void} abmelden
 */
export function onThemeChange(cb, root = document.documentElement) {
  let last = root.dataset.whTheme;
  const obs = new MutationObserver(() => {
    const now = root.dataset.whTheme;
    if (now !== last) { last = now; cb(now); }
  });
  obs.observe(root, { attributes: true, attributeFilter: ['data-wh-theme'] });
  return () => obs.disconnect();
}
