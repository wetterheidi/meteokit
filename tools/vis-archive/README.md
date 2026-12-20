# vis-archive

> **Abgeschlossen (2026-12-20).** ICON-VIS ist beendet, der Cronjob ist
> abgeschaltet. Das Archiv (05.10.–19.12.2026, ICON-Sicht bis 05./06.12.)
> bleibt als einzige Referenz für spätere Änderungen an der Sichtformel
> erhalten, s. „Nach dem 30.11.2026“.

Node-Skript, das täglich die ICON-D2/-EU-Modellsicht (`visibility`) samt
aller Eingangsgrößen für eine eigene Sichtparametrisierung sowie METARs für
eine feste Stationsliste sichert.

## Warum?

Der DWD entfernt den Parameter VIS nach dem **30.11.2026** aus allen
Open-Data-Lieferungen der ICON-Modellkette. Bei ICON-EU und ICON-D2(-EPS)
wird VIS gar nicht erst in das neue URL-Schema übernommen. Begründung des
Flugwetterdienstes: Die VIS-Felder sind nicht geeignet, Sichtweiten nach
VFR/SERA vorherzusagen. Damit liefert auch Open-Meteo (und unser eigener
Server) keine Sicht mehr. Betroffen sind Dronecast (Punktvorhersage), GRAMET
(Sichtzeile, FG/BR/HZ-Diagnose in `src/gramet/hazards/fog.js` und
`src/clouds.js`) und später IDSSEML.

Geplant ist eine eigene Parametrisierung (Extinktion aus Wolkenwasser,
Niederschlag und Feuchte, Umrechnung über Koschmieder). Dieses Archiv ist
die Vergleichsbasis: Solange ICON VIS noch liefert, liegen Modellsicht und
alle Eingangsgrößen **aus demselben Modellzustand** nebeneinander. Schwerpunkt
ist der Vergleich mit der Modellsicht; METARs (und später SYNOPs) sind die
zweite Referenz, deren Aussagekraft aber durch die Modellfehler selbst
begrenzt ist.

## Was gesichert wird

Stationen: `stations.json` (24 Stück: 21 Flugplätze in DE/AT/CH, davon 20 mit
METAR, mit
unterschiedlichem Charakter -- Küste, Tiefland, Becken, Täler, Seen,
Mittelgebirge, Alpenvorland, Inneralpin -- plus drei Bergstationen ohne
METAR: Brocken, Fichtelberg, Hohenpeißenberg).

**Modelle** (`icon_d2`, `icon_eu`, Quelle `open-meteo.wetterheidi.de`),
stündlich, eine CSV pro Modell und UTC-Tag (`data/<modell>/YYYY-MM-DD.csv`):

- Oberfläche: `visibility`, `temperature_2m`, `relative_humidity_2m`,
  `dew_point_2m`, `precipitation`, `rain`, `showers`, `snowfall`,
  `weather_code`, `cloud_cover`, `cloud_cover_low`, `wind_speed_10m`,
  `wind_gusts_10m`, `pressure_msl`, `surface_pressure`, `snowfall_height`,
  `freezing_level_height`.
- Die 13 untersten Modellflächen (`_k0` = unterste, ca. 10 m über Grund,
  bis `_k12` ≈ 800 m in D2 bzw. ≈ 1500 m in EU): `height_agl`, `pressure`,
  `temperature`, `relative_humidity`, `specific_humidity`, `cloud_water`,
  `cloud_ice`, `cloud_cover`, `wind_u_component`, `wind_v_component`. Bei
  Open-Meteo ist der *größte* Level-Index die unterste Fläche (D2: 65,
  EU: 74). Umfang und Wind richten sich nach ICONs eigener Sichtdiagnose
  (Scherung zwischen k0 und k2, θv auf der Fläche unter 540 m), s.
  `docs/SICHTWEITE.md`. Die erste Fassung vom 08.11. hatte nur fünf Flächen
  ohne Wind, dann elf; weil über Bergen (Brocken, Fichtelberg) k10 noch unter
  540 m liegt, sind es seit dem 08.11. 13. Der Bestand ab 05.10. wurde jeweils
  neu geholt.
- `rain_water_k0…k2`, `snow_water_k0…k2`, `graupel_water_k0…k2` (qr/qs/qg,
  g/kg): nur ICON-D2, auf dem Server seit 2026-11-09 15 UTC; bei EU und davor
  leer. Fehlen sie auf dem Server, holt das Skript ohne sie. `analyze.mjs`
  nutzt sie, wo vorhanden (`--no-level-precip` zum Vergleich mit dem
  Bodenraten-Ersatz).
- **Referenz-Sicht** (seit 2026-11-08): `visibility` kommt bevorzugt vom eigenen
  Server, sonst von `api.open-meteo.com` (Spalte `vis_source` = `own`/`public`).
  `visibility_public` und `vis_public_grid_lat/lon` werden immer mitgesichert.
  Hintergrund: Der eigene Server verliert die Sicht mit der Umstellung auf
  natives ICON. Die öffentliche Instanz hat sie bis 30.11. unter `dwd_icon_d2`
  und `dwd_icon_eu` (lat/lon); die `*_native`-Datensätze haben keine Sicht.
  Stand 08.11.: ICON-EU ist auf beiden Instanzen wertgleich. ICON-D2 ist es
  nicht und lässt sich auch nicht zuordnen: gleicher Lauf, kein Zeitversatz,
  keine Zelle im Umkreis von ±3 Gitterpunkten trifft (mittleres |ln| ≈ 0,4;
  z. B. EDDM 06.11. 12 UTC 420 m eigen, 14340 m öffentlich). Ursache offen.
  Nach der Umstellung des eigenen Servers liegen Flächen (nativ) und Sicht
  (lat/lon) zudem auf verschiedenen Gittern, auch bei EU. `analyze.mjs` wertet
  deshalb standardmäßig nur `own` aus (`--vis-source public|all` für den Rest).
  Eine Tagesdatei wird nie durch eine mit weniger `own`-Zeilen oder weniger
  Zeilen mit Sicht und Flächen ersetzt.
- `grid_lat/lon/elev`: Gitterpunkt, den Open-Meteo gewählt hat. Abgerufen mit
  `elevation=nan`, also **ohne Höhenkorrektur**, damit T/RH zur selben
  Gitterzelle gehören wie die Modellsicht. Bei Bergstationen weicht die
  Gitterhöhe deutlich ab (Brocken: 942 m statt 1135 m in D2).
- Einheiten stehen in `data/meta.json` (u. a. `cloud_water` und
  `specific_humidity` in g/kg, `precipitation`/`rain`/`showers` in mm,
  `snowfall` in cm, jeweils Summe der vorangehenden Stunde).

Die Werte sind Open-Meteos „Best Match“ der Vergangenheit (jede Stunde aus
dem jüngsten Lauf, der sie abdeckt, also kurze Vorhersagezeiten). Für den
Vergleich Parametrisierung ↔ Modellsicht genügt das, weil beide aus demselben
Modellzustand stammen.

Geschrieben werden nur vollständige, vergangene UTC-Tage. Eine bestehende
Tagesdatei wird nur ersetzt, wenn der neue Abruf mindestens genauso viele
Sichtwerte enthält (der Server lässt alte Tage herausrollen, einzelne
Stationsabrufe können scheitern).

**METAR** (aviationweather.gov), eine JSONL-Datei pro UTC-Tag
(`data/metar/YYYY-MM-DD.jsonl`), dedupliziert über ICAO + Zeit + Rohmeldung.
Gespeichert sind `rawOb` und die wichtigsten geparsten Felder. Achtung:
`visib` ist in Statute Miles (`"6+"` = ≥ 10 km); für die Auswertung besser die
Sicht aus `rawOb` lesen. Die API liefert pro Anfrage höchstens 400 Meldungen
und hält etwa einen Monat Historie (Stand 2026-11-08: zurück bis 09.10.),
deshalb wird je Station in 72-h-Fenstern abgefragt.

Bayreuth (EDQD) führt aviationweather.gov gar nicht (HTTP 204 ohne Inhalt,
Stand 2026-11-08), die Station steht deshalb mit `"metar": false` in der
Liste und liefert nur Modelldaten. Leere Antworten (204) gelten im Skript als
„keine Meldungen“, nicht als Fehler.

**SYNOP** wird nicht archiviert: Die stündliche Sicht der DWD-Stationen gibt
es im CDC (`climate/hourly/visibility/recent/`, Stationskennung `dwdId` in
`stations.json`) rückwirkend für rund 500 Tage, sie lässt sich also bei der
Auswertung nachladen. Für AT/CH-Stationen gibt es dort nichts.

MeteoMap (Repo `METEOMAP`, gleicher Server) entschlüsselt SYNOPs, hilft hier
aber wenig: Seine Datenbank hält nur 12 h, und die deutschen SYNOPs über
OGIMET enthalten keine Sicht (Gruppe `iRiXhVV` endet auf `//`, z. B.
Frankfurt `454//`, Stand 2026-11-08). Sicht über OGIMET gibt es dort vor
allem für AT (Graz 11240, Innsbruck-Flughafen 11120, Linz 11010,
Klagenfurt 11231); die AT-Plätze sind über METAR ohnehin abgedeckt.

## Aufruf

```bash
node fetch-vis-archive.mjs --out DIR [--past-days N] [--metar-hours H] \
                           [--only models|metar] [--stations ID,ID]
```

- `--past-days N`: Modelltage zurück (Default 3, max. 92).
- `--metar-hours H`: METAR-Stunden zurück (Default 36).
- `--only`: nur Modelle oder nur METAR.
- `--stations`: nur diese IDs (zum Testen).

Reines Node ≥18, keine npm-Abhängigkeiten.

Lokaler Test:

```bash
node fetch-vis-archive.mjs --out /tmp/vis-test --past-days 2 --stations EDDM,LOWG,BROCKEN
```

## Auswertung (`analyze.mjs`)

Rechnet ICONs Sichtdiagnose mit `iconVisibility()` aus `src/visibility.js`
für jede archivierte Stunde nach und vergleicht mit der Modellsicht, getrennt
nach trockenen Stunden und Niederschlagsstunden, Sichtklassen und
begrenzendem Term. Ergebnisse und Deutung: `docs/SICHTWEITE.md`.

```bash
rsync -a root@178.104.206.136:/apps/vis-archive/data/ ./vis-data/
node analyze.mjs --data ./vis-data --model icon_d2 [--variants 1,2,3] [--worst 15] [--csv out.csv]
node analyze.mjs --data ./vis-data --model icon_d2 --variants 3 --subgrid 0.012,2,0.5   # mit Subgrid-Ersatz
node analyze.mjs --data ./vis-data --model icon_d2 --fit-subgrid                   # a, b neu bestimmen (c = 1)
node analyze.mjs --data ./vis-data --model icon_d2 --variants 3 --subgrid 0.012,2,0.5 --precip   # plus Regen/Schnee aus Bodenraten
node analyze.mjs --data ./vis-data --model icon_d2 --fit-precip                    # Regenfaktor/Zeitbezug prüfen
```

Die Tage der DWD-Störung 10.–12.10.2026 (unvollständige Läufe) sind
standardmäßig ausgenommen (`--exclude-days` ändert das).

## Server-Setup (Hetzner, `root@178.104.206.136`)

Eingerichtet am 2026-11-08:

1. Skript und `stations.json` unter `/apps/vis-archive/`. Nach Änderungen
   beide Dateien per `scp` dorthin kopieren.
   Zuletzt am 2026-12-01 (Tage ohne VIS); die Fassung davor liegt dort als
   `fetch-vis-archive.mjs.bak-2026-12-01`.
2. Daten unter `/apps/vis-archive/data/`, **nicht** öffentlich ausgeliefert.
   Holen zur Auswertung:
   `rsync -av root@178.104.206.136:/apps/vis-archive/data/ ./vis-data/`
3. Cronjob (täglich 04:30 UTC, Server läuft in UTC), **seit 2026-12-20
   auskommentiert**:
   ```
   30 4 * * * cd /apps/vis-archive && /usr/bin/node fetch-vis-archive.mjs --out /apps/vis-archive/data --past-days 3 >> /var/log/vis-archive.log 2>&1
   ```
   Sicherung der Crontab davor: `/root/crontab.bak-vis-archive-2026-11-08`,
   vor dem Abschalten: `/root/crontab.bak-vis-archive-2026-12-20`. Zum
   Wiedereinschalten in `crontab -e` den Vorsatz vor `30 4 * * *` entfernen.
   Das Log wird seit 2026-12-02 über `/etc/logrotate.d/apps-cron` rotiert
   (monatlich oder ab 20 MB, 6 Generationen, gzip), zusammen mit den Logs
   der anderen Cronjobs (MeteoMap, Luftraum-Cache, DWD-POI).
4. Backfill am 2026-11-08: Modelle mit `--past-days 45`. Der Server hatte
   Sicht ab 05.10.2026, also 34 Tage (05.10.–07.11.), je 24 Stationen, ca.
   11 MB. METAR mit `--only metar --metar-hours 720`: 31 Tage (09.10.–08.11.),
   1440 Meldungen je H24-Platz, bei ETHA/ETSB/ETSN (nicht durchgehend
   besetzt) 780–880.

Datenmenge: ca. 450 kB pro Modell und Tag (13 Flächen). Stand 2026-12-02:
57 MB insgesamt (D2 22, EU 22, METAR 14 MB), Zuwachs rund 1 MB pro Tag.

## Schnee aus dem Historie-Archiv

`fetch-snow-history.mjs DIR` holt zwei Winter (Sicht, Niederschlag, T; nur
Bodenfelder, Historie-API von Open-Meteo), `fit-snow-history.mjs DIR` schätzt
daraus die effektive Fallgeschwindigkeit. Ergebnis in `docs/SICHTWEITE.md` 1.6.

## Nach dem 30.11.2026

Entschieden am 2026-12-20: **Der Cronjob ist abgeschaltet**, Skript und Daten
bleiben auf dem Server. Ohne ICON-Sicht fehlt die Referenz, und METARs taugen
nicht zum Kalibrieren (`docs/SICHTWEITE.md` 1.10). Die Daten bis 06.12. lassen
sich nicht wiederbeschaffen; eine zweite Kopie (Stand 2026-12-20, per
Prüfsumme verglichen) liegt auf dem Entwicklungsrechner unter
`~/Documents/vis-archive`. Für eine Kontrolle nach einer Modell- oder
Serverumstellung genügt ein Abruf von Hand (`--past-days N`).

Zuvor (Entscheidung 2026-12-01) lief er nach dem 30.11. weiter: Der
DWD lieferte VIS noch einige Tage länger als angekündigt; letzte archivierte
Stunde ist 05.12. 03 UTC (ICON-D2) bzw. 06.12. 23 UTC (ICON-EU). Danach
ist `visibility` leer. Seit 01.12. schreibt das Skript auch Tage ganz
ohne Sicht, sofern Modellflächen da sind (vorher wurden Tage ohne Sicht
übersprungen, das Modellarchiv wäre still geendet). Bestehende Tage mit Sicht
werden weiterhin nie durch solche ohne ersetzt.

Schlussauswertung bis 30.11. und Entscheidung zu vSnow je Modell:
`docs/SICHTWEITE.md` 1.9, Vergleich mit METAR: 1.10.
`analyze.mjs --precip` nimmt vSnow je Modell wie die Apps (`precipFitFor`),
`--v-snow V` setzt ihn fest.

## Vergleich mit METAR

`node compare-metar.mjs --data DIR` vergleicht eigene und ICON-Sicht mit den
METARs, einmal für alle Stunden und einmal nur für solche, in denen T,
Taupunktdifferenz, Wind und Niederschlagsart zum Modell passen. Das ist eine
grobe Kontrolle der Vorhersage, keine Grundlage zum Kalibrieren
(Begründung: `docs/SICHTWEITE.md` 1.10). Die gemeinsamen Helfer von
`analyze.mjs` und `compare-metar.mjs` stehen in `archive.mjs`.
