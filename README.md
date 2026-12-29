# meteokit

Wiederverwendbare Wetter-Webkomponenten und -Kernmodule für meine Anwendungen
(droneforecast, trajectories, synoptix, …). Reines ES-Modul-Vanilla-JS: **kein Build-Schritt,
keine externen Abhängigkeiten.** Die einbettenden Apps bündeln mit Vite (synoptix
kommt ohne Bündeln aus und bindet die Module per Import-Map ein).

Herkunft: herausgelöst aus `droneforecast` (Commit `14e1cf9`, August 2026), wo GRAMET
ursprünglich entstanden ist.

## Einbinden

Die Bibliothek wird **nicht** über npm veröffentlicht, sondern als lokaler Pfad
eingebunden. Beide Repos müssen dafür nebeneinander liegen:

```
~/Documents/Git/
  meteokit/
  droneforecast/
  trajectories/
  synoptix/
```

In der App:

```jsonc
// package.json
"dependencies": { "meteokit": "file:../meteokit" }
```

```js
// vite.config.js
import { fileURLToPath, URL } from "node:url";
const meteokit = fileURLToPath(new URL("../meteokit", import.meta.url));

export default defineConfig({
  // Vite prebundelt node_modules mit esbuild – das kennt Vite-eigene Import-
  // Suffixe wie `?inline` (gramet-panel.js) nicht. Als Quellpaket ausschließen.
  optimizeDeps: { exclude: ["meteokit"] },
  // Der `file:`-Symlink zeigt aus dem Projekt-Root heraus; ohne diese Freigabe
  // verweigert der Dev-Server das Ausliefern.
  server: { fs: { allow: [".", meteokit] } },
});
```

Danach `npm install` bzw. `bun install` — das legt einen **Symlink**, keine Kopie.
Änderungen an meteokit sind also sofort in allen Apps sichtbar; kein Publish,
kein Re-Install im Alltag.

## Öffentliche Oberfläche

Verbindlich ist die `exports`-Map in `package.json`. Was dort nicht steht, ist
intern und darf sich jederzeit ändern — auch wenn die Datei im Repo sichtbar ist.

| Import | Inhalt |
|---|---|
| `meteokit/components/gramet-panel` | Web Component `<gramet-panel>` (Seiteneffekt: registriert sich selbst) |
| `meteokit/gramet` | `fetchGridForPath`, `retimeGridForPath`, `posOfPath`, `gridFromColumn`, `gridFromWaypoints`, `sampleAt`, `derive`, `idx`, `fetchGrid` |
| `meteokit/gramet/hazards` | `ipiAt`/`tfiAt` + Kategorisierung (Icing, Turbulenz) |
| `meteokit/gramet/hazards/fog` | Boden-Nebel/Dunst je Spalte: `classifyColumn`, `hazeLayer`, `computeColumns`, Schwellen `FG_VIS_MAX_M` usw. Erwartet das flache `grid`-Format (Index `i·nk + k`, k = 0 unten); 3DWx setzt dafür Gitterpunkte als „Zeiten“ ein. |
| `meteokit/gramet/derive` | `convectionColumns` — nur die TCU/Cb-Spalten des GRAMET (`{cb, conv, cloudBase, tropopause}` je „Zeit“), ohne Isolinien und Gefahren. 3DWx nutzt sie mit allen Gitterpunkten als „Zeiten“ für die Wolkengattungen. `deriveView` steht ebenfalls dort. |
| `meteokit/gramet/render` | `renderGramet`, `exportPng` — Low-Level-Zeichnen auf ein eigenes Canvas. Nur für Sonderfälle (z. B. Debug-Seiten); der empfohlene Weg ist `<gramet-panel>`. |
| `meteokit/s3source` | Open-Meteos öffentlichen S3-Bucket lesen (OM-Dateien per HTTP-Range, ohne API und 429): `sharedSource().read(path, ranges)`, `fetchS3Meta(dataset)`. Die App bringt `@openmeteo/file-reader` mit und meldet es mit `configureS3({ loadReader })` an |
| `meteokit/sea` | Seegang und Strömung bewerten: `SEA_LIMITS` (Voreinstellung: kritisch über 1 m Wellenhöhe, über 1 kt Strömung), `seaLevel`, `seaRelative` (See zum Kurs), `windAgainstCurrent`, `wavelengthM`. Richtungen von Wellen und Strömung „wohin“, Wind „woher“ |
| `meteokit/config` | `configure`, `getModel`, `MODELS`, `API_BASE`, `SURFACE_*` |
| `meteokit/modelpick` | `pickModel`, `candidateModels` — bestes Modell am Punkt (feinstes zuerst, Bbox + echte Datenabdeckung geprüft) |
| `meteokit/apifetch` | `fetchWithFallback`, `fetchJsonWithFallback` (Host-Fallback mit Cooldown; ein 4xx eines Hosts geht vor 5xx/Netzfehler anderer Hosts und löst keinen Cooldown aus; `init` für POST), `modelApiBases`, `getApiSources`/`onApiSourceChange` — welcher Host zuletzt geliefert hat |
| `meteokit/timefmt` | Anzeige-Zeitzone (`setTimeZone`, `getTimeZone`, `zoneTag`) und Formatierer `fmtClock`, `fmtDate`, `fmtHHMM`, … — Ortszeit oder UTC, analog zu `units` |
| `meteokit/gpx` | GPX lesen (`parseGPX`, nur im Browser): Tracks und Routen als Linien, Wegpunkte, mit Höhe und Zeit; `thinLine` dünnt lange Linien aus. Genutzt von trajectories und der cockpit-Karte |
| `meteokit/units` | Einheiten-Singleton: `setUnits`, `fmtWind`, `fmtHeight`, … |
| `meteokit/column` | `fetchColumn`, `fetchVisibility`, `buildField`, `sampleColumnAtHeight`, `sliceColumnRange`, … |
| `meteokit/weather` | `fetchSurface`, `fetchModelRunInit`, `nearestIndex`, … |
| `meteokit/clouds` | Wolken-/Nebeldiagnostik: `cloudLayers`, `cloudCeiling`, `classifyFog`, … |
| `meteokit/visibility` | `visibilitySeries`, `visibilityRequestVars`, `visLevelCount`, `columnFromHourly`, `iconVisibility` — Sicht nach ICON-Diagnose aus Modellflächen (Ersatz für das ab Dez. 2026 fehlende VIS, s. `docs/SICHTWEITE.md`; Modell mitgeben, `{ lat, lon, model }`, wegen vSnow je Modell) |
| `meteokit/colorstate` | `colorStateHeightVars`, `colorStateNeeds`, `colorStateVars`, `colorStateSeries` — Color State für viele Punkte mit möglichst wenigen Feldern (Kartenlayer), gleiche Klasse wie `visibilitySeries()` + `colorState()` auf der vollen Säule |
| `meteokit/briefing` | `buildBriefingHtml`, `metarWeather` (mit Bodenwerten `{ t2m, rh2m }` inkl. Schneeregen), … |
| `meteokit/crosssection` | `renderCrossSection` |
| `meteokit/astro` | `sunRiseSet`, `moonPhase`, … |
| `meteokit/windbarb` | `windBarbMarkup`, `placeWindBarb` |
| `meteokit/wwsymbols` | WMO-Wettersymbole als SVG-Markup: `wxSymbolMarkup`, `placeWxSymbol`, `wxHazardGlyph`, `wmoWeatherCodeToWx`, `wmoWeatherCategory` |
| `meteokit/froestl` | `froestl(profil)`, `profileFromLevels`, `froestlClass`, `FROESTL_CLASSES` — Fröstl-Parameter (−SHRA … +TSRAGR) aus EL vom CCL und Mächtigkeit über 0 °C, Portierung aus dem tlogp (`sounding_data`), mit CCL, EL, Auslösetemperatur. EL = unterster Nulldurchgang, anders als im GRAMET. Braucht alle Modelllevel; auf Druckflächen stimmt die Stufe nur in rund zwei Dritteln der Fälle |
| `meteokit/precipphase` | `precipPhase`, `rainProbability`, `codePhase`, `rhFromDewpoint`, `sleetMetar` (METAR-Kürzel → RASN/SNRA) — Niederschlagsphase am Boden (Regen, Schneeregen, Schnee, gefrierend, Gewitter) aus Wettercode plus 2-m-Temperatur und -Feuchte nach Koistinen & Saltikoff (1998); ICON hat keinen Schneeregen-Code. Schneeschauer (85/86) bleiben beim Code |
| `meteokit/cloudtype` | `classifyClouds`, `GENERA`, `regionalFloor`: Wolkengattung und Form je Schicht aus den Modellfeldern (abgeleitet, nicht kalibriert). Genutzt von 3DWx und der GRAMET-Naturansicht; wolkerl-tiles enthält eine Python-Übertragung, Änderungen dort nachziehen. |
| `meteokit/gramet/natural` | `buildFields`, `createRenderer`, `precipByHour` — Bausteine der Naturansicht für Testseiten (droneforecast `debug/gramet-natur.html`). Apps nutzen `look` am Panel. |
| `meteokit/airspace` | `createAirspaceOverlay(L, options)` — Leaflet-Overlay für openAIP-Lufträume über den eigenen Cache-Server (s. `tools/airspace-cache/`) |

Die Frontenanalyse (bis 2026-10-14 `meteokit/fronts` und `tools/fronts/`) liegt
jetzt im eigenen Repo `synoptix` (Nachbarordner `../synoptix`). Sie nutzt von hier
`meteokit/weather`, `meteokit/config` und `meteokit/apifetch`; Änderungen an deren
API betreffen also auch synoptix.

**Sichtweite (VIS) entfällt nach dem 30.11.2026:** Der DWD nimmt VIS aus den
ICON-Open-Data-Lieferungen, damit liefert auch Open-Meteo keine `visibility`
mehr für ICON-D2/-EU. Betroffen sind hier die Sichtzeile und die
FG/BR/HZ-Diagnose im GRAMET (`gramet/hazards/fog.js`, `clouds.js`,
`briefing.js`). Ersatz ist die eigene Nachbildung der ICON-Sichtdiagnose
(`meteokit/visibility`, für Apps ohne eigene Säule `fetchVisibility()` in
`meteokit/column`); GRAMET nutzt sie seit 2026-11-08, ebenso Dronecast für
Punktvorhersage, Meteogramm, Go/No-Go, Briefing und Color State. Vergleichsdaten sammelt
`tools/vis-archive/` (s. dortige README), Methodik und Stand in
`docs/SICHTWEITE.md`.

## Datenquellen konfigurieren

Die Defaults funktionieren ohne Zutun. Eine App, die andere Instanzen braucht,
ruft `configure()` **einmalig beim Start, vor dem ersten Datenabruf**:

```js
import { configure } from "meteokit/config";
configure({ surfaceApiBase: "https://api.open-meteo.com" });
```

Wichtig — zwei getrennte Quellen, das ist keine Willkür:

- **Modelllevel** (`MODELS[].apiBase`) treibt `fetchColumn` und damit die ganze
  GRAMET-Kette. Das braucht eine Instanz mit nativen ICON-Leveln
  (`wind_u_component_level{N}`, `height_agl_level{N}`, …). **Die öffentliche
  api.open-meteo.com kann das nicht** — sie kennt nur Oberflächen- und
  Druckflächen-Variablen.
- **Oberfläche** (`SURFACE_API_BASE`) treibt `fetchSurface` und läuft bewusst
  gegen die öffentliche Instanz.

## `<gramet-panel>` verwenden

Die Komponente kapselt Ableitung und Rendering vollständig (Shadow DOM, keine
globalen DOM-IDs, keine Host-App-Settings). Die App liefert nur Daten und hört
auf Events.

```js
import "meteokit/components/gramet-panel";
import { fetchGridForPath, posOfPath } from "meteokit/gramet";

const panel = document.querySelector("gramet-panel");
const { grid, terrain, pathStop } = await fetchGridForPath(waypoints, "icon_d2", 3);

panel.update({
  grid,
  terrain,
  pathStop,
  maxHeight: null,          // null = keine Flughöhen-Deckellinie (Path-Modus)
  profile: { pos: posOfPath(waypoints), z: waypoints.map((w) => w.z) },
});

panel.addEventListener("settingschange", (e) => save(e.detail)); // { range, layers, xAxis, look }
panel.addEventListener("close", () => host.hidden = true);
```

Darstellungszustand lebt in der Komponente; **Persistenz ist Sache der Host-App**
(`settingschange` mitschreiben, beim nächsten Öffnen über `update()` zurückgeben).

Das Attribut `no-close` blendet das × aus, wenn der Host anders schließt (z. B.
als cockpit-Fenster mit eigenem Reiter).

Ansicht: Umschalter „Klassisch | Natur" im Kopf (`look: "classic" | "natural"`,
in `update()` und im `settingschange`-Detail; Default klassisch). „Natur"
zeichnet Himmel, Wolken, Niederschlag und Boden als beleuchtetes Bild (WebGL2,
wird erst beim Umschalten nachgeladen), alles andere bleibt gleich; die
Höhenachse ist dort immer linear. Im Path-Modus wählt der Schalter „Gelände"
den gezeichneten Boden: an = echtes Gelände (`terrain`), aus = Modellgelände.
Ohne WebGL2 bleibt der Chart klassisch und der Knopf ist gesperrt. Einzelne
Wolkenformen sind erfunden, der Chart sagt das selbst. Wer die Wahl behalten
will, speichert `look` mit und gibt es über `update()` zurück.

Path-Modus-Extras: Umschalter „Zeit | Strecke" im Kopf (`xAxis: "time" |
"dist"`, in `update()` und im `settingschange`-Detail); die Strecke kommt aus
`profile.dist` (m je Profilpunkt), ersatzweise aus den Gitterspalten.
`profile.speed` (m/s je Profilpunkt, z. B. eine
windkorrigierte Groundspeed der Host-App) erscheint als eigene Zeile „GS"
(`profile.speedDecimals` für Nachkommastellen).
`sea` in `update()` (`null` = ohne) zeichnet einen Seeteil unter die
Bodenzeilen: Wellen, Periode, Länge, See zum Kurs, Strömung, Wassertemperatur,
Tiefe, eingefärbt nach `meteokit/sea` (andere Grenzwerte: `sea.limits`); Werte
aus einer Ersatzquelle (`sea.substitute`) sind schraffiert. Das Format steht im Kopf von
`src/gramet/rows/sea.js`; die Daten holt die Host-App.
`retimeGridForPath(prev, waypoints, opts)` setzt dieselben Säulen eines
`fetchGridForPath()`-Ergebnisses mit neuen Wegpunkt-Zeiten neu zusammen (kein
Netzwerk; `null` = Säulen decken die neuen Zeiten nicht ab, neu laden). Der
Pfad endet mit `pathStop` am Modellrand, an Datenlöchern und am realen Ende
der Vorhersage-Zeitreihe.

Ladezustände: `panel.loading = "…"` ersetzt den Chart durch eine Meldung (auch
für Fehler, daher ohne Spinner); `panel.loading = { text: "Lade …", spinner: true }`
zeigt dieselbe Meldung mit Lade-Spinner. `panel.busy = "Lade …"` legt einen
Hinweis mit Spinner ÜBER den weiterhin sichtbaren Chart; `update()` löscht
beides.

## Eine weitere Komponente aufnehmen

1. Dateien nach `src/` verschieben (Ordnerstruktur der Quell-App beibehalten,
   dann stimmen die relativen Importe untereinander weiter).
2. Eintrag in die `exports`-Map von `package.json` — nur das, was Apps wirklich
   brauchen. Bei mehreren Dateien eine `index.js` als Barrel anlegen (Muster:
   `src/gramet/index.js`).
3. Importe in den Apps umbiegen; die alten Dateien dort **löschen**, nicht
   liegen lassen.
4. Prüfen, dass nichts auf App-spezifische Konfiguration zurückgreift — was
   konfigurierbar sein muss, gehört in `configure()`.

Naheliegende nächste Kandidaten: `windspinne-panel`, `meteogram`.

Die Leaflet-Overlays sind seit 2026-09 dabei, angefangen mit `meteokit/airspace`
(weltweiter openAIP-Luftraum-Layer, s. `src/airspace/`) -- eingebunden in
droneforecast, trajectories und DZMaster (upper_winds_open_meteo). Nutzt einen
eigenen Cache-Server statt openAIPs Live-API (s. `tools/airspace-cache/README.md`
für den Hintergrund).
