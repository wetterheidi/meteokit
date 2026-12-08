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
