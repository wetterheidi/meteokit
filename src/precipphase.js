/**
 * Niederschlagsphase am Boden: Regen, Schneeregen, Schnee, gefrierend oder
 * Gewitter -- eine gemeinsame Ableitung für Karte, GRAMET und Briefing.
 *
 * Warum eine eigene Ableitung: Der ICON-Wettercode (DWD-Datenbankdoku,
 * Tabelle 6.1, `docs/icon_database_main.pdf`) kennt keinen Schneeregen; die
 * WMO-Codes 68/69 und 83/84 kommen nie vor. Open-Meteos `snowfall`/`rain`
 * sind zudem nachbearbeitet (Schnee wird bei T2m > 1,5 °C oder Schneefall-
 * grenze > 50 m über der Gitterzelle zu Regen umgebucht) und taugen deshalb
 * nicht als Phasenquelle.
 *
 * Verfahren: Koistinen, J. und E. Saltikoff, 1998: Experience of customer
 * products of accumulated snow, sleet and rain. COST 75 -- Advanced weather
 * radar systems, Seminar Locarno, EUR 18567, S. 397-406 (Formel S. 402,
 * am Original geprüft):
 *
 *   P(Regen) = 1 / (1 + exp(22 - 2,7·T - 0,20·RH))   T in °C, RH in %, je 2 m
 *
 * Diskriminanzanalyse über 150 000 finnische SYNOP-Niederschlagsmeldungen;
 * Klassen nach den Autoren: P < 30 % Schnee, 30-70 % Schneeregen, > 70 %
 * Regen. (Die PyPROS-Doku nennt 0,33/0,66 -- das Original sagt 0,30/0,70.)
 * Grenzen: an Stationswerten kalibriert, Modell-2-m-Werte sind fehlerbehaftet;
 * Intensität, Schauer/Schicht und Höhe gehen nicht ein. Hintergrund und
 * Prüffall im Konzeptpapier, Abschnitt „Schneeregen als Niederschlagsart“.
 *
 * Vorrang (Festlegung 2026-12-18): Gefrierend und Gewitter kommen
 * unverändert aus dem Wettercode (DWD-Diagnose). Zwischen Regen und Schnee
 * darf die Ableitung den Code nur bis Schneeregen überstimmen: aus einem
 * Regen-Code wird höchstens Schneeregen, aus einem Schnee-Code höchstens
 * Schneeregen -- nie Regen zu Schnee oder umgekehrt.
 *
 * Ausnahme Schneeschauer (Festlegung 2026-12-20): 85/86 bleiben Schnee. Laut
 * Paper kommen Schneeschauer noch um +5 °C vor, die Formel unterscheidet
 * Schauer und Dauerniederschlag aber nicht; sie machte in den synoptix-Fällen
 * 69 % (ICON-EU) der Schneeschauer zu Schneeregen. Regenschauer (80-82)
 * werden weiter abgeleitet.
 */

/** Unter dieser Regenwahrscheinlichkeit Schnee (Koistinen & Saltikoff). */
export const SLEET_P_LOW = 0.3;
/** Über dieser Regenwahrscheinlichkeit Regen (Koistinen & Saltikoff). */
export const SLEET_P_HIGH = 0.7;

/** Alle Phasen, die `precipPhase()` liefern kann. */
export const PRECIP_PHASES = ["rain", "sleet", "snow", "freezing", "thunder"];

/**
 * Regenwahrscheinlichkeit nach Koistinen & Saltikoff (1998), 0..1.
 * @param {number} t   2-m-Temperatur in °C
 * @param {number} rh  relative Feuchte in 2 m, % (0..100)
 * @returns {number} NaN, wenn ein Eingang fehlt
 */
export function rainProbability(t, rh) {
  if (!Number.isFinite(t) || !Number.isFinite(rh)) return NaN;
  return 1 / (1 + Math.exp(22 - 2.7 * t - 0.2 * rh));
}

/** Relative Feuchte (%) aus Temperatur und Taupunkt (°C), Magnus über Wasser
 *  (WMO-Konstanten 6,112 hPa / 17,62 / 243,12 °C) -- für Verbraucher wie
 *  GRAMET, die nur `dew_point_2m` haben. NaN, wenn ein Eingang fehlt. */
export function rhFromDewpoint(t, td) {
  if (!Number.isFinite(t) || !Number.isFinite(td)) return NaN;
  const es = (x) => Math.exp((17.62 * x) / (243.12 + x));
  return Math.min(100, (100 * es(td)) / es(t));
}

/** Phase allein aus dem Open-Meteo-/ICON-Wettercode, `null` ohne Niederschlag
 *  (0-48) oder bei unbekanntem Code. */
export function codePhase(code) {
  if (!Number.isFinite(code)) return null;
  if (code >= 95 && code <= 99) return "thunder";
  if (code === 56 || code === 57 || code === 66 || code === 67) return "freezing";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if ((code >= 51 && code <= 55) || (code >= 61 && code <= 65) || (code >= 80 && code <= 82)) return "rain";
  return null;
}

/**
 * Niederschlagsphase am Boden.
 * @param {number} code  Wettercode (Open-Meteo `weather_code`)
 * @param {{ t2m?: number, rh2m?: number, td2m?: number }} [surface]
 *   2-m-Temperatur (°C) und Feuchte, entweder `rh2m` (%) oder Taupunkt
 *   `td2m` (°C). Fehlen sie, bleibt es bei der Phase des Codes.
 * @returns {{ phase: string|null, codePhase: string|null, pRain: number,
 *   showers: boolean }}  `phase` eine aus `PRECIP_PHASES` oder `null` (kein
 *   Niederschlag); `codePhase` die Phase allein laut Code (zeigt, ob
 *   überstimmt wurde); `pRain` NaN ohne T/RH; `showers` für Schauercodes
 *   80-86 (für METAR „SH“)
 */
export function precipPhase(code, { t2m, rh2m, td2m } = {}) {
  const fromCode = codePhase(code);
  const rh = Number.isFinite(rh2m) ? rh2m : rhFromDewpoint(t2m, td2m);
  const pRain = rainProbability(t2m, rh);
  const showers = code >= 80 && code <= 86;
  let phase = fromCode;
  if (Number.isFinite(pRain)) {
    if (fromCode === "rain" && pRain < SLEET_P_HIGH) phase = "sleet";
    else if (fromCode === "snow" && !showers && pRain > SLEET_P_LOW) phase = "sleet";
  }
  return { phase, codePhase: fromCode, pRain, showers };
}

/**
 * METAR-Kürzel (aus dem Wettercode, z. B. "-RA", "SHSN") auf Schneeregen
 * umschreiben, wenn `precipPhase()` ihn ergibt: aus Regen/Niesel „RASN“
 * (-RA → -RASN, -SHRA → -SHRASN, -DZ → -RASN), aus Schnee „SNRA“ (-SN →
 * -SNRA) -- die zuerst genannte Art überwiegt, wie im METAR. Sonst
 * unverändert, auch Schneeschauer (SHSN). Genutzt von `metarWeather()` (briefing.js) und Apps mit eigener
 * Code-Tabelle (DZMaster).
 * @param {string} token  METAR-Kürzel zum Code
 * @param {number} code   Wettercode
 * @param {{ t2m?: number, rh2m?: number, td2m?: number }} [surface]
 */
export function sleetMetar(token, code, surface) {
  if (typeof token !== "string") return token;
  const { phase, codePhase: fromCode } = precipPhase(code, surface);
  if (phase !== "sleet") return token;
  if (fromCode === "rain") return token.replace(/DZ|RA/, "RASN");
  if (fromCode === "snow") return token.replace(/SN|SG/, "SNRA");
  return token;
}
