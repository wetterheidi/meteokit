/**
 * Naturansicht des GRAMET: beleuchtete Wolken, Niederschlag, Dunst und Boden
 * als Bild, das `../render.js` (`state.look === "natural"`) unter seine Linien,
 * Achsen und Zeilen legt. Wird erst beim ersten Umschalten nachgeladen.
 *
 * Diese Datei hält das, was sich alle Panels einer Seite teilen: den einen
 * WebGL-Kontext (Browser erlauben nur wenige) und die letzten Bilder, damit ein
 * Ebenenwechsel oder der PNG-Export nichts neu rechnen muss.
 */
import { buildFields } from "./fields.js";
import { createRenderer } from "./gl.js";

export { buildFields, precipByHour, NZ, COL_ROWS, zOf } from "./fields.js";
export { createRenderer } from "./gl.js";
export { cloudForms } from "./genera.js";

const KEEP = 2;            // fertige Bilder (z. B. mit/ohne echtes Gelände)
const MAX_SCALE = 1.5;     // feiner bringt bei weichen Wolken nichts Sichtbares
const MAX_PIXELS = 8e6;    // lange Vorhersagen: lieber weicher als Speicher sprengen

const done = [];           // [{ key, canvas }], neuestes zuerst
const running = new Map(); // key -> { promise, wanted: [() => bool] }
const ids = new WeakMap();
let nextId = 1, renderer = null, queue = Promise.resolve();

const idOf = (o) => {
  if (!o) return 0;
  if (!ids.has(o)) ids.set(o, nextId++);
  return ids.get(o);
};

/** Alles, wovon das Bild abhängt. `axisKey`: Objekt, das die X-Achse
 *  bestimmt, falls sie nicht linear in `grid.pos` läuft. */
const keyOf = (r) => [
  idOf(r.grid), idOf(r.terrain), idOf(r.sea?.depth), r.fracOf ? `d${idOf(r.axisKey)}` : "t",
  r.width, r.height, r.dpr, r.zMin, r.zMax, r.groundPx, r.towers,
].join("|");

/** Fertiges Bild zu dieser Anforderung oder null. */
export function cached(req) {
  const key = keyOf(req);
  return done.find((d) => d.key === key)?.canvas ?? null;
}

/**
 * @param req { grid, view, terrain, sea, posOf, fracOf, axisKey, towers,
 *   width, height (CSS-px, inkl. groundPx), groundPx, zMin, zMax, dpr }
 * @param wanted liefert false, sobald niemand mehr auf das Bild wartet
 * @returns {Promise<HTMLCanvasElement|null>} null = abgebrochen
 */
export function paint(req, wanted = () => true) {
  const key = keyOf(req), hit = cached(req);
  if (hit) return Promise.resolve(hit);
  const same = running.get(key);
  if (same) { same.wanted.push(wanted); return same.promise; }
  const job = { wanted: [wanted] };
  const alive = () => job.wanted.some((w) => w());
  job.promise = queue.then(() => (alive() ? render(req, alive) : null)).then((canvas) => {
    if (canvas) { done.unshift({ key, canvas }); done.length = Math.min(done.length, KEEP); }
    return canvas;
  }).finally(() => running.delete(key));
  running.set(key, job);
  queue = job.promise.catch(() => {});
  return job.promise;
}

async function render(req, alive) {
  const { grid, view, terrain, sea, posOf, fracOf, towers, width, height, dpr } = req;
  const fields = buildFields(grid, view, { terrain, sea, posOf, fracOf, towers });
  const opts = {
    width, height, zMin: req.zMin, zMax: req.zMax, groundPx: req.groundPx, alive,
    scale: Math.min(dpr || 1, MAX_SCALE, Math.sqrt(MAX_PIXELS / (width * height))),
    // Gleicher Ort und Tag, gleiche Wolken: sonst springt das Bild bei jedem Neuzeichnen
    seed: (Math.abs(grid.meta.lat * 7.3 + grid.meta.lon * 3.1) + grid.times[0] / 86400) % 1,
  };
  for (let attempt = 0; ; attempt++) {
    // Handys entziehen Seiten im Hintergrund den GL-Kontext: dann neu anlegen
    if (renderer?.lost()) renderer = null;
    renderer ??= await createRenderer(document.createElement("canvas"));
    try { return (await renderer.draw(fields, opts))?.canvas ?? null; } catch (e) {
      const lost = renderer.lost();
      renderer = null;
      if (!lost || attempt) throw e;
    }
  }
}
