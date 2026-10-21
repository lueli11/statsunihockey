# Erweiterungsmöglichkeiten

Stand 20.09.2026, nach Abschluss aller Punkte aus `verbesserungen.md`.
Abgeleitet aus dem tatsächlichen Schema (`prisma/schema.prisma`), den Routen
unter `app/api/` und `lib/sync.ts` — nicht aus Wunschdenken.

---

## Der Befund zuerst

Das Datenmodell kennt genau **ein** Objekt: `Player`, flach, eine Zeile pro
Spieler und Saison. Es gibt kein Team, keine Liga, kein Spiel, keinen Verein als
eigene Entität. Alles, was danach aussieht, ist eine Zeichenkette in der
Spielerzeile (`teamName`, `clubName`, `season`).

Daraus folgt direkt, was heute nicht geht und warum:

| Was fehlt | Woran es scheitert |
|---|---|
| Liga-Filter, der stimmt | `league` filtert mit `teamName contains` — "Liga" ist kein Feld, sondern ein Substring-Treffer im Teamnamen |
| Damen/Herren sauber trennen | dasselbe; die Trennung hängt an der Benennungskonvention des Upstreams |
| Tabellen, Spielpläne, Resultate | kein `Game`-Modell; `/api/games` wird nur live im Spielerprofil gezogen und weggeworfen |
| Zeitverlauf einer Mannschaft | `teamstats` fragt upstream live ab und speichert nichts |
| Torhüter-Statistik | Gegentore/Paraden liegen in keinem genutzten Endpunkt |

**Fast alles Interessante auf der Liste unten hängt an zwei Modellen: `League`
und `Game`.** Wer das überspringt und stattdessen Features an `teamName`
anklebt, baut jedes Mal dieselbe Heuristik neu.

---

## A — Was heute schon in der Datenbank liegt und ungenutzt ist

Billigster Hebel: keine neuen Daten, kein neuer Sync.

### A1. `ClubHistory` auf der Vereinsseite auswerten · S · **erledigt 20.09.2026**
Die Kaderliste hat eine Spalte **Vorsaison** und eine Markierung **neu**.
Herkunft kommt aus zwei Quellen in derselben Rangfolge wie im Spielerprofil:
`Player` der Vorsaison führt, `ClubHistory` ist der Rückfall. Der Rückfall ist
hier der eigentliche Gewinn - er kennt die Zuzüge aus tieferen Ligen, die
swissunihockey gar nicht führt.

Kein SQL-Join: `Player` und `ClubHistory` haben keine Relation, die swissId
steckt in der `apiId`. Die Kader-IDs werden in JS extrahiert und als eine
`in`-Abfrage gestellt - bei rund 25 Spielern pro Kader völlig ausreichend.

"neu" wird nur gesetzt, wenn ein **anderer** Verein belegt ist. Fehlt der
Eintrag, heisst das "keine Quelle kennt ihn dort", nicht "war nicht da".

### A2. `PlayerLicense` sichtbar machen · S · **teilweise erledigt 20.09.2026**
Die Kaderliste hat jetzt eine **Lizenz**-Spalte, über dieselbe `in`-Abfrage
wie A1. Im Spielerprofil stand die Lizenzhistory schon vorher - der
ursprüngliche Befund "tauchen nirgends auf" war insoweit falsch.

**Nicht gebaut: der Lizenzfilter in der Rangliste.** Der bräuchte einen Join
über alle Spieler statt über ein Kader, und ohne Relation zwischen `Player`
und `PlayerLicense` geht das nur mit Raw-SQL über die zerlegte `apiId`. Der
saubere Weg ist eine Lizenzspalte in `Player`, gefüllt vom Sync - das ist
Sync-Arbeit, kein A-Punkt.

**Am 21.10.2026 erneut geprüft und wieder nicht gebaut**, obwohl der Join seit
V2 über `swissId` und `season` ginge. Der Filter unterschiede nichts, weil die
Tabelle fast leer ist. `PlayerLicense` stammt aus einem einmaligen Scrape von
unihockeystats.ch (`scripts/scrape-licenses.mjs`, nur die Personen aus der Zeit
der `player-`-IDs): 7217 Zeilen für 1190 Personen, Saisons 2017 bis 2025.

| Saison | Spieler | mit Lizenz |
|---|---|---|
| 2020 | 1386 | 1097 (79 %) |
| 2021 | 1487 | 165 (11 %) |
| 2022 | 1614 | 691 (43 %) |
| 2023 | 5778 | 738 (13 %) |
| 2024 | 9549 | 652 (7 %) |
| 2025 | 10'053 | 621 (6 %) |
| 2026 | 9161 | **0** |

Ein Filter „Lizenz = Herren Aktive GF L-UPL“ zeigte 2025 also nicht die
L-UPL-Spieler mit dieser Lizenz, sondern die 6 % mit einem Eintrag, und 2026
eine leere Liste. Eine fehlende Lizenz heisst „unbekannt“, nicht „andere
Lizenz“. Dazu wiederholen die Werte die Liga („Herren Aktive GF NLB“,
„Junioren U21 Regional“), sind also fast dasselbe wie der Liga-Filter. Eigen
wären nur zwei Fälle: Junioren mit U21-Lizenz in der L-UPL (2025: 14 von 143
mit Eintrag) und `art = Doppellizenz` (89 Zeilen insgesamt).

Was es bräuchte: Upstream `/players/<id>` führt die **heutige** Lizenzart
(Zelle „Lizenzart“, für Sjögren „Herren Aktive GF L-UPL“). Eine Spalte in
`Player`, gefüllt vom Sync, kostete einen Aufruf je Person, für 2026 rund 9000
pro Nacht, und hätte keine Historie: vergangene Saisons blieben leer.

### A3. Saison-über-Saison-Delta im Profil · S · **erledigt 20.09.2026**
Unter Spiele, Toren, Assists und Punkten steht die Differenz zur Vorsaison.
Die Vorsaisonzeile wird gezielt über `apiId` geholt (`ps-<saison-1>-<id>`),
kein Scan.

Verglichen wird nur, wenn **beide** Werte Zahlen sind. Sonst läse sich
"nicht erfasst" als Rückgang - genau der Fehler, den A5 anderswo behebt.
Für P/Spiel gibt es bewusst kein Delta: der Wert hängt an `games`, das laut
`verbesserungen.md` oft fehlt.

### A4. Datenstand-Badge · S · **erledigt 20.09.2026**
`<DataStand>` in `app/components/DataNote.tsx`, eingebaut unter Kader,
Saisonstatistik und Rangliste.

Zeitzone fest auf `Europe/Zurich`: der Container läuft auf UTC, und ohne das
zeigte dieselbe Sync-Zeit je nach Ort eine andere Uhrzeit. `dateStyle: "short"`
war unbrauchbar, weil de-CH daraus ein zweistelliges Jahr macht ("20.09.26") -
der Test hat das gefangen, nicht das Auge.

### A5. Leere Statistik ehrlich beschriften · S · **erledigt 20.09.2026**
`<MissingValueNote>` unter jeder Zahlentabelle: "– = nicht erfasst,
0 = erfasst und null".

Dabei kam heraus, dass die Seiten zwei verschiedene Platzhalter benutzten -
das Profil einen Bindestrich, die Kaderliste einen Gedankenstrich. Eine
Legende, die das falsche Zeichen erklärt, ist schlimmer als keine. Jetzt
überall `LEER = "–"`; der Bindestrich des Upstreams wird weiterhin erkannt.

---

## B — Neue Daten aus dem Upstream

### B1. `League` als eigenes Modell · M · **Modell und Sync erledigt 20.09.2026**
Tabelle `League` (`season`, `league`, `gameClass`, `label`), `Player.leagueId`
als Fremdschlüssel, befüllt aus `collectLeagueContexts`.

**Zwei Einschränkungen, beide bauartbedingt:**

Der Kader-Pfad des Syncs führt keine Liga mit - er geht Verein → Team → Kader,
und dort kommt kein Liga-Kontext vor. Eine `leagueId` bekommt nur, wer in einer
Topscorer-Liste auftaucht. Wer ausschliesslich im Kader steht, bleibt ohne.

**Der Liga-Filter ist noch nicht umgestellt.** `leagueId` ist bis zum nächsten
vollen Sync überall `null`; ein Filter darauf lieferte heute eine leere
Rangliste. Reihenfolge: erst `db push`, dann ein voller Sync je Saison, dann
`/api/rankings` und `/api/filters` von `teamName contains` auf `leagueId`
umstellen. Das ist der nächste Schritt, nicht dieser.

### B2. `Game` als eigenes Modell · L · **teilweise erledigt 20.09.2026**
Modell `Game`, Parser in `lib/games.ts`, Sync als `syncGames`, Anzeige als
Bilanzblock auf der Teamseite. Geliefert sind davon **Heim/Auswärts-Bilanz**
und **Formkurve**.

Nicht geliefert: **Tabellen**, **Head-to-Head** und **Terminliste**.

- Tabellen brauchen die Liga je Spiel. Der Team-Modus liefert sie nicht, und
  aus dem Team zu schliessen wäre bei Cup-Partien falsch. Ein `mode=league`
  gäbe sie vermutlich mit - **ungeprüft**, und ein erfundener Endpunkt hat
  dieses Projekt schon eine stille 404-Schleife gekostet.
- Head-to-Head ist eine Query auf vorhandene Daten, sobald jemand sie will.
- Terminliste braucht die Zeilen *ohne* Resultat, die der Parser bewusst
  wegwirft - Spiele ohne Resultat haben in einer Bilanz nichts verloren.

**Der Spiele-Sync hängt nicht in `runFullSync`.** Er läuft über dieselben Teams
wie der Kader-Sync und würde die sechs Minuten verdoppeln; ausgelöst wird er
mit `POST /api/sync?games=1`. Jede Partie kommt zweimal herein, einmal je
Mannschaft - deshalb `upsert` statt `createMany`, sonst bliebe die `teamId` der
zweiten Seite leer.

### B3. Spielerstatistik pro Spiel · L · **erledigt 21.09.2026**
`/api/game_events/<game_id>` liefert Tore mit Vorlage, Strafen, besten Spieler
und die Drittelgrenzen. Gespeichert als `GameEvent`, sichtbar als
Torschützenliste auf der Teamseite.

**Die Spiel-ID stand die ganze Zeit da.** In `row.link.ids` der Spieleliste -
beim Bau von B2 übersehen, weil ich nur die Zellen angeschaut habe. Der
Unique-Key aus Saison, Anstosszeit und Paarung war ein Behelf für etwas, das
der Upstream mitliefert. `Game.apiId` trägt sie jetzt.

**Die Grenze, die alles andere bestimmt: der Upstream führt hier keine
Spieler-IDs**, nur abgekürzte Namen wie "N. Püntener (O. Weissbach)" - Vorlage
in Klammern. Eine Verknüpfung zu `Player` wäre Namensheuristik und bei gleichem
Nachnamen im selben Team schlicht falsch. Gezählt wird deshalb **nach Name**,
und die Liste steht für sich statt im Kader. Das steht auch auf der Seite.

Gezogen am 21.09.2026: **25'614 Ereignisse aus 1392 Partien der Saison 2025**
(12'210 davon Tore) und 7084 aus 385 Partien der Saison 2026. 23 Partien führen
laut API keine Ereignisse - das bestätigt deren Hinweis "some games will not
have events available" und wird als `ohneDaten` gezählt, nicht als Fehler.

Ausgelöst wird der Lauf mit `POST /api/sync?events=1`. Er zieht nur Partien
**ohne** Ereignisse; ein abgeschlossenes Spiel ändert sie nicht mehr, ein
zweiter Lauf ist deshalb billig und holt nach, was beim ersten scheiterte.

Nicht gebaut: die Formkurve eines einzelnen Spielers. Sie braucht genau die
Zuordnung Name → Person, die es hier nicht sicher gibt.

### B4. Torhüter · M · **Minimalvariante erledigt 20.09.2026**
Goalies fallen aus der Rangliste, solange nicht ausdrücklich nach Position
gefiltert wird.

Der Filter greift nur bei erfasster Position - das sind laut
`verbesserungen.md` 3-6 % der Spieler. Mehr ist ohne B3 nicht drin.

Eine Falle steckte darin: Prisma übersetzt `not` zu `position <> 'Goalie'`, und
das ist in SQL für `NULL` nicht wahr. Ohne ein zusätzliches
`OR position IS NULL` wären **alle Spieler ohne erfasste Position** aus der
Rangliste geflogen - also fast alle.

### B5. Strafminuten · S · **erledigt 20.09.2026**
`Player.penaltyMin`, gefüllt aus der Kaderliste (Spalte 7), sichtbar als
Spalte **SM** im Kader.

Die Quelle ist eine andere als ursprünglich notiert: `fetchStatistics` mit
`pen2`/`pen5`/`pen10` läuft **pro Spieler** und wäre im Sync ein Call für jeden
der rund 10'000 Einträge. Die Kaderliste liefert die Summe ohnehin mit und wird
ohnehin schon abgerufen - eine Zeile Parser statt eines zweiten Sync-Laufs.

Eine Strafenrangliste gibt es noch nicht; dafür müsste `/api/rankings` nach
`penaltyMin` sortieren können. Kleiner Nachtrag, sobald Daten da sind.

### B6. Vereins-Stammdaten · S · **entfällt - die Daten gibt es nicht**
Am 21.09.2026 an der echten API geprüft, mit Token.

`/api/clubs` liefert **ausschliesslich** Name und `club_id`:

    {"text":"Ad Astra Obwalden","set_in_context":{"club_id":463820},"entries":[]}

Die Doku unter `/api/clubs/doc` beschreibt es genau so - ein Dropdown, sonst
nichts. Einen Endpunkt für Vereinsdetails gibt es in der ganzen Table-API
nicht; die Liste unter `/api/doc/table/overview` kennt `calendars`, `clubs`,
`cups`, `game_events`, `games`, `groups`, `leagues`, `national_players`,
`players`, `rankings`, `seasons`, `sessions`, `teams`, `topscorers` - keinen
davon für Stammdaten.

**Der Satz "liefert mehr als Name und ID (Logo, Region, Halle)" war eine
Vermutung von mir, kein Befund.** Er stand hier, ohne dass ihn je etwas
gestützt hätte.

Was es stattdessen gibt: Die Spieleliste führt in Zelle 1 den Spielort mit
Koordinaten (`{"type":"map","x":7.575,"y":47.092}`). Wer Hallen auf einer Karte
will, findet sie dort - nicht beim Verein.

---

## C — Abgeleitete Kennzahlen (kein neuer Sync nötig, nur Rechnen)

### C1. Punkte pro Spiel als sortierbare Spalte · S · **erledigt 20.09.2026**
Umschalter *Punkte / P-Spiel* über der Rangliste, dazu eine eigene Spalte.
Mindestspielzahl 8 (`MIN_SPIELE_FUER_SCHNITT`), unterhalb davon kein Wert.

Prisma kann nicht nach einem Ausdruck sortieren, nur nach Spalten. Die
ppg-Ansicht läuft deshalb über `$queryRaw` mit
`ORDER BY "points"::numeric / "games"`. Der erste Anlauf sortierte nach
Punkten und nannte es ppg - dann lägen die besten Schnitte auf Seite 5.
Alles laden und in JS sortieren wäre die andere Abkürzung gewesen: genau der
Fehler, der in der Suche steckt (D1).

`COUNT(*)` kommt aus Postgres als `bigint` und ist nicht JSON-serialisierbar -
ohne `Number()` wirft die Antwort einen TypeError.

### C2. Perzentil statt Rang · M · **erledigt 20.09.2026**
Zeile unter der Saisonstatistik. Live nach dem Sync vom 20.09.2026: "Mit 42
Punkten besser als 97 % der 335 gewerteten Spieler derselben Liga."

Die Vergleichsgruppe ist `leagueId`, nicht die Saison. Eine Saison quer über
alle Ligen wäre die Vermischung aus `verbesserungen.md` Punkt 7 - Damen und
Herren, NLA und 1. Liga in einer Zahl. Wer keine `leagueId` hat, sieht die Zeile weiterhin nicht - das betrifft die
4 %, die in keiner Topscorer-Liste stehen.

### C3. Tor/Assist-Verhältnis · S · **erledigt 20.09.2026**
Spalte **T-Anteil** im Kader, dazu eine Zeile unter der Karriere-Summe.
Angegeben als Anteil der eigenen Tore an den Skorerpunkten, nicht als Quotient
T/A - der ist unendlich, sobald jemand keine Assists hat.

0 Tore und 0 Assists ergibt keinen Anteil, sondern nichts. Ein Torhüter steht
sonst mit "0 %" da, als hätte er es versucht.

### C4. Altersstruktur eines Kaders · S · **erledigt 20.09.2026**
Block auf der Teamseite mit Schnitt, jüngstem und ältestem Spieler.

**"`yearOfBirth` ist da" war falsch.** Die Spalte existierte, der Sync hat sie
nie beschrieben - sie war über den ganzen Bestand `null`. Spalte 3 der
Kaderliste ist der Jahrgang und wurde schlicht übersprungen. Seit dem Sync vom
20.09.2026 haben 5434 Spieler einen - alle, die in einer Kaderliste stehen.

Gerechnet wird gegen das **Stichjahr der Saison**, nicht gegen das heutige
Datum - ein Kader von 2021 soll nicht jedes Jahr mitaltern. Spieler ohne
Jahrgang werden ausgewiesen statt stillschweigend übergangen.

### C5. Karriere-Aggregat über alle Saisons · S · **erledigt 20.09.2026**
Block *Karriere* im Profil: Saisons, Spiele, Tore, Assists, Punkte.

Kein `groupBy`, wie ursprünglich gedacht, und **keine zusätzliche Abfrage**:
die Saisonzeilen des Upstreams liegen auf der Seite ohnehin schon vor, die
Summe ist eine Reduktion darüber. Das hält auch die Quelle einheitlich - die
Tabelle direkt darunter zeigt dieselben Zahlen Zeile für Zeile.

### C6. Ligaübergreifender Werdegang · S · **erledigt 20.09.2026**
Zeile *Werdegang* im Karriere-Block: `NLB 2020–2022 → L-UPL 2023–2024`.

Braucht **B1 nicht**, anders als hier ursprünglich angenommen: die
Saisonstatistik des Upstreams führt die Liga bereits je Zeile mit. Die Arbeit
bestand darin, aufeinanderfolgende Saisons derselben Liga zu einem Abschnitt
zusammenzufassen. Eine Rückkehr in eine frühere Liga bleibt ein eigener
Abschnitt - sonst verschwände genau die Auf-und-Ab-Geschichte, um die es geht.

---

## D — Oberfläche

### D1. Suche serverseitig machen · M · **erledigt 20.09.2026**
Die Schleife über alle Treffer ist weg. Statt 300er-Blöcke in den Speicher zu
laden, in JavaScript zu deduplizieren und erst danach zu schneiden, macht das
jetzt Postgres: `DISTINCT ON (lower(firstName), lower(lastName))` behält je
Namenspaar die jüngste Saison, `LIMIT/OFFSET` holen nur die sichtbare Seite.

Prisma kennt `DISTINCT ON` nicht, deshalb eine Rohabfrage. Die Auswahlregel ist
unverändert - ein Eintrag je Name, aus der neuesten Saison.

**Der Trigram-Index liegt seit dem 21.09.2026.** Vier GIN-Indizes mit
`gin_trgm_ops` auf `firstName`, `lastName`, `teamName` und `clubName` - einer
je `OR`-Zweig, sonst läse Postgres trotzdem die ganze Tabelle.

Gemessen: `meier` 21.8 ms → 0.83 ms, `sjogren` 20.7 ms → 0.12 ms. **Ab drei
Zeichen**; aus zwei Zeichen lässt sich kein Trigramm bilden, `an` bleibt
deshalb bei rund 47 ms und beim Tabellendurchlauf.

Details und der korrigierte Befehl stehen in `betrieb.md` - der dort zuvor
notierte indizierte `lower("firstName")` und wäre nie benutzt worden.

### D2. Indizes setzen · S · **erledigt 20.09.2026, DB-Seite offen**
Das Schema hatte ausser den `@@unique` keinen einzigen Index. Gesetzt sind jetzt
`@@index([season, points])` (Rangliste), `@@index([teamId])` (Teamseite) und
`@@index([teamName])` (Filter-Dropdown).

Ein Index auf `lastName`/`firstName` stand hier ursprünglich auch — **falsch**:
die Suche filtert mit `contains`, also `ILIKE '%term%'`, und dafür ist ein
B-Tree nutzlos. Das braucht einen GIN-Index mit `pg_trgm` und gehört zu D1.

`@@index([season])` einzeln ist überflüssig, weil `season` in
`[season, points]` die führende Spalte ist.

**Noch offen:** `db push` gegen die Produktionsdatenbank — siehe `betrieb.md`.
Das Schema im Repo und die Datenbank sind bis dahin auseinander.

### D3. URL-Zustand · S · **erledigt 20.09.2026**
Suche (`?q=&season=&league=`) und Rangliste (`?season=&league=&sort=`) stehen
in der URL. `router.replace` statt `push`, damit nicht jeder Tastendruck einen
Eintrag im Verlauf hinterlässt.

Zwei Dinge, die nicht offensichtlich waren:

Der Standardfilter der Rangliste (oberste Herrenliga) darf eine Saison aus der
URL **nicht** überschreiben - sonst zeigt ein geteilter Link beim Laden etwas
anderes als beim Erzeugen.

`useSearchParams` zwingt die Seite zum Rendern im Browser. Ohne eine
`Suspense`-Grenze bricht `next build` beim Prerendern ab; genau das ist
passiert und ist jetzt in beiden Seiten abgefangen.

### D4. Dunkles Thema · M · **erledigt 20.09.2026**
`prefers-color-scheme`, über alle elf Seiten und Komponenten.

**Der Aufwand war als "S" falsch eingeschätzt.** Die Oberfläche hatte die
Grautöne an rund 300 Stellen fest verdrahtet; jede Fläche, jeder Rand und jeder
Text brauchte ein `dark:`-Gegenstück.

Wichtiger: `globals.css` enthielt einen Kommentar, der den Verzicht begründete -
ein hell gesetztes `--foreground` habe sich auf die Auswahlfelder vererbt, die
ihr `bg-white` behielten, Kontrast 1.17. Das war kein Argument gegen das dunkle
Thema, sondern gegen dessen halbe Umsetzung. Jetzt tragen auch die
Formularfelder ihre dunklen Varianten, und der Kommentar hält fest, dass eine
neue Fläche das mitziehen muss.

Die Farben sind Tailwind-Grautöne, keine Nord-Palette - das wäre Feinschliff.

### D5. Vergleich auf mehr als zwei Spieler · M · **erledigt 20.09.2026**
Zwei bis vier Spieler, Plätze lassen sich hinzufügen und entfernen. Aus den
festen Variablen `playerA`/`playerB` wurde eine Liste, aus den acht fest
ausgeschriebenen Vergleichszeilen eine Tabelle `FELDER`.

Die URL heisst jetzt `?p=1,2,3`; die alten `?a=&b=` werden weiter gelesen,
damit geteilte Links von früher nicht ins Leere laufen.

Der Bestwert je Zeile wird nur markiert, wenn es überhaupt einen Unterschied
gibt - bei vier gleichen Zahlen leuchtete sonst die ganze Zeile auf. Vier ist
die Grenze, weil mehr auf einem Telefon nicht nebeneinander passt.

### D6. Spieler-Watchlist im `localStorage` · S · **erledigt 20.09.2026**
Merk-Knopf im Profil, Liste über der Suche. Kein Konto, kein Backend, keine
Übertragung - das steht auch so unter der Liste.

Gebaut mit `useSyncExternalStore` statt `useEffect` plus `useState`. Der erste
Anlauf setzte im Effect einen "bereit"-Zustand gegen Hydrationsfehler; der
Linter hat das zu Recht als kaskadierendes Rendern beanstandet.
`useSyncExternalStore` ist für genau diesen Fall gemacht und kennt einen
eigenen Snapshot fürs Server-Rendern.

Zwei Fallen dabei: der Snapshot muss referenzstabil sein, sonst rendert React
endlos - deshalb wird der geparste Wert zwischengespeichert. Und das
`storage`-Ereignis feuert nur in *anderen* Tabs, weshalb ein eigenes Signal
nötig ist, damit Knopf und Liste auf derselben Seite gleichziehen.

### D7. Sortierbare Tabellenköpfe · S · **erledigt für die Rangliste**
Spielzahl, Tore, Assists, Punkte und P/Spiel sind anklickbar, mit `aria-sort`
und sichtbarem Pfeil.

Nur absteigend: bei einer Rangliste will niemand die schlechtesten Skorer
zuoberst, und ein zweiter Zustand je Spalte wäre eine Bedienung, die keiner
sucht.

Die Sortierspalte kommt aus einer festen Zuordnung, nie direkt aus dem
URL-Parameter - sonst wäre der Spaltenname von aussen steuerbar.

Kader und Vergleichstabelle sortieren weiterhin fest; dort ist die
Zeilenzahl klein genug, dass sich der Aufwand nicht lohnt.

### D8. Diagramm der Karrierekurve · M · **erledigt 20.09.2026**
`app/components/Karrierekurve.tsx`, handgeschriebenes Inline-SVG, keine neue
Abhängigkeit. Unter zwei Datenpunkten rendert sie nichts - eine Linie durch
einen Punkt sagt weniger als die Tabelle darunter.

Mit `aria-label` und einem `<title>` je Datenpunkt, damit die Zahlen auch ohne
Sehen zugänglich sind.

### D9. CSV-Export · S · **erledigt 20.09.2026**
`GET /api/rankings/csv` mit denselben Filtern, Knopf über der Rangliste.
Höchstens 5000 Zeilen - ein Export ist eine Datei, kein Datenbankabzug.

Zwei Kleinigkeiten, die den Unterschied machen: Felder werden nach RFC 4180
maskiert, weil Vereinsnamen Kommas enthalten können, und der Datei geht ein BOM
voraus. Ohne ihn liest Excel sie als ANSI und macht aus `Sjögren` ein
`SjÃ¶gren`.

---

## E — Betrieb und Substanz

### E1. Sync parallelisieren und in Blöcken schreiben · M · **erledigt 20.09.2026**
Zwei Hebel, beide umgesetzt:

**Vereine laufen zu viert statt einzeln.** `mapWithConcurrency` lag bereits als
private Funktion in `app/api/teamstats/route.ts`; sie ist nach `lib/` gewandert
und trägt jetzt beide Stellen. Die 60-ms-Pause bleibt pro Arbeiter bestehen -
die API gehört nicht uns, und es geht um einen Lauf pro Nacht.

**Upserts gebündelt.** Der ursprüngliche Vorschlag `createMany` mit
`skipDuplicates` ist hier **falsch**: `createMany` kann nicht aktualisieren,
und der Sync lebt davon, bestehende Zeilen zu ergänzen, ohne gefüllte Werte mit
`null` zu überschreiben. Prisma hat kein Bulk-Upsert, also eine Transaktion je
200 Zeilen - ein Roundtrip statt 200.

Dabei fiel auf: eine Person kann in derselben Topscorer-Liste zweimal stehen.
Innerhalb einer Transaktion wäre das zweite Upsert auf dieselbe `apiId` ein
Konflikt mit sich selbst; die Liste wird deshalb vorher je `apiId`
zusammengefasst.

Der Kader-Sync wirft jetzt auch, wenn **alle** Vereine scheitern, statt still
null Spieler zu melden.

### E2. Sync-Protokoll in der Datenbank · S · **erledigt 20.09.2026**
Tabelle `SyncRun` (`art`, `season`, `gestartet`, `beendet`, `erfolg`, `fehler`,
`anzahl`, `notiz`), abfragbar über **`GET /api/sync`** - ohne Secret, weil die
Antwort nur sagt, wann der Sync lief und wie viel er schrieb.

Der Eintrag entsteht **vor** dem Lauf und bleibt offen, bis er endet. Ein
Datensatz ohne `beendet` heisst damit: läuft noch, oder hat den Prozess
mitgerissen - genau die Unterscheidung, die im Log fehlte.

Zwei bewusste Entscheidungen: Das Protokoll darf den Sync nie verhindern, also
werden seine eigenen Fehler nur geloggt. Und **`/api/health` bleibt frei
davon** - dort hängt der HEALTHCHECK, und ein Datenbankausfall darf keine
laufenden Container killen (steht so im Kommentar der Route).

### E3. Caching · S · **erledigt 20.09.2026**
`/api/filters` und `/api/rankings` cachen ihre Abfrage jetzt eine Stunde.

Nicht über `export const revalidate`, wie ursprünglich gedacht: das lässt Next
die Route beim Build prerendern, und der Build-Container hat keine
`DATABASE_URL` (`Dockerfile`, Stufe `builder`). Der Build wäre gescheitert.
Beide Routen bleiben deshalb `force-dynamic`, gecacht wird die Query per
`unstable_cache`.

Der Rate-Limiter steht bewusst **vor** dem Cache — er braucht die IP, und eine
gecachte Antwort darf das Limit nicht umgehen.

`/api/players` ist absichtlich nicht gecacht: jeder Tastendruck erzeugt einen
anderen Cache-Key, die Trefferquote wäre nahe null und der Cache würde mit
Einträgen volllaufen. Diese Route braucht D1, nicht E3.

Nachgemessen mit einer Wegwerfroute unter `next start`: drei Aufrufe mit
gleichem Schlüssel, die Funktion lief einmal. `unstable_cache` greift also auch
bei `force-dynamic`.

### E4. Tests, die etwas fangen · M · **erledigt 20.09.2026**
`tests/sync-bausteine.test.js` deckt `normalizePosition`, `withoutNulls`,
`currentSeason` und `mapWithConcurrency` ab; `extractSwissId` steckt seit A1 in
`tests/player-id.test.js`. Kein Framework, nur `assert`.

Jeder dieser Tests bildet einen Fehler ab, der wirklich passiert ist:
"Stürmerin" für eine männliche Person, eine `null`, die eine erfasste Spielzahl
überschreibt, und die Saisongrenze Ende Juli. Für `currentSeason` wird `Date`
kurzzeitig ersetzt, sonst liesse sich der 31. Juli nicht prüfen.

Bei `withoutNulls` ist der wichtigste Fall, dass `0` und `""` **bleiben** - nur
`null` fällt weg. Eine Funktion, die "leere" Werte entfernt, macht genau hier
gern den Fehler.

### E5. Fehlerseite statt leerer Tabelle · S · **erledigt 20.09.2026**
`lib/fehlertext.ts` macht aus dem Statuscode einen Satz, der stimmt: 502/503/504
sagt "swissunihockey.ch ist nicht erreichbar", 429 sagt "zu viele Anfragen",
ein Netzwerkfehler fragt nach der Verbindung.

**Der Befund war zu hart formuliert.** Die Seiten unterschieden bereits
zwischen `!res.ok` und einem leeren Ergebnis; was fehlte, war die
Unterscheidung *welcher* Fehler. "Bitte versuche es erneut" ist bei einem
Upstream-Ausfall ein falscher Rat.

Dazu `leerText()`: "Keine Spieler für diese Auswahl. Die Filter sind gültig, es
gibt nur nichts dazu." - damit ein Filter ohne Treffer nicht wie eine kaputte
Seite aussieht.

### E6. Datenherkunft je Block ausweisen · S · **erledigt 20.09.2026**
Komponente `<Quelle>` in `app/components/DataNote.tsx`, gesetzt an Übersicht,
Lizenzhistory, letzten Spielen, Karriere, Bilanz, Kader und Rangliste.

Live abgefragte Blöcke sind als solche gekennzeichnet ("direkt abgefragt") -
sie können etwas anderes zeigen als die synchronisierten Tabellen daneben, und
das ist kein Fehler, sondern ein Zeitunterschied. Zusammen mit dem Datenstand
aus A4 ist damit an jeder Zahl ablesbar, woher sie kommt und wie alt sie ist.

---

## F — Was ich nicht bauen würde

| Idee | Warum nicht |
|---|---|
| Benutzerkonten, Login, Favoriten serverseitig | D6 löst dasselbe mit `localStorage`. Auth heisst Passwörter, Mailversand, Datenschutz — für eine öffentliche Statistikseite ohne persönliche Daten reiner Aufwand |
| Native App | Eine responsive Tabelle ist eine responsive Tabelle. Kein Feature rechtfertigt zwei Codebasen |
| KI-Spielerbewertung / Prognosen | Ohne Spieldaten (B2) gibt es keine Grundlage. Mit nur Saisonsummen wäre jede "Prognose" eine als Zahl verkleidete Vermutung |
| Echtzeit-Liveticker | Der Upstream aktualisiert nicht in Echtzeit, und die Runden sind am Wochenende. WebSockets für Daten, die sich täglich ändern |
| GraphQL-Schicht | Sechs Routen, ein Konsument. Die Abstraktion hätte genau einen Client |
| Redis für den Rate-Limiter | `lib/rate-limit.ts` im Speicher reicht bei einer Instanz. Sinnvoll erst ab der zweiten |
| Prisma-Migrations "weil man das so macht" | In `betrieb.md` bewusst entschieden. Erst bei zweiter Umgebung oder zweitem Entwickler |

---

## Reihenfolge, wenn du morgen anfängst

1. ~~**D2** (Indizes) und **E3** (Caching)~~ — erledigt am 20.09.2026; bei D2 fehlt noch der `db push`
1b. ~~**A1–A5**~~ — erledigt am 20.09.2026, A2 nur zur Hälfte (kein Lizenzfilter in der Rangliste)
1c. ~~**B1, B2, B4, B5**~~, ~~**C1–C6**~~, ~~**D1, D3–D9**~~ und ~~**E1–E6**~~ — erledigt am 20.09.2026
1d. Am 20.09.2026 deployt, Schema eingespielt, alle sieben Saisons plus die
    Spiele von 2025/2026 synchronisiert.
1e. **B3** am 21.09.2026 gebaut und befüllt, **B6** entfällt (die Daten gibt es
    nicht), der Trigram-Index zu **D1** liegt. **Damit ist die Liste
    abgearbeitet**, bis auf Abschnitt F - der ist die Ablehnungsliste.
2. **B1** (`League`-Modell) — danach stimmen Filter, statt zu raten
3. **D1** (Suche in die Datenbank) — behebt den teuersten Codepfad im Projekt
4. **E2** (Sync-Protokoll) — beantwortet die Frage "lief der Cron?" ein für alle Mal
5. **B2** (`Game`-Modell) — das grosse Stück; alles unter C und die Hälfte von D lebt davon

**Alles vor B2 ist Aufräumen. B2 ist die einzige Erweiterung auf dieser Liste,
die die Seite in etwas anderes verwandelt.** Wenn du nur eines machst, dann das
— aber erst nach B1, sonst hängen die Spiele wieder an Zeichenketten.
