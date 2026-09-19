import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// ── Helpers ───────────────────────────────────────────────────────────────────

function tx(cells: Array<{ text?: string[] }>, i: number): string {
  return cells[i]?.text?.[0]?.trim() ?? "";
}

function num(cells: Array<{ text?: string[] }>, i: number): number | null {
  const v = parseInt(tx(cells, i));
  return isNaN(v) ? null : v;
}

function fmt(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === "" || v === "-") return "-";
  return String(v);
}

function age(yearOfBirth: string): string {
  const y = parseInt(yearOfBirth);
  if (isNaN(y)) return "-";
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

async function apiGet(path: string) {
  const token = process.env.SWISS_UNIHOCKEY_AUTH_TOKEN ?? "";
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(
    `https://api-v2.swissunihockey.ch${path}${sep}auth_token=${encodeURIComponent(token)}`,
    { cache: "no-store" }
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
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

function extractSwissId(apiId: string): string | null {
  // Seit dem 18.09.2026 lautet die apiId "ps-<saison>-<id>"; davor "player-<id>",
  // teils mit angehängter Saison. Beide Formen müssen gelesen werden, sonst
  // fehlen auf dem Profil Jahrgang, Grösse, Statistik und Lizenzen.
  const m =
    apiId.match(/^ps-\d{4}-(\d+)(?:-\d{4})?$/) ??
    apiId.match(/^player-(\d+)(?:-\d{4})?$/);
  return m ? m[1] : null;
}

async function fetchOverview(swissId: string): Promise<PlayerApiOverview | null> {
  try {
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
  } catch {
    return null;
  }
}

async function fetchStatistics(swissId: string): Promise<SeasonStat[]> {
  try {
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
  } catch {
    return [];
  }
}

async function fetchRecentGames(teamId: string, season: string): Promise<GameResult[]> {
  try {
    const data = await apiGet(`/api/games?mode=team&team_id=${teamId}&season=${season}`);
    const rows = tableRows(data);
    const results: GameResult[] = [];

    for (const row of rows) {
      const dateTime = tx(row.cells, 0);
      const home     = tx(row.cells, 2);
      const away     = tx(row.cells, 3);
      const result   = tx(row.cells, 4);

      // Skip upcoming, cancelled, or invalid-score games
      const [gs, as] = result.split(":").map(Number);
      if (!result || !result.includes(":") || isNaN(gs) || isNaN(as)) continue;

      const isHome = !!(row.cells[2] as { highlight?: boolean })?.highlight;
      const won = isHome ? gs > as : as > gs;

      results.push({ date: dateTime.split("\n")[0].trim(), home, away, result, isHome, won });
    }

    // Most recent last → reverse to show newest first, cap at 8
    return results.reverse().slice(0, 8);
  } catch {
    return [];
  }
}

// ── Metadata ──────────────────────────────────────────────────────────────────

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const playerId = Number.parseInt(id, 10);
  if (Number.isNaN(playerId)) return { title: "Spieler nicht gefunden | Swiss Unihockey" };

  const player = await db.player.findUnique({
    where: { id: playerId },
    select: { firstName: true, lastName: true, teamName: true, season: true },
  });

  if (!player) return { title: "Spieler nicht gefunden | Swiss Unihockey" };

  return {
    title: `${player.firstName} ${player.lastName} | Swiss Unihockey`,
    description: `Spielerprofil von ${player.firstName} ${player.lastName} (${player.teamName}, Saison ${player.season}).`,
  };
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function PlayerDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const playerId = Number.parseInt(id, 10);
  if (Number.isNaN(playerId)) notFound();

  const player = await db.player.findUnique({ where: { id: playerId } });
  if (!player) notFound();

  const swissId = extractSwissId(player.apiId);

  const [overview, stats, licenses, recentGames] = swissId
    ? await Promise.all([
        fetchOverview(swissId),
        fetchStatistics(swissId),
        db.playerLicense.findMany({
          where: { swissId },
          orderBy: { season: "desc" },
        }),
        player.teamId ? fetchRecentGames(player.teamId, player.season) : Promise.resolve([]),
      ])
    : [null, [], [], player.teamId ? await fetchRecentGames(player.teamId, player.season) : []];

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

  const yob = overview?.yearOfBirth ?? "";
  const position = fmt(overview?.position) !== "-" ? fmt(overview?.position) : fmt(player.position);
  const number   = fmt(overview?.number)   !== "-" ? fmt(overview?.number)   : fmt(player.number);

  return (
    <main className="min-h-screen bg-gray-50">
      <div className="max-w-5xl mx-auto px-4 py-10 space-y-8">

        {/* Back link */}
        <Link
          href="/"
          className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:text-blue-900"
        >
          ← Zurück zur Suche
        </Link>

        {/* Header */}
        <div>
          <p className="text-sm text-gray-500 mb-1">Spielerprofil</p>
          <h1 className="text-3xl font-bold text-gray-900">
            {player.firstName} {player.lastName}
          </h1>
          <p className="text-gray-500 mt-1 text-sm">
            {overview?.club || player.clubName} · {overview?.license || player.teamName}
          </p>
        </div>

        {/* Übersicht */}
        <section className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
            <h2 className="font-semibold text-gray-900">
              Übersicht von {player.firstName} {player.lastName}
            </h2>
            {swissId && (
              <a
                href={`https://www.swissunihockey.ch/de/player-detail/?player_id=${swissId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-blue-600 hover:underline"
              >
                Auf swissunihockey.ch →
              </a>
            )}
          </div>
          <div className="p-5">
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-8 gap-y-4 text-sm">
              <div>
                <dt className="text-gray-500">Jahrgang</dt>
                <dd className="font-semibold text-gray-900 mt-0.5">{fmt(yob)}</dd>
              </div>
              <div>
                <dt className="text-gray-500">Position</dt>
                <dd className="font-semibold text-gray-900 mt-0.5">{position}</dd>
              </div>
              <div>
                <dt className="text-gray-500">Alter</dt>
                <dd className="font-semibold text-gray-900 mt-0.5">{yob ? age(yob) : "-"}</dd>
              </div>
              <div>
                <dt className="text-gray-500">Nr.</dt>
                <dd className="font-semibold text-gray-900 mt-0.5">{number}</dd>
              </div>
              {overview?.height && fmt(overview.height) !== "-" && (
                <div>
                  <dt className="text-gray-500">Grösse</dt>
                  {/* Der Upstream liefert "175 cm" samt Einheit. */}
                  <dd className="font-semibold text-gray-900 mt-0.5">{overview.height}</dd>
                </div>
              )}
              {overview?.weight && fmt(overview.weight) !== "-" && (
                <div>
                  <dt className="text-gray-500">Gewicht</dt>
                  <dd className="font-semibold text-gray-900 mt-0.5">{overview.weight}</dd>
                </div>
              )}
              <div>
                <dt className="text-gray-500">Aktuelle Saison</dt>
                <dd className="font-semibold text-gray-900 mt-0.5">{player.season}</dd>
              </div>
              <div>
                <dt className="text-gray-500">Lizenz</dt>
                <dd className="font-semibold text-gray-900 mt-0.5">{fmt(overview?.license)}</dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Lizenzhistory */}
        {licenses.length > 0 && (
          <section className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100">
              <h2 className="font-semibold text-gray-900">Lizenzhistory</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-100">
                  <tr>
                    {["Saison", "Lizenz", "Art"].map((h) => (
                      <th key={h} className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {licenses.map((l) => (
                    <tr key={`${l.swissId}-${l.season}`} className="hover:bg-gray-50 transition-colors">
                      <td className="px-4 py-2.5 font-medium text-gray-900">{l.season}</td>
                      <td className="px-4 py-2.5 text-gray-700">{l.license}</td>
                      <td className="px-4 py-2.5 text-gray-500">{l.art || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Vereinshistory - clubHistory ist nur befüllt, wenn swissunihockey
            für diesen Spieler keine Statistik führt. */}
        <section className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
            <h2 className="font-semibold text-gray-900">Vereinshistory</h2>
            {stats.length > 0 ? (
              <span className="text-xs text-gray-500">Quelle: swissunihockey.ch</span>
            ) : clubHistory.length > 0 ? (
              <span className="text-xs text-gray-500">Quelle: unihockeystats.ch</span>
            ) : null}
          </div>
          {clubHistory.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-100">
                  <tr>
                    {["Saison", "Verein", "Team", "Sp.", "Pkt"].map((h) => (
                      <th key={h} className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {clubHistory.map((s) => (
                    <tr key={`${s.season}-${s.team}`} className="hover:bg-gray-50 transition-colors">
                      <td className="px-4 py-2.5 font-medium text-gray-900 whitespace-nowrap">{s.season}/{String(parseInt(s.season) + 1).slice(2)}</td>
                      <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap">{s.club}</td>
                      <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap">{s.team}</td>
                      <td className="px-4 py-2.5 text-gray-700 text-right">{fmt(s.games)}</td>
                      <td className="px-4 py-2.5 font-semibold text-blue-700 text-right">{fmt(s.points)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : stats.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-100">
                  <tr>
                    {["Saison", "Liga", "Verein", "Sp.", "T", "A", "P", "2'", "5'", "10'", "MS"].map((h) => (
                      <th key={h} className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {stats.map((s, i) => (
                    <tr key={i} className="hover:bg-gray-50 transition-colors">
                      <td className="px-4 py-2.5 font-medium text-gray-900 whitespace-nowrap">{s.season}</td>
                      <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap">{s.league}</td>
                      <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap">{s.club}</td>
                      <td className="px-4 py-2.5 text-gray-700 text-right">{fmt(s.games)}</td>
                      <td className="px-4 py-2.5 text-gray-700 text-right">{fmt(s.goals)}</td>
                      <td className="px-4 py-2.5 text-gray-700 text-right">{fmt(s.assists)}</td>
                      <td className="px-4 py-2.5 font-semibold text-blue-700 text-right">{fmt(s.points)}</td>
                      <td className="px-4 py-2.5 text-gray-500 text-right">{fmt(s.pen2)}</td>
                      <td className="px-4 py-2.5 text-gray-500 text-right">{fmt(s.pen5)}</td>
                      <td className="px-4 py-2.5 text-gray-500 text-right">{fmt(s.pen10)}</td>
                      <td className="px-4 py-2.5 text-gray-500 text-right">{fmt(s.ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="px-5 py-6 text-sm text-gray-500">Keine Daten verfügbar.</p>
          )}
        </section>

        {/* Aktuelle Saisonstatistik (from DB) */}
        <section className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-semibold text-gray-900">
                Aktuelle Saisonstatistik {player.season}
              </h2>
              <span className="text-xs text-gray-500 whitespace-nowrap">Quelle: swissunihockey.ch</span>
            </div>
            <p className="text-xs text-gray-500 mt-0.5">{player.teamName}</p>
          </div>
          <div className="p-5 grid grid-cols-2 sm:grid-cols-5 gap-4 text-sm">
            {[
              { label: "Spiele",  value: player.games },
              { label: "Tore",    value: player.goals },
              { label: "Assists", value: player.assists },
              { label: "Punkte",  value: player.points },
              {
                label: "P/Spiel",
                value:
                  player.points !== null && player.games !== null && player.games > 0
                    ? (player.points / player.games).toFixed(2)
                    : null,
              },
            ].map(({ label, value }) => (
              <div key={label} className="rounded-lg bg-gray-50 border border-gray-200 px-4 py-3">
                <p className="text-xs text-gray-500">{label}</p>
                <p className="text-xl font-bold text-gray-900 mt-0.5">{fmt(value)}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Letzte Spiele */}
        {recentGames.length > 0 && (
          <section className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100">
              <h2 className="font-semibold text-gray-900">Letzte Spiele</h2>
              <p className="text-xs text-gray-500 mt-0.5">{player.teamName} · Saison {player.season}</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-100">
                  <tr>
                    {["Datum", "Heimteam", "Gastteam", "Resultat"].map((h) => (
                      <th key={h} className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {recentGames.map((g, i) => (
                    <tr key={i} className="hover:bg-gray-50 transition-colors">
                      <td className="px-4 py-2.5 text-gray-500 whitespace-nowrap">{g.date}</td>
                      <td className={`px-4 py-2.5 whitespace-nowrap ${g.isHome ? "font-semibold text-gray-900" : "text-gray-600"}`}>
                        {g.home}
                      </td>
                      <td className={`px-4 py-2.5 whitespace-nowrap ${!g.isHome ? "font-semibold text-gray-900" : "text-gray-600"}`}>
                        {g.away}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 font-mono font-semibold text-xs px-2 py-0.5 rounded ${
                          g.won === true
                            ? "bg-green-50 text-green-700"
                            : g.won === false
                            ? "bg-red-50 text-red-700"
                            : "bg-gray-100 text-gray-600"
                        }`}>
                          {g.result}
                          {g.won === true && <span className="font-sans font-normal">W</span>}
                          {g.won === false && <span className="font-sans font-normal">L</span>}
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
