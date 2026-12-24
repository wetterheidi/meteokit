/**
 * Seegang und Strömung entlang einer Fahrt: reine Rechenregeln ohne DOM und
 * Netz. Genutzt vom Seeteil des GRAMET (gramet/rows/sea.js) und von der
 * Host-App, die die Werte beschafft (dronecast, src/sea.js).
 *
 * Richtungen: Wellen und Strömung „wohin“ (ozeanographisch, wie FCOO sie
 * liefert), Wind „woher“ (meteorologisch), Kurs in Fahrtrichtung.
 */

/** Vorgabe: ab diesen Werten ist es für Amphibik kritisch (24.12.2026;
 *  die Host-App kann andere übergeben, `sea.limits`):
 *  darüber rot, zwischen halbem und ganzem Grenzwert gelb. */
export const SEA_LIMITS = { waveM: 1, currentKt: 1 };

/** 0 unkritisch, 1 Annäherung (ab halbem Grenzwert), 2 kritisch (darüber), -1 kein Wert */
export function seaLevel(value, limit) {
  if (!Number.isFinite(value)) return -1;
  return value > limit ? 2 : value >= limit / 2 ? 1 : 0;
}

/** Winkel zwischen zwei Richtungen, 0 … 180° */
export function angleBetween(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** Woher die See relativ zum Kurs kommt: "vorn" | "seite" | "achtern" | null */
export function seaRelative(course, waveTo) {
  if (!Number.isFinite(course) || !Number.isFinite(waveTo)) return null;
  const a = angleBetween(course, waveTo + 180);
  return a < 45 ? "vorn" : a <= 135 ? "seite" : "achtern";
}

/** Setzt der Strom gegen den Wind? Dann wird die See kürzer und steiler.
 *  Zählt erst ab spürbarem Strom und Wind; die Schwellen sind gesetzt, nicht
 *  kalibriert. */
export const OPPOSING = { currentKt: 0.5, windMs: 5, angle: 135 };
export function windAgainstCurrent(currentKt, currentTo, windMs, windFrom) {
  if (!(currentKt >= OPPOSING.currentKt) || !(windMs >= OPPOSING.windMs)) return false;
  // gegeneinander: der Strom setzt dorthin, wo der Wind herkommt
  return Number.isFinite(currentTo) && Number.isFinite(windFrom)
    && angleBetween(currentTo, windFrom) <= 180 - OPPOSING.angle;
}

/** Wellenlänge (m) nach Eckart, wie WindScope (METOCViewer/src/depth.js) */
export function wavelengthM(periodS, depthM) {
  if (!(periodS > 0) || !(depthM > 0)) return NaN;
  const L0 = 9.81 * periodS * periodS / (2 * Math.PI);
  return L0 * Math.sqrt(Math.tanh(2 * Math.PI * depthM / L0));
}
