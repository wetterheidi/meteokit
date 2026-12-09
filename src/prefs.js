// Zentrale Einstellungen der cockpit-Hülle: Einheiten, Zeitanzeige, Modell.
//
// Die Hülle (cockpit.wetterheidi.de/) hält die Werte und schickt sie auf dem
// Steuerkanal an alle eingebetteten Panels (wie Tag/Nacht, s. theme.js):
//   {type:'prefs', prefs}   Werte (vollständig)
//   {type:'prefs?'}         Nachfrage eines Panels beim Start
// Eingebettet übernimmt jedes Tool, was es kennt, und blendet die eigenen
// Schalter dafür aus. Allein (ohne ?embed=1) passiert nichts.
//
// Modell = Modellfamilie. Jedes Tool bildet sie auf sein Angebot ab
// (mapModel); fehlt die Familie dort, bleibt das Tool bei seinem Modell und
// zeigt einen Hinweis (showModelNote), damit nicht unbemerkt verschiedene
// Modelle nebeneinander stehen.

import { COCKPIT_CHANNEL, isEmbedded } from './context.js';

export const PREF_DEFAULTS = {
  unitHeight: 'm',     // m | ft
  unitWind: 'kmh',     // kmh | ms | kt
  unitTemp: 'c',       // c | f
  timeZone: 'loc',     // loc | utc
  model: 'icon_d2',    // Modellfamilie, s. MODEL_FAMILIES
};

export const PREF_OPTIONS = {
  unitHeight: [['m', 'm'], ['ft', 'ft']],
  unitWind: [['kmh', 'km/h'], ['ms', 'm/s'], ['kt', 'kt']],
  unitTemp: [['c', '°C'], ['f', '°F']],
  timeZone: [['loc', 'Ortszeit (loc)'], ['utc', 'UTC (Z)']],
};

export const MODEL_FAMILIES = [
  ['icon_d2', 'ICON-D2 (~2,2 km)'],
  ['icon_eu', 'ICON-EU (~6,5 km)'],
  ['icon_global', 'ICON (~13 km, global)'],
  ['ecmwf_ifs', 'ECMWF IFS'],
  ['ecmwf_aifs', 'ECMWF AIFS'],
  ['gfs', 'GFS'],
];

export const modelLabel = (id) => MODEL_FAMILIES.find(([k]) => k === id)?.[1] ?? id;

/** Werte prüfen; Unbekanntes fällt auf den Standard. */
export function normalizePrefs(p = {}) {
  const out = { ...PREF_DEFAULTS };
  for (const [k, opts] of Object.entries(PREF_OPTIONS)) {
    if (opts.some(([v]) => v === p[k])) out[k] = p[k];
  }
  if (MODEL_FAMILIES.some(([v]) => v === p.model)) out.model = p.model;
  return out;
}

/** Modellfamilie auf das Angebot eines Tools abbilden; null = nicht vorhanden. */
export function mapModel(family, table) {
  return table[family] ?? null;
}

/**
 * Ein Tool an die zentralen Einstellungen hängen (nur eingebettet).
 * @param {object}    o
 * @param {Function}  o.apply   (prefs) => void – Werte im Tool setzen
 * @param {Element[]} [o.hide]  eigene Schalter, die eingebettet entfallen
 * @param {boolean}   [o.embedded]
 * @returns {{ embedded: boolean, prefs: object|null, close(): void }}
 */
export function bindPrefs({ apply, hide = [], embedded = isEmbedded() }) {
  const state = { embedded, prefs: null, close() {} };
  if (!embedded || typeof BroadcastChannel !== 'function') return state;
  for (const el of hide) if (el) el.style.display = 'none';
  const ctl = new BroadcastChannel(COCKPIT_CHANNEL);
  ctl.addEventListener('message', ({ data: m }) => {
    if (m?.type !== 'prefs') return;
    const prefs = normalizePrefs(m.prefs);
    if (JSON.stringify(prefs) === JSON.stringify(state.prefs)) return;
    state.prefs = prefs;
    try { apply(prefs); } catch (e) { console.warn('[cockpit] Einstellungen:', e); }
  });
  ctl.postMessage({ type: 'prefs?' });
  state.close = () => ctl.close();
  return state;
}

/**
 * Wert in ein <select> setzen und dessen change-Ereignis auslösen – so laufen
 * die Handler des Tools wie bei einer Bedienung. false, wenn es den Wert
 * dort nicht gibt.
 */
export function setSelect(el, value) {
  if (typeof el === 'string') el = document.getElementById(el);
  if (!el || value == null) return false;
  if (![...el.options].some((o) => o.value === value)) return false;
  if (el.value !== value) {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return true;
}

/**
 * Hinweis „weicht vom cockpit-Modell ab“ neben einem Element ein-/ausblenden.
 * @param {Element} anchor  danach wird der Hinweis eingefügt
 * @param {string|null} family  zentrale Familie, null = kein Hinweis
 */
export function showModelNote(anchor, family, toolModelLabel = '') {
  if (!anchor) return;
  let note = anchor.parentNode?.querySelector(':scope > .wh-model-note');
  if (!family) { note?.remove(); return; }
  if (!note) {
    note = document.createElement('div');
    note.className = 'wh-model-note';
    note.setAttribute('role', 'status');
    Object.assign(note.style, {
      margin: '4px 0', padding: '4px 8px', borderRadius: '6px', fontSize: '12px', lineHeight: '1.35',
      border: '1px solid var(--wh-warn, #b45309)', color: 'var(--wh-warn, #b45309)',
      background: 'color-mix(in srgb, var(--wh-warn, #b45309) 12%, transparent)',
    });
    anchor.after(note);
  }
  note.textContent = `Weicht vom cockpit-Modell ab: ${modelLabel(family)} gibt es hier nicht`
    + (toolModelLabel ? ` – angezeigt wird ${toolModelLabel}.` : '.');
}
