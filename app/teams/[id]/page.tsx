import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { DataStand, MissingValueNote } from "@/app/components/DataNote";
import { apiIdFor, extractSwissId, previousSeason } from "@/lib/player-id";
import { buildRecord, skorerAusEvents } from "@/lib/games";
import { GESPIELT, gespielt } from "@/lib/spiele";
import { altersbild, torAnteil } from "@/lib/kennzahlen";
import { clubIdFuer } from "@/lib/clubs";

export const dynamic = "force-dynamic";

const LEER = "–";

function fmt(v: number | null | undefined): string {
  return v === null || v === undefined ? LEER : String(v);
}

// Woher ein Spieler in der Vorsaison kam. Zwei Quellen, gleiche Rangfolge wie
// im Spielerprofil: swissunihockey führt, unihockeystats.ch ist der Rückfall.
// Der Rückfall zählt, weil er Spieler kennt, die swissunihockey nicht führt -
// genau die Zuzüge aus tieferen Ligen.
async function fetchOrigins(
  swissIds: string[],
  season: string
): Promise<Map<string, string>> {
  const prev = previousSeason(season);
  if (!prev || swissIds.length === 0) return new Map();

  const [players, history] = await Promise.all([
    db.player.findMany({
      where: { apiId: { in: swissIds.map((s) => apiIdFor(prev, s)) } },
      select: { apiId: true, clubName: true },
    }),
    db.clubHistory.findMany({
      where: { swissId: { in: swissIds }, season: prev },
      select: { swissId: true, club: true },
    }),
  ]);

  const origins = new Map<string, string>();
  for (const h of history) {
    if (h.club) origins.set(h.swissId, h.club);
  }
  for (const p of players) {
    const swissId = extractSwissId(p.apiId);
    if (swissId && p.clubName) origins.set(swissId, p.clubName);
  }
  return origins;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  // Dieselbe Saison wie die Seite selbst, sonst widerspricht der Titel dem
  // Inhalt: die Seite zeigt den jüngsten Kader, findFirst nahm irgendeinen.
  const first = await db.player.findFirst({
    where: { teamId: id },
    orderBy: { season: "desc" },
    select: { teamName: true, season: true },
  });
  if (!first) return { title: "Team nicht gefunden" };
  return {
    title: `${first.teamName} – Kader und Statistik`,
    description: `Kader von ${first.teamName} (Saison ${first.season}) mit Toren, Assists und Punkten aller Spielerinnen und Spieler.`,
    alternates: { canonical: `/teams/${id}` },
  };
}

export default async function TeamPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const all = await db.player.findMany({
    where: { teamId: id },
    orderBy: [{ points: "desc" }, { goals: "desc" }],
  });

  if (all.length === 0) notFound();

  // Ob eine teamId über Saisons hinweg stabil bleibt, entscheidet der Upstream
  // und nicht wir. Deshalb auf die jüngste vorhandene Saison eingrenzen, sonst
  // stünde ein über Jahre gemischter Kader unter einer einzigen Saisonzahl.
  const season = all.reduce((max, p) => (p.season > max ? p.season : max), all[0].season);
  const players = all.filter((p) => p.season === season);
  const otherSeasons = [...new Set(all.map((p) => p.season))].filter((s) => s !== season).sort().reverse();

  const teamName = players[0].teamName;
  const clubName = players[0].clubName;
  const syncedAt = players.reduce<Date | null>(
    (latest, p) => (latest === null || p.syncedAt > latest ? p.syncedAt : latest),
    null
  );

  const swissIds = players.map((p) => extractSwissId(p.apiId)).filter((s): s is string => s !== null);
  const prev = previousSeason(season);

  const [origins, licenses, clubId] = await Promise.all([
    fetchOrigins(swissIds, season),
    db.playerLicense.findMany({
      where: { swissId: { in: swissIds }, season },
      select: { swissId: true, license: true },
    }),
    clubIdFuer(players.find((p) => p.clubId)?.clubId ?? null, id),
  ]);

  const licenseBySwissId = new Map(licenses.map((l) => [l.swissId, l.license]));

  // B2: Spiele dieses Teams. Die Zuordnung läuft über teamId, nicht über den
  // Namen - teamName trägt je nach Sync-Pfad den Team- oder den Liganamen.
  // Nur gespielte: Bilanz, Formkurve und Torschützen leben vom Resultat.
  const games = (
    await db.game.findMany({
      where: { season, OR: [{ homeTeamId: id }, { awayTeamId: id }], ...GESPIELT },
      orderBy: { playedAt: "desc" },
    })
  ).filter(gespielt);

  // C4: Der Jahrgang wird erst seit dem 20.09.2026 mitgesynct - vorher war die
  // Spalte durchgehend leer. Ohne erfasste Jahrgänge bleibt der Block aus,
  // statt ein Durchschnittsalter aus dem Nichts zu behaupten.
  const alter = altersbild(players.map((p) => p.yearOfBirth), season);

  // B3: Torschützen aus den Spielereignissen. Gruppiert nach dem Namen, wie ihn
  // der Upstream schreibt - Spieler-IDs führt er dort nicht, eine Zuordnung zu
  // Player wäre geraten. Deshalb steht die Liste für sich und nicht im Kader.
  const ereignisse = games.length
    ? await db.gameEvent.findMany({
        where: { gameId: { in: games.map((g) => g.id) }, typ: "tor" },
        select: { typ: true, team: true, spieler: true, assist: true },
      })
    : [];
  // Der Teamname in den Ereignissen ist der des Spielplans, nicht teamName aus
  // Player - der trägt je nach Sync-Pfad den Liganamen. Über clubName gehen.
  const skorer = skorerAusEvents(ereignisse, clubName).slice(0, 10);

  const record = games.length
    ? buildRecord(
        games.map((g) => ({
          homeName: g.homeTeamId === id ? "OWN" : g.homeName,
          homeGoals: g.homeGoals,
          awayGoals: g.awayGoals,
        })),
        "OWN"
      )
    : null;

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-5xl mx-auto px-4 py-10 space-y-8">

        <Link
          href="/"
          className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 dark:text-blue-300 hover:text-blue-900 dark:hover:text-blue-200"
        >
          ← Zurück zur Suche
        </Link>

        <div>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">Team</p>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">{clubName}</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1 text-sm">
            {teamName} · Saison {season}/{String(Number.parseInt(season, 10) + 1).slice(2)}
            {clubId && (
              <>
                {" · "}
                <Link href={`/clubs/${clubId}`} className="text-blue-700 dark:text-blue-300 hover:underline">
                  Alle Teams des Clubs
                </Link>
              </>
            )}
          </p>
          {otherSeasons.length > 0 && (
            <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
              Ältere Kader unter dieser Team-ID: {otherSeasons.join(", ")} – hier nicht gezeigt.
            </p>
          )}
        </div>

        {alter && (
          <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between gap-3">
              <h2 className="font-semibold text-gray-900 dark:text-gray-100">Altersstruktur</h2>
              <span className="text-xs text-gray-600 dark:text-gray-400">
                {alter.erfasst} von {players.length} Spielern mit Jahrgang
              </span>
            </div>
            <div className="p-5 grid grid-cols-3 gap-4 text-sm">
              {[
                { label: "Schnitt", value: alter.schnitt.toFixed(1) },
                { label: "Jüngster", value: String(alter.juengster) },
                { label: "Ältester", value: String(alter.aeltester) },
              ].map(({ label, value }) => (
                <div key={label} className="rounded-lg bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 px-4 py-3">
                  <p className="text-xs text-gray-500 dark:text-gray-400">{label}</p>
                  <p className="text-xl font-bold text-gray-900 dark:text-gray-100 mt-0.5">
                    {value} <span className="text-sm font-normal text-gray-500 dark:text-gray-400">Jahre</span>
                  </p>
                </div>
              ))}
            </div>
            <div className="px-5 pb-4">
              <p className="text-xs text-gray-600 dark:text-gray-400">
                Alter zum Stichjahr der Saison {season}, nicht zum heutigen Datum.
                {alter.ohneJahrgang > 0 && ` ${alter.ohneJahrgang} ohne Jahrgang nicht gerechnet.`}
              </p>
            </div>
          </section>
        )}

        {skorer.length > 0 && (
          <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between gap-3">
              <h2 className="font-semibold text-gray-900 dark:text-gray-100">Torschützen</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-gray-700">
                  <tr>
                    {["Spieler", "T", "A", "Pkt"].map((h) => (
                      <th
                        key={h}
                        className={`px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 ${
                          h === "Spieler" ? "text-left" : "text-right"
                        }`}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50 dark:divide-gray-700">
                  {skorer.map((sk) => (
                    <tr key={sk.name} className="hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
                      <td className="px-4 py-2.5 font-medium text-gray-900 dark:text-gray-100">{sk.name}</td>
                      <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300 text-right">{sk.tore}</td>
                      <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300 text-right">{sk.assists}</td>
                      <td className="px-4 py-2.5 font-bold text-blue-700 dark:text-blue-300 text-right">{sk.punkte}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="px-4 py-2.5 bg-gray-50 dark:bg-gray-900 border-t border-gray-100 dark:border-gray-700 text-xs text-gray-600 dark:text-gray-400">
              Aus den Toren der erfassten Partien gezählt, nicht aus der Saisonstatistik.
              Der Upstream nennt hier nur abgekürzte Namen ohne Spieler-ID – eine
              Verknüpfung zum Kader wäre geraten.
            </p>
          </section>
        )}

        {record && (
          <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between gap-3">
              <h2 className="font-semibold text-gray-900 dark:text-gray-100">Bilanz</h2>
            </div>
            <div className="p-5 grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              {[
                { label: "Spiele", value: String(record.played) },
                { label: "Siege", value: `${record.won} : ${record.lost}` },
                { label: "Tore", value: `${record.goalsFor} : ${record.goalsAgainst}` },
                {
                  label: "Heim / Auswärts",
                  value: `${record.homeWon}/${record.homePlayed} · ${record.awayWon}/${record.awayPlayed}`,
                },
              ].map(({ label, value }) => (
                <div key={label} className="rounded-lg bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 px-4 py-3">
                  <p className="text-xs text-gray-500 dark:text-gray-400">{label}</p>
                  <p className="text-xl font-bold text-gray-900 dark:text-gray-100 mt-0.5">{value}</p>
                </div>
              ))}
            </div>
            <div className="px-5 pb-5">
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">Letzte Spiele (neueste zuerst)</p>
              <div className="flex flex-wrap gap-1.5">
                {games.slice(0, 10).map((g) => {
                  const isHome = g.homeTeamId === id;
                  const own = isHome ? g.homeGoals : g.awayGoals;
                  const other = isHome ? g.awayGoals : g.homeGoals;
                  const gegner = isHome ? g.awayName : g.homeName;
                  return (
                    <Link
                      key={g.id}
                      href={`/spiele/${g.id}`}
                      title={`${isHome ? "Heim" : "Auswärts"} gegen ${gegner}: ${own}:${other}`}
                      className={`inline-flex items-center gap-1 font-mono text-xs px-2 py-1 rounded hover:ring-2 hover:ring-blue-400 ${
                        own > other
                          ? "bg-emerald-100 dark:bg-emerald-900 text-emerald-900 dark:text-emerald-200"
                          : own < other
                          ? "bg-red-100 dark:bg-red-900 text-red-900 dark:text-red-200"
                          : "bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300"
                      }`}
                    >
                      {own}:{other}
                      <span className="font-sans text-[10px] opacity-70">{isHome ? "H" : "A"}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">Kader</h2>
            <span className="text-xs text-gray-500 dark:text-gray-400">{players.length} Spieler</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-gray-700">
                <tr>
                  {["Nr.", "Name", "Pos", "Lizenz", "Vorsaison", "SP", "T", "A", "Pkt", "SM", "T-Anteil"].map((h) => (
                    <th
                      key={h}
                      title={
                        h === "SM"
                          ? "Strafminuten"
                          : h === "T-Anteil"
                          ? "Anteil eigener Tore an den Skorerpunkten"
                          : undefined
                      }
                      className={`px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 ${
                        ["SP", "T", "A", "Pkt", "SM", "T-Anteil"].includes(h) ? "text-right" : "text-left"
                      } ${["Lizenz", "Vorsaison", "SM", "T-Anteil"].includes(h) ? "hidden sm:table-cell" : ""}`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50 dark:divide-gray-700">
                {players.map((p) => {
                  const swissId = extractSwissId(p.apiId);
                  const origin = swissId ? origins.get(swissId) : undefined;
                  // Kein Eintrag in der Vorsaison heisst nicht "war nicht da" -
                  // es heisst, keine der beiden Quellen führt ihn dort. Deshalb
                  // "neu" nur, wenn ein anderer Verein belegt ist.
                  const isNew = origin !== undefined && origin !== p.clubName;
                  const anteil = torAnteil(p.goals, p.assists);
                  return (
                  <tr key={p.id} className="hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors">
                    <td className="px-4 py-2.5 text-gray-500 dark:text-gray-400 font-mono text-xs">{p.number ?? "–"}</td>
                    <td className="px-4 py-2.5 font-medium text-gray-900 dark:text-gray-100">
                      <Link
                        href={`/players/${p.id}`}
                        className="text-blue-700 dark:text-blue-300 hover:text-blue-900 dark:hover:text-blue-200 hover:underline"
                      >
                        {p.firstName} {p.lastName}
                      </Link>
                      {isNew && (
                        <span className="ml-2 align-middle text-[10px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900 rounded px-1.5 py-0.5">
                          neu
                        </span>
                      )}
                      <span className="sm:hidden block text-xs text-gray-600 dark:text-gray-400 mt-0.5">
                        {swissId && licenseBySwissId.get(swissId) ? `Lizenz ${licenseBySwissId.get(swissId)}` : ""}
                        {origin && origin !== p.clubName ? ` · von ${origin}` : ""}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-gray-500 dark:text-gray-400">{p.position ?? "–"}</td>
                    <td className="px-4 py-2.5 text-gray-600 dark:text-gray-400 hidden sm:table-cell">
                      {(swissId && licenseBySwissId.get(swissId)) || "–"}
                    </td>
                    <td className="px-4 py-2.5 text-gray-600 dark:text-gray-400 hidden sm:table-cell whitespace-nowrap">
                      {origin ?? "–"}
                    </td>
                    <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300 text-right">{fmt(p.games)}</td>
                    <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300 text-right">{fmt(p.goals)}</td>
                    <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300 text-right">{fmt(p.assists)}</td>
                    <td className="px-4 py-2.5 font-bold text-blue-700 dark:text-blue-300 text-right">{fmt(p.points)}</td>
                    <td className="px-4 py-2.5 text-gray-600 dark:text-gray-400 text-right hidden sm:table-cell">{fmt(p.penaltyMin)}</td>
                    <td className="px-4 py-2.5 text-gray-600 dark:text-gray-400 text-right hidden sm:table-cell">
                      {anteil === null ? LEER : `${Math.round(anteil * 100)} %`}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2.5 bg-gray-50 dark:bg-gray-900 border-t border-gray-100 dark:border-gray-700 flex flex-wrap items-center gap-x-4 gap-y-1">
            <DataStand syncedAt={syncedAt} />
            <MissingValueNote />
            {prev && (
              <span className="text-xs text-gray-600 dark:text-gray-400">
                Vorsaison {prev}/{String(Number.parseInt(prev, 10) + 1).slice(2)} aus swissunihockey.ch, ersatzweise unihockeystats.ch
              </span>
            )}
          </div>
        </section>

      </div>
    </main>
  );
}
