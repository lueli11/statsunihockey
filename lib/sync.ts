import { mapWithConcurrency } from "./concurrency";
import { db, istVerbindungsfehler } from "./db";
import { abgesagteIds, parseEventRows, parseGameRows } from "./games";
import {
  type ApiPlayer,
  apiFetch,
  currentSeason,
  fetchClubs,
  fetchPlayers,
  fetchTeamsByClub,
  istSperre,
  spaltenPlausibel,
  UpstreamFehler,
  zahl,
} from "./swissunihockey";

// Timeout, Netzwerk, 429 und 502-504 gehen vorbei. Ein Lauf mit solchen Fehlern
// hat Daten nicht gesehen, die es gibt - danach darf nichts gelöscht werden.
// 400/404/500 bleiben "keine Daten": so antwortet der Upstream für Teams ohne
// Kaderliste, und das ist jede Nacht der Normalfall. Alles andere (Format
// geändert, Datenbank) ist unerwartet und zählt ebenfalls.
function voruebergehend(error: unknown): boolean {
  if (!(error instanceof UpstreamFehler)) return true;
  return error.status === null || error.status === 429 || error.status >= 502;
}

// Bei gesperrtem Zugang den ganzen Lauf abbrechen statt hunderte Requests mit
// demselben Token zu schicken und das Ergebnis als "leer" zu verbuchen.
function sperreDurchreichen(ergebnisse: PromiseSettledResult<unknown>[]) {
  const sperre = ergebnisse.find((e) => e.status === "rejected" && istSperre(e.reason));
  if (sperre) throw (sperre as PromiseRejectedResult).reason;
}

// Wie viele Vereine gleichzeitig abgefragt werden. Bewusst niedrig: der Sync
// läuft einmal nachts, und die API gehört nicht uns.
const ROSTER_CONCURRENCY = 4;

// Der Postgres-Cluster kappt sporadisch Verbindungen ("Server has closed the
// connection"), auch bei völlig unbelasteter Datenbank. Die Ursache liegt
// ausserhalb dieser Anwendung und ist in betrieb.md festgehalten - bis sie
// behoben ist, würde ein Sync sonst reihenweise Teams verlieren.
//
// Nur Verbindungsfehler werden wiederholt. Ein fachlicher Fehler (falsche
// Daten, Constraint-Verletzung) wiederholt sich beliebig oft gleich und wird
// sofort durchgereicht.
async function mitWiederholung<T>(fn: () => Promise<T>, versuche = 3): Promise<T> {
  let letzter: unknown;
  for (let i = 1; i <= versuche; i++) {
    try {
      return await fn();
    } catch (error) {
      if (!istVerbindungsfehler(error)) throw error;
      letzter = error;
      // Den Pool wegwerfen, bevor es weitergeht. Ohne das reicht Prisma
      // dieselbe tote Verbindung erneut heraus und alle drei Versuche
      // scheitern gleich - genau daran ist der Cron-Lauf vom 22.09.2026 um
      // 02:00 gescheitert, obwohl die Wiederholung schon eingebaut war.
      // $disconnect() ist billig: die naechste Abfrage verbindet von selbst neu.
      try {
        await db.$disconnect();
      } catch {
        // Auch das Trennen kann auf einer kaputten Verbindung werfen.
      }
      await new Promise((r) => setTimeout(r, 250 * i));
    }
  }
  throw letzter;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

interface LeagueDropdownEntry {
  text: string;
  set_in_context?: {
    league?: number;
    game_class?: number;
  };
  entries?: LeagueDropdownEntry[];
}

interface LeagueContext {
  label: string;
  league: number;
  gameClass: number;
}

interface PlayerUpsert {
  apiId: string;
  firstName: string;
  lastName: string;
  number: string | null;
  position: string | null;
  teamId: string | null;
  teamName: string;
  clubId: string | null;
  // null: Verein unbekannt, ein bestehender Wert bleibt stehen (withoutNulls).
  // Eine neue Zeile bekommt dann clubNameNeu.
  clubName: string | null;
  clubNameNeu?: string;
  season: string;
  goals: number | null;
  assists: number | null;
  points: number | null;
  games: number | null;
  penaltyMin: number | null;
  leagueId: number | null;
  yearOfBirth: number | null;
}

// Ein Spieler kommt aus mehreren Quellen: die Topscorer-Liste kennt die Spiele,
// die Kaderliste die Position - jede lässt offen, was sie nicht weiss. Beim
// Update dürfen darum nur gefüllte Werte geschrieben werden, sonst löscht der
// zweite Durchlauf, was der erste geliefert hat.
export function withoutNulls<T extends object>(values: T): { [K in keyof T]?: Exclude<T[K], null> } {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== null)
  ) as { [K in keyof T]?: Exclude<T[K], null> };
}

function upsertArgs(p: PlayerUpsert, syncedAt: Date) {
  const { apiId: _apiId, season: _season, clubNameNeu, ...updatable } = p;
  const { clubNameNeu: _neu, ...werte } = p;
  return {
    where: { apiId: p.apiId },
    update: { ...withoutNulls(updatable), syncedAt },
    create: { ...werte, clubName: p.clubName ?? clubNameNeu ?? "", syncedAt },
  };
}

// E1: Ein Upsert je Spieler bedeutete einen Roundtrip je Spieler - bei gut
// 10'000 Einträgen der grösste Einzelposten im Sync. Prisma kennt kein
// Bulk-Upsert (createMany kann nicht aktualisieren), aber eine Transaktion
// schickt die Anweisungen gebündelt.
//
// In Blöcken, nicht am Stück: eine Topscorer-Liste kann tausende Zeilen haben,
// und eine Transaktion dieser Grösse hält Sperren unnötig lange und läuft in
// die Zeitgrenze.
const UPSERT_BLOCK = 200;

async function upsertPlayers(spieler: PlayerUpsert[], syncedAt: Date) {
  for (let i = 0; i < spieler.length; i += UPSERT_BLOCK) {
    const block = spieler.slice(i, i + UPSERT_BLOCK);
    await mitWiederholung(() =>
      db.$transaction(block.map((p) => db.player.upsert(upsertArgs(p, syncedAt))))
    );
  }
}

function parsePlayerName(fullName: string) {
  const parts = fullName.split(" ");
  return {
    firstName: parts.length > 1 ? parts.slice(0, -1).join(" ") : fullName,
    lastName: parts.length > 1 ? parts[parts.length - 1] : "",
  };
}

function collectLeagueContexts(entries: LeagueDropdownEntry[]): LeagueContext[] {
  const byKey = new Map<string, LeagueContext>();

  function walk(nodes: LeagueDropdownEntry[]) {
    for (const node of nodes) {
      const league = node.set_in_context?.league;
      const gameClass = node.set_in_context?.game_class;
      if (typeof league === "number" && typeof gameClass === "number") {
        const key = `${league}:${gameClass}`;
        if (!byKey.has(key)) {
          byKey.set(key, {
            label: node.text,
            league,
            gameClass,
          });
        }
      }

      if (Array.isArray(node.entries) && node.entries.length > 0) {
        walk(node.entries);
      }
    }
  }

  walk(entries);
  return [...byKey.values()];
}

// Die Liga als Zeile statt als Teilstring in teamName. Der Upstream hat pro
// Saison eine eigene Liga-Zeile, weil sich Bezeichnungen ändern - aus NLA
// wurde L-UPL, und die alten Saisons behalten ihren damaligen Namen.
async function upsertLeagues(
  contexts: LeagueContext[],
  season: string
): Promise<Map<string, number>> {
  const byKey = new Map<string, number>();
  for (const c of contexts) {
    const row = await db.league.upsert({
      where: {
        season_league_gameClass: { season, league: c.league, gameClass: c.gameClass },
      },
      update: { label: c.label },
      create: { season, league: c.league, gameClass: c.gameClass, label: c.label },
      select: { id: true },
    });
    byKey.set(`${c.league}:${c.gameClass}`, row.id);
  }
  return byKey;
}

// Teams einer Saison mit ihrem Verein, über Verein -> Team.
//
// Die Zuordnung ist die einzige verlässliche Quelle für den Verein einer
// vergangenen Saison. Die Topscorer-Liste schreibt in die Vereinsspalte den
// **heutigen** Verein des Spielers, verlinkt aber das damalige Team - für Elia
// Seiler 2024/25 steht dort "Floorball Thurgau" mit der Team-ID von GC. Bis zum
// 21.10.2026 stand deshalb in jeder vergangenen Saison der heutige Verein, und
// Vereinswechsel waren unsichtbar.
interface TeamInfo {
  id: string;
  name: string;
  clubId: string;
  clubName: string;
}

export async function teamsDerSaison(
  season: string,
  onProgress?: (msg: string) => void
): Promise<{ teams: TeamInfo[]; fehlgeschlagen: number; voruebergehend: number }> {
  const clubs = await fetchClubs(season);
  onProgress?.(`Vereine: ${clubs.length} gefunden`);

  // E1: zu mehreren statt streng nacheinander, die Pause bleibt pro Arbeiter.
  const ergebnisse = await mapWithConcurrency(clubs, ROSTER_CONCURRENCY, async (club) => {
    await sleep(60);
    const teams = await fetchTeamsByClub(club.id, season);
    return teams.map((t) => ({ ...t, clubId: club.id, clubName: club.name }));
  });

  sperreDurchreichen(ergebnisse);

  const teams: TeamInfo[] = [];
  let fehlgeschlagen = 0;
  let vorbei = 0;
  for (const e of ergebnisse) {
    if (e.status === "fulfilled") teams.push(...e.value);
    else {
      fehlgeschlagen++;
      if (voruebergehend(e.reason)) vorbei++;
    }
  }

  // Zählen und melden statt verschlucken - ein stiller catch hat hier schon
  // einmal einen Totalausfall als leere Liste getarnt (verbesserungen.md).
  if (fehlgeschlagen > 0) {
    onProgress?.(`Teams: ${fehlgeschlagen}/${clubs.length} Vereine fehlgeschlagen`);
  }
  if (fehlgeschlagen === clubs.length && clubs.length > 0) {
    throw new Error(`Team-Abfrage: alle ${clubs.length} Vereine fehlgeschlagen`);
  }
  return { teams, fehlgeschlagen, voruebergehend: vorbei };
}

// Team-Kader Sync (wo API verfügbar)
//
// Die Kaderliste kennt keine vergangenen Saisons: /teams/<id>/players?season=2024
// liefert den heutigen Kader (geprüft am 21.10.2026 - Thurgau 2024 enthält
// Seiler, der damals bei GC spielte). Für die laufende Saison ist sie die
// vollständige Quelle. Für vergangene ergänzt sie nur noch, was eine Person
// unabhängig vom Team mitbringt, und nur bei Zeilen, deren Team die
// Topscorer-Liste bestätigt hat. Sonst stünde jeder heutige Spieler mit dem
// heutigen Team in jeder Saison.
export async function syncTeamRosters(
  season: string,
  syncedAt: Date,
  teams: TeamInfo[],
  teamAusTopscorer: Map<string, string | null>,
  onProgress?: (msg: string) => void
): Promise<{ synced: number; voruebergehend: number }> {
  const vergangen = season < currentSeason();
  onProgress?.(`Kader: ${teams.length} Teams${vergangen ? " (vergangene Saison, nur ergänzen)" : ""}`);

  const ergebnisse = await mapWithConcurrency(teams, ROSTER_CONCURRENCY, async (team) => {
    await sleep(60);
    let players: ApiPlayer[];
    try {
      players = await fetchPlayers(team.id, team.name, team.clubId, team.clubName, season);
    } catch (error) {
      // Nicht jedes Team hat eine Kaderliste - das ist der Normalfall. Sperre
      // und vorübergehende Fehler dagegen nicht.
      if (istSperre(error) || voruebergehend(error)) throw error;
      return [] as ApiPlayer[];
    }

    if (vergangen) {
      await ergaenzeVergangeneSaison(players, team.id, syncedAt);
    }
    return players;
  });

  sperreDurchreichen(ergebnisse);

  let fehlgeschlagen = 0;
  let vorbei = 0;
  // N1: Steht jemand in zwei Kadern derselben Saison (U21 und erste
  // Mannschaft), gewann bisher der zuletzt fertige Arbeiter - Team und Nummer
  // wechselten von Nacht zu Nacht. Jetzt gewinnt das Team, das die
  // Topscorer-Liste nennt, sonst das erste in der Reihenfolge der Vereine.
  const jeApiId = new Map<string, ApiPlayer>();
  for (const e of ergebnisse) {
    if (e.status === "rejected") {
      fehlgeschlagen++;
      if (voruebergehend(e.reason)) vorbei++;
      continue;
    }
    for (const p of e.value) {
      const bisher = jeApiId.get(p.apiId);
      if (!bisher || (teamAusTopscorer.get(p.apiId) === p.teamId && bisher.teamId !== p.teamId)) {
        jeApiId.set(p.apiId, p);
      }
    }
  }
  if (fehlgeschlagen > 0) {
    onProgress?.(`Kader: ${fehlgeschlagen}/${teams.length} Teams fehlgeschlagen`);
  }

  if (!vergangen) {
    // Der Weg Verein -> Team -> Kader führt keine Liga mit. Null lässt eine
    // bereits gesetzte leagueId aus dem Topscorer-Lauf stehen (withoutNulls);
    // wer in keiner Topscorer-Liste steht, bleibt ohne Liga.
    await upsertPlayers([...jeApiId.values()].map((p) => ({ ...p, leagueId: null })), syncedAt);
  }
  return { synced: jeApiId.size, voruebergehend: vorbei };
}

// Nur Felder, die zur Person gehören oder in der Kaderliste saisonbezogen
// stimmen, und nur, wo die Topscorer-Liste dasselbe Team belegt. Keine neuen
// Zeilen, kein Team, kein Verein, keine Skorerpunkte.
async function ergaenzeVergangeneSaison(players: ApiPlayer[], teamId: string, syncedAt: Date) {
  for (let i = 0; i < players.length; i += UPSERT_BLOCK) {
    const block = players.slice(i, i + UPSERT_BLOCK);
    await mitWiederholung(() =>
      db.$transaction(
        block.map((p) =>
          db.player.updateMany({
            where: { apiId: p.apiId, teamId },
            data: {
              ...withoutNulls({
                number: p.number,
                position: p.position,
                penaltyMin: p.penaltyMin,
                yearOfBirth: p.yearOfBirth,
              }),
              syncedAt,
            },
          })
        )
      )
    );
  }
}

// E2: Protokoll eines Laufs. Beginnt mit einer offenen Zeile, damit auch ein
// abgestürzter Sync sichtbar bleibt - ein Eintrag ohne "beendet" ist entweder
// noch unterwegs oder hat den Prozess mitgerissen.
async function laufBeginnen(art: string, season: string): Promise<number | null> {
  try {
    const zeile = await db.syncRun.create({
      data: { art, season },
      select: { id: true },
    });
    return zeile.id;
  } catch (error) {
    // Das Protokoll darf den Sync nicht verhindern. Fehlt die Tabelle, weil
    // noch kein db push lief, läuft der Sync trotzdem.
    console.error("SyncRun konnte nicht angelegt werden:", error);
    return null;
  }
}

async function laufBeenden(
  id: number | null,
  ergebnis: { erfolg: boolean; anzahl?: number; fehler?: string; notiz?: string }
) {
  if (id === null) return;
  try {
    await db.syncRun.update({
      where: { id },
      data: {
        beendet: new Date(),
        erfolg: ergebnis.erfolg,
        anzahl: ergebnis.anzahl ?? 0,
        // Ein Stacktrace sprengt jede Ansicht; die erste Zeile genügt.
        fehler: ergebnis.fehler ? ergebnis.fehler.slice(0, 500) : null,
        notiz: ergebnis.notiz ?? null,
      },
    });
  } catch (error) {
    console.error("SyncRun konnte nicht abgeschlossen werden:", error);
  }
}

// Die Spieleliste ist geblättert, ohne Angabe zehn Partien je Seite. Ohne page
// liefert der Upstream die Seite mit der nächsten Partie ab heute, bei einer
// abgeschlossenen Saison die letzte. Bis zum 21.10.2026 kam so je Team und
// Lauf nur diese eine Seite herein: In der laufenden Saison fiel das kaum auf,
// weil jede Partie einmal auf der aktuellen Seite stand. Bei nachträglich
// gezogenen Saisons fehlt dagegen alles vor den letzten zehn Partien, und für
// einen Spielplan fehlten alle späteren Seiten.
//
// games_per_page holt die Saison eines Teams in einer Anfrage (gemessen
// höchstens 37 Partien). Das spart Anfragen und umgeht eine zweite Falle: Bei
// gleicher Anstosszeit ist die Sortierung über Seitengrenzen nicht stabil,
// eine Partie fehlt dann und eine andere kommt doppelt. Geblättert wird nur
// noch als Rückfall, und zwar am Verweis auf die nächste Seite entlang - eine
// Seite hinter dem Ende beantwortet der Upstream mit 400, und dann zählte das
// ganze Team als fehlgeschlagen.
const PARTIEN_JE_SEITE = 100;
const MAX_SEITEN = 5;

async function spielZeilenDesTeams(teamId: string, season: string) {
  const zeilen: Parameters<typeof parseGameRows>[0] = [];
  for (let page = 1; page <= MAX_SEITEN; page++) {
    if (page > 1) await sleep(60);
    const data = await apiFetch(
      `/games?mode=team&team_id=${teamId}&season=${season}&games_per_page=${PARTIEN_JE_SEITE}&page=${page}`
    );
    zeilen.push(...(data?.data?.regions?.[0]?.rows ?? []));
    if (!data?.data?.slider?.next) break;
  }
  return zeilen;
}

// Spiele-Sync
//
// Je Team alle Seiten - der Team-Modus ist der einzige belegte. Jede Partie
// kommt dadurch zweimal herein (einmal je Mannschaft); die Spiel-ID hält sie
// zusammen, der zweite Durchgang ergänzt die teamId der anderen Seite.
//
// Bewusst nicht Teil von runFullSync: der Spielerteil läuft heute zuverlässig
// in sechs Minuten, und ein zweiter Durchgang über dieselben Teams verdoppelt
// das. Auslösen über POST /api/sync?games=1.
export async function syncGames(
  season: string,
  onProgress?: (msg: string) => void
): Promise<{ teams: number; games: number; failed: number }> {
  const lauf = await laufBeginnen("games", season);

  // Alles ab hier in einen Wächter: bricht die Verbindung schon beim Lesen der
  // Teams, wirft die Funktion, und der Protokolleintrag bliebe ohne "beendet"
  // stehen - nicht zu unterscheiden von einem gestorbenen Prozess. Genau diese
  // Verwechslung hat am 21.09.2026 die Diagnose in die Irre geführt.
  try {
  // Die Teams stehen schon in der Datenbank - kein zweiter Weg über /clubs.
  const teams = await db.player.findMany({
    where: { season, teamId: { not: null } },
    distinct: ["teamId"],
    select: { teamId: true },
  });

  onProgress?.(`Spiele: ${teams.length} Teams in Saison ${season}`);

  let written = 0;
  let failed = 0;
  let ohneId = 0;
  let geloescht = 0;
  // Den ersten Fehlertext festhalten. Er stand bisher nur im Container-Log und
  // war nach dem nächsten Deploy weg - ohne ihn lässt sich "121 fehlgeschlagen"
  // nicht deuten, und man rät über die Ursache.
  let ersterFehler: string | null = null;

  for (const { teamId } of teams) {
    if (!teamId) continue;
    await sleep(60);

    try {
      const rows = await spielZeilenDesTeams(teamId, season);
      const games = parseGameRows(rows, season);

      for (const g of games) {
        const { ownIsHome, apiId, ...row } = g;
        // Ohne Spiel-ID keine Ereignisse und kein sicherer Abgleich. Kam in
        // keiner Stichprobe vor; gezählt, damit es auffällt, falls doch.
        if (apiId === null) {
          ohneId++;
          continue;
        }
        const seite = ownIsHome ? { homeTeamId: teamId } : { awayTeamId: teamId };
        // Über die Spiel-ID, nicht über Saison, Anstosszeit und Paarung: Die
        // Partien vor dem 21.10.2026 stehen mit 00:00 in der Datenbank, mit der
        // echten Zeit fände der alte Schlüssel sie nicht mehr. Auch eine
        // verschobene Partie bleibt so dieselbe Zeile, und zwei Kategorien
        // desselben Vereinspaars zur selben Zeit bleiben zwei (schema.prisma).
        //
        // Upsert statt createMany mit skipDuplicates: jede Partie kommt von
        // beiden Mannschaften herein, und erst der zweite Durchgang kennt die
        // teamId der anderen Seite. Ein übersprungenes Duplikat liesse sie leer.
        await mitWiederholung(() => db.game.upsert({
          where: { apiId },
          create: { ...row, apiId, ...seite },
          // Zeit und Resultat immer nachführen: eine kommende Partie bekommt
          // so ihr Resultat, eine verschobene ihr neues Datum.
          // Ein fehlendes Resultat ("-") löscht kein vorhandenes.
          update: {
            playedAt: row.playedAt,
            ...withoutNulls({ homeGoals: row.homeGoals, awayGoals: row.awayGoals }),
            ...seite,
            syncedAt: new Date(),
          },
        }));
        written++;
      }

      const abgesagt = abgesagteIds(rows);
      if (abgesagt.length > 0) {
        // Nur offene Partien. Ein Resultat, das schon dasteht, bleibt stehen.
        const { count } = await mitWiederholung(() =>
          db.game.deleteMany({ where: { apiId: { in: abgesagt }, homeGoals: null } })
        );
        geloescht += count;
      }
    } catch (error) {
      if (istSperre(error)) throw error;
      // Zählen und melden, nicht verschlucken. Ein stiller catch hat hier schon
      // einmal einen Totalausfall als leere Liste getarnt (verbesserungen.md).
      failed++;
      if (!ersterFehler) ersterFehler = `Team ${teamId}: ${(error as Error).message}`;
      if (failed <= 3) {
        onProgress?.(`Spiele: Team ${teamId} fehlgeschlagen - ${(error as Error).message}`);
      }
    }
  }

  if (failed === teams.length && teams.length > 0) {
    const meldung = `Spiele-Sync: alle ${teams.length} Teams fehlgeschlagen`;
    await laufBeenden(lauf, { erfolg: false, anzahl: written, fehler: meldung });
    throw new Error(meldung);
  }

  // Partien ohne Spiel-ID stammen aus dem ersten Lauf vom 20.09.2026, bevor die
  // ID gelesen wurde (2025: 90 Stück). Der Abgleich läuft über die ID, nach
  // diesem Lauf stünden sie also mit ID ein zweites Mal da. Ereignisse haben sie
  // keine, die brauchen die ID. Erst nach dem Lauf, damit ein Totalausfall
  // nichts löscht.
  // Nur wenn fast alle Teams durchkamen - sonst fehlt der Ersatz mit ID.
  const altOhneId =
    failed <= teams.length * 0.05
      ? (await mitWiederholung(() => db.game.deleteMany({ where: { season, apiId: null } }))).count
      : 0;

  // "geschrieben" statt "neu": jede Partie wird zweimal berührt, einmal je Team.
  const rest = `${geloescht} abgesagt entfernt, ${ohneId} ohne Spiel-ID, ${altOhneId} alte ohne ID ersetzt`;
  onProgress?.(`Spiele: ${written} geschrieben, ${failed}/${teams.length} Teams fehlgeschlagen, ${rest}`);
  await laufBeenden(lauf, {
    erfolg: true,
    anzahl: written,
    notiz: `${teams.length} Teams, ${failed} fehlgeschlagen, ${rest}`,
    // Auch bei Teilerfolg: sonst bleibt die Zahl der Fehlschläge unerklärt.
    fehler: ersterFehler ?? undefined,
  });
  return { teams: teams.length, games: written, failed };
  } catch (error) {
    await laufBeenden(lauf, { erfolg: false, fehler: (error as Error).message });
    throw error;
  }
}

// Ereignis-Sync (B3)
//
// Ein Call je Partie. Gezogen wird nur, was noch keine Ereignisse hat - ein
// abgeschlossenes Spiel ändert sie nicht mehr, und so bleibt ein zweiter Lauf
// billig. Partien ohne apiId werden übersprungen; die stammen aus einem Lauf
// vor dem 21.09.2026 und verschwinden beim nächsten Spiele-Sync der Saison.
export async function syncGameEvents(
  season: string,
  onProgress?: (msg: string) => void
): Promise<{ partien: number; ereignisse: number; ohneDaten: number; failed: number }> {
  const lauf = await laufBeginnen("events", season);

  try {
  // Nur gespielte Partien. Eine kommende hat noch keine Ereignisse und stünde
  // jede Nacht als "ohne Daten" im Protokoll.
  const partien = await db.game.findMany({
    where: { season, apiId: { not: null }, homeGoals: { not: null }, events: { none: {} } },
    select: { id: true, apiId: true },
    orderBy: { playedAt: "desc" },
  });

  onProgress?.(`Ereignisse: ${partien.length} Partien ohne Daten in Saison ${season}`);

  let geschrieben = 0;
  let ohneDaten = 0;
  let failed = 0;
  let ersterFehler: string | null = null;

  for (const partie of partien) {
    await sleep(60);
    try {
      const data = await apiFetch(`/game_events/${partie.apiId}`);
      const rows = data?.data?.regions?.[0]?.rows ?? [];
      const events = parseEventRows(rows);

      if (events.length === 0) {
        // Laut Doku haben nicht alle Partien Ereignisse. Das ist kein Fehler,
        // muss aber sichtbar bleiben - sonst sieht ein toter Endpunkt genauso
        // aus wie ein Spiel ohne Ereignisse.
        ohneDaten++;
        continue;
      }

      // Löschen und Schreiben in einer Transaktion: bricht die Verbindung nach
      // dem Commit ab, schriebe die Wiederholung sonst jedes Ereignis doppelt.
      await mitWiederholung(() =>
        db.$transaction([
          db.gameEvent.deleteMany({ where: { gameId: partie.id } }),
          db.gameEvent.createMany({
            data: events.map((e) => ({ ...e, gameId: partie.id })),
          }),
        ])
      );
      geschrieben += events.length;
    } catch (error) {
      if (istSperre(error)) throw error;
      failed++;
      if (!ersterFehler) ersterFehler = `Partie ${partie.apiId}: ${(error as Error).message}`;
      if (failed <= 3) {
        onProgress?.(`Ereignisse: Partie ${partie.apiId} fehlgeschlagen - ${(error as Error).message}`);
      }
    }
  }

  if (failed === partien.length && partien.length > 0) {
    const meldung = `Ereignis-Sync: alle ${partien.length} Partien fehlgeschlagen`;
    await laufBeenden(lauf, { erfolg: false, anzahl: geschrieben, fehler: meldung });
    throw new Error(meldung);
  }

  onProgress?.(
    `Ereignisse: ${geschrieben} aus ${partien.length} Partien, ${ohneDaten} ohne Daten, ${failed} fehlgeschlagen`
  );
  await laufBeenden(lauf, {
    erfolg: true,
    anzahl: geschrieben,
    notiz: `${partien.length} Partien, ${ohneDaten} ohne Daten, ${failed} fehlgeschlagen`,
    fehler: ersterFehler ?? undefined,
  });

  return { partien: partien.length, ereignisse: geschrieben, ohneDaten, failed };
  } catch (error) {
    await laufBeenden(lauf, { erfolg: false, fehler: (error as Error).message });
    throw error;
  }
}

// Topscorer Sync für alle Ligen/Kategorien

export async function syncAllLeagueTopscorers(
  season: string,
  syncedAt: Date,
  teams: Map<string, TeamInfo>,
  onProgress?: (msg: string) => void
): Promise<{
  synced: number;
  leagues: number;
  voruebergehend: number;
  teamJeSpieler: Map<string, string | null>;
}> {
  const leagueData = await apiFetch(`/leagues?season=${season}`);
  const leagueEntries: LeagueDropdownEntry[] = leagueData?.entries ?? [];
  const leagueContexts = collectLeagueContexts(leagueEntries);

  onProgress?.(`Topscorer: ${leagueContexts.length} Liga/Kategorie-Kombinationen gefunden`);

  const leagueIds = await upsertLeagues(leagueContexts, season);

  let vorbei = 0;
  // N1: über alle Ligen sammeln. Steht jemand in zwei Listen derselben Saison,
  // überschrieb die zweite bisher Liga und Zahlen der ersten - jetzt gewinnt
  // die Liste mit den meisten Spielen, bei Gleichstand den meisten Punkten.
  const jeApiId = new Map<string, PlayerUpsert>();

  for (const context of leagueContexts) {
    await sleep(80);
    let rows: Array<{ cells: Array<{ text: string[]; link?: { ids?: number[] } }> }>;
    try {
      const data = await apiFetch(
        `/topscorers/su?season=${season}&league=${context.league}&game_class=${context.gameClass}&amount=9999`
      );
      rows = data?.data?.regions?.[0]?.rows ?? [];
    } catch (error) {
      // Bisher still übersprungen. Ein Rate-Limit mitten im Lauf sah so aus
      // wie lauter leere Ligen, und das Aufräumen löschte danach die Saison.
      if (istSperre(error)) throw error;
      if (voruebergehend(error)) vorbei++;
      continue;
    }

    const ct = (cells: Array<{ text: string[] }>, i: number) => cells[i]?.text?.[0]?.trim() ?? "";
    const volle = rows.filter((r) => (r.cells ?? []).length >= 7);

    // M7: Die Spalten werden über ihre Position gelesen; die Titel sind für
    // diese Liste nicht belegt. Verschiebt der Upstream eine Spalte, stünden
    // still falsche Zahlen da. Tore + Assists = Punkte fällt dann auf.
    if (!spaltenPlausibel(volle.map((r) => [zahl(ct(r.cells, 4)), zahl(ct(r.cells, 5)), zahl(ct(r.cells, 6))]))) {
      throw new Error(`Topscorer ${context.label}: Spalten unplausibel, Format geändert?`);
    }

    for (const row of volle) {
      const cells = row.cells;
      const ci = (i: number) => zahl(ct(cells, i));

      const fullName = ct(cells, 1);
      if (!fullName) continue;

      const playerKey = String(
        cells[1]?.link?.ids?.[0] ??
          `${season}-${context.league}-${context.gameClass}-${fullName}`
      );
      const teamId = String(cells[2]?.link?.ids?.[0] ?? "");
      const { firstName, lastName } = parsePlayerName(fullName);
      // Der Verein kommt aus dem verlinkten Team, nicht aus dem Text der
      // Zelle - der nennt den heutigen Verein (siehe teamsDerSaison).
      const team = teams.get(teamId);
      const teamOrClub = ct(cells, 2);

      const neu: PlayerUpsert = {
        apiId: `ps-${season}-${playerKey}`,
        firstName,
        lastName,
        number: null,
        position: null,
        teamId: teamId || null,
        teamName: `${context.label} ${season}/${parseInt(season) + 1}`,
        clubId: team?.clubId ?? null,
        // M9: Ohne Team in der Zuordnung (sein Verein ist gescheitert) bleibt
        // der Verein offen. Der Zelltext nennt den heutigen Verein und hätte
        // den damaligen überschrieben; nur eine neue Zeile bekommt ihn.
        clubName: team?.clubName ?? null,
        clubNameNeu: teamOrClub || context.label,
        season,
        games: ci(3),
        goals: ci(4),
        assists: ci(5),
        points: ci(6),
        // Die Topscorer-Tabelle führt keine Strafminuten; die kommen aus
        // der Kaderliste und dürfen hier nicht mit null überschrieben werden.
        penaltyMin: null,
        leagueId: leagueIds.get(`${context.league}:${context.gameClass}`) ?? null,
        // Dasselbe gilt für den Jahrgang.
        yearOfBirth: null,
      };

      // Zusammenfassen ist auch nötig, weil eine Person in derselben Liste
      // zweimal auftauchen kann - zwei Upserts auf dieselbe apiId in einer
      // Transaktion wären ein Konflikt mit sich selbst.
      const bisher = jeApiId.get(neu.apiId);
      const besser =
        !bisher ||
        (neu.games ?? -1) > (bisher.games ?? -1) ||
        ((neu.games ?? -1) === (bisher.games ?? -1) && (neu.points ?? -1) > (bisher.points ?? -1));
      if (besser) jeApiId.set(neu.apiId, neu);
    }

    onProgress?.(
      `Topscorer ${context.label} (league=${context.league}, class=${context.gameClass}): ${rows.length} Zeilen`
    );
  }

  if (vorbei > 0) onProgress?.(`Topscorer: ${vorbei} Ligen vorübergehend nicht abrufbar`);

  // E1: gebündelt schreiben statt eines Roundtrips je Zeile.
  await upsertPlayers([...jeApiId.values()], syncedAt);

  return {
    synced: jeApiId.size,
    leagues: leagueContexts.length,
    voruebergehend: vorbei,
    teamJeSpieler: new Map([...jeApiId].map(([id, p]) => [id, p.teamId])),
  };
}

// Der Altbestand trägt noch die Formen, die der Upstream früher geliefert hat.
// Neue Werte werden schon beim Einlesen normalisiert, aber "Nicht bekannt" wird
// dabei zu null und ein null-Wert überschreibt beim Upsert nichts mehr - ohne
// diesen Durchgang bliebe der alte Wert für immer stehen.
async function normalizeStoredPositions(): Promise<void> {
  await db.player.updateMany({
    where: { position: "Stürmerin" },
    data: { position: "Stürmer" },
  });
  await db.player.updateMany({
    where: { position: "Verteidigerin" },
    data: { position: "Verteidiger" },
  });
  await db.player.updateMany({
    where: { position: "Nicht bekannt" },
    data: { position: null },
  });
}

// Bis zum 18.09.2026 war die apiId saisonlos ("player-<id>"), ein Spieler hatte
// also genau einen Datensatz. Beim Saisonwechsel überschrieb der Sync damit die
// Zahlen der Vorsaison, während das season-Feld auf dem alten Wert stehenblieb.
// Diese Umschreibung hebt den Altbestand auf das neue Schema; sie läuft vor dem
// ersten Schreibvorgang und ist danach ein No-Op, weil kein "player-%" mehr übrig
// ist. Eine Kollision ist ausgeschlossen: die alten apiId sind eindeutig, und
// season unterscheidet zwei Zeilen mit gleichem Rest.
async function migrateLegacyApiIds(): Promise<number> {
  return db.$executeRaw`
    UPDATE "Player"
    SET "apiId" = 'ps-' || "season" || '-' || substring("apiId" from 8)
    WHERE "apiId" LIKE 'player-%'
  `;
}

// V2: swissId aus der apiId ableiten. Ein UPDATE über alle Zeilen ohne Wert
// statt eines Felds im Upsert - so deckt es auch den Altbestand und jeden
// anderen Schreibweg ab, und es gibt nur eine Stelle, die
// das Format kennt. Danach ist es ein No-Op bis zum nächsten neuen Spieler.
async function fillSwissIds(): Promise<number> {
  return db.$executeRaw`
    UPDATE "Player"
    SET "swissId" = substring("apiId" from '^ps-[0-9]{4}-([0-9]+)$')
    WHERE "swissId" IS NULL AND "apiId" ~ '^ps-[0-9]{4}-[0-9]+$'
  `;
}

// H1: Gelöscht wird, was dieser Lauf nicht gesehen hat. Das ist nur richtig,
// wenn er alles sehen konnte. Nach vorübergehenden Upstream-Fehlern oder wenn
// ein grosser Teil der Saison verschwände, bleibt alles stehen - ein neu
// angelegter Spieler bekäme eine neue id, und Profillinks liefen ins Leere.
const MAX_ANTEIL_GELOESCHT = 0.2;

async function cleanupStaleSeason(
  season: string,
  syncedAt: Date,
  upstreamFehler: number
): Promise<{ deleted: number; uebersprungen: string | null }> {
  if (upstreamFehler > 0) {
    return { deleted: 0, uebersprungen: `${upstreamFehler} vorübergehende Upstream-Fehler` };
  }
  const veraltet = { season, syncedAt: { lt: syncedAt } };
  const [gesamt, alt] = await Promise.all([
    db.player.count({ where: { season } }),
    db.player.count({ where: veraltet }),
  ]);
  if (alt > gesamt * MAX_ANTEIL_GELOESCHT) {
    return { deleted: 0, uebersprungen: `${alt} von ${gesamt} Zeilen wären gelöscht worden` };
  }
  const { count } = await db.player.deleteMany({ where: veraltet });
  return { deleted: count, uebersprungen: null };
}

// Vollständiger inkrementeller Sync

export async function runFullSync(
  options?: { season?: string; onProgress?: (msg: string) => void }
): Promise<{
  season: string;
  topScorers: number;
  teamRosters: number;
  leagueContexts: number;
  deleted: number;
  total: number;
}> {
  if (!process.env.SWISS_UNIHOCKEY_AUTH_TOKEN) {
    throw new Error(
      "SWISS_UNIHOCKEY_AUTH_TOKEN ist nicht gesetzt. API-Key bei api@swissunihockey.ch beantragen."
    );
  }

  const syncedAt = new Date();
  const season = options?.season ?? currentSeason();
  const onProgress = options?.onProgress;

  onProgress?.(`Sync gestartet - Saison ${season}, syncedAt=${syncedAt.toISOString()}`);

  const lauf = await laufBeginnen("full", season);

  let topScorersResult: { synced: number; leagues: number };
  let teamRosters: number;
  let deleted: number;
  let uebersprungen: string | null;

  try {
    // Im try: scheitert die Umschreibung, muss der Lauf im Protokoll als
    // gescheitert stehen statt für immer offen.
    const migrated = await migrateLegacyApiIds();
    if (migrated > 0) {
      onProgress?.(`${migrated} Datensätze auf das saisonbezogene apiId-Schema gehoben`);
    }

    const t = await teamsDerSaison(season, onProgress);
    const topscorer = await syncAllLeagueTopscorers(
      season,
      syncedAt,
      new Map(t.teams.map((x) => [x.id, x])),
      onProgress
    );
    topScorersResult = topscorer;
    const kader = await syncTeamRosters(season, syncedAt, t.teams, topscorer.teamJeSpieler, onProgress);
    teamRosters = kader.synced;
    ({ deleted, uebersprungen } = await cleanupStaleSeason(
      season,
      syncedAt,
      t.voruebergehend + topscorer.voruebergehend + kader.voruebergehend
    ));
    if (uebersprungen) onProgress?.(`Aufräumen übersprungen: ${uebersprungen}`);
    await normalizeStoredPositions();
    await fillSwissIds();
  } catch (error) {
    // Scheitert der Lauf, bleibt das im Protokoll stehen - sonst wäre der
    // Eintrag für immer "offen" und von einem Absturz nicht zu unterscheiden.
    await laufBeenden(lauf, { erfolg: false, fehler: (error as Error).message });
    throw error;
  }

  onProgress?.(
    `Saison ${season}: ${topScorersResult.synced} Topscorer + ${teamRosters} Kader, ${deleted} veraltet entfernt`
  );

  await laufBeenden(lauf, {
    erfolg: true,
    anzahl: topScorersResult.synced + teamRosters,
    notiz: `${topScorersResult.synced} Topscorer, ${teamRosters} Kader, ${deleted} entfernt`,
    fehler: uebersprungen ? `Aufräumen übersprungen: ${uebersprungen}` : undefined,
  });

  return {
    season,
    topScorers: topScorersResult.synced,
    teamRosters,
    leagueContexts: topScorersResult.leagues,
    deleted,
    total: topScorersResult.synced + teamRosters,
  };
}

export const syncApi = {
  runFullSync,
  syncGames,
  syncGameEvents,
};
