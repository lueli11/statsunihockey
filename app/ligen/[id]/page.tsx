import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { DataStand, MissingValueNote } from "@/app/components/DataNote";
import { ligaName, ligaTabellen, type Tabelle } from "@/lib/ligen";
import { GESPIELT } from "@/lib/spiele";
import { fehlertext, upstreamStatus } from "@/lib/fehlertext";
import { ziffernId } from "@/lib/param";

export const dynamic = "force-dynamic";

const LEER = "–";
const SCHMAL = ["SnV", "NnV", "U", "TD"];

function saisonLabel(s: string): string {
  return `${s}/${String(Number(s) + 1).slice(2)}`;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const id = ziffernId((await params).id);
  const liga = id ? await db.league.findUnique({ where: { id } }) : null;
  if (!liga) return { title: "Liga nicht gefunden" };
  const name = ligaName(liga.label, liga.gameClass);
  return {
    title: `${name} ${saisonLabel(liga.season)} – Tabelle und Topskorer`,
    description: `Tabelle, Topskorer und letzte Resultate der ${name} in der Saison ${saisonLabel(liga.season)}.`,
    alternates: { canonical: `/ligen/${liga.id}` },
  };
}

const karte = "bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden";
const kopf = "px-5 py-4 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between gap-3";
const th = "px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400";

export default async function LigaPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const id = ziffernId((await params).id);
  if (!id) notFound();
  const liga = await db.league.findUnique({ where: { id } });
  if (!liga) notFound();

  const name = ligaName(liga.label, liga.gameClass);

  // Die Tabelle kommt live vom Upstream; fällt er aus, bleibt der Rest der
  // Seite stehen, statt als Ganzes zu scheitern.
  const [tabellenErgebnis, skorer, rekorde] = await Promise.all([
    ligaTabellen(liga.season, liga.league, liga.gameClass).then(
      (t) => ({ status: 200, tabellen: t }),
      (e: unknown) => {
        console.error(`Liga ${liga.id}: Tabelle nicht ladbar`, e);
        return { status: upstreamStatus(e), tabellen: [] as Tabelle[] };
      }
    ),
    db.player.findMany({
      where: { leagueId: liga.id, points: { not: null } },
      orderBy: [{ points: "desc" }, { goals: "desc" }],
      take: 15,
    }),
    // Je Saison der beste Skorer dieser Liga. Über league+gameClass statt der
    // ID, die vergibt der Upstream jede Saison neu. Die Startseite zeigt den
    // Rekord über alle Ligen, dort gewinnt in der laufenden Saison die 2. Liga.
    db.$queryRaw<
      Array<{
        id: number;
        firstName: string;
        lastName: string;
        clubName: string;
        ligaId: number;
        season: string;
        games: number | null;
        goals: number | null;
        assists: number | null;
        points: number;
      }>
    >`
      SELECT DISTINCT ON (l."season") p."id", p."firstName", p."lastName", p."clubName", l."id" AS "ligaId",
        l."season", p."games", p."goals", p."assists", p."points"
      FROM "Player" p JOIN "League" l ON l."id" = p."leagueId"
      WHERE l."league" = ${liga.league} AND l."gameClass" = ${liga.gameClass} AND p."points" IS NOT NULL
      ORDER BY l."season" DESC, p."points" DESC, p."goals" DESC
    `,
  ]);
  const { tabellen } = tabellenErgebnis;

  // Die Teams der Liga stehen in der Tabelle, samt Upstream-ID. Resultate sind
  // Partien, in denen beide Seiten dazugehören - eine Cup-Partie zwischen zwei
  // Teams derselben Liga rutscht mit hinein, das ist selten und hingenommen.
  // Fehlt die Tabelle (Upstream gesperrt), kommen die Teams aus den Spielern der
  // Liga. Die kennen nur Teams mit Topscorern, für die Resultate reicht das.
  const teamIds =
    tabellen.length > 0
      ? tabellen.flatMap((t) => t.zeilen.map((z) => z.teamId)).filter((t): t is string => t !== null)
      : (
          await db.player.findMany({
            where: { leagueId: liga.id, teamId: { not: null } },
            distinct: ["teamId"],
            select: { teamId: true },
          })
        ).map((p) => p.teamId!);
  const resultate = teamIds.length
    ? await db.game.findMany({
        where: { season: liga.season, homeTeamId: { in: teamIds }, awayTeamId: { in: teamIds }, ...GESPIELT },
        orderBy: { playedAt: "desc" },
        take: 12,
      })
    : [];

  const syncedAt = skorer.reduce<Date | null>((m, p) => (m === null || p.syncedAt > m ? p.syncedAt : m), null);

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-5xl mx-auto px-4 py-10 space-y-8">
        <Link
          href={`/ligen?saison=${liga.season}`}
          className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 dark:text-blue-300 hover:text-blue-900 dark:hover:text-blue-200"
        >
          ← Alle Ligen
        </Link>

        <div>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">Liga · Saison {saisonLabel(liga.season)}</p>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">{name}</h1>
        </div>

        {tabellenErgebnis.status !== 200 && (
          <p className="text-sm text-red-700 dark:text-red-300">{fehlertext(tabellenErgebnis.status, "Die Tabelle")}</p>
        )}
        {tabellenErgebnis.status === 200 && tabellen.length === 0 && (
          <p className="text-sm text-gray-600 dark:text-gray-400">Für diese Liga führt swissunihockey keine Tabelle.</p>
        )}

        {tabellen.map((t) => (
          <section key={t.gruppe || "tabelle"} className={karte}>
            <div className={kopf}>
              <h2 className="font-semibold text-gray-900 dark:text-gray-100">
                {tabellen.length > 1 ? t.gruppe : "Tabelle"}
              </h2>
              <span className="text-xs text-gray-600 dark:text-gray-400">{t.zeilen.length} Teams</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-gray-700">
                  <tr>
                    <th className={`${th} text-right w-10`}>Rg.</th>
                    <th className={`${th} text-left`}>Team</th>
                    {t.spalten.map((s) => (
                      <th key={s} className={`${th} text-right ${SCHMAL.includes(s) ? "hidden sm:table-cell" : ""}`}>
                        {s}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50 dark:divide-gray-700">
                  {t.zeilen.map((z) => (
                    <tr key={z.team} className="hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors">
                      <td className="px-3 py-2.5 text-right text-gray-500 dark:text-gray-400">{z.rang}</td>
                      <td className="px-3 py-2.5 font-medium text-gray-900 dark:text-gray-100">
                        {z.teamId ? (
                          <Link href={`/teams/${z.teamId}`} className="text-blue-700 dark:text-blue-300 hover:underline">
                            {z.team}
                          </Link>
                        ) : (
                          z.team
                        )}
                      </td>
                      {t.spalten.map((s) => (
                        <td
                          key={s}
                          className={`px-3 py-2.5 text-right tabular-nums ${
                            s === "P" ? "font-bold text-blue-700 dark:text-blue-300" : "text-gray-700 dark:text-gray-300"
                          } ${SCHMAL.includes(s) ? "hidden sm:table-cell" : ""}`}
                        >
                          {z.werte[s] || LEER}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}

        {skorer.length > 0 && (
          <section className={karte}>
            <div className={kopf}>
              <h2 className="font-semibold text-gray-900 dark:text-gray-100">Topskorer</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-gray-700">
                  <tr>
                    <th className={`${th} text-right w-10`}>#</th>
                    <th className={`${th} text-left`}>Spieler</th>
                    <th className={`${th} text-right`}>SP</th>
                    <th className={`${th} text-right`}>T</th>
                    <th className={`${th} text-right`}>A</th>
                    <th className={`${th} text-right`}>Pkt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50 dark:divide-gray-700">
                  {skorer.map((p, i) => (
                    <tr key={p.id} className="hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors">
                      <td className="px-3 py-2.5 text-right text-gray-500 dark:text-gray-400">{i + 1}</td>
                      <td className="px-3 py-2.5">
                        <Link href={`/players/${p.id}`} className="font-medium text-blue-700 dark:text-blue-300 hover:underline">
                          {p.firstName} {p.lastName}
                        </Link>
                        <span className="block text-xs text-gray-600 dark:text-gray-400">{p.clubName}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right text-gray-700 dark:text-gray-300">{p.games ?? LEER}</td>
                      <td className="px-3 py-2.5 text-right text-gray-700 dark:text-gray-300">{p.goals ?? LEER}</td>
                      <td className="px-3 py-2.5 text-right text-gray-700 dark:text-gray-300">{p.assists ?? LEER}</td>
                      <td className="px-3 py-2.5 text-right font-bold text-blue-700 dark:text-blue-300">{p.points ?? LEER}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-2.5 bg-gray-50 dark:bg-gray-900 border-t border-gray-100 dark:border-gray-700 flex flex-wrap items-center gap-x-4 gap-y-1">
              <DataStand syncedAt={syncedAt} />
              <MissingValueNote />
            </div>
          </section>
        )}

        {rekorde.length > 1 && (
          <section className={karte}>
            <div className={kopf}>
              <h2 className="font-semibold text-gray-900 dark:text-gray-100">Rekord-Saisons dieser Liga</h2>
              <span className="text-xs text-gray-600 dark:text-gray-400">Meiste Punkte je Saison</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-gray-700">
                  <tr>
                    <th className={`${th} text-left`}>Saison</th>
                    <th className={`${th} text-left`}>Spieler</th>
                    <th className={`${th} text-right hidden sm:table-cell`}>SP</th>
                    <th className={`${th} text-right hidden sm:table-cell`}>T</th>
                    <th className={`${th} text-right hidden sm:table-cell`}>A</th>
                    <th className={`${th} text-right`}>Pkt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50 dark:divide-gray-700">
                  {rekorde.map((p) => (
                    <tr key={p.season} className="hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors">
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {p.ligaId === liga.id ? (
                          <span className="text-gray-900 dark:text-gray-100 font-medium">{saisonLabel(p.season)}</span>
                        ) : (
                          <Link href={`/ligen/${p.ligaId}`} className="text-blue-700 dark:text-blue-300 hover:underline">
                            {saisonLabel(p.season)}
                          </Link>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <Link href={`/players/${p.id}`} className="font-medium text-blue-700 dark:text-blue-300 hover:underline">
                          {p.firstName} {p.lastName}
                        </Link>
                        <span className="block text-xs text-gray-600 dark:text-gray-400">{p.clubName}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right text-gray-700 dark:text-gray-300 hidden sm:table-cell">{p.games ?? LEER}</td>
                      <td className="px-3 py-2.5 text-right text-gray-700 dark:text-gray-300 hidden sm:table-cell">{p.goals ?? LEER}</td>
                      <td className="px-3 py-2.5 text-right text-gray-700 dark:text-gray-300 hidden sm:table-cell">{p.assists ?? LEER}</td>
                      <td className="px-3 py-2.5 text-right font-bold text-blue-700 dark:text-blue-300">{p.points}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {resultate.length > 0 && (
          <section className={karte}>
            <div className={kopf}>
              <h2 className="font-semibold text-gray-900 dark:text-gray-100">Letzte Resultate</h2>
            </div>
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {resultate.map((g) => (
                <li key={g.id}>
                  <Link
                    href={`/spiele/${g.id}`}
                    className="grid grid-cols-[auto_1fr_auto_1fr] items-center gap-3 px-5 py-2 text-sm hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors"
                  >
                    <span className="text-xs text-gray-500 dark:text-gray-400 w-20">
                      {g.playedAt.toLocaleDateString("de-CH", { timeZone: "UTC" })}
                    </span>
                    <span className="text-right text-gray-700 dark:text-gray-300">{g.homeName}</span>
                    <span className="font-mono font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                      {g.homeGoals}:{g.awayGoals}
                    </span>
                    <span className="text-gray-700 dark:text-gray-300">{g.awayName}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
