// Kartenlayer-Kanal: Werkzeuge, die selbst rechnen, aber in der gemeinsamen
// cockpit-Karte zeichnen lassen (z. B. trajectories im Panel ohne Karte).
//
// Getrennt vom Kontext (context.js): die Daten sind groß (GeoJSON) und
// gehören nicht in URL oder Kontextzustand. Transport wie dort per
// BroadcastChannel, also nur innerhalb desselben Origins.
//
// Ablauf
// - Ein Werkzeug veröffentlicht unter einem Schlüssel: publish(key, data).
//   Der letzte Stand bleibt gehalten; null nimmt den Layer weg. Beim
//   Schließen der Seite werden alle eigenen Layer zurückgezogen.
// - Die Karte hört mit onLayer(fn) und fragt beim Start mit request() nach
//   den gehaltenen Ständen (die Werkzeuge antworten mit ihrem letzten publish).
// - Kurze Nachrichten ohne Halten (z. B. Cursor): send(type, payload) / on(type, fn).
//
// Reines ES-Modul, keine Abhängigkeiten, läuft auch unter Node (Tests).

export const LAYERS_CHANNEL = 'wetterheidi-layers';

/**
 * @param {object} [o]
 * @param {string} [o.app]      Absender (nur zur Diagnose)
 * @param {string} [o.channel]
 * @param {Function} [o.BC]     BroadcastChannel-Konstruktor (Tests)
 */
export function createLayerBus({ app = '', channel = LAYERS_CHANNEL, BC = globalThis.BroadcastChannel } = {}) {
  const id = Math.random().toString(36).slice(2);
  const bc = typeof BC === 'function' ? new BC(channel) : null;
  const retained = new Map();
  const handlers = new Map();

  const post = (msg) => {
    try { bc?.postMessage({ from: id, app, ...msg }); } catch (e) { console.warn('[layers]', e); }
  };
  const emit = (type, ...args) => {
    for (const fn of handlers.get(type) ?? []) {
      try { fn(...args); } catch (e) { console.error('[layers]', e); }
    }
  };
  const on = (type, fn) => {
    if (!handlers.has(type)) handlers.set(type, new Set());
    handlers.get(type).add(fn);
    return () => handlers.get(type)?.delete(fn);
  };

  if (bc) {
    bc.onmessage = (ev) => {
      const m = ev.data;
      if (!m || typeof m !== 'object' || m.from === id) return;
      if (m.type === 'layer?') {
        for (const [key, data] of retained) post({ type: 'layer', key, data });
        return;
      }
      if (m.type === 'layer') { emit('layer', String(m.key), m.data ?? null, m); return; }
      if (typeof m.type === 'string') emit(m.type, m.payload, m);
    };
  }

  const withdrawAll = () => {
    for (const key of retained.keys()) post({ type: 'layer', key, data: null });
    retained.clear();
  };
  if (bc && typeof addEventListener === 'function') addEventListener('pagehide', withdrawAll);

  return {
    available: !!bc,
    /** Layer unter `key` veröffentlichen (null = zurückziehen). */
    publish(key, data) {
      if (data == null) retained.delete(key); else retained.set(key, data);
      post({ type: 'layer', key, data: data ?? null });
    },
    /** Gehaltene Layer aller Werkzeuge anfordern. */
    request() { post({ type: 'layer?' }); },
    /** fn(key, data|null) */
    onLayer(fn) { return on('layer', fn); },
    send(type, payload) { post({ type, payload }); },
    on,
    close() {
      withdrawAll();
      if (typeof removeEventListener === 'function') removeEventListener('pagehide', withdrawAll);
      bc?.close();
    },
  };
}
