import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { DataStand, MissingValueNote, Quelle } from "@/app/components/DataNote";
import { apiIdFor, extractSwissId, previousSeason } from "@/lib/player-id";
import { karriere, perzentil, torAnteil, werdegang } from "@/lib/kennzahlen";
import { apiFetch, normalizePosition } from "@/lib/swissunihockey";
import { ligaName } from "@/lib/ligen";
import { clubIdFuer } from "@/lib/clubs";
import { fehlertext, upstreamStatus } from "@/lib/fehlertext";
import { ziffernId } from "@/lib/param";
import { GESPIELT, gespielt } from "@/lib/spiele";
import { Karrierekurve } from "@/app/components/Karrierekurve";
import { MerkKnopf } from "@/app/components/Merkliste";
import { zaehleAufruf } from "@/lib/aufrufe";
import { getClientIp } from "@/lib/rate-limit";
import { headers } from "next/headers";

export const dynamic = "force-dynamic";

// ── Helpers ───────────────────────────────────────────────────────────────────

function tx(cells: Array<{ text?: string[] }>, i: number): string {
  return cells[i]?.text?.[0]?.trim() ?? "";
}

function num(cells: Array<{ text?: string[] }>, i: number): number | null {
  const v = parseInt(tx(cells, i));
  return isNaN(v) ? null : v;
}

// Platzhalter für "nicht erfasst". Ein Gedankenstrich, wie ihn die Kaderliste
// schon benutzt und wie ihn MissingValueNote erklärt - der Upstream liefert
// dagegen einen gewöhnlichen Bindestrich, der hier mit abgefangen wird.
export const LEER = "–";

function fmt(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === "" || v === "-" || v === LEER) return LEER;
  return String(v);
}

function age(yearOfBirth: string): string {
  const y = parseInt(yearOfBirth);
  if (isNaN(y)) return LEER;
  return String(new Date().getFullYear() - y);
}

function tableRows(data: unknown): Array<{ cells: Array<{ text?: string[] }> }> {
  if (!data || typeof data !== "object") return [];
  const d = data as Record<string, unknown>;
  const inner = (d.data ?? d) as Record<string, unknown>;
  const regions = inner.regions as Array<{ rows: Array<{ cells: Array<{ text?: string[] }> }> }> | undefined;
  return regions?.[0]?.rows ?? [];
}

// ── API ───────────────────────────────────────────────────────────────────────

// Kurzer Timeout: hängt der Upstream, soll die Seite mit den Daten aus der
// Datenbank kommen statt nach Minuten mit einem 524 von Cloudflare.
function apiGet(path: string) {
  return apiFetch(path.replace(/^\/api/, ""), 4000);
}

// ── Data types ────────────────────────────────────────────────────────────────

interface PlayerApiOverview {
  club: string;
  number: string;
  position: string;
  yearOfBirth: string;
  height: string;
  weight: string;
  license: string;
}

interface SeasonStat {
  season: string;
  league: string;
  club: string;
  games: number | null;
  goals: number | null;
  assists: number | null;
  points: number | null;
  pen2: number | null;
  pen5: number | null;
  pen10: number | null;
  ms: number | null;
}

interface GameResult {
  date: string;
  home: string;
  away: string;
  result: string;
  isHome: boolean;
  won: boolean | null;
}

// ── Fetchers ──────────────────────────────────────────────────────────────────

// extractSwissId lebt in lib/player-id.ts - die Teamseite braucht sie auch.

// Die Fetcher werfen; die Seite fängt die Fehler ab und zeigt einen Hinweis,
// statt still leere Abschnitte.

async function fetchOverview(swissId: string): Promise<PlayerApiOverview> {
  const data = await apiGet(`/api/players/${swissId}`);
  const rows = tableRows(data);
  const c = rows[0]?.cells ?? [];
  return {
    club:        tx(c, 1),
    number:      tx(c, 2),
    position:    tx(c, 3),
    yearOfBirth: tx(c, 4),
    height:      tx(c, 5),
    weight:      tx(c, 6),
    license:     tx(c, 7),
  };
}

async function fetchStatistics(swissId: string): Promise<SeasonStat[]> {
  const data = await apiGet(`/api/players/${swissId}/statistics`);
  return tableRows(data).map((row) => ({
    season:  tx(row.cells, 0),
    league:  tx(row.cells, 1),
    club:    tx(row.cells, 2),
    games:   num(row.cells, 3),
    goals:   num(row.cells, 4),
    assists: num(row.cells, 5),
    points:  num(row.cells, 6),
    pen2:    num(row.cells, 7),
    pen5:    num(row.cells, 8),
    pen10:   num(row.cells, 9),
    ms:      num(row.cells, 10),
  }));
}

// null heisst unentschieden.
function ausgang(eigene: number, gegner: number): boolean | null {
  return eigene === gegner ? null : eigene > gegner;
}

async function fetchRecentGames(teamId: string, season: string): Promise<GameResult[]> {
  const data = await apiGet(`/api/games?mode=team&team_id=${teamId}&season=${season}`);
  const rows = tableRows(data);
  const results: GameResult[] = [];

  for (const row of rows) {
    const dateTime = tx(row.cells, 0);
    const home     = tx(row.cells, 2);
    const away     = tx(row.cells, 3);
    const result   = tx(row.cells, 4);

    // Nur die führenden Zahlen: "5:0 (ff)" ist ein Forfait, kein ungültiges
    // Resultat. Kommende oder abgesagte Partien haben keine.
    const m = /^(\d+)\s*:\s*(\d+)/.exec(result);
    if (!m) continue;
    const gs = Number(m[1]);
    const as = Number(m[2]);

    const isHome = !!(row.cells[2] as { highlight?: boolean })?.highlight;
    const won = isHome ? ausgang(gs, as) : ausgang(as, gs);

    results.push({ date: dateTime.split("\n")[0].trim(), home, away, result, isHome, won });
  }

  // Most recent last → reverse to show newest first, cap at 8
  return results.reverse().slice(0, 8);
}

// Ersatz, wenn der Upstream nicht antwortet: dieselben Partien aus der Tabelle Game.
async function spieleAusDb(teamId: string, season: string): Promise<GameResult[]> {
  const games = await db.game.findMany({
    where: { season, OR: [{ homeTeamId: teamId }, { awayTeamId: teamId }], ...GESPIELT },
    orderBy: { playedAt: "desc" },
    take: 8,
  });
  return games.filter(gespielt).map((g) => {
    const isHome = g.homeTeamId === teamId;
    return {
      date: g.playedAt.toLocaleDateString("de-CH", { timeZone: "UTC" }),
      home: g.homeName,
      away: g.awayName,
      result: `${g.homeGoals}:${g.awayGoals}`,
      isHome,
      won: isHome ? ausgang(g.homeGoals, g.awayGoals) : ausgang(g.awayGoals, g.homeGoals),
    };
  });
}

// ── Metadata ──────────────────────────────────────────────────────────────────

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const playerId = ziffernId((await params).id);
  if (playerId === null) return { title: "Spieler nicht gefunden" };

  const player = await db.player.findUnique({
    where: { id: playerId },
    select: {
      firstName: true, lastName: true, teamName: true, clubName: true, season: true,
      games: true, goals: true, assists: true, points: true,
    },
  });

  if (!player) return { title: "Spieler nicht gefunden" };

  const name = `${player.firstName} ${player.lastName}`;
  const zahlen =
    player.points !== null
      ? ` ${player.goals ?? 0} Tore, ${player.assists ?? 0} Assists, ${player.points} Punkte in ${player.games ?? "?"} Spielen.`
      : "";
  return {
    title: `${name} – Unihockey Statistik`,
    description: `${name} (${player.clubName}, ${player.teamName}):${zahlen} Karriere, Saisons und Werdegang.`,
    alternates: { canonical: `/players/${playerId}` },
  };
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function PlayerDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const playerId = ziffernId((await params).id);
  if (playerId === null) notFound();

  const player = await db.player.findUnique({
    where: { id: playerId },
    include: { league: { select: { id: true, label: true, gameClass: true } } },
  });
  if (!player) notFound();

  const swissId = extractSwissId(player.apiId);
  // Nicht abwarten: ein Zählfehler darf das Profil nicht kosten.
  const h = await headers();
  void zaehleAufruf(swissId ?? `id-${player.id}`, player.id, getClientIp({ headers: h }), h.get("user-agent")).catch(() => {});

  // Der erste Upstream-Fehler, für den Hinweis oben auf der Seite. Ein Objekt
  // statt let, weil TypeScript Zuweisungen in Callbacks nicht verfolgt.
  const upstream = { status: null as number | null };
  const ersatz = <T,>(wert: T) => (e: unknown): T => {
    upstream.status ??= upstreamStatus(e);
    return wert;
  };

  const [overview, stats, licenses, liveSpiele, clubId] = swissId
    ? await Promise.all([
        fetchOverview(swissId).catch(ersatz(null)),
        fetchStatistics(swissId).catch(ersatz([] as SeasonStat[])),
        db.playerLicense.findMany({
          where: { swissId },
          orderBy: { season: "desc" },
        }),
        player.teamId ? fetchRecentGames(player.teamId, player.season).catch(ersatz(null)) : Promise.resolve([]),
        clubIdFuer(player.clubId, player.teamId),
      ])
    : await Promise.all([
        null,
        [],
        [],
        player.teamId ? fetchRecentGames(player.teamId, player.season).catch(ersatz(null)) : [],
        clubIdFuer(player.clubId, player.teamId),
      ]);
  const recentGames =
    liveSpiele ?? (player.teamId ? await spieleAusDb(player.teamId, player.season) : []);

  // swissunihockey ist die führende Quelle: sie liefert Tore, Assists und
  // Strafen, die der Scrape von unihockeystats.ch nicht kennt. Dessen Daten
  // kommen nur zum Zug, wenn die offizielle Statistik nichts hergibt.
  const clubHistory =
    swissId && stats.length === 0
      ? await db.clubHistory.findMany({
          where: { swissId },
          orderBy: [{ season: "desc" }, { team: "asc" }],
        })
      : [];

  // Vorsaison desselben Spielers für den Vergleich (A3). Gezielter Treffer über
  // die apiId, kein Scan - und nur im neuen Format, Altbestand hat pro Person
  // nur eine Zeile und damit nichts zu vergleichen.
  const prevSeason = previousSeason(player.season);
  const previous =
    swissId && prevSeason
      ? await db.player.findUnique({
          where: { apiId: apiIdFor(prevSeason, swissId) },
          select: { games: true, goals: true, assists: true, points: true, teamName: true },
        })
      : null;

  // Die ID in der URL ist eine Saison-Zeile. Wer auf einer alten landet, soll
  // die neueste derselben Person finden. Gezielte apiIds statt endsWith-Scan,
  // damit der Unique-Index greift.
  const startJahr = Number.parseInt(player.season, 10);
  const neuereApiIds =
    swissId && !Number.isNaN(startJahr)
      ? Array.from(
          { length: Math.max(0, new Date().getFullYear() + 1 - startJahr) },
          (_, i) => apiIdFor(String(startJahr + 1 + i), swissId),
        )
      : [];
  const neueste =
    neuereApiIds.length > 0
      ? await db.player.findFirst({
          where: { apiId: { in: neuereApiIds } },
          orderBy: { season: "desc" },
          select: { id: true, season: true, teamName: true },
        })
      : null;

  // C5: Summe über die Saisonzeilen des Upstreams - keine zusätzliche Abfrage,
  // und dieselbe Quelle, die direkt darüber Zeile für Zeile steht.
  const gesamt = karriere(stats);
  // C6: dieselben Zeilen zu Liga-Abschnitten verdichtet.
  const abschnitte = werdegang(stats);

  // C2: Rang innerhalb der eigenen Liga. Ohne leagueId gibt es keine ehrliche
  // Vergleichsgruppe - eine Saison quer über alle Ligen zusammenzuwerfen wäre
  // genau die Vermischung, die in verbesserungen.md als Punkt 7 steht. Bis der
  // erste Sync leagueId füllt, bleibt der Block deshalb aus.
  const [schlechtere, gruppe] =
    player.leagueId !== null && player.points !== null
      ? await Promise.all([
          db.player.count({
            where: { leagueId: player.leagueId, points: { lt: player.points } },
          }),
          db.player.count({
            where: { leagueId: player.leagueId, points: { not: null } },
          }),
        ])
      : [0, 0];
  const rangProzent = gruppe > 0 ? perzentil(schlechtere, gruppe) : null;

  const yob =
    fmt(overview?.yearOfBirth) !== LEER ? overview!.yearOfBirth : player.yearOfBirth ? String(player.yearOfBirth) : "";
  // Der live abgefragte Wert muss durch dieselbe Normalisierung wie der Sync.
  // Sonst steht hier wieder "Stürmerin" bei einem Mann - der Upstream trägt in
  // der Position das Geschlecht der Liga, nicht das der Person
  // (verbesserungen.md, Punkt 6). Am 20.09.2026 im Profil wieder aufgetaucht,
  // weil die Normalisierung nur im Sync lief.
  const livePosition = overview?.position ? normalizePosition(overview.position) : null;
  const position = fmt(livePosition) !== LEER ? fmt(livePosition) : fmt(player.position);
  const number   = fmt(overview?.number)   !== LEER ? fmt(overview?.number)   : fmt(player.number);

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-5xl mx-auto px-4 py-10 space-y-8">

        {/* Back link */}
        <Link
          href="/"
          className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 dark:text-blue-300 hover:text-blue-900 dark:hover:text-blue-200"
        >
          ← Zurück zur Suche
        </Link>

        {/* Header */}
        <div>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">Spielerprofil</p>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">
            {player.firstName} {player.lastName}
          </h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1 text-sm">
            {overview?.club || player.clubName} · {overview?.license || player.teamName}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <MerkKnopf
              spieler={{
                id: player.id,
                name: `${player.firstName} ${player.lastName}`,
                club: overview?.club || player.clubName,
              }}
            />
            {clubId && (
              <Link
                href={`/clubs/${clubId}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 py-1.5 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              >
                {/* player.clubName trägt bei Topscorer-Zeilen das Team, nicht den Club. */}
                {overview?.club ? `Alle Teams von ${overview.club}` : "Alle Teams des Clubs"} →
              </Link>
            )}
          </div>
        </div>

        {upstream.status !== null && (
          <p className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/30 px-5 py-3 text-sm text-red-800 dark:text-red-200">
            {fehlertext(upstream.status, "Die Live-Daten")} Angaben, die live von dort kommen (Karriere,
            Werdegang, letzte Spiele), fehlen deshalb oder stammen aus der Datenbank.
          </p>
        )}

        {neueste && (
          <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/30 px-5 py-3 text-sm text-amber-900 dark:text-amber-100">
            Das ist die Saison {player.season}/{String(startJahr + 1).slice(2)}.{" "}
            <Link href={`/players/${neueste.id}`} className="font-semibold underline hover:no-underline">
              Zur neuesten Saison {neueste.season}/{String(Number(neueste.season) + 1).slice(2)} ({neueste.teamName}) →
            </Link>
          </div>
        )}

        {/* Übersicht */}
        <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">
              Übersicht von {player.firstName} {player.lastName}
            </h2>
            {swissId && (
              <a
                href={`https://www.swissunihockey.ch/de/player-detail/?player_id=${swissId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-blue-600 dark:text-blue-300 hover:underline"
              >
                Auf swissunihockey.ch →
              </a>
            )}
          </div>
          <div className="p-5">
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-8 gap-y-4 text-sm">
              <div>
                <dt className="text-gray-500 dark:text-gray-400">Jahrgang</dt>
                <dd className="font-semibold text-gray-900 dark:text-gray-100 mt-0.5">{fmt(yob)}</dd>
              </div>
              <div>
                <dt className="text-gray-500 dark:text-gray-400">Position</dt>
                <dd className="font-semibold text-gray-900 dark:text-gray-100 mt-0.5">{position}</dd>
              </div>
              <div>
                <dt className="text-gray-500 dark:text-gray-400">Alter</dt>
                <dd className="font-semibold text-gray-900 dark:text-gray-100 mt-0.5">{yob ? age(yob) : LEER}</dd>
              </div>
              <div>
                <dt className="text-gray-500 dark:text-gray-400">Nr.</dt>
                <dd className="font-semibold text-gray-900 dark:text-gray-100 mt-0.5">{number}</dd>
              </div>
              {overview?.height && fmt(overview.height) !== LEER && (
                <div>
                  <dt className="text-gray-500 dark:text-gray-400">Grösse</dt>
                  {/* Der Upstream liefert "175 cm" samt Einheit. */}
                  <dd className="font-semibold text-gray-900 dark:text-gray-100 mt-0.5">{overview.height}</dd>
                </div>
              )}
              {overview?.weight && fmt(overview.weight) !== LEER && (
                <div>
                  <dt className="text-gray-500 dark:text-gray-400">Gewicht</dt>
                  <dd className="font-semibold text-gray-900 dark:text-gray-100 mt-0.5">{overview.weight}</dd>
                </div>
              )}
              <div>
                <dt className="text-gray-500 dark:text-gray-400">Saison</dt>
                <dd className="font-semibold text-gray-900 dark:text-gray-100 mt-0.5">{player.season}</dd>
              </div>
              <div>
                <dt className="text-gray-500 dark:text-gray-400">Lizenz</dt>
                <dd className="font-semibold text-gray-900 dark:text-gray-100 mt-0.5">{fmt(overview?.license)}</dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Lizenzhistory */}
        {licenses.length > 0 && (
          <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between gap-3">
              <h2 className="font-semibold text-gray-900 dark:text-gray-100">Lizenzhistory</h2>
              <Quelle name="unihockeystats.ch" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-gray-700">
                  <tr>
                    {["Saison", "Lizenz", "Art"].map((h) => (
                      <th key={h} className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50 dark:divide-gray-700">
                  {licenses.map((l) => (
                    <tr key={`${l.swissId}-${l.season}`} className="hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
                      <td className="px-4 py-2.5 font-medium text-gray-900 dark:text-gray-100">{l.season}</td>
                      <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300">{l.license}</td>
                      <td className="px-4 py-2.5 text-gray-500 dark:text-gray-400">{l.art || LEER}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* C5 + C6: Summe und Liga-Abschnitte, beide aus denselben Saisonzeilen
            wie die Tabelle darunter - keine zweite Quelle, keine Abfrage. */}
        {gesamt && (
          <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between gap-3">
              <h2 className="font-semibold text-gray-900 dark:text-gray-100">Karriere</h2>
            </div>
            <div className="p-5 grid grid-cols-2 sm:grid-cols-5 gap-4 text-sm">
              {[
                { label: "Saisons", value: String(gesamt.saisons) },
                { label: "Spiele", value: String(gesamt.games) },
                { label: "Tore", value: String(gesamt.goals) },
                { label: "Assists", value: String(gesamt.assists) },
                { label: "Punkte", value: String(gesamt.points) },
              ].map(({ label, value }) => (
                <div key={label} className="rounded-lg bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 px-4 py-3">
                  <p className="text-xs text-gray-500 dark:text-gray-400">{label}</p>
                  <p className="text-xl font-bold text-gray-900 dark:text-gray-100 mt-0.5">{value}</p>
                </div>
              ))}
            </div>
            {(() => {
              const anteil = torAnteil(gesamt.goals, gesamt.assists);
              return anteil === null ? null : (
                <div className="px-5 pb-4 -mt-1">
                  <p className="text-xs text-gray-600 dark:text-gray-400">
                    {Math.round(anteil * 100)} % der Skorerpunkte sind eigene Tore.
                  </p>
                </div>
              );
            })()}
            {stats.length > 1 && (
              <div className="px-5 pb-4 border-t border-gray-100 dark:border-gray-700 pt-4">
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">Punkte je Saison</p>
                <Karrierekurve zeilen={stats} />
              </div>
            )}
            {abschnitte.length > 0 && (
              <div className="px-5 pb-5 border-t border-gray-100 dark:border-gray-700 pt-4">
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">Werdegang</p>
                <div className="flex flex-wrap items-center gap-1.5 text-sm">
                  {abschnitte.map((a, i) => (
                    <span key={`${a.league}-${a.von}`} className="inline-flex items-center gap-1.5">
                      {i > 0 && <span className="text-gray-400 dark:text-gray-500">→</span>}
                      <span className="rounded bg-gray-100 dark:bg-gray-700 px-2 py-0.5 text-gray-800 dark:text-gray-200">
                        <span className="font-medium">{a.league}</span>{" "}
                        <span className="text-gray-600 dark:text-gray-400 text-xs">
                          {a.von === a.bis ? a.von : `${a.von}–${a.bis}`}
                        </span>
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Vereinshistory - clubHistory ist nur befüllt, wenn swissunihockey
            für diesen Spieler keine Statistik führt. */}
        <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">Vereinshistory</h2>
            {stats.length === 0 && clubHistory.length > 0 && (
              <span className="text-xs text-gray-500 dark:text-gray-400">Quelle: unihockeystats.ch</span>
            )}
          </div>
          {clubHistory.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-gray-700">
                  <tr>
                    {["Saison", "Verein", "Team", "Sp.", "Pkt"].map((h) => (
                      <th key={h} className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50 dark:divide-gray-700">
                  {clubHistory.map((s) => (
                    <tr key={`${s.season}-${s.team}`} className="hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
                      <td className="px-4 py-2.5 font-medium text-gray-900 dark:text-gray-100 whitespace-nowrap">{s.season}/{String(parseInt(s.season) + 1).slice(2)}</td>
                      <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300 whitespace-nowrap">{s.club}</td>
                      <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300 whitespace-nowrap">{s.team}</td>
                      <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300 text-right">{fmt(s.games)}</td>
                      <td className="px-4 py-2.5 font-semibold text-blue-700 dark:text-blue-300 text-right">{fmt(s.points)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : stats.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-gray-700">
                  <tr>
                    {["Saison", "Liga", "Verein", "Sp.", "T", "A", "P", "2'", "5'", "10'", "MS"].map((h) => (
                      <th key={h} className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50 dark:divide-gray-700">
                  {stats.map((s, i) => (
                    <tr key={i} className="hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
                      <td className="px-4 py-2.5 font-medium text-gray-900 dark:text-gray-100 whitespace-nowrap">{s.season}</td>
                      <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300 whitespace-nowrap">{s.league}</td>
                      <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300 whitespace-nowrap">{s.club}</td>
                      <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300 text-right">{fmt(s.games)}</td>
                      <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300 text-right">{fmt(s.goals)}</td>
                      <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300 text-right">{fmt(s.assists)}</td>
                      <td className="px-4 py-2.5 font-semibold text-blue-700 dark:text-blue-300 text-right">{fmt(s.points)}</td>
                      <td className="px-4 py-2.5 text-gray-500 dark:text-gray-400 text-right">{fmt(s.pen2)}</td>
                      <td className="px-4 py-2.5 text-gray-500 dark:text-gray-400 text-right">{fmt(s.pen5)}</td>
                      <td className="px-4 py-2.5 text-gray-500 dark:text-gray-400 text-right">{fmt(s.pen10)}</td>
                      <td className="px-4 py-2.5 text-gray-500 dark:text-gray-400 text-right">{fmt(s.ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="px-5 py-6 text-sm text-gray-500 dark:text-gray-400">Keine Daten verfügbar.</p>
          )}
        </section>

        {/* Aktuelle Saisonstatistik (from DB) */}
        <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-700">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-semibold text-gray-900 dark:text-gray-100">
                Aktuelle Saisonstatistik {player.season}
              </h2>
            </div>
            {/* Die einzigen internen Links weg vom Profil. Ohne sie ist die Seite
                für Crawler eine Sackgasse (Search Console: "Verweisende Seite:
                nicht gefunden"). */}
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              {player.teamId ? (
                <Link href={`/teams/${player.teamId}`} className="text-blue-700 dark:text-blue-300 hover:underline">
                  {player.teamName}
                </Link>
              ) : (
                player.teamName
              )}
              {player.league && (
                <>
                  {" · "}
                  {/* Der Teamname trägt die Liga schon im Namen. */}
                  <Link
                    href={`/ligen/${player.league.id}`}
                    title={ligaName(player.league.label, player.league.gameClass)}
                    className="text-blue-700 dark:text-blue-300 hover:underline"
                  >
                    Ligatabelle
                  </Link>
                </>
              )}
            </p>
          </div>
          <div className="p-5 grid grid-cols-2 sm:grid-cols-5 gap-4 text-sm">
            {[
              { label: "Spiele",  value: player.games,   before: previous?.games ?? null },
              { label: "Tore",    value: player.goals,   before: previous?.goals ?? null },
              { label: "Assists", value: player.assists, before: previous?.assists ?? null },
              { label: "Punkte",  value: player.points,  before: previous?.points ?? null },
              {
                label: "P/Spiel",
                value:
                  player.points !== null && player.games !== null && player.games > 0
                    ? (player.points / player.games).toFixed(2)
                    : null,
                before: null,
              },
            ].map(({ label, value, before }) => {
              // Nur vergleichen, wenn beide Seiten eine Zahl sind - sonst wäre
              // "nicht erfasst" als Rückgang zu lesen.
              const diff =
                typeof value === "number" && typeof before === "number" ? value - before : null;
              return (
                <div key={label} className="rounded-lg bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 px-4 py-3">
                  <p className="text-xs text-gray-500 dark:text-gray-400">{label}</p>
                  <p className="text-xl font-bold text-gray-900 dark:text-gray-100 mt-0.5">{fmt(value)}</p>
                  {diff !== null && (
                    <p
                      className={`text-xs font-semibold mt-0.5 ${
                        diff > 0 ? "text-emerald-800 dark:text-emerald-300" : diff < 0 ? "text-red-800 dark:text-red-300" : "text-gray-600 dark:text-gray-400"
                      }`}
                    >
                      {diff > 0 ? "+" : ""}
                      {diff} zur Vorsaison
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          {rangProzent !== null && (
            <div className="px-5 pb-5 -mt-1">
              <p className="text-sm text-gray-700 dark:text-gray-300">
                Mit {player.points} Punkten besser als{" "}
                <span className="font-semibold text-gray-900 dark:text-gray-100">{Math.round(rangProzent)} %</span> der{" "}
                {gruppe} gewerteten Spieler derselben Liga.
              </p>
            </div>
          )}
          <div className="px-5 py-2.5 bg-gray-50 dark:bg-gray-900 border-t border-gray-100 dark:border-gray-700 flex flex-wrap items-center gap-x-4 gap-y-1">
            <DataStand syncedAt={player.syncedAt} />
            <MissingValueNote />
            {previous && prevSeason && (
              <span className="text-xs text-gray-600 dark:text-gray-400">
                Vergleich mit {prevSeason}/{String(Number.parseInt(prevSeason, 10) + 1).slice(2)} ({previous.teamName})
              </span>
            )}
          </div>
        </section>

        {/* Letzte Spiele */}
        {recentGames.length > 0 && (
          <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-700">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-semibold text-gray-900 dark:text-gray-100">Letzte Spiele</h2>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{player.teamName} · Saison {player.season}</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-gray-700">
                  <tr>
                    {["Datum", "Heimteam", "Gastteam", "Resultat"].map((h) => (
                      <th key={h} className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50 dark:divide-gray-700">
                  {recentGames.map((g, i) => (
                    <tr key={i} className="hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
                      <td className="px-4 py-2.5 text-gray-500 dark:text-gray-400 whitespace-nowrap">{g.date}</td>
                      <td className={`px-4 py-2.5 whitespace-nowrap ${g.isHome ? "font-semibold text-gray-900 dark:text-gray-100" : "text-gray-600 dark:text-gray-400"}`}>
                        {g.home}
                      </td>
                      <td className={`px-4 py-2.5 whitespace-nowrap ${!g.isHome ? "font-semibold text-gray-900 dark:text-gray-100" : "text-gray-600 dark:text-gray-400"}`}>
                        {g.away}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 font-mono font-semibold text-xs px-2 py-0.5 rounded ${
                          g.won === true
                            ? "bg-green-50 text-green-700"
                            : g.won === false
                            ? "bg-red-50 dark:bg-red-900 text-red-700 dark:text-red-300"
                            : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400"
                        }`}>
                          {g.result}
                          {g.won === true && <span className="font-sans font-normal">W</span>}
                          {g.won === false && <span className="font-sans font-normal">L</span>}
                          {g.won === null && <span className="font-sans font-normal">U</span>}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

      </div>
    </main>
  );
}
