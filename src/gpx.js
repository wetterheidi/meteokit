// GPX lesen (trajectories, cockpit-Karte) und Linien ausdünnen.
//
// parseGPX braucht DOMParser (Browser); thinLine läuft auch unter Node.

/**
 * Tracks (trk/trkseg), Routen (rte) als Linien, eigenständige Wegpunkte (wpt)
 * als Punkte. Fremdquellen liefern oft nur eines davon, daher werden alle drei
 * toleriert. Namen bleiben roh: beim Anzeigen escapen.
 * @returns {{ lines: {name, kind: "track"|"route", points: {lat,lon,ele,tMs}[]}[], points: {name,lat,lon,ele}[] }}
 *   ele in Metern oder null, tMs Zeitstempel oder null
 */
export function parseGPX(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("kein gültiges XML/GPX");
  const firstText = (node, tag) => node.getElementsByTagName(tag)[0]?.textContent?.trim() || null;
  const num = (v) => { const x = v ? parseFloat(v) : NaN; return Number.isFinite(x) ? x : null; };
  const time = (v) => { const x = v ? Date.parse(v) : NaN; return Number.isFinite(x) ? x : null; };
  const pos = (node) => {
    const lat = parseFloat(node.getAttribute("lat")), lon = parseFloat(node.getAttribute("lon"));
    return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
      ? { lat, lon, ele: num(firstText(node, "ele")) } : null;
  };
  const line = (node, ptTag, kind) => {
    const pts = [];
    for (const pt of node.getElementsByTagName(ptTag)) {
      const p = pos(pt);
      if (p) pts.push({ ...p, tMs: time(firstText(pt, "time")) });
    }
    if (pts.length >= 2) lines.push({ name: firstText(node, "name"), kind, points: pts });
  };
  const lines = [], points = [];
  for (const trk of doc.getElementsByTagName("trk")) line(trk, "trkpt", "track");
  for (const rte of doc.getElementsByTagName("rte")) line(rte, "rtept", "route");
  for (const wpt of doc.getElementsByTagName("wpt")) {
    const p = wpt.parentNode === doc.documentElement && pos(wpt);   // nur freistehende Wegpunkte
    if (p) points.push({ name: firstText(wpt, "name"), ...p });
  }
  if (!lines.length && !points.length) throw new Error("keine Track-, Routen- oder Wegpunkte gefunden");
  return { lines, points };
}

const M_PER_DEG = 111200;
/** Abstand des Punkts p von der Strecke a–b in Metern (lokal eben) */
function offLine(p, a, b) {
  const c = Math.cos((a.lat * Math.PI) / 180) * M_PER_DEG;
  const bx = (b.lon - a.lon) * c, by = (b.lat - a.lat) * M_PER_DEG;
  const px = (p.lon - a.lon) * c, py = (p.lat - a.lat) * M_PER_DEG;
  const len2 = bx * bx + by * by, f = len2 ? Math.min(1, Math.max(0, (px * bx + py * by) / len2)) : 0;
  return Math.hypot(px - f * bx, py - f * by);
}

/** Douglas-Peucker mit Toleranz tolM (ohne Rekursion, Tracks haben oft tausende Punkte) */
function simplify(points, tolM) {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let far = -1, max = tolM;
    for (let i = a + 1; i < b; i++) {
      const d = offLine(points[i], points[a], points[b]);
      if (d > max) { max = d; far = i; }
    }
    if (far > 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * Linie auf höchstens maxPoints Punkte ausdünnen, so genau wie dabei möglich;
 * Anfang und Ende bleiben. Kürzere Linien kommen unverändert zurück.
 * @param {{lat:number, lon:number}[]} points
 */
export function thinLine(points, maxPoints = 200) {
  if (points.length <= maxPoints) return points;
  for (let tol = 5; ; tol *= 1.5) {
    const out = simplify(points, tol);
    if (out.length <= Math.max(2, maxPoints)) return out;
  }
}
