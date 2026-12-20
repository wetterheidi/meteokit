# Sichtweite: eigene Parametrisierung (Stand 20.12.2026)

Hintergrund: Der DWD entfernt VIS nach dem 30.11.2026 aus den
ICON-Open-Data-Lieferungen (s. `tools/vis-archive/README.md`). Ziel ist eine
eigene, nachvollziehbar dokumentierte Sichtdiagnose aus Feldern, die
Open-Meteo weiter liefert, abgeglichen gegen die Original-Modellsicht, solange
es sie gibt.

Dieses Dokument hält zuerst fest, **wie ICON selbst die Sicht berechnet**,
weil das die Referenz ist, gegen die wir abgleichen. Die eigentliche
Parametrisierung, Kalibrierung und Verifikation folgen in 1.4–1.8; die
Schlussauswertung gegen das vollständige Archiv (05.10.–30.11.2026) steht in
1.9.

## 1. Die ICON-Sichtdiagnose

**Quelle (gelesen):** ICON-Quellcode, Release icon-2026.10 (Commit
`7de8533`, 30.10.2026), `src/atm_phy_nwp/mo_opt_nwp_diagnostics.f90`,
Routine `compute_field_visibility`. Repository
<https://gitlab.dkrz.de/icon/icon-model> (BSD-3-Lizenz). Die Database
Reference des DWD (`docs/icon_database_main.pdf`) beschreibt VIS nur als
„Near surface visibility in m“ (seit Version 2.3.1, 23.04.2024, für ICON-EU
und ICON-D2).

**Herkunft laut Code-Kommentar:** RUC-Routine CALVIS (S. Benjamin,
NOAA/FSL, 1999–2003), aufbauend auf Stoelinga & Warner (Eta-Modell). Beim DWD
angepasst durch T. Göcke: 03/2022 RH-Abhängigkeit nach Gultepe et al. (2009),
03/2023 RH-Abhängigkeit per Fit an SYNOP-Daten über Deutschland (11/2021).
Die zitierten Primärquellen (Kunkel 1984, Stoelinga & Warner, Gultepe et al.
2009, Stallabrass 1985, Rutledge & Hobbs 1983, Kuchera) habe ich **nicht**
gelesen; die Angaben unten stammen ausschließlich aus dem Code.

Die Sicht ist das Minimum aus zwei Teilen, einem Feuchteterm und einem
Hydrometeorterm.

### 1.1 Feuchteterm (Dunst)

RH wird aus qv, p, T über Wasser berechnet (auf 100 % begrenzt), auf den
untersten drei Flächen; verwendet wird `rhmax = max(RH(nlev), RH(nlev−1))`,
also das Maximum der **untersten zwei** Flächen.

Zwei Varianten, gewählt über den Namelist-Schalter `itune_vis_diag`
(`mo_nwp_tuning_nml.f90`: Default **1**; Kommentar in
`mo_nwp_tuning_config.f90`: 1 = erste operationelle Fassung, 2 = optimierter
Tag-Nacht-Faktor, 3 = (2) plus neu abgestimmte RH-Abhängigkeit):

- **Variante 1 und 2** (Fit an SYNOP Deutschland 11/2021), RH in %, Sicht
  in m:
  - RH ≤ 40: `visrh = 88950.37 − 327.734·RH`
  - 40 < RH ≤ 98,2: Polynom 5. Grades
    `2.74158753e-4·RH⁵ − 8.04508715e-2·RH⁴ + 9.4148139·RH³ − 578.127237·RH² + 18268.2914·RH − 154588.988`
  - RH > 98,2: `visrh = −1171.049·RH + 117111.725`
- **Variante 3** (G. Zängl), RH als Bruchteil:
  `visrh = (90 − 257.44·RH + 471.29·RH² − 301.85·RH³) · invfac` [km],
  Stützstellen laut Kommentar 90 km bei RH 0, 40 km bei 0,6, 20 km bei 0,9,
  2 km bei 1,0.
  `invfac = 5 / max(5, θv(k950) − θv(nlev−2))` mindert die Sicht unter
  Inversionen (Dunst in der Grenzschicht). k950 ist die oberste Fläche unter
  540,3 m über Grund (`h950_standard`, `mo_nwp_phy_init.f90`).

Danach in beiden Varianten:

- Untergrenze 1 km (`visrh_clip`).
- Scherungsterm: `shear = |v(nlev−2) − v(nlev)|`;
  `shear_fac = clamp((shear − 4)/2, 0, 1)`; liegt `visrh` unter 10 km, wird
  es um `(10 − visrh)·shear_fac` angehoben. Wind mischt Dunst also weg
  (Begründung im Code: Kuchera).

**Welche Variante der DWD in ICON-D2/-EU operationell fährt, steht nicht im
Code** (die Namelists der operationellen Läufe sind nicht Teil des
Repositorys). Das klären wir empirisch mit dem Archiv, beide Varianten
lassen sich nachrechnen.

### 1.2 Hydrometeorterm

Massenkonzentration C = q·ρ [g/m³], jeweils das **Maximum über die untersten
drei Flächen** (`top_lev = 3`). Extinktion β [km⁻¹]:

| Spezies | Code | Herkunft laut Kommentar |
|---|---|---|
| Wolkenwasser | `144.7 · C^0.88` | Kunkel (1984) |
| Wolkeneis | `327.8 · C^1.0` | Plättchen nach Rutledge & Hobbs (1983) |
| Regen | `2.24 · C^0.75` | Marshall-Palmer, N₀ = 8·10⁶ m⁻⁴ |
| Schnee | `a_s · C^1.0`, a_s = 10 (T ≤ −2 °C) bis 6 (T ≥ −1 °C), linear dazwischen | Stallabrass (1985) |
| Graupel | `4.0 · C^0.75` | Schätzung Brown & Benjamin (1999) |

Achtung: Der Kommentarblock im Code nennt für Schnee `10.36·C^0.7776` und
für Graupel `8.0·C^0.75`. Gerechnet wird mit den Parametern oben, die
Kommentare sind veraltet.

Wolkenwasser und -eis: Bei Kopplung der effektiven Radien an die Strahlung
(`icpl_rad_reff = 1`) enthalten die Gesamtfelder Regen/Schnee/Graupel mit;
die Routine zieht diese wieder ab („qc_pure“, „qi_pure“).

Koschmieder mit **2 % Kontrastschwelle**: `vis = min(90 km, −ln(0.02)/β)`
= 3,912/β. (Nicht die 5 % der MOR-Definition.)

**Tag/Nacht:** Nachts wird die Hydrometeorsicht vergrößert:

- Variante 1: `vis_night = 1.69 · (vis/1.609)^0.86 · 1.609` (Rasmussen 2003)
- Varianten 2/3: `vis_night = vis · clamp((vis/0.05)^0.25, 1.25, 2.25)`

Übergang über den Kosinus des Sonnenzenitwinkels: `zen_fac = clamp(cos z, 0, 0.1)/0.1`,
`vis = zen_fac·vis + (1 − zen_fac)·vis_night`. Voller Tagwert also erst ab
etwa 5,7° Sonnenhöhe.

**Ergebnis:** `VIS = min(vis_hydrometeore, visrh)` in m.

### 1.3 Erste Nachrechnung (Brocken, ICON-D2, 07.11.2026)

Am 07.11. um 12 UTC meldete ICON-D2 am Brocken 460 m Sicht, obwohl
`cloud_water_k0 = 0` war. Der Feuchteterm kann wegen der 1-km-Untergrenze
nicht darunter liegen, also muss es der Hydrometeorterm sein. Tatsächlich
hat k2 (≈ 74 m über Grund) Wolkenwasser. Nachgerechnet mit
ρ = p/(R_d·T·(1 + 0,608·qv)) und dem Maximum über k0–k2, ohne Niederschlag:

| Zeit | C_max [g/m³] | Tagwert | Nacht V1 | Nacht V2/3 | ICON-VIS |
|---|---|---|---|---|---|
| 12 UTC (Tag) | 0,040 | **460 m** | 926 m | 800 m | 460 m |
| 18 UTC (Nacht) | 0,200 | 111 m | 274 m | **139 m** | 140 m |

Beide Werte treffen. Daraus folgt, vorläufig für zwei Stunden an einer
Station:

- `cloud_water_level{N}` vom Server ist das Feld, das die Routine verwendet
  (zumindest ohne Niederschlag).
- ICON-D2 läuft operationell mit **Variante 2 oder 3**, nicht mit 1. Ob 2
  oder 3, entscheidet erst der Feuchteterm (in Stunden ohne Hydrometeore).
- Open-Meteo speichert VIS mit 20-m-Auflösung (139 → 140 m).

### 1.4 Nachrechnung über das ganze Archiv (Stand 2026-11-08)

`src/visibility.js` (`iconVisibility()`) rechnet die Routine nach,
`tools/vis-archive/analyze.mjs` vergleicht sie mit der Modellsicht. Daten:
05.10.–07.11.2026 ohne die Tage der DWD-Störung 10.–12.10. (unvollständige
Läufe, Modellflächen und Sichtfeld passen dort nicht zusammen), 24
Stationen, 13 Modellflächen, ohne Regen/Schnee/Graupel (fehlen auf dem
Server). „Trocken“ = kein Niederschlag in der Stunde und der folgenden.

Median der relativen Abweichung |ln(calc/ICON)|, trockene Stunden:

| Modell | Variante 1 | Variante 2 | Variante 3 |
|---|---|---|---|
| ICON-D2 (n = 15 807) | 0,383 | 0,342 | **0,006** |
| ICON-EU (n = 14 450) | 0,372 | 0,367 | **0,025** |

**Beide Modelle laufen operationell mit `itune_vis_diag = 3`.** In D2
liegen 74 % der trockenen Stunden auf 2 % genau, bei ICON-Sicht ≥ 30 km
99,5 %. In Niederschlagsstunden ist der Median trotz fehlender
Regen/Schnee/Graupel-Anteile nur 1,4 % (D2) bzw. 5,8 % (EU).

Wo es nicht passt (D2, Variante 3, trocken):

| ICON-Sicht | ≤ 10 % Abweichung | typisch |
|---|---|---|
| < 1 km | 46 % | Median calc/ICON 0,98, aber breite Streuung |
| 1–5 km | 3 % | wir rechnen 2,6-mal zu hoch (Median) |
| 5–10 km | 62 % | |
| ≥ 10 km | 99–100 % | |

ICON-EU liegt in allen Klassen schlechter (≥ 30 km: 97 %, 10–30 km: 76 %,
< 1 km: 12 % innerhalb 10 %).

**Ursache für 1–5 km: subskaliges Wolkenwasser.** ICON nimmt `tot_ptr(iqc)`
(gitterskalig + subskalig aus dem Wolkenbedeckungsschema), der Server liefert
offenbar nur das gitterskalige QC. Beleg: In den Stunden, die wir deutlich zu
hoch rechnen, ist in 68 % Wolkenbedeckung auf k0–k2 vorhanden, aber
`cloud_water` = 0; in den gut getroffenen Stunden nur in 5 %. Bei RH 95–98 %
erzeugt ICON also subskaliges Wasser, das die Sicht auf 1–4 km drückt,
während unser reiner Feuchteterm 5–10 km ergibt.

DWD-Open-Data (ICON-D2, geprüft 2026-11-08) hat auf Modellflächen `qc`,
`qi`, `qr`, `qs`, `qg` und `clc`, aber kein subskaliges bzw. Gesamt-
Wolkenwasser (nur vertikal integriert: `tqc_dia`, `tqi_dia`). ICON-EU hat
auf Modellflächen nur `qc`, `qi`, `clc`. Das Wolkenschema selbst (KOE-Schema,
M. Köhler; turbulente Varianz, Konvektion, Stratocumulus) ist nicht mit
vertretbarem Aufwand nachzubauen.

Die Tage 10.–12.10. fielen zuerst durch viele grobe Abweichungen auf (Nebel
in unserer Rechnung bei ICON-Sicht über 20 km und umgekehrt). Ursache laut
Heidi: DWD-Störung mit unvollständigen Läufen. Sie sind deshalb aus der
Auswertung ausgenommen (`DEFAULT_EXCLUDE_DAYS` in `analyze.mjs`).

### 1.5 Ersatz für das subskalige Wolkenwasser

Rückgerechnet aus der ICON-Sicht (Tagwert über die Umkehrung des
Nachtfaktors, dann β und C über Kunkel) zeigt sich in D2, trocken, wo ICON
durch Hydrometeore begrenzt ist:

| Wolkenbedeckung k0–k2 (max.) | gitterskaliges qc = 0 |
|---|---|
| < 0,2 | immer |
| 0,2–0,5 | immer |
| 0,5–0,8 | in der Hälfte der Fälle |
| ≥ 0,8 | nie |

Das nötige Wasser wächst etwa mit qsat · clc^1,3 (Mediane je Klasse).
Ansatz, je Fläche k0–k2:

    qc_eff = max(qc, a · qsat(T, p) · clc^b)

a und b per Gittersuche (`analyze.mjs --fit-subgrid`, Ziel: größter Anteil
trockener Stunden mit ≤ 10 % Abweichung). Ergebnis: D2 a = 0,01, b = 2,0;
EU a = 0,01, b = 1,75. Mit b = 2 auch für EU praktisch gleich gut (73,1 statt
73,3 %), daher ein Satz für beide: a = 0,01, b = 2. (Inzwischen ersetzt
durch die Fassung mit Temperaturabhängigkeit, s. 1.7.) Das ist eine rein empirische Anpassung an ICONs
KOE-Wolkenschema, keine physikalische Herleitung.

Wirkung (trocken, Anteil ≤ 10 % / ≤ 30 % Abweichung):

| | ohne | mit Ersatz |
|---|---|---|
| D2 gesamt | 86,8 / 91,6 % | 89,9 / 97,9 % |
| D2 1–5 km | 2,7 / 5,9 % | 35,8 / 83,8 % |
| D2 < 1 km | 45,6 / 82,1 % | 50,7 / 91,1 % |
| EU gesamt | 71,4 / 81,9 % | 73,1 / 85,6 % |
| EU 1–5 km | 3,0 / 9,1 % | 17,1 / 41,0 % |

**Warum EU schlechter bleibt:** Die größten EU-Abweichungen sind Fälle mit
viel gitterskaligem Wolkenwasser (Nebel in unserer Rechnung), bei denen die
ICON-Sicht trotzdem 6–25 km beträgt (z. B. LOWI, LSZH). Einen Zeitversatz
zwischen den Feldern gibt es nicht (Abweichung bei 0 h Versatz klar am
kleinsten, D2 wie EU). Vermutung, nicht geprüft: ICON-EU kommt vom DWD auf
ein reguläres Gitter interpoliert, und die Interpolation einer stark
nichtlinearen Größe wie der Sicht passt nicht zur Sicht aus interpolierten
Eingangsfeldern, besonders bei kleinräumigem Nebel.

### 1.6 Regen, Schnee, Graupel: qr/qs/qg (D2) und Ersatz aus Bodenraten

**ICON-D2 seit 2026-11-09: qr, qs, qg direkt.** Der eigene Server führt
`rain_water_level{N}`, `snow_water_level{N}`, `graupel_water_level{N}` (g/kg,
unterste drei Flächen genutzt). `iconVisibility()` nimmt sie wie ICON als
Maximum von q·ρ über k0–k2 und hat dafür Vorrang vor dem Ersatz unten; fehlen
sie (EU, Fallback-Server, Zeiten davor), greift je Spezies der Ersatz.
Erster Test (24 Stationen, 09.11. 15 UTC bis Vorhersageende, n = 1344),
Anteil innerhalb 30 % der ICON-Sicht:

| Stunden | n | ohne Niederschlag | Bodenraten | qr/qs/qg |
|---|---|---|---|---|
| Regen bestimmt die Sicht, keine Wolke k0–k2 | 19 | 42 % | 58 % | **100 %** (95 % auf 2 %) |
| Regen bestimmt die Sicht, alle | 60 | 62 % | 68 % | **85 %** |
| qr/qs/qg > 0 | 529 | 90 % | 86 % | **92 %** |
| trocken | 812 | 95 % | 95 % | 95 % |

Wo nur Regen die Sicht mindert, ist die Nachrechnung damit exakt; ICON nutzt
also genau diese Felder. Der verbleibende Fehler in Niederschlagsstunden ist
der Subgrid-Ersatz (1.5). Schnee und Graupel kamen im Test kaum vor (Graupel
20 Stunden am Brocken); mit Schneefällen im Archiv prüfen
(`analyze.mjs --precip` mit und ohne `--no-level-precip`).

Eingebaut am 2026-11-10 in GRAMET (`fetchColumn`, Gitter), Dronecast
(Punktvorhersage über `fetchVisibility`, Karten-Overlay), IDSSEML, 3DWx und
DZMaster; alle wiederholen ohne die Felder, falls eine Instanz sie nicht
führt. 3DWx-Gitter (3321 Punkte, Stunde mit Regen an 1794 Punkten): 99,8 %
innerhalb 30 % der ICON-Sicht, mit Bodenraten 99,0 %.

**ICON-EU und alles ohne qr/qs/qg:** Ersatz aus Bodenraten wie folgt.

**Welche Raten:** ICON hat qr/qs/qg nur für gitterskaligen Niederschlag;
konvektiver ist ein diagnostischer Fluss ohne Gehalt in der Luft und geht in
die Sichtdiagnose nicht ein. Open-Meteo bildet die ICON-Felder so ab
(Quellcode `Sources/App/Icon/IconVariableDownloadable.swift` und
`IconReader.swift`, Stand Juni 2026): `rain` = `rain_gsp`, `showers` =
`rain_con`, `snowfall` [cm] = `snow_gsp` [mm] · 0,7. Verwendet werden daher
nur `rain` und `snowfall / 0,7`. Graupel als Rest `precipitation − rain −
showers − Schnee` ist im Archiv praktisch null (±0,4 mm, Rundung) und bleibt
außen vor.

**Regen:** Massenkonzentration aus der Marshall-Palmer-Verteilung mit
derselben Annahme wie ICONs Regenkoeffizient (N₀ = 8·10⁶ m⁻⁴) und
Λ = 4,1 mm⁻¹ · R^−0,21 (Marshall & Palmer 1948, aus dem Gedächtnis zitiert,
nicht im Original gelesen): W = π ρ_w N₀ / Λ⁴ = 0,089 · R^0,84 g/m³
(nachgerechnet). `hydroFromSurfaceRates()` in `src/visibility.js`.

**Zeitbezug:** Die Raten sind Summen der vorangehenden Stunde, ICON nutzt
den Gehalt zur Zeit t. Bester Bezug: **min(Summe bis t, Summe ab t)** –
Regen liegt zur Zeit t in der Luft, wenn er vorher und nachher fällt.

**Bestätigung:** In Stunden, in denen der Regen die ICON-Sicht begrenzt
(ICON mindestens 15 % unter unserer Rechnung ohne Niederschlag), liegt der
zurückgerechnete nötige Faktor auf W im Median bei 0,9 (D2) bzw. 1,2 (EU).
Die Marshall-Palmer-Ableitung passt also ohne Anpassung; die Streuung ist
groß (Quartile etwa Faktor 2 auseinander). Über alle Niederschlagsstunden
(Variante 3, Subgrid-Ersatz an), Anteil ≤ 10 % / ≤ 30 % Abweichung:

| | ohne Regenanteil | Mittel, Faktor 1 | **Minimum, Faktor 1** |
|---|---|---|---|
| D2 (n = 1857) | 75,9 / 85,7 % | 61,9 / 84,5 % | **73,6 / 89,1 %** |
| EU (n = 3166) | 61,1 / 76,7 % | 58,1 / 80,4 % | **61,5 / 81,7 %** |

**Schnee:** C = S / (3,6 · v_s) mit **v_s = 0,2 m/s** (`PRECIP_FIT.vSnow`;
seit 01.12.2026 für ICON-EU 0,45, s. 1.9).
Das ist eine effektive Größe, keine gemessene Fallgeschwindigkeit. Im
Archiv gibt es bis 07.11. kaum Schnee (D2: 1 Stunde, EU: 6), deshalb
geschätzt aus dem Historie-Archiv von Open-Meteo: Winter 2024/25 und 2025/26
(je 01.12.–15.03.), 24 Stationen, nur Bodenfelder, reine Schneestunden
(S ≥ 0,1 mm/h, kein Regen, T₂ₘ ≤ 0,5 °C; EU n = 3057, D2 n = 1784).
Skripte: `tools/vis-archive/fetch-snow-history.mjs`, `fit-snow-history.mjs`.
Aus der ICON-Sicht (Nachtfaktor herausgerechnet, a_s aus T₂ₘ) folgt:

| | scheinbares v_s (Median), je Winter | Regen-Kontrolle: Faktor auf W |
|---|---|---|
| ICON-EU | 0,14 / 0,20 m/s (alle: 0,18) | 2,7 |
| ICON-D2 | 0,09 / 0,11 m/s (alle: 0,10) | 2,1 |

Die Regen-Kontrolle mit derselben Methode ergibt Faktor 2–3 statt der ≈ 1 aus
1.6: Ohne Modellflächen fällt jede Sichtminderung durch Wolkenwasser auf den
Niederschlag. Die scheinbaren v_s sind also zu klein, korrigiert grob EU
0,2–0,4, D2 0,1–0,2 m/s. Gewählt für beide: 0,2. Der alte Platzhalter 1 m/s
war klar falsch (Sicht im Schnee im Median 4- bis 8-fach zu hoch).

Grenzen: Die Bodenrate erklärt die Sicht je Stunde nur schwach (mit v_s = 0,2:
EU 45 %, D2 34 % innerhalb Faktor 2; mit 1 m/s: 18 % und 10 %). Kein klarer
Temperaturtrend. Die öffentliche D2-Sicht weicht vom eigenen Server ab (s. 4).
**Mit vollständiger Rechnung inklusive Modellflächen ist der Wert nicht
geprüft**, auch nicht, ob er Wolkenwasser doppelt zählt. (Geprüft in 1.9:
Er zählt es mit; physikalisch wären es ≈ 0,6 m/s.)

### 1.7 Temperaturabhängigkeit des Subgrid-Ersatzes

Aufgeteilt nach der Temperatur auf k0 zeigt sich bei rein subskaligem Wasser
(clc > 0, gitterskaliges qc = 0; D2, trocken) ein Trend, Median
ln(calc/ICON):

| T an k0 | Median | ≤ 30 % |
|---|---|---|
| −5…0 °C (n = 61) | +0,18 | 61 % |
| 0…5 °C (n = 662) | +0,06 | 83 % |
| > 5 °C (n = 1170) | −0,02 | 90 % |

Bei Kälte dämpft ICON stärker, als ein zu qsat proportionaler Ansatz
liefert. Ob das an Eis im subskaligen Kondensat liegt (Eis-Extinktion
327,8·C gegenüber 144,7·C^0,88) oder schlicht an der Skalierung mit qsat,
lässt sich mit den wenigen Frostfällen nicht trennen. Gitterskaliges Eis
(`cloud_ice`) war in den trockenen Stunden bisher nie vorhanden.

Einfachster Ansatz: Exponent c auf qsat, q* = 5 g/kg · (qsat/5 g/kg)^c.
Gittersuche über a, b, c (`--subgrid a,b,c`): D2 optimal c = 0,25–0,5,
EU ohne klare Präferenz. Gewählt für beide: **a = 0,012, b = 2, c = 0,5**
(`SUBGRID_FIT` in `src/visibility.js`). Anteil ≤ 10 % / ≤ 30 %, mit
Regenanteil (1.6):

| | a = 0,01, b = 2, c = 1 | a = 0,012, b = 2, c = 0,5 |
|---|---|---|
| D2 trocken | 89,9 / 97,9 % | 90,3 / 98,9 % |
| D2 trocken 1–5 km | 35,8 / 83,8 % | 39,7 / 94,1 % |
| D2 trocken < 1 km | 50,7 / 91,1 % | 51,9 / 93,0 % |
| D2 trocken, T < 0 °C (n = 260) | – / 85,4 % | – / 95,4 % |
| D2 Niederschlag | 73,6 / 89,1 % | 74,3 / 90,1 % |
| EU trocken | 73,1 / 85,6 % | 73,0 / 85,9 % |
| EU trocken 1–5 km | 17,1 / 41,0 % | 18,2 / 45,2 % |
| EU Niederschlag | 61,5 / 81,7 % | 61,7 / 81,8 % |

Die Frostfälle sind bisher wenige (Oktober/Anfang November). Mit den Daten
bis 30.11. erneut prüfen (Zwischenstand 23.11.: bestätigt, s. 1.8).

### 1.8 Zwischenstand 23.11.2026

Archiv 05.10.–22.11.2026 (ohne 10.–12.10.), Variante 3, `SUBGRID_FIT`,
Niederschlag (`analyze.mjs --variants 3 --subgrid 0.012,2,0.5 --precip`).
Anteil ≤ 10 % / ≤ 30 % Abweichung von der ICON-Sicht:

| | ICON-D2 | ICON-EU |
|---|---|---|
| trocken (n = 21 994 / 19 776) | 89,2 / 98,8 % | 70,6 / 84,7 % |
| Niederschlag (n = 4310 / 6480) | 81,2 / 94,5 % | 60,1 / 80,6 % |
| Niederschlag ab 08.11. (D2 mit qr/qs/qg) | 86,0 / 95,8 % | 57,6 / 77,4 % |
| trocken < 1 km | 55,6 / 93,9 % | 15,5 / 39,6 % |
| trocken 1–5 km | 37,4 / 93,9 % | 16,9 / 47,1 % |

- **Frost bestätigt:** D2, trocken, nur subskaliges Wasser (qc = 0, clc > 0),
  T an k0 < 0 °C: n = 294, Median ln(calc/ICON) +0,005, 85 % ≤ 30 %. Der
  Exponent c = 0,5 (1.7) passt.
- **Schneeterm mit qs exakt:** D2, qs > 0 ohne Wolke auf k0–k2 (n = 6): alle
  ≤ 3 %.
- **Schnee mit Wolke (D2, qs > 0 und clc > 0, n = 114):** nur 61 % ≤ 30 %,
  Median ln(calc/ICON) +0,17, Quartile calc/ICON 1,01 / 1,18 / 1,61. Fast alle
  Fälle sind hydro-begrenzt mit gitterskaligem qc ≈ 0, clc 0,4–0,7 und T um
  0 °C (13.–22.11., Mittelgebirge und Osten). ICON braucht dort etwa doppelt
  so viel Extinktion, wie der Subgrid-Ersatz liefert; der Anteil des Schnees
  selbst ist klein. In trockenen Stunden mit gleicher clc tritt das nicht auf
  (Median ±0,04). Ursache offen.
- **Getestet und verworfen: subskaliges Kondensat als Eis.** Eisanteil
  linear von 0 bei t0 auf 1 bei t1 (t0 = 0/−2/−5 °C, t1 = −5…−40 °C,
  Eismasse × 0,5/1, c = 0,5/0,75/1), Eisteil mit 327,8·C statt 144,7·C^0,88.
  Bester Satz (t0 = 0, t1 = −40, f = 1): Median bei Schnee mit Wolke +0,17 →
  +0,11, Anteil ≤ 30 % unverändert 61 %, trocken unverändert. Erklärt den
  Fehler nicht, daher nicht übernommen.
- **Neuanpassung a, b, c** über das ganze Archiv: bestes Gitter a = 0,012,
  b = 2, c = 0,25 (D2 trocken ≤ 10 %: 88,6 → 89,0 %; Schnee mit Wolke
  unverändert). Zu wenig Gewinn, `SUBGRID_FIT` bleibt.
- **EU:** Schwachpunkt bleibt gitterskaliges qc (wir rechnen zu viel Nebel,
  Median −0,1 bis −0,2, 35–46 % ≤ 30 %), s. 1.5.
- Eigene und öffentliche D2-Sicht liegen seit 15.11. näher beieinander
  (Median |ln| 0,09, 52 % ≤ 10 %; am 08.11. ≈ 0,4). EU ist auf beiden gleich.

**Für die Anwendung:** Bei D2 mit Schneefall und tiefer, durchbrochener
Bewölkung ist die berechnete Sicht eher zu hoch (typisch 1,2-fach, im
oberen Quartil 1,6-fach). Ohne qs (EU, Schnee aus Bodenraten) streut
sie stark (n = 51, nur 18 % ≤ 30 %), eine klare Richtung gibt es nicht. (Überholt durch 1.9: Mit
vSnow 0,2 ist EU bei Schnee pessimistisch, Median 0,71; daher seit 01.12.
0,45 für EU.)

### 1.9 Schlussauswertung (Archiv 05.10.–30.11.2026)

Ausgewertet bis zum angekündigten Ende am 30.11. Das Archiv ist bis dahin
vollständig (alle Tage 24 Stationen × 24 h, Sicht durchgehend vom eigenen
Server), ohne die DWD-Störung 10.–12.10. **Stand 01.12.2026, 17 UTC:** Der
DWD liefert VIS noch (opendata.dwd.de, ICON-D2 Lauf 01.12. 15 UTC, ICON-EU
12 UTC; eigener Server hat sie eingespielt). Der Cronjob sammelt deshalb
weiter Vergleichsfälle, solange VIS kommt (Ende inzwischen eingetreten,
s. 1.10). Variante 3, `SUBGRID_FIT`, Niederschlagsersatz mit
vSnow je Modell (unten). Anteil ≤ 10 % / ≤ 30 % Abweichung:

| | ICON-D2 | ICON-EU |
|---|---|---|
| trocken (n = 26 298 / 23 867) | **88,9 / 98,5 %** | 71,6 / 85,4 % |
| Niederschlag (n = 4614 / 6997) | **79,9 / 93,3 %** | 58,5 / 79,2 % |
| trocken < 1 km | 54,1 / 92,2 % | 16,9 / 40,6 % |
| trocken 1–5 km | 35,5 / 92,3 % | 17,3 / 48,0 % |
| trocken ≥ 10 km | ≈ 100 % | 92–100 % |

Gegenüber dem Zwischenstand (1.8) stabil. Die letzte Woche (23.–30.11.,
Schneetage 26./27.11.) liegt trocken etwa gleich (D2 87 / 96 %, EU 76 /
88 %), bei Niederschlag schlechter (D2 62 / 78 %, EU 39 / 60 %), weil der
Anteil Schnee dort hoch ist.

**Frost:** D2 trocken bei k0–k2 unter 0 °C (n = 4267): 81,6 / 94,4 %, Median
calc/ICON 1,00. Bei rein subskaligem Wasser und T an k0 < 0 °C (n = 633)
78,5 % ≤ 30 %, Median 1,00, Quartile 0,92 / 1,13. c = 0,5 (1.7) bleibt.

**Schnee mit qs (D2):**

| | n | ≤ 10 % | ≤ 30 % | calc/ICON Q1 / Median / Q3 |
|---|---|---|---|---|
| qs > 0, keine Wolke auf k0–k2 | 248 | 99,6 % | 100 % | 0,99 / 1,00 / 1,01 |
| qs > 0, mit Wolke | 514 | 29,4 % | 62,6 % | 1,01 / 1,18 / 1,51 |

Der Schneeterm ist damit exakt nachgebaut; der Fehler bei Schnee mit Wolke
liegt im Subgrid-Ersatz (1.8: clc 0,4–0,7, qc ≈ 0, T um 0 °C), Ursache
weiter offen. Unsere Sicht ist dort typisch 1,2-fach, im oberen Quartil
1,5-fach zu hoch.

**vSnow geprüft.** Aus qs (k0) und gitterskaliger Bodenrate derselben
Stunde (D2, reine Schneestunden mit S ≥ 0,1 mm/h, n = 86) folgt direkt
v = S / (3,6 · C) ≈ **0,63 m/s** (Quartile 0,45 / 0,85; bei S ≥ 0,5 mm/h
0,76, darunter 0,52; ohne klaren Temperaturtrend). Der Wert 0,2 aus 1.6 ist
also kein physikalischer, er deckt das fehlende subskalige Wolkenwasser bei
Schneefall mit ab (die in 1.6 vermutete Doppelzählung). Median calc/ICON in
Stunden mit Schnee-Bodenrate, nur Ersatz (D2 ohne qs der Flächen):

| vSnow [m/s] | 0,2 | 0,3 | 0,45 | 0,6 |
|---|---|---|---|---|
| ICON-EU (n = 230) | 0,71 | 0,89 | **1,04** | 1,12 |
| ICON-D2 ohne qs (n = 106) | **1,11** | 1,28 | 1,44 | 1,56 |
| zum Vergleich D2 mit qs | 1,55 | | | |

Die Trefferquote ändert sich kaum (EU 30–34 %, D2 30–43 % ≤ 30 %), es
verschiebt sich nur die Richtung des Fehlers. Warum EU mehr v braucht als
D2, ist offen (vermutlich gleiche Ursache wie in 1.5, EU ist bei
gitterskaligem qc zu neblig). **Entscheidung 01.12.2026: vSnow je Modell**,
jeweils im Median neutral gegen die ICON-Sicht: ICON-EU 0,45, alle übrigen
(ICON-D2 ohne qs, d. h. Fallback-Server; ICON Global ungeprüft) 0,2
(`VSNOW_BY_MODEL`, `precipFitFor()` in `src/visibility.js`). Die Apps
übergeben dafür das Modell (s. 2). Mit qs (D2 auf dem eigenen Server) spielt
vSnow keine Rolle.

Schnee bleibt die schwächste Stelle: Mit oder ohne qs liegen nur 30–60 %
der Schneestunden innerhalb 30 % der ICON-Sicht.

**Eigene und öffentliche Sicht:** EU bis zuletzt auf beiden Instanzen gleich;
D2 näherte sich ab Mitte November an (s. 1.8), passt aber nicht exakt.

### 1.10 Zwischenstand 20.12.2026: VIS beendet, Vergleich mit METAR

**ICON-VIS ist weg.** Letzte archivierte Stunde: ICON-D2 05.12. 03 UTC,
ICON-EU 06.12. 23 UTC. Danach enthält das Archiv lückenlos die
Eingangsgrößen und METARs, aber keine Modellsicht mehr. In den zusätzlichen
VIS-Stunden ab 01.12. fiel kein Schnee; die Schneetage 08.–14.12. haben
keine ICON-Referenz. Die Auswertung von Schnee und vSnow gegen ICON (1.9)
ist damit abgeschlossen.

Letzte VIS-Stunden (≤ 10 % / ≤ 30 % Abweichung):

| | ICON-D2 | ICON-EU |
|---|---|---|
| trocken ab 01.12. (n = 2266 / 3302) | 82,2 / 98,5 % | 59,3 / 79,5 % |
| trocken, ganzes Archiv (n = 28 588 / 27 193) | 88,4 / 98,5 % | 70,1 / 84,6 % |
| Niederschlag, ganzes Archiv (n = 4724 / 7127) | 79,7 / 93,5 % | 58,7 / 79,5 % |

**Gegen METAR** (`tools/vis-archive/compare-metar.mjs`; volle Stunde
± 15 min, Sicht auf 10 km begrenzt). Der rohe Vergleich misst vor allem den
Vorhersagefehler des Modells. Deshalb zusätzlich nur „passende“ Stunden:
T ± 1,5 K, Taupunktdifferenz ± 1 K, Wind ± 5 kt, gleiche Niederschlagsart.
Nebel, Dunst und Wolkenuntergrenze sind bewusst kein Kriterium, sie hängen
direkt an der Sicht und würden das Ergebnis vorwegnehmen. Sicht < 5 km:

| | alle: n | POD / FAR [%] | Bias | passend: n | POD / FAR [%] | Bias |
|---|---|---|---|---|---|---|
| D2, ICON-Sicht (mit VIS) | 22 404 | 68 / 54 | 1,46 | 14 091 | 76 / 50 | 1,54 |
| D2, eigene (mit VIS) | 22 404 | 68 / 54 | 1,48 | 14 091 | 77 / 51 | 1,56 |
| D2, eigene (ohne VIS) | 5814 | 73 / 48 | 1,40 | 3483 | 80 / 45 | 1,45 |
| EU, ICON-Sicht (mit VIS) | 23 157 | 56 / 59 | 1,36 | 12 025 | 66 / 54 | 1,42 |
| EU, eigene (mit VIS) | 23 157 | 59 / 58 | 1,41 | 12 025 | 69 / 52 | 1,45 |
| EU, eigene (ohne VIS) | 5401 | 71 / 54 | 1,56 | 2762 | 83 / 49 | 1,62 |

**Einordnung: METAR taugt nicht zum Kalibrieren der Formel.** Mit dem Filter
steigt die Trefferquote, Fehlalarme und Bias bleiben aber fast gleich. Die
Größen, von denen die Sicht abhängt (Wolkenwasser, Schnee- und Regengehalt
am Boden), werden nicht gemessen; ein Fehler dort lässt sich nicht von einem
Fehler der Formel trennen. T und Td sind zudem nur ganzzahlig gemeldet.
Brauchbar sind nur zwei Aussagen:

- Eigene und ICON-Sicht schneiden in denselben Stunden gleich gut ab. Der
  Modellfehler ist dort für beide derselbe.
- Als Kontrolle der Vorhersage insgesamt, z. B. ob nach einer Umstellung von
  Modell oder Server etwas grob kippt.

**Schnee:** In passenden Stunden liegt die eigene Sicht im Median beim
0,4- bis 0,6-Fachen der gemeldeten (je 68–84 Stunden von 3–6 Tagen). Aus dem
genannten Grund ist das kein Beleg für oder gegen einen vSnow-Wert; vSnow
bleibt wie gegen ICON bestimmt (1.9).

## 2. Anwendung

`src/visibility.js` (`meteokit/visibility`):

- `visibilitySeries(col, { rain, snowfall }, { lat, lon, model })` – Sicht je Stunde
  (m) für eine Säule im Format von `fetchColumn()` (column.js). Wendet
  Variante 3, den Subgrid-Ersatz (`SUBGRID_FIT`) und den Niederschlags-
  ersatz an; die Rate zur Zeit i ist min(`rain[i]`, `rain[i+1]`). Gibt außer
  `vis` auch `visRh`, `visHydro` und `limitedBy` zurück. NaN, wo Eingänge
  fehlen. `model` (z. B. `"icon_eu"`) wählt die Ersatzparameter je Modell
  (`precipFitFor()`, derzeit nur vSnow, 1.9); ohne Angabe gelten die Werte
  für D2. `diagnoseVisibility(levels, { …, model })` ebenso.
- `visibilityRequestVars(nLevels, modelKey)` und `columnFromHourly(hourly,
  nLevels)` für Apps, die Modellflächen selbst abrufen: liefern die nötigen
  Variablennamen (20 unterste Flächen × 9 Felder, für ICON-D2 dazu 9 für
  qr/qs/qg; außerdem `rain`, `snowfall` abfragen) bzw. bauen daraus die Säule.
  `precipLevelVars(nLevels, modelKey)` liefert nur die qr/qs/qg-Namen, damit
  Apps bei einem Server ohne diese Felder ohne sie wiederholen können
  (`fetchColumn`, `fetchVisibility` tun das selbst).
- `iconVisibility()` – die nackte Routine für eine Stunde, für Auswertungen.

**Sparsame Abfrage für den Color State** (`src/colorstate.js`,
Dronecast-Wolkenlayer): In die Sicht gehen nur die untersten drei Flächen
vollständig ein, dazu T, p, q der obersten Fläche unter 540 m (k950). Zusammen
mit dem Bedeckungsgrad bis über 2500 ft (Basis, darüber BLU) ergibt das
dieselbe Klasse: geprüft 2026-12-20 an 10 608 Werten ICON-D2 und 17 280
ICON-EU, ein Drittel der Punkte in den Alpen. Die Sicht selbst weicht höchstens
0,9 % ab (Wolkenwasser/-eis auf k950 fehlt in θv). Ein Test vergleicht beide Wege.

Benötigt werden bei ICON-D2 die untersten 20 Modellflächen (bis über 540 m
über Grund auch über den Alpengipfeln, dort sind bis zu 19 nötig; bis
2026-11-08 waren es 13, bis 2026-12-20 15, womit an 8 von 144 geprüften
Alpenpunkten die Sicht fehlte). ICON-EU und ICON Global kommen mit 13 bzw. 14
aus; `visLevelCount(modelKey)` nennt die Zahl je Modell für Abrufe vieler
Punkte. Fehlen höhere Flächen, wird mit denen bis zur
ersten Lücke gerechnet. Quelle ist der eigene Server; die öffentliche
Open-Meteo-Instanz hat keine Modellflächen.

Güte gegen die ICON-Sicht, alle Stunden 05.10.–30.11.2026 ohne 10.–12.10.
(Einstellungen der Anwendungsschicht, vSnow je Modell; Stand 01.12.),
Anteil in derselben Sichtklasse wie ICON:

| | < 1 km | 1–5 km | 5–10 km | ≥ 10 km | ≤ 30 % Abweichung |
|---|---|---|---|---|---|
| ICON-D2 (n = 30 912) | 95 % | 93 % | 87 % | 100 % | 96,4 % |
| ICON-EU (n = 30 864) | 78 % | 77 % | 51 % | 98 % | 82,5 % |

(Bis 07.11., n ≈ 17 600: D2 97 / 93 / 85 / 100 %, 97,9 %; EU 77 / 75 / 48 /
99 %, 85,2 %. Der Rückgang bei ≤ 30 % kommt von den Schneestunden.)

**Grenzen:**

- Die Werte gelten für die Modell-Gitterzelle (Abruf mit `elevation=nan`).
- Die Einschätzung des DWD-Flugwetterdienstes, dass die ICON-Sichtfelder
  nicht geeignet sind, Sichtweiten nach VFR/SERA vorherzusagen, gilt für
  diese Nachbildung genauso. Sie bildet das Modellverhalten nach, nicht die
  wahre Sicht.
- ICON-EU trifft schlechter (vermutete Ursache s. 1.5).
- Schnee ist die schwächste Stelle: mit qs (D2) bei Wolke typisch 1,2-fach
  zu hohe Sicht, ohne qs (EU) nur im Median neutral, Streuung groß (1.9).
  Frost ist mit rund 4000 Stunden geprüft (1.9).
- ICON Global: nicht kalibriert (lieferte nie VIS). Die Routine ist dieselbe,
  ob ICON Global sie auch so rechnet, ist offen.

Tests: `npm test` (`test/visibility.test.mjs`, u. a. der Brocken-Fall als
feste Testdaten in `test/fixtures/vis-brocken-d2.json`).

**GRAMET** (seit 2026-11-08): `gramet/grid.js` rechnet `surface.visibility`
mit `gridVisibility()` aus dem fertigen Gitter (Punkt- und Pfadmodus,
Kern `diagnoseVisibility()`), ohne Rückfall auf das DWD-Feld. Die Raten
kommen aus dem Oberflächenabruf (`rain` neu in `SURFACE_OPTIONAL`,
`snowfall`), je Spalte als min(Stunde bis t, Stunde ab t). Sichtzeile,
FG/BR/HZ-Diagnose (`hazards/fog.js`) und Dunstschleier nutzen damit die
eigene Sicht, auch für ICON Global. Probelauf live 2026-11-08 (48 h):
EDDM D2 100 %, Brocken D2 94 %, Graz EU 67 % der Stunden innerhalb 30 % der
ICON-Sicht.

`clouds.js` `classifyFog()`/`colorState()` und `briefing.js` bekommen die
Sicht von der aufrufenden App. **Dronecast** (droneforecast, seit
2026-11-08) übergibt dort die eigene Sicht: Punktvorhersage über
`fetchVisibility()` (column.js, schlanker Abruf der 20 untersten Flächen +
`rain`, `snowfall`), Wolken-Layer/Color State über einen Zusatzabruf je
Kartenchunk und `visibilitySeries()`; beides ohne Rückfall auf das
DWD-Feld. Browsertest 2026-11-08 (EDDM, D2): Punktvorhersage 21 Uhr Ortszeit
2,0 km (eigene Rechnung 1968 m, ICON 2360 m), Color-State-Fläche um EDDM
passend YLO.

Seit 01.12. übergeben `fetchVisibility()`, `gridVisibility()` (GRAMET),
Dronecast (Wolken-Layer, `model.apiModel`), DZMaster (`modelKey`) und
IDSSEML (`levelVisibilityFromHourly(…, modelKey)`, Kopie von
`visibility.js` nachgezogen) das Modell an die Sichtdiagnose, damit ICON-EU
vSnow 0,45 bekommt. 3DWx rechnet nur ICON-D2 und braucht das nicht.

Andere Apps, die `fetchSurface()` nutzen und `visibility` daraus lesen,
bekommen bis 30.11. noch das DWD-Feld und danach nichts; sie müssen wie
Dronecast auf `fetchVisibility()` umgestellt werden.

**3DWx** (seit 2026-11-08): `src/haze.js` `visibilityAt()` rechnet die Sicht
je Modellzelle (3321 Punkte, ~20 ms je Stunde) mit `diagnoseVisibility()`
aus den untersten 15 Leveln; Feuchte, Wind und Wolkenfelder dieser Level
reisen im ersten Abruf jeder Stunde mit, `rain`/`snowfall` im
Oberflächenabruf. Ohne Rückfall auf das DWD-Feld. Gegen die
meteokit-Punktfunktion an Einzelpunkten auf etwa 1 % gleich. Die
Spezifikation der Server-Vorverarbeitung (3DWx `docs/VORVERARBEITUNG.md`)
sieht die Berechnung ab 01.12. im `haze`-Job vor.

**DZMaster** (Repo `upper_winds_open_meteo`, `src/core/modelLevelManager.js`,
seit 2026-11-08): Die Sicht steht in der Wettertabelle und im Export
„Wetterbriefing“. Für ICON-D2, -EU und -Global lädt DZMaster ohnehin
Modellflächen vom eigenen Server; ein paralleler Abruf
(`visibilityRequestVars` + `rain`, `snowfall`, `elevation=nan`, gleiche
Serverkette) liefert die Säule für `visibilitySeries`, `visibility` wird
nicht mehr angefragt, ohne Rückfall. Getrennter Abruf, weil die Level-Abfrage
Wind in m/s holt. Scheitert der Modellflächen-Pfad und DZMaster fällt auf die
Druckflächen der öffentlichen Instanz zurück, kommt die Sicht dort für ICON ab
01.12. leer; ebenso für `icon_seamless`. Andere Modelle (ECMWF, GFS, …)
behalten ihre Open-Meteo-Sicht.

### 2.1 IDSSEML und IDSSE

**IDSSEML** (Repo `IDSSE-METOC`, Branch `feature/michael-datasource`):
holt Oberflächenfelder und Modellflächen (Wolkenbedeckung, Höhe) schon
vom eigenen Server, für viele Punkte je Anfrage. Für die Sicht kommt ein
weiterer Abruf mit `visibilityRequestVars()` dazu (wie der bestehende
Wolken-Abruf), dann `columnFromHourly()` + `visibilitySeries()` je Punkt.
IDSSE-METOC hat keinen Bundler und bindet meteokit-Module als Kopien ein
(wie `clouds.js`, `apifetch.js`); nötig sind Kopien von `visibility.js` und
`astro.js` (beide ohne weitere Abhängigkeiten). **Eingebaut am 2026-11-08**
(IDSSE-METOC `e5ccd70`, Hülle `docs/levelVisibility.js`), ohne Rückfall
auf das DWD-Feld; als erster Testfall vor GRAMET und Dronecast. Bei
Änderungen an `src/visibility.js` die Kopie dort nachziehen.

**IDSSE** (Branch `main`, Druckflächen der öffentlichen Instanz): nicht
sinnvoll umsetzbar. Die öffentliche Instanz hat weder Wolkenwasser noch
Wolkenbedeckung in Bodennähe; Nebel und Dunst unter 5 km hängen aber genau
daran. Gemessen am Archiv mit nur Feuchte, Wind und Regen (Wolkenwasser und
-bedeckung auf null gesetzt), Anteil in derselben Sichtklasse wie ICON:
< 1 km **0 %** (D2 und EU), 1–5 km 26 % bzw. 22 % (mit Modellflächen: 97 %
und 93 % bzw. 77 % und 76 %). Empfehlung (2026-11-08): Sicht in IDSSE nach
dem 30.11. entfallen lassen bzw. den Branch aufgeben.

## 3. Verfügbarkeit der ICON-Eingänge über Open-Meteo

| ICON-Eingang | verfügbar? | Umsetzung |
|---|---|---|
| T, p, qv untere Flächen | ja (`temperature_`, `pressure_`, `specific_humidity_level{N}`) | direkt |
| qc, qi untere drei Flächen | nur gitterskalig (`cloud_water_`, `cloud_ice_level{N}`) | subskaliger Anteil empirisch aus `cloud_cover_level{N}` (1.5, 1.7) |
| qr, qs, qg | ICON-D2 ja seit 2026-11-09 (`rain_water_`, `snow_water_`, `graupel_water_level{N}`, g/kg); ICON-EU nein | D2 direkt, sonst aus Bodenraten `rain`, `snowfall` (1.6) |
| u, v auf nlev und nlev−2 | ja (`wind_u/v_component_level{N}`, km/h) | direkt |
| θv auf k950 | aus T, p, qv | direkt |
| ρ | aus p, T, qv | direkt |
| cos Sonnenzenit | aus Ort und Zeit | `sunAltitude()` (astro.js) |

## 4. Offene Punkte

- **ICON-VIS ist beendet** (D2 05.12., EU 06.12.2026, s. 1.10). Das Archiv
  ist seit 20.12. abgeschlossen (Cronjob abgeschaltet, Daten bleiben). METARs eignen sich nur als grobe Kontrolle
  der Vorhersage, nicht zum Kalibrieren der Formel (1.10).
  Ob `SUBGRID_FIT` und vSnow nach der Umstellung des eigenen Servers auf
  natives ICON gelten, lässt sich nicht mehr gegen ICON-VIS prüfen, nur noch
  gegen METAR/SYNOP (Eingangsdaten dafür von Hand holen, `tools/vis-archive/README.md`).
- ~~`qr`, `qs`, `qg` auf Modellflächen~~ (seit 2026-11-09 für D2, s. 1.6).
  Schnee geprüft (1.8, 1.9): Schneeterm exakt, bei Schnee mit tiefer,
  durchbrochener Bewölkung bleibt D2 etwa 1,2-fach zu hoch (Subgrid-Ersatz,
  Ursache offen; Eis als Erklärung getestet und verworfen). Das Subgrid-Wolkenwasser (1.5) bleibt ein Ersatz,
  `qc_dia`/`qi_dia` auf Flächen gibt es in den Open-Data nicht; ein exakter
  Nachbau ist daher auch damit nicht möglich.

- ~~ICON-D2 ab 08.11.2026 06 UTC schlechter~~ (geklärt 08.11.): Kein
  Datenfehler, sondern unterschiedliche Verfügbarkeit auf Open-Meteo. Die
  Oberflächenfelder (samt `visibility`, `rain`, `snowfall`) eines neuen Laufs
  sind früher eingespielt als die Modellflächen. Wer kurz nach einem Lauf
  abfragt, bekommt VIS und Bodenraten aus dem neuen und die Flächen aus dem
  alten Lauf. Im Live-Vergleich am 08.11. mit den aktuellen Stunden ergab das
  den scheinbaren Einbruch (≤ 10 %: 87 % → 50 %) und für dieselben Termine
  unveränderte Flächenwerte trotz neuer ICON-VIS. Später passten beide wieder
  (EDDM 08.11. 16 UTC 19014 vs. 18980 m).
  - **Archiv nicht betroffen:** Der Cronjob schreibt nur abgeschlossene
    Vortage, frühestens 04:30 UTC des Folgetags, und holt jeden Tag dreimal
    (`--past-days 3`, der spätere Abruf ersetzt den früheren). Für
    Vergleiche also nur Stunden nehmen, deren Läufe sicher vollständig
    eingespielt sind.
  - **In den Apps:** Kurz nach einem neuen Lauf können Bodenregen/-schnee und
    Modellflächen aus verschiedenen Läufen stammen. Das ist ein kleiner,
    vorübergehender Effekt und betrifft nur den Niederschlagsanteil der Sicht.
- ~~Operationelle Einstellung von `itune_vis_diag`~~: Variante 3 für D2 und
  EU (1.4).
- `cloud_water_level{N}` auf dem Server ist gitterskaliges QC (1.4).
  Subskaliges Wolkenwasser: empirischer Ersatz aus der Wolkenbedeckung (1.5),
  mit abgeschwächter qsat-Abhängigkeit für Frost (1.7). Schlussauswertung
  (1.9): Frost bestätigt; offen bleibt der Fehler bei Schneefall mit
  mittlerer clc (1.8, 1.9).
- `qr`, `qs`, `qg`: zunächst bewusst nicht geholt (Entscheidung 2026-11-08,
  ein Verfahren für beide Modelle), am 09.11. dann doch für D2 aufgenommen,
  nachdem Michael sie anbot; s. 1.6.
- Ob die Routine sich zwischen dem beim DWD laufenden Stand und icon-2026.10
  unterscheidet. Die Release Notes von icon-2026.04 nennen eine Überarbeitung
  der Sicht- und Ceiling-Diagnose „to better match SYNOP observations“.
