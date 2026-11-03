import { mapWithConcurrency } from "./concurrency";
import { db, istVerbindungsfehler } from "./db";
import { abgesagteIds, parseEventRows, parseGameRows } from "./games";
import {
  type ApiPlayer,
  currentSeason,
  fetchClubs,
  fetchPlayers,
  fetchTeamsByClub,
} from "./swissunihockey";

const BASE = "https://api-v2.swissunihockey.ch/api";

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

function authParam() {
  const token = process.env.SWISS_UNIHOCKEY_AUTH_TOKEN;
  if (!token) throw new Error("SWISS_UNIHOCKEY_AUTH_TOKEN ist nicht gesetzt");
  return `auth_token=${encodeURIComponent(token)}`;
}

async function apiFetch(path: string) {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${BASE}${path}${sep}${authParam()}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${path}`);
  return res.json();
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
  clubName: string;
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
export function withoutNulls<T extends object>(values: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== null)
  ) as Partial<T>;
}

function upsertArgs(p: PlayerUpsert, syncedAt: Date) {
  const { apiId: _apiId, season: _season, ...updatable } = p;
  return {
    where: { apiId: p.apiId },
    update: { ...withoutNulls(updatable), syncedAt },
    create: { ...p, syncedAt },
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
): Promise<TeamInfo[]> {
  const clubs = await fetchClubs(season);
  onProgress?.(`Vereine: ${clubs.length} gefunden`);

  // E1: zu mehreren statt streng nacheinander, die Pause bleibt pro Arbeiter.
  const ergebnisse = await mapWithConcurrency(clubs, ROSTER_CONCURRENCY, async (club) => {
    await sleep(60);
    const teams = await fetchTeamsByClub(club.id, season);
    return teams.map((t) => ({ ...t, clubId: club.id, clubName: club.name }));
  });

  const teams: TeamInfo[] = [];
  let fehlgeschlagen = 0;
  for (const e of ergebnisse) {
    if (e.status === "fulfilled") teams.push(...e.value);
    else fehlgeschlagen++;
  }

  // Zählen und melden statt verschlucken - ein stiller catch hat hier schon
  // einmal einen Totalausfall als leere Liste getarnt (verbesserungen.md).
  if (fehlgeschlagen > 0) {
    onProgress?.(`Teams: ${fehlgeschlagen}/${clubs.length} Vereine fehlgeschlagen`);
  }
  if (fehlgeschlagen === clubs.length && clubs.length > 0) {
    throw new Error(`Team-Abfrage: alle ${clubs.length} Vereine fehlgeschlagen`);
  }
  return teams;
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
  onProgress?: (msg: string) => void
): Promise<number> {
  const vergangen = season < currentSeason();
  onProgress?.(`Kader: ${teams.length} Teams${vergangen ? " (vergangene Saison, nur ergänzen)" : ""}`);

  const ergebnisse = await mapWithConcurrency(teams, ROSTER_CONCURRENCY, async (team) => {
    await sleep(60);
    let players;
    try {
      players = await fetchPlayers(team.id, team.name, team.clubId, team.clubName, season);
    } catch {
      // Nicht jedes Team hat eine Kaderliste - das ist der Normalfall.
      return 0;
    }

    if (vergangen) {
      await ergaenzeVergangeneSaison(players, team.id, syncedAt);
      return players.length;
    }

    // Der Weg Verein -> Team -> Kader führt keine Liga mit. Null lässt eine
    // bereits gesetzte leagueId aus dem Topscorer-Lauf stehen (withoutNulls);
    // wer in keiner Topscorer-Liste steht, bleibt ohne Liga.
    await upsertPlayers(players.map((p) => ({ ...p, leagueId: null })), syncedAt);
    return players.length;
  });

  let synced = 0;
  let fehlgeschlagen = 0;
  for (const e of ergebnisse) {
    if (e.status === "fulfilled") synced += e.value;
    else fehlgeschlagen++;
  }
  if (fehlgeschlagen > 0) {
    onProgress?.(`Kader: ${fehlgeschlagen}/${teams.length} Teams fehlgeschlagen`);
  }
  return synced;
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
          update: { playedAt: row.playedAt, homeGoals: row.homeGoals, awayGoals: row.awayGoals, ...seite },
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
  const { count: altOhneId } = await mitWiederholung(() =>
    db.game.deleteMany({ where: { season, apiId: null } })
  );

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

      await mitWiederholung(() =>
        db.gameEvent.createMany({
          data: events.map((e) => ({ ...e, gameId: partie.id })),
        })
      );
      geschrieben += events.length;
    } catch (error) {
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
): Promise<{ synced: number; leagues: number }> {
  const leagueData = await apiFetch(`/leagues?season=${season}`);
  const leagueEntries: LeagueDropdownEntry[] = leagueData?.entries ?? [];
  const leagueContexts = collectLeagueContexts(leagueEntries);

  onProgress?.(`Topscorer: ${leagueContexts.length} Liga/Kategorie-Kombinationen gefunden`);

  const leagueIds = await upsertLeagues(leagueContexts, season);

  let synced = 0;

  for (const context of leagueContexts) {
    await sleep(80);
    let rows: Array<{ cells: Array<{ text: string[]; link?: { ids?: number[] } }> }>;
    try {
      const data = await apiFetch(
        `/topscorers/su?season=${season}&league=${context.league}&game_class=${context.gameClass}&amount=9999`
      );
      rows = data?.data?.regions?.[0]?.rows ?? [];
    } catch {
      continue;
    }

    // E1: erst sammeln, dann gebündelt schreiben - statt eines Roundtrips je
    // Zeile. Eine Topscorer-Liste hat bis zu mehreren tausend Einträgen.
    const ausLiga: PlayerUpsert[] = [];

    for (const row of rows) {
      const cells = row.cells ?? [];
      if (cells.length < 7) continue;

      const ct = (i: number) => cells[i]?.text?.[0]?.trim() ?? "";
      const ci = (i: number) => {
        const v = parseInt(ct(i));
        return isNaN(v) ? null : v;
      };

      const fullName = ct(1);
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
      const teamOrClub = ct(2);

      ausLiga.push({
        apiId: `ps-${season}-${playerKey}`,
        firstName,
        lastName,
        number: null,
        position: null,
        teamId: teamId || null,
        teamName: `${context.label} ${season}/${parseInt(season) + 1}`,
        clubId: team?.clubId ?? null,
        clubName: team?.clubName ?? (teamOrClub || context.label),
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
      });
    }

    // Eine Person kann in derselben Liste zweimal auftauchen. Innerhalb einer
    // Transaktion wäre das zweite Upsert auf dieselbe apiId ein Konflikt mit
    // sich selbst - deshalb vorher zusammenfassen.
    const jeApiId = new Map(ausLiga.map((p) => [p.apiId, p]));
    await upsertPlayers([...jeApiId.values()], syncedAt);
    synced += jeApiId.size;

    onProgress?.(
      `Topscorer ${context.label} (league=${context.league}, class=${context.gameClass}): ${rows.length} Zeilen`
    );
  }

  return { synced, leagues: leagueContexts.length };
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
// anderen Schreibweg ab (scripts/sync.mjs), und es gibt nur eine Stelle, die
// das Format kennt. Danach ist es ein No-Op bis zum nächsten neuen Spieler.
async function fillSwissIds(): Promise<number> {
  return db.$executeRaw`
    UPDATE "Player"
    SET "swissId" = substring("apiId" from '^ps-[0-9]{4}-([0-9]+)$')
    WHERE "swissId" IS NULL AND "apiId" ~ '^ps-[0-9]{4}-[0-9]+$'
  `;
}

async function cleanupStaleSeason(season: string, syncedAt: Date): Promise<number> {
  const deleted = await db.player.deleteMany({
    where: {
      season,
      syncedAt: { lt: syncedAt },
    },
  });
  return deleted.count;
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

  const migrated = await migrateLegacyApiIds();
  if (migrated > 0) {
    onProgress?.(`${migrated} Datensätze auf das saisonbezogene apiId-Schema gehoben`);
  }

  let topScorersResult: { synced: number; leagues: number };
  let teamRosters: number;
  let deleted: number;

  try {
    const teams = await teamsDerSaison(season, onProgress);
    topScorersResult = await syncAllLeagueTopscorers(
      season,
      syncedAt,
      new Map(teams.map((t) => [t.id, t])),
      onProgress
    );
    teamRosters = await syncTeamRosters(season, syncedAt, teams, onProgress);
    deleted = await cleanupStaleSeason(season, syncedAt);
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
