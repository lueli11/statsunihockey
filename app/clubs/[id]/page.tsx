import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { clubTeams, mannschaften } from "@/lib/clubs";
import type { Team } from "@/lib/swissunihockey";
import { fehlertext, upstreamStatus } from "@/lib/fehlertext";

export const dynamic = "force-dynamic";

function parseId(raw: string): string | null {
  return /^\d{1,12}$/.test(raw) ? raw : null;
}

function saisonLabel(s: string): string {
  return `${s}/${String(Number(s) + 1).slice(2)}`;
}

// Der Club, wie ihn der Kader-Sync kennt - die jüngste Saison zuerst, damit
// Name und Saison zur Teamliste passen.
async function ladeClub(id: string) {
  return db.player.findFirst({
    where: { clubId: id },
    orderBy: { season: "desc" },
    select: { clubName: true, season: true },
  });
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const id = parseId((await params).id);
  const club = id ? await ladeClub(id) : null;
  if (!club || !id) return { title: "Club nicht gefunden" };
  return {
    title: `${club.clubName} – alle Mannschaften`,
    description: `Alle Mannschaften von ${club.clubName} in der Saison ${saisonLabel(club.season)}.`,
    alternates: { canonical: `/clubs/${id}` },
  };
}

const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400";

export default async function ClubPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const id = parseId((await params).id);
  if (!id) notFound();
  const club = await ladeClub(id);
  if (!club) notFound();

  // Die Liste kommt live vom Upstream; fällt er aus, bleiben die Teams stehen,
  // die die Datenbank kennt.
  const [upstream, ausDb] = await Promise.all([
    clubTeams(id, club.season).then(
      (t) => ({ status: 200, teams: t }),
      (e: unknown) => {
        console.error(`Club ${id}: Teams nicht ladbar`, e);
        return { status: upstreamStatus(e), teams: [] as Team[] };
      }
    ),
    db.player.findMany({
      where: { clubId: id, season: club.season, teamId: { not: null } },
      distinct: ["teamId"],
      orderBy: { teamName: "asc" },
      select: { teamId: true, teamName: true },
    }),
  ]);

  const dbTeams = ausDb.map((p) => ({ id: p.teamId!, name: p.teamName }));

  // Welche Upstream-Teams einen Kader haben, entscheidet die ganze Datenbank,
  // nicht nur die Zeilen mit clubId: Topscorer-Zeilen tragen die teamId auch.
  const upstreamIds = upstream.teams.map((t) => t.id);
  const mitKader = new Set(dbTeams.map((t) => t.id));
  if (upstreamIds.length > 0) {
    const vorhanden = await db.player.findMany({
      where: { teamId: { in: upstreamIds } },
      distinct: ["teamId"],
      select: { teamId: true },
    });
    for (const v of vorhanden) if (v.teamId) mitKader.add(v.teamId);
  }

  const liste = mannschaften(upstream.teams, dbTeams, mitKader);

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
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">Club · Saison {saisonLabel(club.season)}</p>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">{club.clubName}</h1>
        </div>

        {upstream.status !== 200 && (
          <p className="text-sm text-red-700 dark:text-red-300">
            {fehlertext(upstream.status, "Die Mannschaften")} Unten stehen nur die Teams, zu denen ein Kader vorliegt.
          </p>
        )}

        <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between gap-3">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">Mannschaften</h2>
            <span className="text-xs text-gray-600 dark:text-gray-400">{liste.length} Teams</span>
          </div>
          {liste.length === 0 ? (
            <p className="px-5 py-6 text-sm text-gray-500 dark:text-gray-400">Keine Mannschaften gefunden.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-gray-700">
                <tr>
                  <th className={th}>Mannschaft</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50 dark:divide-gray-700">
                {liste.map((t) => (
                  <tr key={t.id} className="hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors">
                    <td className="px-4 py-2.5 font-medium text-gray-900 dark:text-gray-100">
                      {t.verlinkt ? (
                        <Link href={`/teams/${t.id}`} className="text-blue-700 dark:text-blue-300 hover:underline">
                          {t.name}
                        </Link>
                      ) : (
                        t.name
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="px-5 py-2.5 bg-gray-50 dark:bg-gray-900 border-t border-gray-100 dark:border-gray-700">
            <span className="text-xs text-gray-600 dark:text-gray-400">
              Verlinkt sind die Teams mit Kaderliste; für die übrigen führt swissunihockey keine.
            </span>
          </div>
        </section>
      </div>
    </main>
  );
}
