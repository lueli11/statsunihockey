# Betrieb

## Datenbankschema: bewusst ohne Migrations

Das Schema wird mit `prisma db push` in die Datenbank gebracht, nicht mit
`prisma migrate`. Es gibt deshalb kein `prisma/migrations/` und keine Historie.

**Das ist eine Entscheidung, kein Versehen.** Für ein Schulprojekt mit einer
einzigen Umgebung und einem einzigen Entwickler ist der Aufwand einer
Migrationskette nicht gerechtfertigt.

Was das im Alltag heisst:

- Schemaänderung: `prisma/schema.prisma` anpassen, dann `npx prisma db push`
  gegen die Zieldatenbank. Der Deploy-Container macht das **nicht** von selbst.
- Es gibt kein Rollback. Wer eine Spalte löscht, löscht sie mit den Daten.
- `db push` kann bei Änderungen, die Datenverlust bedeuten (Spalte entfernen,
  Typ verengen), nachfragen oder abbrechen. Die Warnung ernst nehmen.

### Erledigt: Schemaänderungen vom 20.09.2026 eingespielt

Am 20.09.2026 per `prisma db push` auf `10.11.5.40:5432` angewendet, danach
alle sieben Saisons neu gezogen. Der Abschnitt bleibt als Anleitung für den
nächsten Fall stehen.

**Eine Falle, die dabei auffiel:** `prisma db push` wollte `RateLimitBucket`
löschen. Die Tabelle legt `lib/rate-limit.ts` selbst per
`CREATE TABLE IF NOT EXISTS` an und stand deshalb nie im Schema - was Prisma
nicht kennt, hält es für überzählig. Sie steht jetzt im Schema. Wer künftig
eine Tabelle an Prisma vorbei anlegt, muss sie dort eintragen, sonst ist sie
beim nächsten `db push` weg.

Von einem Rechner ausserhalb des Clusters braucht die Verbindung
`?sslmode=disable` - der CNPG-Cluster hat eine eigene CA. Im Container klappt
TLS, dort steht die URL ohne Zusatz.

### Anleitung: Schemaänderungen einspielen

Der Deploy-Container macht **kein** `db push`. Jede Schemaänderung muss von
Hand in die Datenbank, mit gesetzter `DATABASE_URL`:

    npx prisma db push

Wer die Änderungen lieber sieht, bevor sie laufen: dasselbe Delta steht fertig
in **`docs/schema-2026-09-20.sql`** und lässt sich direkt einspielen. Dann als
Rolle `unihockey` ausführen, damit die neuen Tabellen ihr gehören und nicht dem
Superuser - sonst darf die App sie nicht lesen.

**Das muss vor dem Deploy passieren, nicht danach.** Der Prisma-Client wählt bei
jeder `Player`-Abfrage alle Spalten des Modells aus, auch `penaltyMin` und
`leagueId`. Fehlen sie in der Datenbank, scheitert nicht nur das neue Feature,
sondern jede Abfrage - Suche, Rangliste, Profil, alles.

Der Befehl legt Indizes, drei Tabellen und drei nullable Spalten an - alles
additiv, kein Datenverlust; die Warnung davor darf hier nicht erscheinen. Falls
doch, abbrechen und nachsehen, was sonst noch am Schema hängt. Postgres sperrt
die Tabelle beim Anlegen des Index kurz - bei rund 70'000 Zeilen ist das
Sekundensache, aber nicht während eines laufenden Syncs machen.

Danach je Saison ein voller Sync, sonst bleiben `leagueId`, `penaltyMin` und
`yearOfBirth` leer. Erst wenn die Ligen gefüllt sind, lohnt es sich, den
Liga-Filter von `teamName contains` auf `leagueId` umzustellen.

Nach dem Sync vom 20.09.2026 stehen die Daten: 34'306 der 35'855 Spieler haben
eine `leagueId` (die restlichen stehen in keiner Topscorer-Liste), 5434 haben
Jahrgang und Strafminuten (die aus Kaderlisten), dazu 340 Ligen und rund 1500
Partien aus den Saisons 2025 und 2026.

### Offen: Trigram-Index für die Spielersuche

Die Suche vergleicht mit `ILIKE '%term%'`. Ein B-Tree hilft dabei nicht, und
`prisma db push` kann den passenden Index nicht anlegen - er muss einmalig von
Hand gesetzt werden:

    CREATE EXTENSION IF NOT EXISTS pg_trgm;
    CREATE INDEX CONCURRENTLY IF NOT EXISTS player_name_trgm
      ON "Player" USING gin (lower("firstName") gin_trgm_ops, lower("lastName") gin_trgm_ops);

`CONCURRENTLY` sperrt die Tabelle nicht, läuft dafür länger und **darf nicht in
einer Transaktion stehen** - also als eigener Befehl absetzen, nicht in einem
Skript mit `BEGIN`.

Ohne diesen Index funktioniert die Suche korrekt, liest aber die ganze Tabelle.
Bei rund 70'000 Zeilen fällt das kaum auf; es ist Vorsorge, keine Reparatur.
Wird `db push` je mit `--force-reset` ausgeführt, ist der Index weg und muss
neu gesetzt werden.

Wenn das Projekt je eine zweite Umgebung bekommt oder mehrere Leute daran
arbeiten, ist der Zeitpunkt für echte Migrations gekommen. Der Umstieg geht
dann über eine Baseline: die initiale Migration aus dem Schema erzeugen
(`prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma
--script`), sie einmalig als angewendet markieren (`prisma migrate resolve
--applied <name>`) und erst danach `prisma migrate deploy` in den Start-Befehl
aufnehmen. Diese Reihenfolge ist zwingend - andernfalls versucht der Container
beim nächsten Deploy, Tabellen anzulegen, die bereits existieren.

## Sync: Dokploy-Schedule

`POST /api/sync` befüllt die Datenbank. Die Route ruft sich nicht selbst auf;
ohne Zeitplan altern die Daten still vor sich hin.

### Wie lange der Sync läuft

Ein vollständiger Durchlauf am 18.09.2026 hat **rund sechs Minuten** gebraucht.
Der Grund: 346 Vereine, je ein Call pro Team, dazu 60-ms-Pausen zwischen den
Calls und ein einzelner Upsert pro Spieler bei gut 10'000 Spielern - alles
streng nacheinander.

Seit dem 20.09.2026 laufen die Vereine zu viert und die Upserts gebündelt in
Transaktionen zu 200. **Gemessen am selben Tag, alle sieben Saisons:**

| Saison | Dauer | geschrieben |
|---|---|---|
| 2020 | 94 s | 1547 |
| 2021 | 101 s | 1665 |
| 2022 | 93 s | 2072 |
| 2023 | 133 s | 7392 |
| 2024 | 185 s | 12737 |
| 2025 | 192 s | 13650 |
| 2026 | 133 s | 7045 |

Aus sechs Minuten sind also **anderthalb bis gut drei** geworden, je nach
Saison. Jeder Lauf meldete "0 entfernt", und die Gesamtzahl der Spieler war
vorher wie nachher 35'855 - `cleanupStaleSeason` hat nichts abgeräumt, was es
nicht sollte.

Die Parallelität von vier verträgt der Upstream: 16 Vereinsabfragen in einer
Stichprobe, alle 200, keine Drosselung.

Das hat Folgen:

- Kein Intervall unter einer Stunde. Ein zweiter Durchlauf, der startet
  während der erste noch läuft, verdoppelt die Last auf dieselbe Datenbank.
- **Die Route wartet nicht ab.** Sie prüft Secret und Parameter, startet den
  Sync und antwortet sofort mit `202`. Das Ergebnis - fertig oder gescheitert -
  steht im Container-Log. Ein zweiter Aufruf bei laufendem Sync bekommt `409`.
- Die Route ist auf 6 Aufrufe pro 15 Minuten je IP begrenzt.

### Lief der Cron? (seit 20.09.2026)

    curl -fsS https://statsunihockey.jonasleuenberger.com/api/sync

Gibt die letzten zehn Läufe mit Start, Ende, Erfolg und Anzahl zurück, ohne
Secret. Ein Eintrag **ohne** `beendet` heisst: läuft noch, oder der Prozess ist
mittendrin gestorben. Das ersetzt das Suchen in Container-Logs, die beim
nächsten Deploy ohnehin weg sind.

### Empfohlener Zeitplan

Täglich nachts, etwa `0 4 * * *`. Die Runden werden am Wochenende gespielt,
öfter als einmal täglich bringt keine neuen Daten.

### Befehl für den Schedule

Läuft der Schedule **im Container der App**, ist `SYNC_SECRET` schon als
Umgebungsvariable da und der Aufruf geht über localhost - kein Weg über das
öffentliche Netz, kein Reverse Proxy dazwischen:

    node -e 'const r=require("http").request({host:"127.0.0.1",port:6003,path:"/api/sync",method:"POST",headers:{Authorization:"Bearer "+process.env.SYNC_SECRET}},x=>{let d="";x.on("data",c=>d+=c);x.on("end",()=>{console.log(x.statusCode,d);process.exit(x.statusCode===202?0:1)})});r.on("error",e=>{console.error(e.message);process.exit(1)});r.end()'

Der Aufruf ist nach Sekunden zurück, weil die Route nur den Start bestätigt.
Exit-Code 1 bei allem ausser `202` - also bei falschem Secret (`401`), zu vielen
Aufrufen (`429`) oder einem bereits laufenden Sync (`409`).

`node` ist im Image vorhanden, `curl` nicht - das Basisimage ist
`node:22-alpine`.

**Dokploy bricht Schedules nach fünf Minuten ab.** Deshalb darf der Befehl nicht
auf das Ende des Syncs warten; ein Aufruf, der sechs Minuten blockiert, wird
gekillt und als Fehlschlag gemeldet, obwohl der Sync durchläuft.

Läuft der Schedule **ausserhalb des Containers**, geht es über die öffentliche
URL. Das Secret muss dort separat hinterlegt werden:

    curl -fsS -X POST https://statsunihockey.jonasleuenberger.com/api/sync \
      -H "Authorization: Bearer $SYNC_SECRET"

### Einrichten

1. In Dokploy beim Projekt unter **Schedules** einen neuen Eintrag anlegen.
2. Cron `0 4 * * *`, Befehl siehe oben.
3. Nach dem ersten Durchlauf die Logs des **App-Containers** prüfen (nicht die
   des Schedules - der ist nach Sekunden fertig). Dort steht am Ende des Syncs
   eine Zeile `Sync fertig (Saison ...): ... Topscorer, ... Kader, ... entfernt,
   ...s` oder `Sync fehlgeschlagen`.

## Spiele-Sync

`POST /api/sync?games=1` zieht die Spiele der Saison. Er läuft **nicht** im
täglichen Sync mit: er geht über dieselben Teams wie der Kader-Sync und würde
die sechs Minuten etwa verdoppeln.

    node -e 'const r=require("http").request({host:"127.0.0.1",port:6003,path:"/api/sync?games=1",method:"POST",headers:{Authorization:"Bearer "+process.env.SYNC_SECRET}},x=>{let d="";x.on("data",c=>d+=c);x.on("end",()=>{console.log(x.statusCode,d);process.exit(x.statusCode===202?0:1)})});r.on("error",e=>{console.error(e.message);process.exit(1)});r.end()'

Dasselbe Schloss wie der volle Sync, also `409`, solange einer der beiden läuft.
Im Log steht am Ende `Spiele-Sync fertig (Saison ...): ... geschrieben aus ...
Teams, ... fehlgeschlagen`. Schlagen **alle** Teams fehl, wirft der Lauf einen
Fehler, statt still nichts zu tun.

Die Zahl "geschrieben" ist etwa doppelt so hoch wie die Zahl der Partien - jede
kommt einmal von jeder Mannschaft herein.

## Ereignis-Sync (B3, seit 21.09.2026)

`POST /api/sync?events=1` zieht die Tore, Strafen und den besten Spieler je
Partie aus `/api/game_events`. Setzt voraus, dass der Spiele-Sync vorher lief -
ohne `Game.apiId` gibt es nichts abzufragen.

Der Lauf holt nur Partien **ohne** Ereignisse. Ein abgeschlossenes Spiel ändert
sie nicht mehr, deshalb ist ein zweiter Aufruf billig und trägt nach, was beim
ersten scheiterte. Das ist kein Schönheitsfehler, sondern nötig: siehe unten.

### Die Verbindung bricht bei langen Läufen ab

Beim Füllen am 21.09.2026 scheiterten regelmässig einzelne Abfragen mit
`Server has closed the connection` - beim Spiele-Sync 57 von 467 Teams, beim
Ereignis-Sync 123 von 1416 Partien. **Das passiert auch von einem Rechner
ausserhalb des Clusters, nicht nur im Container**, und die Seite selbst läuft
dabei ungestört weiter.

`10.11.5.40` ist eine LoadBalancer-IP, die dem CNPG-Primary folgt; wandert der
Primary, sind alle offenen Verbindungen weg. Das ist die naheliegende
Erklärung, aber **nicht bewiesen** - wer es genau wissen will, schaut während
eines Laufs in die CNPG-Logs.

Praktische Folge: lange Läufe mehrfach starten, bis `partien` auf die Zahl
sinkt, die ohnehin keine Daten hat. Ein Prisma-Client mit einer einmal
gekappten Verbindung erholt sich nicht - ein neuer Prozess schon.

## Einmalig: Saisons nach der apiId-Umstellung nachziehen

Bis zum 18.09.2026 war die `apiId` saisonlos (`player-<id>`). Ein Spieler hatte
damit genau einen Datensatz, egal über wie viele Saisons hinweg er spielte. Jeder
Sync überschrieb dessen Zahlen - das `season`-Feld blieb aber auf dem Wert vom
ersten Anlegen stehen, weil es beim Update nie mitgeschrieben wurde.

Die Folge: ein Spieler, der seit 2022 durchgehend spielt, trug das Etikett
`2022` und die Zahlen des jeweils letzten Syncs. **Das betrifft nicht nur die
Vorsaison, sondern jedes Saison-Etikett im Bestand.**

Seit dem 18.09.2026 lautet die `apiId` `ps-<saison>-<id>`, es gibt also einen
Datensatz pro Spieler **und** Saison. Beim ersten Sync danach hebt
`migrateLegacyApiIds()` den Altbestand automatisch auf das neue Schema; ab dann
ist die Funktion wirkungslos.

Die falsch etikettierten Zahlen repariert das aber nicht - dafür muss jede
Saison einmal neu gezogen werden:

    for s in 2020 2021 2022 2023 2024 2025 2026; do
      curl -fsS -X POST "https://statsunihockey.jonasleuenberger.com/api/sync?season=$s" \
        -H "Authorization: Bearer $SYNC_SECRET"
    done

Sieben Saisons zu je rund sechs Minuten, also gut **40 Minuten**. Die Route ist
auf 6 Aufrufe pro 15 Minuten je IP begrenzt - bei sechs Minuten Laufzeit pro
Durchlauf greift das Limit nicht, solange die Aufrufe wie oben nacheinander
laufen.

`cleanupStaleSeason` räumt dabei je Saison auf, was in dem Lauf nicht mehr
auftaucht. Ob die Umstellung gegriffen hat, zeigt ein Blick auf eine beliebige
`apiId`: sie muss mit `ps-` beginnen, nicht mit `player-`.
