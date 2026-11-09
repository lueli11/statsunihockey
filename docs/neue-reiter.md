# Neue Reiter

Stand 25.09.2026. `erweiterungen.md` ist abgearbeitet. Fast alles dort hat
bestehende Seiten ergänzt, also Spalten, Blöcke und Kennzahlen. Dieses Dokument
fragt etwas anderes: **Welche Seiten fehlen?**

Grundlage sind die Daten, die schon in der Datenbank liegen (`Game`,
`GameEvent`, `League`, `ClubHistory`, sieben Saisons `Player`). Upstream-Endpunkte,
die niemand geprüft hat, kommen nur dort vor, wo sie ausdrücklich als ungeprüft
markiert sind.

---

## Der Befund zuerst

Die Navigation hat vier Reiter: **Suche, Rankings, Team Stats, Vergleich**. Alle
vier drehen sich um Spieler oder um Saisonsummen. Seit B2 und B3 liegen aber
**1777 Partien mit 32'698 Ereignissen** in der Datenbank. Sichtbar sind sie
heute nur als Bilanzblock und als Torschützenliste auf der Teamseite. **Eine
einzelne Partie hat keine eigene Seite.**

Das ist die grösste Lücke. Wer sich für Unihockey interessiert, fragt am
Wochenende zuerst "Wie hat X gespielt?" und erst danach "Wer führt die
Skorerliste an?". Die Seite beantwortet heute nur die zweite Frage.

Die zweite Lücke ist kleiner: Ein Verein hat keine eigene Seite, nur seine
einzelnen Teams. `/teams/[id]` setzt den Vereinsnamen als Überschrift, zeigt
aber nur ein einziges Team.

---

## Zwei Voraussetzungen, bevor irgendein Reiter Sinn ergibt

### V1. Spiele und Ereignisse in den nächtlichen Schedule · S · **erledigt 26.09.2026**
Zwei Dokploy-Schedules, 04:30 und 05:00 Zürcher Zeit, Details in `betrieb.md`.
Der erste Spiele-Lauf wurde von Hand ausgelöst und hat mit `202` angenommen.

Der Spiele-Sync (`?games=1`) und der Ereignis-Sync (`?events=1`) laufen **nur
von Hand** (`betrieb.md`, Abschnitt Spiele-Sync). Ein Reiter "Spiele" zeigte
damit die Resultate vom Tag, an dem zuletzt jemand daran gedacht hat.

Nötig sind zwei weitere Dokploy-Schedules nach dem vollen Sync, zeitlich
versetzt. Alle drei teilen sich ein Schloss, und ein paralleler Aufruf bekommt
`409`. Ungefähr so:

| Zeit | Aufruf |
|---|---|
| 04:00 | voller Sync (besteht) |
| 04:30 | `?games=1` |
| 05:00 | `?events=1` |

Die Fünf-Minuten-Grenze von Dokploy ist kein Problem: Die Route antwortet
sofort mit `202`, und der Lauf geht im Container weiter. Die
Verbindungsabbrüche, die den Spiele-Sync am 21.09. zerlegt haben, waren ein
ARP-Konflikt auf der VIP und sind behoben (`ac3d73c`). Zu prüfen ist das
trotzdem am `SyncRun` der ersten Nacht und nicht durch die Annahme, dass es
schon klappt.

### V2. `swissId` als eigene Spalte in `Player` · S
Heute steckt die Personen-ID in der zerlegten `apiId` (`ps-<saison>-<id>`).
Alles, was **eine Person über mehrere Saisons** verfolgt, braucht deshalb
entweder JS-Extraktion (geht bei einem Kader mit 25 Zeilen) oder Raw-SQL mit
`split_part` (geht bei allen 10'000 Zeilen, aber nicht gut).

Eine Spalte, gefüllt vom Sync, mit Index. Daran hängen drei Dinge:
**Transfers** (unten), **Rekorde** (unten) und der offene **Lizenzfilter** aus
A2. Den Aufwand für die Spalte bezahlt man einmal und nutzt ihn dreimal.

**Erledigt am 21.10.2026, zusammen mit R3.** `Player.swissId` mit Index
`(swissId, season)`, per `db push` eingespielt. Gefüllt wird sie von
`fillSwissIds()` am Ende jedes vollen Syncs: ein einziges UPDATE aus der
`apiId`. Kein Feld im Upsert, damit auch der Altbestand und `scripts/sync.mjs`
abgedeckt sind.

**Dabei kam ein Datenfehler heraus, der alle vergangenen Saisons betraf.** In
`Player.clubName` stand für jede Saison der **heutige** Verein. Ursachen, an der
API geprüft:
- Die Topscorer-Liste einer vergangenen Saison nennt in der Vereinsspalte den
  heutigen Verein, verlinkt aber das damalige Team. Für Elia Seiler 2024/25
  steht dort „Floorball Thurgau“ mit der Team-ID von GC.
- `/teams/<id>/players?season=2024` ignoriert die Saison und liefert den
  heutigen Kader. Er überschrieb Team und Verein.

Folge: Von 824 Vereinswechseln 2024 auf 2025, die unihockeystats.ch kennt, sah
`Player` nur 56. Betroffen waren auch „Vorsaison“ und „neu“ auf der Teamseite
(A1) und der Werdegang (C6). Behoben in `lib/sync.ts`:
- `teamsDerSaison()` baut die Zuordnung Team → Verein über `/clubs` und
  `/teams?mode=by_club`. Die Topscorer-Liste nimmt Verein und `clubId` von dort.
- Für vergangene Saisons ergänzt der Kader nur noch Nummer, Position,
  Strafminuten und Jahrgang. Er schreibt nur Zeilen, deren Team die
  Topscorer-Liste belegt, und legt keine neuen an.

Alle Saisons von 2020 bis 2026 sind am 21.10.2026 neu gezogen. Danach hat jede
Zeile eine `clubId`. Die Wechsel je Saison: 2024/25 779, 2025/26 1320,
2026/27 915. **Nicht zurückdrehen und keinen alten Sync auf vergangene Saisons
loslassen**, sonst steht wieder überall der heutige Verein.

**Der Lizenzfilter aus A2 bleibt trotz V2 ungebaut** (geprüft 21.10.2026). Der
Join ginge jetzt, aber `PlayerLicense` deckt 2025 nur 6 % der Spieler ab und
2026 keinen einzigen. Ein Filter zeigte also nicht „alle mit Lizenz X“,
sondern „die wenigen mit einem Eintrag“. Zahlen und der Weg über
`/players/<id>` stehen in `erweiterungen.md`, A2. Von den drei Dingen, die an
V2 hängen, trägt die Spalte damit zwei.

**Nachtrag 21.10.2026: Die Kaderliste ignoriert `?season` nur zur Hälfte.**
An Tigers Langnau geprüft (`?season=2024`, `2025`, `2026` und ohne): Die
Personen, ihre Nummern und Positionen sind immer die heutigen. Tore, Assists,
Punkte und Strafminuten ändern sich dagegen mit der Saison, sie liegen aber
über denen der Topscorer-Liste (vermutlich mit Cup und Playoffs) und hängen
wohl nicht am Team. Für vergangene Saisons heisst das: Jahrgang stimmt,
Strafminuten gehören zur richtigen Saison, Nummer und Position sind die
heutigen und stimmen nur, solange sie sich nicht geändert haben. Nicht
geändert, nur festgehalten.

### V3. Saisons 2016 bis 2019 · S · **erledigt 21.10.2026**
unihockeystats.ch führt „Meiste Skorerpunkte je Saison“ ab 2016/17, hier
beginnt alles mit 2020/21. Am 21.10.2026 ohne Token an der API geprüft, ob
dieselben drei Quellen wie für 2020 auch 2016 bis 2019 liefern:

| Saison | Vereine | Teams (hochgerechnet) | Listen mit Zeilen | Topscorer-Zeilen | Personen |
|---|---|---|---|---|---|
| 2016 | 398 | 2194 (gezählt) | 4 von 46 | 1057 | 1051 |
| 2017 | 390 | ca. 2320 | 4 von 46 | 1117 | 1109 |
| 2018 | 394 | ca. 2340 | 4 von 46 | 1200 | 1193 |
| 2019 | 386 | ca. 2300 | 4 von 46 | 1200 | 1195 |
| 2020 zum Vergleich | 377 | ca. 2240 | 4 von 46 | 1134 | 1097 |

- **`/topscorers/su`**: gefüllt sind nur Herren und Damen NLA und NLB, wie
  2020 bis 2022. Die übrigen 42 Listen antworten mit 200 und ohne Zeilen.
  Spieler- und Team-ID stehen in jeder Zeile, die Spalten wie heute.
- **`/clubs` und `/teams?mode=by_club`** liefern auch für 2016. Team-IDs
  bleiben über die Saisons gleich (Wiler 429494, GC 429485). Alle 24 gezielt
  geprüften Team-IDs aus den Listen 2018 lagen im damaligen Verein. Nötig ist
  die Zuordnung auch hier: Bei 51 % der Zeilen 2018 nennt die Vereinsspalte
  den heutigen Verein.
- **Die Kaderliste** antwortet ohne Token für 2016 bis 2021 mit 500
  (NLA/NLB) oder 400. Mit Token meldete der Lauf für 2020 und 2021 am
  21.10.2026 je 438 Zeilen. Das ist der heutige Kader, er ergänzt nur Zeilen
  mit gleichem Team (Nachtrag zu V2).

Umfang: rund **4550 neue Zeilen** in `Player`, etwa 1200 Personen, die es
bisher nicht gab. Dazu 46 `League`-Zeilen je Saison, von denen nur vier
Spieler haben.

**2016 lokal gemessen**, mit dem heutigen Sync gegen eine lokale Postgres
(nicht gegen die Produktion): 142 s, 398 Vereine, 2194 Teams, 1051 Zeilen,
alle mit `clubId`, Liga und `swissId`. An der Spitze Billy Nilsson, Zug
United, 66 Punkte (unihockeystats.ch: 87, mit Playoffs). 25 Zeilen bekamen
Nummer, Position und Jahrgang aus dem heutigen Kader. Für alle vier Saisons
also **rund 10 Minuten**, etwa 2700 Anfragen je Saison, die meisten an die
Kaderliste.

Gezogen am 21.10.2026 zwischen 11:52 und 11:59 UTC, je Saison ein voller Lauf
**mit dem heutigen Sync** (`POST /api/sync?season=2016`, dann 2017 …),
nacheinander und jeweils bis zum Ende im `SyncRun`. Vorher geprüft: keine
Zeilen mit `season < 2020`, der Lauf räumte also nichts ab. Je Lauf 91 s.

| Saison | Zeilen | mit `clubId` | mit Liga | mit `swissId` |
|---|---|---|---|---|
| 2016 | 1051 | 1051 | 1051 | 1051 |
| 2017 | 1109 | 1109 | 1109 | 1109 |
| 2018 | 1193 | 1193 | 1193 | 1193 |
| 2019 | 1195 | 1195 | 1195 | 1195 |

Genau die Zahl der Personen aus der Vorabprüfung.

Was sich danach von selbst ändert: „Meiste Punkte je Saison“ beginnt 2016/17,
die Karriere-Rekorde zählen vier Saisons mehr, und der Hinweis „Erfasst ab …“
nennt 2016/17, weil `erfasstText()` die erste Saison aus den Daten nimmt.
„bis 2022/23 nur die obersten zwei Ligen“ stimmt auch für 2016 bis 2019.
`/transfers` bekommt die Saisons 2017 bis 2020.

Grenzen:
- **Fusionen erscheinen als Transfers**, weil der Abgleich über `clubId`
  läuft: Kloten-Bülach Jets (Verein 45208) wurden zu Kloten-Dietlikon Jets
  (463785). Wann genau, ist nicht geprüft.
- Je Saison stehen 5 bis 8 Personen in zwei Listen, die später abgefragte
  überschreibt die erste (R6).
- Wie alle Saisons nur Qualifikation, keine Playoffs (R5, Karriere-Rekorde).

---

## Die Reiter, nach Bedarf geordnet

### R1. Spiele · M · **erledigt 26.09.2026**
Gebaut: `/spiele` (Woche, gruppiert nach Tag und Liga, Filter als GET-Formular)
und `/spiele/[id]` (Torfolge mit Verlaufsgrafik, Strafen, beste Spieler,
Direktvergleich). Die Resultat-Chips der Teamseite verlinken auf die Partie,
die Sitemap führt alle Partien.

Beim Bau aufgefallen:
- **Keine Partie hat eine Anstosszeit** - `playedAt` steht überall auf 00:00.
  Die Seiten zeigen nur das Datum. Der Parser liest die Uhrzeit nach einem
  Zeilenumbruch; offenbar liefert der Upstream sie anders. **Geklärt am
  21.10.2026, siehe „Spielplan“ unten.**
- **"Eigentor 1:0" läuft unter `typ = sonstiges`.** Die Torfolge erkennt Treffer
  deshalb am Spielstand, nicht am Typ, und die Seite des Treffers an der
  Standänderung statt am Teamnamen.
- Das Fenster endet am jüngsten Spieltag in der Datenbank, nicht am heutigen
  Datum - sonst wäre die Seite unter der Woche leer.

Die ursprüngliche Planung:

**`/spiele`**: Resultate der letzten sieben Tage, gruppiert nach Tag, mit Filter
nach Liga. Jede Zeile verlinkt auf die Partie.

**`/spiele/[id]`**: der Matchbericht.
- Resultat, Datum und die beiden Teams (verlinkt)
- **Torfolge** mit Minute, Schütze, Vorlage und Zwischenstand. Alles liegt in
  `GameEvent` (`minute`, `spieler`, `assist`, `standHeim`, `standGast`).
- **Strafen** und **bester Spieler** je Team, `typ = 'strafe' | 'bester'`
- **Spielstand-Verlauf** als kleines SVG, im selben Stil wie
  `Karrierekurve.tsx`. Die Drittelgrenzen stehen ebenfalls in den Ereignissen.
- **Direktvergleich**: frühere Partien derselben Paarung. Das ist eine einzige
  Abfrage auf `Game` (die Head-to-Head-Auswertung aus B2 hat damit ihren Platz).

Mit dem Spiele-Reiter bekommt die Seite einen Grund, jede Woche wiederzukommen,
statt einmal pro Saison. Er macht auch 1777 Seiten mit echtem Inhalt für die
Sitemap sichtbar.

**Grenzen:**
- Die Schützen sind Namen, keine Personen (B3). Ein Link aufs Spielerprofil
  wäre Namensheuristik, deshalb gibt es keinen. Das steht so auf der Seite.
- Der Liga-Filter auf `/spiele` braucht die Liga je Partie, und die hat `Game`
  nicht. Als Behelf taugt: Beide Teams haben Spieler mit derselben `leagueId`.
  Das schliesst Cup-Partien zwischen zwei Teams derselben Liga fälschlich ein.
  Das ist selten und vertretbar, muss aber benannt sein.

**Zweiter Schritt, nicht jetzt: Terminliste.** `parseGameRows` wirft Zeilen ohne
Resultat bewusst weg. Für "nächste Runde" müssten `homeGoals`/`awayGoals`
nullable werden, und die Bilanz müsste sie aktiv ausfiltern. Das kommt erst,
wenn R1 läuft und jemand danach fragt.

**Spielplan · erledigt 21.10.2026**, mit Schema und Neuzug der Spiele 2026.
`/spiele` hat zwei Ansichten: „Resultate“ wie bisher und „Spielplan“
(`?ansicht=plan`, Woche ab dem nächsten Spieltag, `ab=` blättert). Kommende
Partien stehen mit Anstosszeit, die Spielseite zeigt sie ohne Resultat, mit
Direktvergleich.

Warum `playedAt` überall 00:00 war, an der echten Antwort geprüft: Zelle 0
kommt als `["12.09.2026", "19:00"]`, Datum und Zeit als zwei Einträge. Der
Parser las nur `text[0]`. Die Testdaten hatten `"12.09.2026\n19:00"` in einem
Eintrag, ein Format, das der Upstream nie liefert; deshalb blieb der Test grün.

Dabei kam ein zweiter, grösserer Fehler heraus: **Die Spieleliste ist
geblättert**, zehn Partien je Seite, und der Sync holte nur die Standardseite.
Das ist die Seite mit der nächsten Partie ab heute, bei einer abgeschlossenen
Saison die letzte. In der laufenden Saison fiel das kaum auf, weil jede Partie
einmal auf der aktuellen Seite stand. **Bei den nachträglich gezogenen
Saisons 2023 bis 2025 fehlt aber alles vor den letzten zehn Partien je Team**:
In der Datenbank beginnt 2025 erst am 14.11.2025, 2024 am 22.11. und 2023 am
18.11.; die Woche ab dem 17.11.2025 hat 7 Partien statt 216. Auch 2026 fehlen
rund 70 gespielte Partien aus der Zeit vor dem ersten nächtlichen Lauf.
`games_per_page=100` holt die Saison eines Teams in einer Anfrage (gemessen
höchstens 37 Partien) und umgeht damit auch eine instabile Sortierung über
Seitengrenzen.

Was sich geändert hat:
- `Game.homeGoals`/`awayGoals` sind nullable. `GESPIELT` und `gespielt()` in
  `lib/spiele.ts` filtern offene Partien aus: Bilanz, Formkurve,
  Torschützen, Saisonzähler und höchste Resultate auf der Startseite,
  Direktvergleich, letzte Resultate der Liga, Sitemap, Ereignis-Sync.
  TypeScript merkt das nur dort, wo gerechnet wird; ein Zähler, ein
  `ORDER BY` (Postgres sortiert NULL bei `DESC` zuerst) oder ein `take`
  bliebe still falsch.
- Der Upsert gleicht über `apiId` ab statt über Saison, Zeit und Paarung. Mit
  der echten Zeit hätte der alte Schlüssel die 00:00-Zeilen nicht mehr
  gefunden, das INSERT wäre an `apiId @unique` gescheitert, und zwar bei
  jedem Team. Das Update schreibt jetzt auch Zeit und Resultat, sonst bekäme
  eine kommende Partie ihr Resultat nie.
- **Der Schlüssel aus Saison, Anstosszeit und Paarung ist weg.** Der
  Team-Modus nennt nur den Verein, nicht die Kategorie: U17 A und U21 A von
  Laupen gegen Kloten-Dietlikon spielten am 17.01.2026 beide um 14:00. Der
  alte Sync legte solche Partien still zu einer zusammen, der neue wäre daran
  mit P2002 gescheitert und hätte das ganze Team abgebrochen. Gefunden hat das
  die Gegenprüfung an echten Daten, nicht der Test.
- Die 90 Partien von 2025 ohne Spiel-ID (erster Lauf vom 20.09.2026) ersetzt
  der nächste Spiele-Sync der Saison; sonst stünden sie doppelt da.
- Abgesagte Zeilen (`["Abgesagt"]`, `"-:-"`) tragen ihre Spiel-ID. Darüber
  verschwinden offene Partien, die abgesagt wurden, etwa nicht gebrauchte
  Playoffspiele 6 und 7.
- Forfait steht als `"5:0 (ff)"` da und zählt weiter als Resultat.
- Kommend heisst „ohne Resultat und ab heute“, heute als Schweizer Tag.
  `playedAt` ist Schweizer Ortszeit als UTC abgelegt; ein Vergleich mit
  `new Date()` läge eine oder zwei Stunden daneben.

**Geprüft gegen eine lokale Postgres 16.4 statt gegen die Produktion**: Schema
von `main` eingespielt, nur Ligen und Team → Liga aus der Produktion
übernommen (Spieler als Platzhalter, keine Personendaten), erst der alte
Spiele-Sync (so steht die Produktion heute da), dann das neue Schema und der
neue Sync darüber.

| Lauf | Teams | fehlgeschlagen | Partien danach | Dauer |
|---|---|---|---|---|
| 2026 alt | 490 | 0 | 988, alle 00:00 | 116 s |
| 2026 neu | 490 | 0 | 4285: 1118 gespielt, 3167 kommend | 150 s |
| 2025 neu | 467 | 0 | 4843 (Produktion: 1506) | 159 s |

Alle alten Zeilen haben danach ihre Zeit. Drei Cup-Viertelfinals tragen beim
Upstream `???` als Zeit und bleiben auf 00:00, die Seiten zeigen dort keine
Zeit. Bilanz der Tigers wie live (7 Spiele, 6:1), obwohl 18 kommende Partien
in der Datenbank stehen; Saisonzähler und Sitemap zählen 1118, nicht 4285.

Eingespielt am 21.10.2026, in dieser Reihenfolge: Schema per `db push` (Delta
in `betrieb.md`), Deploy, dann `POST /api/sync?games=1`. Der Lauf brauchte in
der Produktion 197 s, 490 Teams, 0 fehlgeschlagen. Danach stehen für 2026
4288 Partien in der Datenbank, 3167 davon kommend, 4282 mit Anstosszeit; die
übrigen sechs sind Cup-Partien mit `???` als Zeit.

Am selben Abend auch 2023 bis 2025 mit `?games=1&season=…` neu gezogen, alle
ohne Fehlschlag:

| Saison | vorher | danach | Dauer |
|---|---|---|---|
| 2023 | 736 | 2688 | 152 s |
| 2024 | 1449 | 4713 | 212 s |
| 2025 | 1506 | 4843 | 227 s |

Alle Partien haben jetzt Zeit und Spiel-ID, die 90 Altzeilen von 2025 sind
ersetzt. Jede Saison beginnt im Mai mit dem Cup statt im November; die Woche
bis zum 23.11.2025 zeigt live 216 Partien statt 7. 2022 folgte am selben
Abend: 774 statt 156 Partien, 46 s. Es sind nur 47 Teams, weil 2022 nur die
obersten zwei Ligen in `Player` stehen; der Sync holt deren Spiele samt
Gegnern.

Danach fehlten den meisten dieser Partien die Ereignisse, weil der
Ereignis-Sync nachts nur die laufende Saison holt; 2023 hatte nie welche.
**Gleich anschliessend mit `?events=1&season=…` nachgeholt**, ohne
Fehlschlag:

| Saison | Partien abgefragt | Ereignisse | ohne Daten | Dauer |
|---|---|---|---|---|
| 2023 | 2688 | 69'636 | 31 | 470 s |
| 2024 | 3342 | 53'815 | 797 | 576 s |
| 2025 | 3451 | 65'876 | 81 | 576 s |
| 2022 | 774 | 19'732 | 7 | 152 s |

Die 797 von 2024 sind keine Lücke bei uns: Eine Stichprobe von fünf hatte
auch beim Upstream keine Ereignisse, fast alle aus dem Herbst 2024. Ohne
Ereignisse bleiben nur die Partien, die der Upstream nicht führt. Die
Spielseite sagt das seither je Saison: In der laufenden steht weiter „der
Ereignis-Sync läuft jede Nacht“, in vergangenen „swissunihockey führt keine“.
Der nächtliche Lauf holt nur die laufende Saison, das Versprechen stimmte
dort nicht.

Grenzen: Cup, Supercup und Playoffs stehen im Team-Modus ohne Merkmal
zwischen den Meisterschaftsspielen und zählen in der Bilanz mit. Nur
`/games/<id>` nennt den Wettbewerb. Ältere Saisons behalten 00:00, bis sie neu
gezogen sind; die Seiten zeigen dann nur das Datum.

### R2. Ligen (ersetzt Team Stats) · M · **erledigt 26.09.2026**
Gebaut: `/ligen` (je Saison, gruppiert nach Herren, Damen, Nachwuchs) und
`/ligen/[id]` (Tabelle je Gruppe, Topskorer, letzte Resultate). `/teamstats`
leitet mit 308 auf `/ligen`, Seite und `/api/teamstats` sind entfernt.

Beim Bau aufgefallen:
- **Team Stats zeigte nur Gruppe 1.** `/rankings` liefert ohne `group` nur die
  erste Gruppe; die 2. Liga hat vier. Jetzt erst `/groups`, dann je Gruppe.
- **Die Tabelle trägt die Team-ID** (`row.data.team.id`) - die Teams verlinken
  direkt, der Behelf über `leagueId` ist für die Resultate nicht mehr nötig.
- **Gross- und Kleinfeld heissen beim Upstream gleich** ("Herren 1. Liga" als
  game_class 11 und 12). `ligaName()` hängt "(Kleinfeld)" an; das gilt jetzt auch
  für die Liga-Gruppierung in `/spiele`.
- Tabellen sind eine Stunde gecacht (`unstable_cache`), wie die Rangliste.

Die ursprüngliche Planung:

Team Stats ist heute eine Tabelle über alle Ligen, die bei jedem Aufruf live
beim Upstream abgefragt wird (`/api/rankings`, 50 Ligen, 2,8 s). Als Reiter ist
sie schwer einzuordnen: Man wählt eine Liga aus und sieht dann doch nur
Tabellenzeilen.

Stattdessen **`/ligen`** (Übersicht) und **`/ligen/[id]`** mit `id` =
`League.id`:
- **Tabelle** aus demselben Upstream-Call wie heute, nur für eine Liga und
  deshalb schnell
- **Topskorer der Liga**: `Player` mit `leagueId`, die Abfrage aus der Rangliste
  wiederverwenden
- **Teams der Liga** als Links auf die Teamseiten
- **Letzte Resultate** über denselben Behelf wie in R1, sobald R1 steht

Damit wird endlich umgesetzt, was B1 offengelassen hat: Die Liga ist eine echte
Entität mit eigener Seite und kein Teilstring von `teamName` mehr. **Kein
fünfter Reiter**: "Team Stats" wird zu "Ligen" umbenannt, die Route
`/teamstats` leitet weiter.

Grenze: `leagueId` haben nur Spieler aus einer Topscorer-Liste, das sind rund
96 %. Die Topskorerliste einer Liga ist davon nicht betroffen, weil ohnehin nur
Topscorer darin stehen. Die Teamliste leitet sich aus diesen Spielern ab. Ein
Team ganz ohne Skorer fehlt dort, und das kommt praktisch nicht vor.

### R3. Transfers · M · **erledigt 21.10.2026**
Gebaut: `/transfers` (Daten aus `lib/transfers.ts`) mit Filtern für Saison,
Liga (zählt auf beiden Seiten) und Verein. Mit Verein zeigt die Seite Zu- und
Abgänge. Abgeglichen wird über `swissId` und `clubId`, damit eine Umbenennung
kein Wechsel ist. **Anders als unten geplant ohne `ClubHistory` als Rückfall:**
Sie schreibt Vereine anders („Skorpion Emmental Zollbrück“) und erzeugte
Scheinwechsel. Wer in der Vorsaison fehlt, wird nur gezählt.

Die ursprüngliche Planung:
**`/transfers?saison=2026`**: alle Spieler, deren Verein in dieser Saison ein
anderer ist als in der Vorsaison. Filter nach Liga und nach Verein, Richtung
"Zugänge / Abgänge".

Die Logik gibt es schon: `fetchOrigins` in `app/teams/[id]/page.tsx` bestimmt
die Vorsaison eines Kaders aus `Player` und ersatzweise aus `ClubHistory`
(A1). Der Transfer-Reiter macht dasselbe über alle Kader statt über einen.
Genau dafür braucht es V2: Der Abgleich läuft über die Personen-ID und nicht
über den Namen. Er ist also exakt, anders als alles, was an `GameEvent` hängt.

Warum der Reiter wirklich gebraucht wird: Transfers sind zwischen den Saisons
das meistgelesene Thema, und niemand stellt sie gesammelt zusammen. Weder
swissunihockey noch unihockeystats.ch haben eine solche Übersicht. Der Zeitpunkt
passt, die Saison 2026/27 hat gerade begonnen.

Grenze wie bei A1: Fehlt ein Eintrag in der Vorsaison, heisst das "keine Quelle
kennt ihn dort" und nicht "neu im Unihockey". In der Liste erscheint so jemand
unter "Herkunft unbekannt" und nicht als Zugang.

### R4. Vereine · S · ohne Reiter in der Navigation
**`/vereine/[clubId]`**: alle Teams eines Vereins für eine Saison
(Herren, Damen, Junioren), je mit Liga, Tabellenplatz und bestem Skorer. Dazu
die Topskorer des ganzen Vereins sowie Zu- und Abgänge aus R3, sobald es R3
gibt.

`Player.clubId` gibt es, die Abfrage ist ein `groupBy` über `teamId`. Mehr
Daten braucht es nicht, und mehr gibt der Upstream auch nicht her (B6:
`/api/clubs` liefert nur Name und ID).

**Bewusst kein eigener Reiter.** Einen Verein sucht man, man blättert nicht
durch eine Liste von 400 Vereinen. Erreichbar wird die Seite über die Suche,
über die Überschrift der Teamseite (die heute schon den Vereinsnamen zeigt, aber
nirgends hinführt) und über die Sitemap. Für die Suche nach "Verein X
Unihockey" ist das die Seite, die heute fehlt.

### R5. Rekorde · S · braucht V2 für die Karriere-Werte
Kein eigener Reiter, sondern eine Ansicht **"Allzeit"** in Rankings, neben
Punkten und P/Spiel:
- beste Einzelsaisons seit 2020, liga-bereinigt (je Liga getrennt, sonst
  gewinnt immer die 1. Liga mit ihren höheren Summen)
- Karriere-Topskorer über alle sieben Saisons, summiert per `swissId`
- aus `Game`: höchste Siege und torreichste Partien

Das ist nett, aber am wenigsten dringend. Die Liste steht hier, weil die Daten
vollständig da sind und der Aufwand klein ist, und nicht, weil jemand danach
gefragt hätte.

**Teilweise erledigt am 21.10.2026, aber auf der Startseite statt in Rankings.**
Den Anlass gab der Vergleich mit unihockeystats.ch: Dort ist die Startseite der
stärkste Teil, hier stand nur „Meistgesucht“. Jetzt zeigt sie
Saisonzähler, Top 10 der laufenden Saison, meiste Punkte je Saison und die
höchsten Resultate (`lib/startseite.ts`). Zwei Abweichungen vom Plan oben:
- Meiste Punkte je Saison laufen **über alle Ligen**, nicht je Liga getrennt.
  Das macht unihockeystats.ch genauso. Die Zeile führt die Liga mit, damit
  sichtbar ist, dass die 2. Liga gewinnt. Liga-bereinigte Rekorde bleiben offen.
- Bei den höchsten Resultaten steht die Liga nur, wenn **beide** Teams eine
  bekannte Liga haben. Kantersiege sind meist Cupspiele gegen ein nicht
  erfasstes Team. Mit nur einer Seite stand beim 1:42 von Moutier gegen
  Thurgau „Herren L-UPL“ da.

Karriere-Topskorer brauchen weiterhin V2.

**Karriere-Rekorde erledigt am 21.10.2026**, ebenfalls auf der Startseite statt
in Rankings: ein eigener Block nach „Meiste Punkte je Saison“ mit drei Listen,
meiste Punkte, Tore und Assists, je fünf Plätze. Fünf statt zehn, weil drei
Listen zu zehn auf dem Telefon 30 Zeilen untereinander wären. Summiert wird je
`swissId` in einer einzigen Abfrage, die Ränge kommen aus `row_number`. Name,
Verein und Link stammen aus der jüngsten Saison der Person. Gemessen am selben
Tag: Roope Kainulainen führt mit 264 Punkten und 158 Assists, Luca Ruch mit
133 Toren. Jede Zeile hat seit V2 eine `swissId`, es fällt also niemand heraus.

Der Hinweis „Erfasst ab 2020/21, bis 2022/23 nur die obersten zwei Ligen“
steht jetzt **direkt unter der Überschrift** beider Blöcke statt als Fussnote
(`erfasstText()` in `lib/startseite.ts`). Die erste Saison kommt aus den
Daten, ein Nachzug älterer Saisons ändert sie von selbst. Zwei Zusätze, beide
erst beim Bau aufgefallen:
- **„ohne Playoffs“.** `/topscorers/su` liefert ohne `phase` nur die
  Qualifikation, und das gilt für jede Saison in der Datenbank. Das Profil
  fragt die Statistik live ab und zählt Playoffs mit: Kainulainen hat dort
  2021/22 50 Punkte, in `Player` 38. Ohne den Zusatz sähe der Sprung vom Block
  ins Profil wie ein Rechenfehler aus.
- **„Wer in einer Saison in zwei Ligen spielte, zählt nur mit einer davon“**
  (nur im Karriere-Block). Das ist das Überschreiben aus R6. Bei den Top 5,
  alles Erwachsene, fällt es kaum ins Gewicht, bei Junioren deutlich.

Am selben Tag wurde der Liga-Filter in Rankings und Suche von
`teamName contains` auf `League` umgestellt. Der Wert ist jetzt
`league:gameClass`. Das alte Dropdown führte „Damen NLB“ und „Damen NLB
2020/2021“ … als je eigene Liga.

**Nachtrag 21.10.2026.** Drei Kleinigkeiten:
- **Liga-Spalte in Rankings und CSV** kommt aus `Player.league` statt aus
  `teamName`. Dort stand „Herren 2. Liga 2026/2027“ neben „Herren GF L-UPL“.
  Rund 2 % der Spieler haben keine Liga, für die bleibt `teamName`.
- **Team-Filter in Rankings**: ein drittes Dropdown, sobald eine Liga gewählt
  ist. URL-Parameter `team`, wirkt auch auf `/api/rankings` und den CSV-Export.
  Ein Club kann zwei Teams in derselben Liga stellen; bei gleichem Namen steht
  die Spielerzahl dabei.
- **Rekord-Saisons je Liga** auf `/ligen/[id]`: je Saison der beste Skorer
  derselben `league`+`gameClass`. Damit ist der liga-bereinigte Teil von R5
  erledigt. Die L-UPL beginnt mit der Umbenennung, die NLA davor hat eine
  andere `league`-Nummer und erscheint auf ihrer eigenen Ligaseite.

Nicht gebaut: der **Gruppen-Filter**. Die Gruppe steht nirgends in der DB, sie
kommt nur live über `/groups` in `lib/ligen.ts`. Es bräuchte eine Spalte für
die Gruppe (an `Player` oder als Tabelle Team → Gruppe je Saison) und einen
Sync, der sie aus `/groups` füllt. Ohne Schema ginge es nur über die live
geladenen Tabellen (Team-IDs je Gruppe), dann hinge der Filter am Upstream.

### R6. Skorer über alle Ligen · M · **nur Plan, Stand 21.10.2026**
Ziel sind die Top 10 von unihockeystats.ch: „Alle Spiele und alle Punkte, egal
welche Liga, zusammengezählt“, als Liga gilt dort die mit den meisten Spielen.
Das geht heute nicht. `Player` hat eine Zeile je Person und Saison
(`ps-<saison>-<id>`), und jede weitere Topscorer-Liste derselben Saison
überschreibt die vorige.

**Der Befund ist grösser als die fehlende Summe.** Wer in zwei Listen steht,
fehlt in der Liste seiner anderen Liga. Gemessen am 21.10.2026 am Upstream,
alle Topscorer-Listen je Saison:

| Saison | Zeilen in den Listen | Personen | in ≥ 2 Listen | heute verlorene Punkte |
|---|---|---|---|---|
| 2022/23 | 1223 | 1212 | 11 | 52 von 8363 |
| 2024/25 | 11'802 | 9442 | 2052 | 10'448 von 52'429 (20 %) |
| 2025/26 | 12'666 | 9949 | 2369 | 15'006 von 61'731 (24 %) |
| 2026/27, Stand 21.10. | 10'610 | 9054 | 1473 | 2568 von 15'625 (16 %) |

Die häufigsten Paare: U16 B + U16 C, U18 B + U21 B, 2. Liga + U21 C, L-UPL +
U21 A. 2025/26 fehlen in der U16 A 57 % der Zeilen (7 der Top 10), in der
U16 B 37 % (alle zehn Ersten), in der Herren NLB 33 %; in der L-UPL keine.
Gegenprobe live: `/api/rankings?season=2025&league=14:16` meldet 597 Spieler,
der Upstream hat 946. **Die Annahme in R2, die Topskorerliste einer Liga sei
nicht betroffen, stimmt also nicht.**

So läuft das Überschreiben in `lib/sync.ts`:
- Die Listen kommen in der Reihenfolge des `/leagues`-Dropdowns, die L-UPL
  gegen Schluss. `upsertArgs` schreibt jedes Feld, das nicht null ist, also
  Spiele, Punkte, Team, Verein und `leagueId` der zuletzt abgefragten Liste.
  Addiert wird nichts.
- In der laufenden Saison kommt danach der Kader (nur NLA/NLB) und
  überschreibt Tore, Assists, Punkte, Team und Verein, lässt aber Spiele und
  `leagueId` stehen. Das ergibt **gemischte Zeilen**: Spiele aus der
  Juniorinnen U21 A, Punkte aus dem NLB-Kader. 46 Personen 2026/27.
- Folge auch für die Karriere-Rekorde auf der Startseite (R5) und „Meiste
  Punkte je Saison“: Bei Junioren zählt je Saison nur eine Liga. Das steht
  dort als Hinweis.

**Empfohlen: eine neue Tabelle, `Player` bleibt die Person-Saison.**

```prisma
// R6: Skorerzahlen je Person, Saison, Liga und Team. Player trägt die Summe,
// hier steht, woraus sie besteht. Vorher gewann die letzte Topscorer-Liste.
model PlayerLeagueStat {
  id       Int      @id @default(autoincrement())
  playerId Int
  player   Player   @relation(fields: [playerId], references: [id], onDelete: Cascade)
  leagueId Int
  league   League   @relation(fields: [leagueId], references: [id])
  teamId   String
  clubId   String?  // aus teamsDerSaison, nicht aus der Vereinsspalte der Liste
  clubName String
  games    Int?
  goals    Int?
  assists  Int?
  points   Int?
  syncedAt DateTime @default(now()) @updatedAt

  @@unique([playerId, leagueId, teamId])
  @@index([leagueId, points])
  @@index([teamId])
}
```

`Player` trägt danach bei Spielen, Toren, Assists und Punkten die **Summe**
über alle Ligen, bei Liga, Team und Verein die **Hauptliga** (meiste Spiele,
dann Punkte, dann `leagueId`). Das ist die Regel von unihockeystats.ch, aber
eindeutig statt „letzte Liste“. Rund 45'000 bis 50'000 Zeilen für 2020 bis
2026 (geschätzt aus den Listenlängen), `Player` wächst nicht.

Sync:
- Je Topscorer-Liste zusätzlich die Zeilen in `PlayerLeagueStat` upserten,
  zusammengefasst je (apiId, teamId). Keine zusätzlichen Upstream-Calls.
- Am Ende von `runFullSync`, nach `fillSwissIds`, ein einziges UPDATE
  `summiereLigen(season)`: Summe und Hauptliga aus `PlayerLeagueStat` nach
  `Player`. Wie bei `fillSwissIds` steht die Regel an genau einer Stelle, und
  weil es zuletzt läuft, korrigiert es auch die gemischten Zeilen aus dem
  Kader.
- `cleanupStaleSeason` räumt auch `PlayerLeagueStat` ab. Scheitert eine
  Liste, wird für die Saison nicht aufgeräumt - heute löscht ein stilles
  `catch { continue; }` deren Personen.

Seiten:
- **Unverändert** und ab dann über alle Ligen: Rangliste ohne Liga-Filter,
  CSV, Startseite (Top 10, Rekorde je Saison, Karriere), Suche, Vergleich,
  Transfers, Vorsaison-Delta, Sitemap, Merkliste, `PlayerVisit`. Die
  Spieler-URLs `/players/<id>` bleiben.
- **Auf `PlayerLeagueStat` umstellen**, weil sie heute ohnehin falsch sind:
  Rangliste und CSV mit Liga- oder Team-Filter (`ligaWhere`, `ligaSql`,
  `getTeams`), `getFilters`, Topskorer und Rekord-Saisons auf `/ligen/[id]`,
  Kader auf `/teams/[id]`, Teams auf `/clubs/[id]`, Perzentil im Profil (C2,
  Vergleich in der Hauptliga), `ligenDerTeams` (Team → Liga wird direkt).
- Im Profil die Saisonzeile als Summe, darunter „davon je Liga“.

Migrationsweg, jeder DB-Schritt erst nach OK:
1. Nur lesen: die Lücke je Liga messen (Spieler je `leagueId` gegen die Länge
   der Upstream-Liste).
2. Schema, nur additiv: `migrate diff` zeigen. Erwartet `CREATE TABLE`, ein
   Unique-Index, zwei Indizes, zwei Fremdschlüssel, kein `DROP`. Dann
   `db push`, vor dem Deploy.
3. Deploy 1: Der Sync schreibt zusätzlich `PlayerLeagueStat`, Seiten und
   `Player` bleiben. Die Nacht füllt 2026/27.
4. 2020 bis 2025 **mit dem aktuellen Sync** nachziehen
   (`POST /api/sync?season=…`), nacheinander, jedes Ende im `SyncRun`
   abwarten. Nie mit `scripts/sync.mjs`. Geschätzt 20 bis 30 Minuten. Werden
   2016 bis 2019 gezogen, dann erst nach Deploy 1, damit jede Saison nur einmal
   läuft.
5. Deploy 2: `summiereLigen` einbauen, einmal über den Altbestand laufen
   lassen (Sekunden, kein Upstream), Seiten umstellen. Die Liga-Seiten erst,
   wenn Schritt 4 fertig ist, sonst sind sie für nicht nachgezogene Saisons
   leer.
6. `scripts/sync.mjs` entfernen oder mit Abbruch versehen; es kennt die neue
   Tabelle nicht und darf ohnehin nicht über vergangene Saisons laufen.
   **Erledigt 09.11.2026:** gelöscht (Audit M6).

Sichtbar danach, aus den Upstream-Summen gerechnet: „Meiste Punkte je Saison“
2025/26 wechselt von Albin Sjögren (64 P) zu Vojtech Jezek (72 P aus NLB,
U18 B und U21 B).

Verworfen: `Player` als Zeile je Person, Saison **und** Liga
(`ps-<saison>-<league>:<gameClass>-<id>`). Jede Stelle, die heute je Person
rechnet, bräuchte ein `GROUP BY` (rund zwölf), Vorsaison-Delta und
`fetchOrigins` über `apiIdFor` brächen, eine Person hätte mehrere URLs, und
vor dem ersten Lauf müssten alle Zeilen an Ort umbenannt werden, sonst löscht
`cleanupStaleSeason` 14'000 indexierte Profile. Der Fehler wanderte nur von
„je Liga falsch“ zu „je Person falsch“.

**Offen, und ein eigener Punkt: Playoffs fehlen überall.** `/topscorers/su`
liefert ohne `phase` nur die Qualifikation (`"phase": "group"`). Sjögren
2025/26: 22 Spiele, 64 Punkte; mit `phase=playoff` kämen 11 Spiele und 30
Punkte dazu, unihockeystats.ch zeigt 33 Spiele und 95 Punkte. Das gilt für
jede Saison in der Datenbank. Soll das mit, bekommt der Unique-Schlüssel oben
ein Feld `phase`.

---

## Navigation danach

    Suche · Rankings · Spiele · Ligen · Transfers · Vergleich

Aus vier Reitern werden sechs. Das Vereinsprofil und die Rekorde brauchen
keinen Reiter (siehe R4 und R5). Sechs Links passen auf einem Telefon nicht
nebeneinander. `NavBar.tsx` hat dafür schon `overflow-x-auto`, der Streifen
scrollt also. Das ist zu prüfen, bevor man ein Burger-Menü baut. Ein
Burger-Menü für sechs Links wäre schon wieder zu viel.

---

## Was ich nicht als Reiter bauen würde

| Idee | Warum nicht |
|---|---|
| Hallen-Karte | Die Koordinaten stehen in der Spieleliste (B6), werden aber nicht gespeichert. Eine Karte braucht eine Kartenbibliothek, und niemand sucht eine Halle über eine Statistikseite |
| Nationalspieler | `/api/national_players` existiert laut Übersicht, ist aber **ungeprüft**. Erst einen echten Aufruf machen, dann entscheiden |
| Strafen-Rangliste als Reiter | Sie ist eine Sortierung, keine Seite. `penaltyMin` als weitere Spalte in Rankings (B5-Nachtrag) |
| Spieler-Formkurve je Partie | Braucht die Zuordnung Name → Person, die `GameEvent` nicht hergibt (B3) |
| Eigene Junioren- oder Damen-Reiter | Das ist ein Filter in Ligen und Rankings, keine eigene Seite |
| Liveticker | Steht schon in `erweiterungen.md` F. Daran hat sich nichts geändert |

---

## Reihenfolge

1. **V1**: zwei Schedules eintragen und die erste Nacht am `SyncRun` prüfen
2. **R1 Spiele**: der Reiter, der die Seite verändert
3. **R2 Ligen**: Team Stats umbauen, kein neuer Reiter
4. **V2** `swissId`, dann **R3 Transfers**
5. **R4 Vereine**: klein, sobald R3 die Zu- und Abgänge liefert
6. **R5 Rekorde**: wenn Zeit übrig ist
7. **R6 Skorer über alle Ligen**: vor jedem weiteren Ausbau der Liga-Listen,
   weil die heute bis zu einem Drittel der Spieler verlieren

**Wenn du nur eines machst: V1 und R1.** Alles andere macht vorhandene Seiten
besser. R1 macht aus einer Nachschlage-Seite eine, die man jede Woche öffnet.
