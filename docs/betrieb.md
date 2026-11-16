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

### Erledigt: kommende Partien in `Game` (21.10.2026)

Am 21.10.2026 um 11:44 UTC per `db push` eingespielt, danach deployt und die
Spiele 2026 neu gezogen. Der Abschnitt bleibt als Anleitung stehen.

Für den Spielplan (R1 in `neue-reiter.md`) sind `homeGoals` und `awayGoals`
nullable, und der alte Schlüssel aus Saison, Anstosszeit und Paarung ist weg
(er legte zwei Kategorien desselben Vereinspaars zur selben Zeit zusammen).
Das Delta, vorher mit `migrate diff` gezeigt (nur lesend):

    npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script

Erwartet ist genau das, und nichts sonst - vor allem kein `DROP INDEX` auf
die Trigram-Indizes und kein `DROP TABLE`:

    DROP INDEX "Game_season_playedAt_homeName_awayName_key";
    ALTER TABLE "Game" ALTER COLUMN "homeGoals" DROP NOT NULL,
                       ALTER COLUMN "awayGoals" DROP NOT NULL;

`db push` warnt beim Entfernen eines Unique-Index nicht vor Datenverlust; es
gehen dabei auch keine Daten verloren.

**Reihenfolge: erst `db push`, dann deployen, dann `?games=1`.** Der neue
Spiele-Sync legt kommende Partien mit `NULL` an. Steht die Spalte noch auf
`NOT NULL`, scheitert jedes Team, und der Schedule um 04:30 ist rot. Zwischen
`db push` und Deploy darf kein Spiele-Sync des alten Codes laufen: dessen
Upsert braucht den entfernten Schlüssel. Seiten und voller Sync laufen
dagegen weiter.

**Zurückrollen ist kein einzelner Schritt.** Der alte Code braucht den
Schlüssel zurück, und der lässt sich erst wieder anlegen, wenn die doppelten
Paarungen weg sind, die er früher verschluckt hat. Dazu kommt, dass der alte
Prisma-Client beim Lesen an den offenen Partien (`NULL`) scheitert. Wer
zurück will: offene Partien löschen, Duplikate bereinigen, Schlüssel anlegen,
erst dann den alten Code deployen.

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

### Erledigt: Trigram-Index für die Spielersuche (21.09.2026)

Die Suche vergleicht mit `ILIKE '%term%'`; ein B-Tree hilft dabei nicht. Seit
dem 21.09.2026 liegen vier GIN-Indizes mit `gin_trgm_ops` auf `firstName`,
`lastName`, `teamName` und `clubName`.

**Der Befehl, der vorher hier stand, war falsch.** Er indizierte
`lower("firstName")`, während die Abfrage `"firstName" ILIKE '%x%'` benutzt -
ein Index auf einem Ausdruck greift nur, wenn genau dieser Ausdruck auch in der
Abfrage steht. Für `ILIKE` braucht es keinen `lower()`-Index; pg_trgm legt
seine Trigramme ohnehin kleingeschrieben ab.

**Vier einzelne Indizes, nicht einer über vier Spalten.** Die Abfrage verknüpft
die Spalten mit `OR`; fände Postgres für einen der Zweige keinen Index, müsste
es die ganze Tabelle lesen und die übrigen Indizes wären wertlos.

So wurden sie angelegt (`unihockey` darf das: pg_trgm gilt seit Postgres 13 als
"trusted", ein Superuser ist nicht nötig):

    CREATE EXTENSION IF NOT EXISTS pg_trgm;
    CREATE INDEX CONCURRENTLY IF NOT EXISTS "player_firstname_trgm" ON "Player" USING gin ("firstName" gin_trgm_ops);
    CREATE INDEX CONCURRENTLY IF NOT EXISTS "player_lastname_trgm"  ON "Player" USING gin ("lastName"  gin_trgm_ops);
    CREATE INDEX CONCURRENTLY IF NOT EXISTS "player_teamname_trgm"  ON "Player" USING gin ("teamName"  gin_trgm_ops);
    CREATE INDEX CONCURRENTLY IF NOT EXISTS "player_clubname_trgm"  ON "Player" USING gin ("clubName"  gin_trgm_ops);

`CONCURRENTLY` sperrt die Tabelle nicht und darf **nicht** in einer Transaktion
stehen - also als eigener Befehl absetzen, nicht in einem Skript mit `BEGIN`.

### Gemessen, vorher und nachher

| Suchbegriff | ohne Index | mit Index |
|---|---|---|
| `an` (2 Zeichen) | 50.7 ms | 46.8 ms, weiterhin Seq Scan |
| `meier` | 21.8 ms | **0.83 ms** |
| `sjogren` | 20.7 ms | **0.12 ms** |
| `wiler` | - | **1.25 ms** |

**Ab drei Zeichen wirkt der Index, darunter nicht.** Das ist keine Fehlfunktion:
pg_trgm zerlegt den Suchbegriff in Dreiergruppen, und aus zwei Zeichen lässt
sich keine bilden. Die Suche erlaubt ab zwei Zeichen; diese Fälle bleiben beim
Tabellendurchlauf und damit bei rund 47 ms. Wer das ändern will, hebt die
Mindestlänge in `app/page.tsx` auf drei - das ist eine Bedienentscheidung,
keine technische.

### Warum die Indizes im Prisma-Schema stehen

Prisma kann sie zwar deklarieren (`type: Gin` mit `ops: raw("gin_trgm_ops")`),
aber die Extension nicht mitliefern. Der Eintrag im Schema hat trotzdem einen
harten Grund: **ohne ihn hätte `prisma db push` sie beim nächsten Abgleich als
überzählig gelöscht** - nachgewiesen mit `migrate diff`, das vier `DROP INDEX`
ausgab, bevor sie im Schema standen. Dieselbe Falle wie bei `RateLimitBucket`.

Wird die Datenbank je neu aufgebaut, muss `CREATE EXTENSION pg_trgm` **vor**
dem ersten `db push` laufen, sonst scheitert das Anlegen der Indizes.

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

**Seit 26.09.2026 als eigene Dokploy-Schedules** an der App, alle mit Zeitzone
`Europe/Zurich` und Shell `sh` (das Image ist Alpine, dort gibt es kein Bash):

| Schedule | Cron | Pfad |
|---|---|---|
| Sync swissunihockey | `0 4 * * *` | `/api/sync` |
| Sync Spiele | `30 4 * * *` | `/api/sync?games=1` |
| Sync Ereignisse | `0 5 * * *` | `/api/sync?events=1` |

Versetzt, weil alle drei dasselbe Schloss teilen - ein Aufruf während eines
laufenden Syncs bekommt `409` und der Schedule meldet einen Fehlschlag. Der
volle Sync braucht zurzeit rund 2,5 Minuten.

Der Dialog "Add Schedule" in Dokploy behält die Werte des zuletzt angelegten
Eintrags. Wer einen zweiten anlegt, muss jedes Feld leeren, sonst hängt der neue
Befehl hinter dem alten.

    node -e 'const r=require("http").request({host:"127.0.0.1",port:6003,path:"/api/sync?games=1",method:"POST",headers:{Authorization:"Bearer "+process.env.SYNC_SECRET}},x=>{let d="";x.on("data",c=>d+=c);x.on("end",()=>{console.log(x.statusCode,d);process.exit(x.statusCode===202?0:1)})});r.on("error",e=>{console.error(e.message);process.exit(1)});r.end()'

Dasselbe Schloss wie der volle Sync, also `409`, solange einer der beiden läuft.
Im Log steht am Ende `Spiele-Sync fertig (Saison ...): ... geschrieben aus ...
Teams, ... fehlgeschlagen`. Schlagen **alle** Teams fehl, wirft der Lauf einen
Fehler, statt still nichts zu tun.

Die Zahl "geschrieben" ist etwa doppelt so hoch wie die Zahl der Partien - jede
kommt einmal von jeder Mannschaft herein.

**Seit dem 21.10.2026 holt der Lauf die ganze Saison je Team**
(`games_per_page=100`) statt nur der Standardseite mit zehn Partien, und
dazu die kommenden Partien. Es bleibt bei einer Anfrage je Team; lokal
gemessen dauerte 2026 150 s statt 116 s, weil rund viermal so viele Zeilen
geschrieben werden. Der Ereignis-Lauf um 05:00 hat weiterhin genug Abstand. Die Notiz im `SyncRun` nennt zusätzlich, wie viele
abgesagte Partien entfernt wurden und wie viele Zeilen ohne Spiel-ID kamen
(bisher keine).

## Ereignis-Sync (B3, seit 21.09.2026)

`POST /api/sync?events=1` zieht die Tore, Strafen und den besten Spieler je
Partie aus `/api/game_events`. Setzt voraus, dass der Spiele-Sync vorher lief -
ohne `Game.apiId` gibt es nichts abzufragen.

Der Lauf holt nur Partien **ohne** Ereignisse. Ein abgeschlossenes Spiel ändert
sie nicht mehr, deshalb ist ein zweiter Aufruf billig und trägt nach, was beim
ersten scheiterte. Das ist kein Schönheitsfehler, sondern nötig: siehe unten.

### Die Verbindung bricht ab - untersucht am 21.09.2026

Bei langen Läufen scheitern regelmässig einzelne Abfragen mit `Server has
closed the connection`, beim Spiele-Sync etwa 87 von 222 Teams. **Die Ursache
liegt nicht in dieser Anwendung und nicht in der Datenbank selbst.**

Was ausgeschlossen ist, jeweils gemessen:

| Verdacht | Befund |
|---|---|
| Prisma | Ein reiner `pg`-Client bricht genauso ab, mit `ECONNRESET` |
| Verbindungslimit | `max_connections` 200, belegt waren 19 |
| Timeouts | `statement_timeout`, `idle_session_timeout`, `idle_in_transaction_session_timeout` stehen alle auf 0 |
| Failover | `pg_postmaster_start_time` unverändert seit 08:34, immer derselbe Pod, `pg_is_in_recovery` false |
| Container-Neustart | Laufzeit aus `/api/health` stieg während eines betroffenen Laufs durchgehend |
| Upstream-404 | Stichprobe von 25 Teams der Saison 2024: alle 200 |
| Conntrack | auf `k3s-emma-1` 4769 von 262144, keine Kernel-Meldungen |
| Überlastung | Nodes bei 6-11 % CPU, Postgres-Pods bei 7-19 Millicores, keine Ressourcenlimits gesetzt |

**Was die Postgres-Logs zeigen** (`kubectl logs -n postgres <primary> -c postgres`):

    could not receive data from client: Connection reset by peer
    FATAL: canceling authentication due to timeout   (sql_state 57014)

Beides im Sekundentakt - und **nicht nur für `unihockey`, sondern genauso für
`tri-train`**. Es ist also ein clusterweites Problem, keines dieser App. Ein
Authentifizierungs-Timeout bedeutet, dass schon der Verbindungsaufbau über
60 Sekunden nicht durchkommt, während die Datenbank praktisch nichts zu tun hat.

> **Korrektur vom 22.09.2026: der Node war es nicht.** Die Ursache ist ein
> ARP-Konflikt auf `10.11.5.40`, siehe den nächsten Abschnitt. Die folgende
> Deutung bleibt als Verlauf stehen - sie war eine Korrelation, keine Ursache.

~~Es war der Node.~~ Der Primary lag auf `k3s-bruno-1` - demselben Node, auf
dem auch die beiden beendeten Pooler-Pods liegen und dessen Image-Bereinigung
mit `FreeDiskSpaceFailed` scheitert (80,6 % von 31,6 GB belegt).

Am 21.09.2026 wurde der Primary per Switchover auf `k3s-emma-1` verschoben:

    kubectl cnpg promote postgres-ha postgres-ha-11 -n postgres

**Das Ergebnis, gemessen an denselben Läufen:**

| Lauf | vorher (Primary auf bruno) | nachher (auf emma) |
|---|---|---|
| `games` 2023 | 87 von 222 fehlgeschlagen | 0 von 222 |
| `games` 2024 | 121 von 459 | 14 von 459 |
| `events` 2024 | - | 2 von 1449 |

In den Postgres-Logs des neuen Primary: **keine Authentifizierungs-Timeouts
mehr** (vorher mehrfach `FATAL: canceling authentication due to timeout`), und
statt eines Abbruchs im Sekundentakt nur noch vereinzelte.

### Die eigentliche Ursache: zwei Nodes beanspruchen `10.11.5.40` (22.09.2026)

Am 22.09.2026 kamen die Abbrüche zurück - nach einem weiteren Switchover lag
der Primary auf `k3s-dimi-1`, und Profil- und Teamseiten lieferten live
meistens 500 (`P1017`). Die Spur führte diesmal nicht zum Node, sondern zur
IP davor.

**kube-vip führte zwei getrennte Leader-Wahlen für dieselbe Adresse.** Im
DaemonSet `kube-vip-ds` (`kube-system`) ist `address=10.11.5.40` die
Control-Plane-VIP (`cp_enable=true`, Lease `plndr-cp-lock`), und die
LoadBalancer-Services `postgres-ha-lb`, `postgres-ha-pooler-lb` und
`pgadmin-lb` liegen ebenfalls auf `.40` (`svc_enable=true`, Lease
`plndr-svcs-lock`). Die cp-Lease hielt bruno, die svcs-Lease dimi - also
meldeten **beide** Nodes `.40` alle 3 Sekunden per Gratuitous ARP an.

Gemessen auf emma mit `tcpdump -eni ens18 "arp and host 10.11.5.40"`:
abwechselnd `bc:24:11:de:8b:16` (dimi) und `bc:24:11:4a:a4:1c` (bruno). Die
Pakete einer offenen Verbindung landeten damit mal auf dem einen, mal auf dem
anderen Node; der jeweils andere kennt den Flow nicht und die Verbindung
stirbt. **Deshalb meldeten beide Seiten, die andere habe geschlossen:**
Postgres `could not receive data from client: Connection reset by peer`,
Prisma `Server has closed the connection`. Keine Seite hat es getan.

Die Belege im Log des Primary (6 h vor dem Fix): 1229 Resets, gleichmässig
rund 200 pro Stunde, fast alle auf untätigen Verbindungen, dazu 19
Authentifizierungs-Timeouts. Die Quelladressen waren `10.42.0.1` (SNAT dimi)
**und** `10.42.1.0` (SNAT bruno) - zwei Eintrittsnodes für eine einzige VIP.
Das erklärt auch den scheinbaren Erfolg vom 21.09.: der Switchover änderte,
welche Verbindungen über welchen Node liefen, nicht den Konflikt.

**Der Fix**, am 22.09.2026 um 20:13 UTC angewendet:

    kubectl set env ds/kube-vip-ds -n kube-system cp_enable=false

Die Control-Plane-VIP brauchte niemand: auf `.40:6443` bestanden **0**
Verbindungen, die Nodes sprechen ihren API-Server über `127.0.0.1:6443`. Nur
`k3s-emma-1` trägt `--server https://10.11.5.40:6443` für den Beitritt, und das
bleibt erreichbar - `.40` hält weiterhin der svcs-Leader, und der API-Server
lauscht auf jedem Node. Nach dem Rollout antworten `.40:5432`, `:6432`,
`:9090` und `:6443`, und im ARP-Verkehr erscheint nur noch eine MAC.

**Wirkung, gleiche Messung vor und nach dem Fix:**

| | 70 min vorher | 30 min nachher |
|---|---|---|
| Resets `tri-train` | 274 | **0** |
| Resets `unihockey` | 45 | 5 |
| Authentifizierungs-Timeouts | 7 | **0** |

Was übrig bleibt, stammt fast nur von den PgBouncer-Pods (`10.42.0.46`,
`10.42.3.107`) - das ist deren normaler Wechsel im Pool, kein Netzfehler.

**Merke für die Diagnose:** melden Client *und* Server, die jeweils andere
Seite habe die Verbindung beendet, sitzt der Fehler dazwischen. Bei einer VIP
zuerst prüfen, ob genau ein Gerät sie per ARP beansprucht.

### k3s-bruno-1 aufgeräumt (21.09.2026)

Belegung von **85 % auf 72 %** gesenkt, frei sind jetzt 7,4 statt 4,4 GB.

Der Platzfresser war **nicht** die Container-Ablage, sondern das Journal:
`/var/log` belegte 3,0 GB, `journalctl --vacuum-size=400M` gab davon **2,5 GB**
frei. Ein `crictl rmi --prune` brachte gar nichts - es war kein einziges Image
ungenutzt. Genau deshalb scheiterte die Bereinigung des kubelet mit
`FreeDiskSpaceFailed`: es gab schlicht nichts, was es hätte löschen dürfen.

**Der SSH-Key wird auf diesem Node nicht angenommen.** Der Weg führte über
einen Debug-Pod mit Host-Zugriff, vom Nachbarn aus:

    kubectl debug node/k3s-bruno-1 --image=busybox:1.36 --profile=general       --attach=false -q -- chroot /host sh -c 'journalctl --vacuum-size=400M; df -h /'

Die Ausgabe holt man danach mit `kubectl logs <node-debugger-pod>`.

**Damit das nicht wiederkommt**, gehört auf dem Node eine Obergrenze ins
Journal - `SystemMaxUse=500M` in `/etc/systemd/journald.conf`. Ohne sie wächst
es erneut auf mehrere Gigabyte. Das braucht einen Zugang zum Node selbst.

Offen geblieben: zwei beendete Pooler-Pods und die Debug-Pods liegen noch
herum. Sie kosten keinen Platz, nur Übersicht:

    kubectl delete pod -n postgres postgres-ha-pooler-59f8d99d64-94br7 postgres-ha-pooler-59f8d99d64-p7847
    kubectl delete pod --field-selector status.phase==Succeeded

### Korrektur: der Pooler ist nicht tot

Eine frühere Fassung dieser Datei behauptete, der PgBouncer-Pooler stehe seit
52 Tagen still. **Das war falsch** - es waren nur die ersten Zeilen der
Pod-Liste. Das Deployment ist `2/2 READY`, zwei Pods laufen auf `k3s-dimi-1`
und `k3s-emma-1`.

Die beiden Einträge mit Status `Completed` gehören zu einem alten ReplicaSet
und wurden nie aufgeräumt. Beide liegen auf `k3s-bruno-1`; das galt hier als
weiterer Hinweis auf diesen Node, ist nach dem ARP-Befund aber bedeutungslos.

### Was die App inzwischen abfängt

`mitWiederholung()` in `lib/sync.ts` versucht Schreibvorgänge bis zu dreimal
neu, aber **nur bei Verbindungsfehlern**; ein fachlicher Fehler wird sofort
durchgereicht. Messbar: derselbe Lauf, der vorher 87 von 222 Teams verlor,
meldet jetzt **0 fehlgeschlagen**.

Seit dem 22.09.2026 wiederholt zusätzlich `lib/db.ts` jeden **Lesezugriff**
bei einem Verbindungsfehler bis zu dreimal und verwirft vorher den Pool. Das
deckt alle Seiten und API-Routen ab, nicht nur den Sync.

Beides ist ein Sicherheitsnetz, keine Behebung - die Ursache war der
ARP-Konflikt oben. Ein Failover des Primary reisst die Verbindungen weiterhin
einmal ab, genau dafür bleibt die Wiederholung drin.

### Praktische Folge für den Sync

Lange Läufe mehrfach starten. Der Ereignis-Sync zieht ohnehin nur Partien ohne
Daten, ein zweiter Aufruf holt also nach, was beim ersten scheiterte. Ein
Prisma-Client mit einmal gekappter Verbindung erholt sich nicht - ein neuer
Prozess schon.

**Es trifft auch einzelne Anfragen.** Am 21.09.2026 lieferte `/api/players`
einmal einen 500er, Sekunden später wieder 200. Eine Wiederholung in
`lib/db.ts` würde das verdecken; solange die Ursache im Netzwerk ungeklärt ist,
verdeckt sie das eigentliche Problem.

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

## Offen: Umstieg von api-v2 auf die Legacy-API (Stand 03.11.2026)

swissunihockey nennt `api-v2.swissunihockey.ch` die "ablaufende API", ein
Abschaltdatum gibt es nicht. Der Nachfolger ist
`https://office.swissunihockey.ch/api/legacy/...` (Doku unter `/api/legacy/doc`).
Seit 2026/27 kostet der Zugang CHF 500 pro Jahr und Verein, bei kommerzieller
Nutzung je nach Anwendungsfall. Der heutige v2-Token gibt dort 401.

**Zugang beantragen:** Formular https://forms.cloud.microsoft/e/SAMHtirbTV
(erste Seite: Name, Vorname, E-Mail, "Gehörst du einem Verein an?"), Kontakt
api@swissunihockey.ch.

**Stand 08.11.2026:** v2 gibt seit dem 03.11. auf jeden Sync 401, letzter
erfolgreicher Lauf am 02.11. Mail an api@swissunihockey.ch am 08.11. aus
Outlook gesendet: Frage nach kostenlosem Zugang für Privatpersonen, Verweis
auf den bestehenden Account (DevId 1682, registriert am 26.04.2026 mit
jonas.leuenberger@outlook.de, damals ohne Verein und gratis). **Das Formular
ist bewusst nicht abgeschickt:** Seite 2 verlangt eine Rechnungsadresse, es
ist also eine kostenpflichtige Bestellung. Erst nach der Antwort entscheiden.

**Antwort von swissunihockey (16.11.2026, Murielle):** Privatpersonen bekommen
Zugang, aber zu den Vereinskonditionen (CHF 500 pro Jahr), kostenlose Zugänge
gibt es nicht mehr. Der v2-Token wird nicht wieder freigeschaltet; nach der
Bestellung kommen Key und Secret normalerweise am selben Arbeitstag. Keine
Vorgaben zu Rate-Limits oder Quellenangabe.

**Was sich laut Doku ändert:** nur der Weg zum Token.
`POST /api/legacy/bo/session/auth` mit `api_key` und `secret` als Formulardaten
liefert einen `auth_token`. Der geht wie bisher als Query-Parameter
`?auth_token=` mit. Die Pfade heissen gleich. Offen und erst mit Zugangsdaten
prüfbar sind drei Dinge: ob die Antworten dasselbe Format haben, wie lange
der Token gilt und welche Rate-Limits gelten.

**Die Basis-URL steht seit dem 09.11.2026 an einer Stelle:** `BASE_URL` in
`lib/swissunihockey.ts`. Sync und Profilseite rufen dasselbe `apiFetch` auf.

**Ablauf, sobald `api_key` und `secret` da sind:**

1. Token von Hand holen:
   `curl -X POST -d "api_key=…&secret=…" https://office.swissunihockey.ch/api/legacy/bo/session/auth`
2. Mit diesem Token jeden genutzten Endpunkt einmal gegen v2 vergleichen:
   `/leagues`, `/clubs`, `/teams?mode=by_club`, `/teams/:id/players`,
   `/topscorers/su`, `/groups`, `/rankings`, `/games?mode=team`,
   `/game_events/:id`, `/players/:id`, `/players/:id/statistics`.
3. Ist das Format gleich und der Token langlebig: die drei Basis-URLs
   umstellen, den Token in Dokploy als `SWISS_UNIHOCKEY_AUTH_TOKEN` setzen,
   fertig. Läuft der Token ab, holt ihn die App selbst über `/bo/session/auth`;
   dann kommen `SWISS_UNIHOCKEY_API_KEY` und `SWISS_UNIHOCKEY_SECRET` dazu.
4. Einmal `POST /api/sync` laufen lassen und mit dem letzten v2-Lauf vergleichen
   (`GET /api/sync` zeigt die Zahlen).

## Schutz vor Teilausfällen im Sync (Audit 09.11.2026)

Was der Sync seit dem Audit (`AUDIT-2026-11-09.md`) anders macht:

- **401/403 bricht den Lauf sofort ab.** Danach fragt die App zehn Minuten
  lang gar nicht mehr beim Upstream nach, auch nicht für Profil- und
  Ligaseiten. Jeder Abruf hat einen Timeout (Sync 15 s, Seiten 4 s).
- **Aufräumen nur nach einem sauberen Lauf.** `cleanupStaleSeason` löscht
  nichts, wenn ein Abruf vorübergehend scheiterte (Timeout, Netzwerk, 429,
  502-504, Formatfehler) oder wenn mehr als 20 % der Zeilen der Saison
  verschwänden. Der Grund steht dann im `SyncRun` unter `fehler`
  („Aufräumen übersprungen: …“). Bleibt das mehrere Nächte so, ist es ein
  echter Befund: Zahlen im Lauf ansehen, nicht die Grenze hochsetzen.
  400/404/500 gelten weiter als „keine Daten“ (Teams ohne Kaderliste).
- **Spalten werden am Inhalt geprüft.** Topscorer- und Kaderlisten werden
  weiter über die Position gelesen, die Titel sind nicht belegt. Geht
  Tore + Assists = Punkte in weniger als 90 % der Zeilen auf (beim Kader
  zusätzlich ein plausibler Jahrgang), bricht der Lauf ab statt falsche
  Zahlen zu schreiben. Beim Umstieg auf die Legacy-API ist das die erste
  Stelle, die anschlägt, falls sich das Format geändert hat.
- **Rate-Limit über `CF-Connecting-IP`.** Der erste Eintrag in
  `X-Forwarded-For` war vom Client frei wählbar. `POST /api/sync` mit
  gültigem Secret zählt nicht mehr gegen das Limit; nur Fehlversuche.
- **Sperre über `SyncRun`.** Ein offener Lauf der letzten zwei Stunden
  blockiert einen neuen (409), auch über Container hinweg. Ein abgestürzter
  Lauf sperrt damit höchstens zwei Stunden.
- `GET /api/sync` zeigt den Fehlertext nur noch mit Secret.
- `scripts/sync.mjs` ist gelöscht; es löschte bei 401 die laufende Saison.

**Schemaänderung:** `PlayerVisit` hat eine Spalte `gesehen`. Die App legt sie
selbst an (`ADD COLUMN IF NOT EXISTS`), sie steht auch im Schema, damit der
nächste `db push` sie nicht löscht. Einträge älter als 90 Tage werden
gelöscht, „Meistgesucht“ zählt damit die letzten 90 Tage.
