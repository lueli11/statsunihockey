# Verbesserungsvorschläge

Stand 18.09.2026, nach dem ersten Deploy auf `https://statsunihockey.jonasleuenberger.com`.
Alles hier ist am laufenden System gemessen, nicht aus dem Code abgeleitet.

## Stand 20.09.2026: alle elf Punkte erledigt

| # | Befund | Erledigt durch |
|---|---|---|
| 1 | Team Stats ohne Daten | `/api/teamgoals/su` existiert in keiner API-Version - ersetzt durch `/api/rankings` |
| 2 | Fehler verschluckt | Rejects werden gezählt und geloggt, bei Totalausfall 502 statt leerer Liste |
| 3 | `/api/health` fehlt | gepusht, HEALTHCHECK im Image |
| 4 | `games` leer | der Kader-Sync überschrieb die Spielzahl mit null; beim Update werden nur gefüllte Werte geschrieben |
| 5 | zwei Wahrheiten | swissunihockey führt, unihockeystats.ch nur als Rückfall - eine Quelle, dazu Tore, Assists und Strafen |
| 6 | Positionen | auf Stürmer/Verteidiger/Goalie normalisiert; Spalte und Filter entfernt, weil nur 3-6 % der Spieler eine Position haben |
| 7 | gemischte Ligen | Liga-Spalte in der Rangliste, wenn kein Liga-Filter gesetzt ist |
| 8 | "174 cm cm" | der Upstream liefert die Einheit mit; betraf auch das Gewicht |
| 9 | Punktespalte mobil | auf dem Handy nur Rang, Name, T, A, Pkt; Verein und Liga stehen unter dem Namen |
| 10 | keine Migrations | bewusster Entscheid für `db push`, festgehalten in `betrieb.md` |
| 11 | Sync ohne Auslöser | Dokploy-Schedule `0 4 * * *`; erster automatischer Lauf am 20.09.2026 um 04:00 bestätigt |

**Drei Fehler kamen erst beim Prüfen zum Vorschein** und stehen nicht in der
Liste unten, weil sie beim ersten Test nicht sichtbar waren:

- Die `apiId` war saisonlos, ein Spieler hatte also genau einen Datensatz über
  alle Saisons. Jeder Sync überschrieb dessen Zahlen, das Saison-Etikett blieb
  vom ersten Anlegen stehen. Jetzt `ps-<saison>-<id>`.
- `/api/teams/<id>/players` liefert ohne `season` die Zahlen der **laufenden**
  Saison - beim Sync einer vergangenen überschrieb das die korrekten Werte.
- Die Umstellung der `apiId` brach `extractSwissId`, wodurch auf jedem Profil
  Jahrgang, Grösse und Statistik verschwanden.

Was bewusst so bleibt: Topscorer-Liste und Kaderliste schreiben beide in
dieselben Statistikfelder und zählen Verschiedenes (Qualifikation gegen ganze
Saison inklusive Playoffs). Welche Zahl gewinnt, hängt davon ab, ob ein Spieler
in der Kaderliste seiner Saison steht. **Kein Bug - nicht erneut "reparieren".**

## Was funktioniert

| Bereich | Status |
|---|---|
| Spielersuche, Profil, Rangliste, Vergleich | laufen, keine Console-Fehler |
| Datenbank | gefüllt, Saisons 2020–2025, Umlaute korrekt (`Sjögren`, `Stürmer`) |
| Upstream-API (Live-Daten im Profil) | Token greift, Jahrgang/Grösse/letzte Spiele kommen an |
| `sitemap.xml`, `robots.txt` | korrekte Domain, gültiges XML |
| Antwortzeiten | 150–470 ms |

## Kritisch

### 1. Team Stats liefert nie Daten

`/teamstats` zeigt für jede Saison und jede Liga "Keine Daten gefunden".

Ursache: `app/api/teamstats/route.ts` ruft upstream `/api/teamgoals/su` auf. Dieser Pfad
antwortet mit **404** — geprüft für Saison 2022 bis 2025, jeweils leer:

    curl -o /dev/null -w "%{http_code}"       "https://api-v2.swissunihockey.ch/api/teamgoals/su?season=2024&league=2&game_class=11"
    404

Der Liga-Dropdown füllt sich trotzdem, weil der dafür zuständige Call `/api/leagues` weiterhin
200 liefert. Deshalb sieht die Seite funktionsfähig aus.

Nächster Schritt: den richtigen Endpunkt in der Doku unter
`https://api-v2.swissunihockey.ch/api/doc/table/overview` nachschlagen. Beachten: es gibt
inzwischen eine **v3** (`/api/v3/doc`) — möglicherweise ist der v2-Pfad abgekündigt.

### 2. Der Fehler aus Punkt 1 wird stillschweigend verschluckt

`mapWithConcurrency` fängt jede Exception und legt sie als `rejected` ab. Danach:

    for (const result of settled) {
      if (result.status === "fulfilled") teams.push(...result.value);
    }

Rejected-Einträge werden ignoriert — **nicht geloggt, nicht gezählt, nicht gemeldet**. Die Route
antwortet mit HTTP 200 und `{"teams":[]}`, obwohl jeder einzelne Upstream-Call fehlgeschlagen ist.
Der `catch`-Block mit `console.error` greift nie, weil die Fehler ihn nie erreichen.

Das ist der eigentlich teure Defekt: nicht der 404, sondern dass er unsichtbar ist. In den
Container-Logs steht nichts.

Vorschlag: die Rejects zählen und bei "alle fehlgeschlagen" einen 502 werfen statt einer leeren
Liste. Ein paar Zeilen:

    const failed = settled.filter((r) => r.status === "rejected");
    if (failed.length) console.error(`teamstats: ${failed.length}/${settled.length} Ligen fehlgeschlagen`, failed[0].reason);
    if (failed.length === settled.length && settled.length > 0) {
      return NextResponse.json({ error: "Upstream nicht erreichbar" }, { status: 502 });
    }

### 3. `/api/health` läuft noch nicht in Produktion

Die Route und der `HEALTHCHECK` im Dockerfile liegen fertig im Working Tree, sind aber nicht
gepusht — in Produktion antwortet `/api/health` mit 404. Solange das so ist, schaltet Swarm bei
`start-first` blind auf den neuen Container um. Genau daran hing bei tri-train der Neustart-Sturm
mit 17–45 s TTFB.

## Datenqualität

### 4. `games` ist fast überall leer

In der Rangliste steht bei den meisten Spielern "-" unter SP, entsprechend lässt sich P/Spiel
nicht berechnen. Auf dem Profil von Albin Sjögren zeigt die Saisonstatistik "Spiele: -", während
die Vereinshistory direkt darüber 36 Spiele ausweist. Die Daten sind also vorhanden, nur nicht in
`Player.games`.

### 5. Zwei Quellen, zwei Wahrheiten

Dasselbe Profil, dieselbe Saison 2025/26:

- Vereinshistory (Quelle unihockeystats.ch): 36 Spiele, **95** Punkte
- Saisonstatistik (Quelle eigene DB): **94** Punkte

Kein grosser Unterschied, aber nebeneinander auf einer Seite fällt er auf und kostet
Glaubwürdigkeit. Entweder eine Quelle als führend kennzeichnen oder die Herkunft je Block
sichtbar machen.

### 6. Positionen sind unzuverlässig

Drei Ausprägungen in einer einzigen Bildschirmansicht: `Stürmer`, `Nicht bekannt`, und leer.
Dazu ein klarer Fehler — **Alexander Galante Carlström** ist als `Stürmerin` erfasst. Die
Position trägt offenbar das Geschlecht der Liga, nicht das der Person. Wenn die Unterscheidung
inhaltlich nichts hergibt, wäre `Stürmer`/`Verteidiger`/`Goalie` ohne Genus die ehrlichere
Darstellung.

### 7. Die Rangliste mischt Damen und Herren

"Alle Ligen" als Standard stellt Julia Croneld und Isabelle Gerig in dieselbe Tabelle wie Albin
Sjögren. Sportlich ist diese Liste bedeutungslos. Sinnvoller Default wäre eine Vorauswahl —
oder wenigstens eine Spalte, die die Liga zeigt, damit klar wird, dass hier Verschiedenes
nebeneinandersteht.

## Oberfläche

### 8. Doppelte Einheit auf dem Spielerprofil

Die Grösse wird als "174 cm cm" ausgegeben — der Wert bringt die Einheit bereits mit, das
Template hängt eine zweite an.

### 9. Auf dem Handy ist die Punktespalte unsichtbar

Bei 390 px Breite ist die Rangliste 602 px breit, der Container 453 px. Die Tabelle ist per
`overflow-x: auto` scrollbar, es geht also nichts verloren — aber sichtbar sind beim Laden nur
Rang, Name, Verein, Pos und SP. Ausgerechnet **Pkt**, das Sortierkriterium der Liste, liegt
ausserhalb. Auf Mobile wären vier Spalten (Rang, Name, T/A, Pkt) die bessere Wahl.

## Betrieb

### 10. Keine Prisma-Migrations

`prisma/migrations/` existiert nicht, das Schema kam per `db push` in die Datenbank. Jede
künftige Änderung ist damit wieder Handarbeit, und es gibt keine Historie. Für ein Schulprojekt
vertretbar — nur sollte es eine bewusste Entscheidung sein, kein Versehen.

### 11. Der Sync hat keinen Auslöser

`POST /api/sync` befüllt die Datenbank, wird aber von nichts regelmässig aufgerufen. Ohne
Cron (Dokploy-Schedule oder n8n) altern die Daten still vor sich hin.

## Reihenfolge

1. Fehlerbehandlung in `teamstats` reparieren (Punkt 2) — sonst diagnostizierst du Punkt 1 blind
2. Richtigen Upstream-Endpunkt finden (Punkt 1)
3. `/api/health` pushen (Punkt 3)
4. Sync-Cron einrichten (Punkt 11)
5. Der Rest nach Geschmack; Punkt 8 ist ein Einzeiler
