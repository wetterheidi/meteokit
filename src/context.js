// Kontext-Sync v0 für die wetterheidi-Tools: Ort, Zeit, Modelllauf, Höhenbereich.
//
// Transport: BroadcastChannel. Der funktioniert nur zwischen Seiten DESSELBEN
// Origins (gleiches Schema + Host + Port) – Subdomains zählen als verschiedene
// Origins. Deshalb müssen alle teilnehmenden Tools unter einer Domain laufen.
//
// Kein zentraler Store in Stufe 0: jede Instanz hält eine Kopie, Konflikte löst
// ein Zeitstempel pro Feld (jüngste Änderung gewinnt). Reines ES-Modul, keine
// Abhängigkeiten, läuft auch unter Node (für Tests).

export const CONTEXT_VERSION = 0;
export const DEFAULT_CHANNEL = 'wetterheidi-context';
/** Steuerkanal der Hülle (cockpit.wetterheidi.de/) an eingebettete Panels. */
export const COCKPIT_CHANNEL = 'wetterheidi-cockpit';

/**
 * Läuft die Seite als Panel in der Hülle? Die Hülle hängt `?embed=1` an.
 * Eingebettet steuert die Hülle das Folgen zentral (Kanal COCKPIT_CHANNEL,
 * Nachrichten `{type:'follow', on}` und `{type:'follow?'}`); die Tools
 * blenden dann ihren eigenen Sync-Schalter aus.
 */
export function isEmbedded(search = typeof location !== 'undefined' ? location.search : '') {
  return new URLSearchParams(search).has('embed');
}
// path: eine in der cockpit-Karte gezeichnete Strecke (Geoman-Linie), z. B.
// für Route und Path-GRAMET in dronecast. Nicht in der URL (zu lang).
export const CONTEXT_FIELDS = ['point', 'time', 'run', 'heightRange', 'path'];
export const PATH_MAX_POINTS = 1500;

const round = (x, n = 4) => Math.round(x * 10 ** n) / 10 ** n;
const iso = ms => new Date(ms).toISOString().replace(/\.000Z$/, 'Z');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function normPoint(p) {
  if (p == null) return null;
  const lat = Number(p.lat), lon = Number(p.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw new RangeError(`Ungültiger Punkt: ${p.lat}, ${p.lon}`);
  }
  const out = { lat: round(lat), lon: round(lon) };
  if (p.elev != null && p.elev !== '' && Number.isFinite(Number(p.elev))) out.elev = Math.round(Number(p.elev));
  if (p.label) out.label = String(p.label);
  return out;
}

function normTime(t) {
  if (t == null) return null;
  const ms = typeof t === 'number' ? t : t instanceof Date ? t.getTime() : Date.parse(t);
  if (!Number.isFinite(ms)) throw new RangeError(`Ungültige Zeit: ${t}`);
  return iso(ms);
}

function normRun(r) {
  if (r == null) return null;
  const ms = Date.parse(r.init);
  if (!r.model || !Number.isFinite(ms)) throw new RangeError(`Ungültiger Lauf: ${JSON.stringify(r)}`);
  return { model: String(r.model), init: iso(ms) };
}

function normHeight(h) {
  if (h == null) return null;
  const min = Number(h.min), max = Number(h.max);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
    throw new RangeError(`Ungültiger Höhenbereich: ${JSON.stringify(h)}`);
  }
  return { min, max, ref: h.ref === 'AGL' ? 'AGL' : 'AMSL' };
}

function normPath(p) {
  if (p == null) return null;
  const raw = Array.isArray(p) ? p : p.points;
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > PATH_MAX_POINTS) {
    throw new RangeError(`Ungültige Strecke: ${Array.isArray(raw) ? raw.length : '?'} Punkte`);
  }
  const points = raw.map((q) => {
    const lat = Number(Array.isArray(q) ? q[0] : q.lat), lon = Number(Array.isArray(q) ? q[1] : q.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new RangeError(`Ungültiger Streckenpunkt: ${lat}, ${lon}`);
    }
    return { lat: round(lat, 5), lon: round(lon, 5) };
  });
  const out = { points };
  if (p.id != null && p.id !== '') out.id = String(p.id);
  if (p.label) out.label = String(p.label);
  return out;
}

const NORMALIZERS = { point: normPoint, time: normTime, run: normRun, heightRange: normHeight, path: normPath };

/** Prüft und vereinheitlicht einen (Teil-)Kontext. Wirft bei ungültigen Feldern. */
export function normalizePatch(patch = {}) {
  const out = {};
  for (const f of CONTEXT_FIELDS) if (f in patch) out[f] = NORMALIZERS[f](patch[f]);
  return out;
}

/** Wie normalizePatch, verwirft aber ungültige Felder einzeln statt zu werfen. */
export function normalizePatchLenient(patch = {}) {
  const out = {};
  for (const f of CONTEXT_FIELDS) {
    if (!(f in patch)) continue;
    try { out[f] = NORMALIZERS[f](patch[f]); } catch { /* Feld ignorieren */ }
  }
  return out;
}

/**
 * URL-Parameter → Teilkontext.
 * ?lat=47.9&lon=11.3&elev=610&label=Altenstadt&t=2026-12-03T06:00Z
 *  &run=icon-d2:2026120300&hmin=0&hmax=500&href=AGL
 */
export function contextFromSearch(search = '') {
  const q = new URLSearchParams(search);
  const patch = {};
  if (q.has('lat') && q.has('lon')) {
    patch.point = { lat: q.get('lat'), lon: q.get('lon'), elev: q.get('elev'), label: q.get('label') };
  }
  if (q.has('t')) patch.time = q.get('t');
  const run = /^([^:]+):(\d{4})(\d{2})(\d{2})(\d{2})$/.exec(q.get('run') ?? '');
  if (run) patch.run = { model: run[1], init: `${run[2]}-${run[3]}-${run[4]}T${run[5]}:00Z` };
  if (q.has('hmin') && q.has('hmax')) {
    patch.heightRange = { min: q.get('hmin'), max: q.get('hmax'), ref: q.get('href') ?? 'AMSL' };
  }
  return normalizePatchLenient(patch);
}

const URL_KEYS = ['lat', 'lon', 'elev', 'label', 't', 'run', 'hmin', 'hmax', 'href'];

/** Kontext → Query-String. Andere Parameter in `base` (z. B. ?expert=1) bleiben erhalten. */
export function contextToSearch(ctx, base = '') {
  const q = new URLSearchParams(base);
  URL_KEYS.forEach(k => q.delete(k));
  const { point, time, run, heightRange } = ctx;
  if (point) {
    q.set('lat', point.lat); q.set('lon', point.lon);
    if (point.elev != null) q.set('elev', point.elev);
    if (point.label) q.set('label', point.label);
  }
  if (time) q.set('t', time.replace(/:00Z$/, 'Z'));
  if (run) q.set('run', `${run.model}:${run.init.slice(0, 13).replace(/[-T]/g, '')}`);
  if (heightRange) {
    q.set('hmin', heightRange.min); q.set('hmax', heightRange.max);
    if (heightRange.ref !== 'AMSL') q.set('href', heightRange.ref);
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

/**
 * Startet den Sync für eine App-Instanz.
 *
 * @param {object}  o
 * @param {string}  o.app          Kurzname der App, z. B. 'tlogp' (nur zur Diagnose)
 * @param {object} [o.initial]     Startkontext, z. B. contextFromSearch(location.search)
 * @param {boolean}[o.initialWins] true: Startkontext gilt als neueste Änderung und wird
 *                                 an die anderen Tabs gesendet (Deep-Link). Standard false:
 *                                 ein bereits laufender Kontext anderer Tabs hat Vorrang.
 * @param {boolean}[o.follow]      Auf Änderungen anderer Tabs reagieren (umschaltbar)
 * @param {number} [o.throttleMs]  Sendeverzögerung, fasst schnelle Änderungen zusammen
 * @param {string} [o.channel]     Kanalname
 * @param {boolean}[o.embedded]    Panel in der Hülle (Standard: isEmbedded()).
 *                                 Dann gilt `follow` nicht, sondern der
 *                                 zentrale Schalter der Hülle.
 */
export function createContextSync({
  app = 'app', initial = {}, initialWins = false, follow = true,
  throttleMs = 150, channel = DEFAULT_CHANNEL, embedded = isEmbedded(),
} = {}) {
  const id = `${app}-${Math.random().toString(36).slice(2, 10)}`;
  const state = { v: CONTEXT_VERSION, point: null, time: null, run: null, heightRange: null };
  const stamp = Object.fromEntries(CONTEXT_FIELDS.map(f => [f, 0]));
  const listeners = new Set();
  const bc = typeof BroadcastChannel === 'function' ? new BroadcastChannel(channel) : null;
  let following = embedded ? true : follow;
  let pending = null, timer = null, missed = new Set();

  const get = () => structuredClone(state);

  function emit(changed, source) {
    const snap = get();
    for (const fn of listeners) {
      try { fn(snap, { changed, source }); } catch (e) { console.error('[meteokit/context]', e); }
    }
  }

  // stamps: Zeitstempel pro Feld. Liefert die tatsächlich geänderten Felder.
  function apply(patch, stamps) {
    const changed = [];
    for (const f of CONTEXT_FIELDS) {
      if (!(f in patch) || !(stamps[f] >= stamp[f])) continue;
      stamp[f] = stamps[f];
      if (same(state[f], patch[f])) continue;
      state[f] = patch[f];
      changed.push(f);
    }
    return changed;
  }

  function post(msg) {
    try { bc?.postMessage({ v: CONTEXT_VERSION, from: id, app, ...msg }); }
    catch (e) { console.error('[meteokit/context] Senden fehlgeschlagen', e); }
  }

  function flush() {
    timer = null;
    if (!pending) return;
    post({ type: 'context:set', patch: pending.patch, stamps: pending.stamps });
    pending = null;
  }

  function queue(patch, stamps) {
    pending = {
      patch: { ...pending?.patch, ...patch },
      stamps: { ...pending?.stamps, ...stamps },
    };
    if (!timer) timer = setTimeout(flush, throttleMs);
  }

  /** Lokale Änderung übernehmen und an die anderen Tabs senden. */
  function set(patch) {
    const norm = normalizePatch(patch);
    const ts = Date.now();
    const stamps = Object.fromEntries(Object.keys(norm).map(f => [f, ts]));
    const changed = apply(norm, stamps);
    if (changed.length) {
      queue(Object.fromEntries(changed.map(f => [f, norm[f]])), stamps);
      emit(changed, 'local');
    }
    return changed;
  }

  function receive(patch, stamps, source) {
    const changed = apply(normalizePatchLenient(patch), stamps ?? {});
    if (!changed.length) return;
    if (following) emit(changed, source);
    else changed.forEach(f => missed.add(f));
  }

  if (bc) {
    bc.onmessage = ({ data: m }) => {
      if (!m || m.from === id || m.v !== CONTEXT_VERSION) return;
      if (m.type === 'context:set' || m.type === 'context:state') {
        receive(m.patch ?? {}, m.stamps, m.app ?? 'remote');
      } else if (m.type === 'context:hello') {
        const known = CONTEXT_FIELDS.filter(f => stamp[f] > 0);
        if (known.length) {
          post({
            type: 'context:state',
            patch: Object.fromEntries(known.map(f => [f, state[f]])),
            stamps: Object.fromEntries(known.map(f => [f, stamp[f]])),
          });
        }
      }
    };
  }

  function setFollow(on) {
    following = !!on;
    if (following && missed.size) { const c = [...missed]; missed = new Set(); emit(c, 'resume'); }
  }

  // Eingebettet: Folgen kommt vom zentralen Schalter der Hülle
  const ctl = embedded && typeof BroadcastChannel === 'function' ? new BroadcastChannel(COCKPIT_CHANNEL) : null;
  if (ctl) {
    ctl.onmessage = ({ data: m }) => {
      if (m?.type === 'follow' && typeof m.on === 'boolean') setFollow(m.on);
    };
    ctl.postMessage({ type: 'follow?' });
  }

  // Startkontext: entweder schwach (1 ms) oder als neueste Änderung
  const init = normalizePatchLenient(initial);
  if (Object.keys(init).length) {
    if (initialWins) set(init);
    else apply(init, Object.fromEntries(Object.keys(init).map(f => [f, 1])));
  }
  post({ type: 'context:hello' });

  return {
    id,
    get,
    set,
    /** Rückruf bei Änderungen: fn(kontext, { changed: [...], source }) → Abmeldefunktion */
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Läuft als Panel in der Hülle (eigener Sync-Schalter ausblenden). */
    embedded,
    get follow() { return following; },
    set follow(on) { setFollow(on); },
    /** Kontext in die Adresszeile schreiben (ohne neuen History-Eintrag). */
    writeUrl() {
      if (typeof location === 'undefined' || typeof history === 'undefined') return;
      history.replaceState(history.state, '', location.pathname + contextToSearch(state, location.search) + location.hash);
    },
    close() { clearTimeout(timer); flush(); bc?.close(); ctl?.close(); listeners.clear(); },
  };
}
