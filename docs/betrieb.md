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

Gemessen am 18.09.2026: 5 Vereine mit 36 Teams brauchen 4,7 Sekunden reine
Upstream-Zeit. Die Saison 2025/26 hat **346 Vereine**, dazu kommen die
60-ms-Pausen zwischen den Calls und ein einzelner Upsert pro Spieler.

Rechne mit **zehn Minuten oder mehr pro Durchlauf**. Das hat Folgen:

- Kein Intervall unter einer Stunde. Ein zweiter Durchlauf, der startet
  während der erste noch läuft, verdoppelt die Last auf dieselbe Datenbank.
- Die Route antwortet erst, wenn der Sync fertig ist. Ein Aufrufer mit
  kurzem Timeout bricht die Verbindung ab - der Sync auf dem Server läuft
  trotzdem weiter.
- Die Route ist auf 6 Aufrufe pro 15 Minuten je IP begrenzt.

### Empfohlener Zeitplan

Täglich nachts, etwa `0 4 * * *`. Die Runden werden am Wochenende gespielt,
öfter als einmal täglich bringt keine neuen Daten.

### Befehl für den Schedule

Läuft der Schedule **im Container der App**, ist `SYNC_SECRET` schon als
Umgebungsvariable da und der Aufruf geht über localhost - kein Weg über das
öffentliche Netz, kein Reverse Proxy dazwischen:

    node -e "fetch('http://127.0.0.1:6003/api/sync',{method:'POST',headers:{Authorization:'Bearer '+process.env.SYNC_SECRET}}).then(async r=>{console.log(r.status,await r.text());process.exit(r.ok?0:1)}).catch(e=>{console.error(e);process.exit(1)})"

`node` ist im Image vorhanden, `curl` nicht - das Basisimage ist
`node:22-alpine`. Der Befehl endet mit Exit-Code 1, wenn der Sync scheitert,
damit der Schedule den Fehlschlag meldet statt ihn zu schlucken.

Läuft der Schedule **ausserhalb des Containers**, geht es über die öffentliche
URL. Das Secret muss dort separat hinterlegt werden:

    curl -fsS -X POST https://statsunihockey.jonasleuenberger.com/api/sync \
      -H "Authorization: Bearer $SYNC_SECRET"

### Einrichten

1. In Dokploy beim Projekt unter **Schedules** einen neuen Eintrag anlegen.
2. Cron `0 4 * * *`, Befehl siehe oben.
3. Nach dem ersten Durchlauf die Logs prüfen: die Route gibt zurück, wie viele
   Topscorer und Kader übernommen und wie viele veraltete Einträge entfernt
   wurden.
