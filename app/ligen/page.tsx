import type { Metadata } from "next";
import Link from "next/link";
import { db } from "@/lib/db";
import { ligaGruppe, ligaName } from "@/lib/ligen";
import { currentSeason } from "@/lib/swissunihockey";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Ligen und Tabellen",
  description: "Tabellen, Topskorer und Resultate aller Schweizer Unihockey-Ligen, von der L-UPL bis zum Nachwuchs.",
  alternates: { canonical: "/ligen" },
};

function saisonLabel(s: string): string {
  return `${s}/${String(Number(s) + 1).slice(2)}`;
}

const GRUPPEN = ["Herren", "Damen", "Nachwuchs und Senioren"] as const;

export default async function LigenPage({
  searchParams,
}: {
  searchParams: Promise<{ saison?: string }>;
}) {
  const sp = await searchParams;
  const saisons = (
    await db.league.findMany({ distinct: ["season"], select: { season: true }, orderBy: { season: "desc" } })
  ).map((l) => l.season);

  const standard = saisons.includes(currentSeason()) ? currentSeason() : saisons[0];
  const saison = sp.saison && saisons.includes(sp.saison) ? sp.saison : standard;

  const [ligen, skorer] = saison
    ? await Promise.all([
        db.league.findMany({ where: { season: saison }, orderBy: [{ league: "asc" }, { gameClass: "asc" }] }),
        db.player.groupBy({ by: ["leagueId"], where: { season: saison, leagueId: { not: null } }, _count: true }),
      ])
    : [[], []];
  const anzahl = new Map(skorer.map((s) => [s.leagueId, s._count]));

  // ponytail: "Herren Test" ist ein Testeintrag des Upstreams, keine Liga.
  const sichtbar = ligen.filter((l) => !/\bTest$/.test(l.label));

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-5xl mx-auto px-4 py-10 space-y-8">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">Ligen</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">Tabelle, Topskorer und Resultate je Liga</p>
        </div>

        <nav aria-label="Saison" className="flex flex-wrap gap-2">
          {saisons.map((s) => (
            <Link
              key={s}
              href={s === standard ? "/ligen" : `/ligen?saison=${s}`}
              aria-current={s === saison ? "page" : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium ${
                s === saison
                  ? "bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300"
                  : "text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
              }`}
            >
              {saisonLabel(s)}
            </Link>
          ))}
        </nav>

        {GRUPPEN.map((gruppe) => {
          const eintraege = sichtbar.filter((l) => ligaGruppe(l.gameClass) === gruppe);
          if (eintraege.length === 0) return null;
          return (
            <section key={gruppe} className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-600 dark:text-gray-400">{gruppe}</h2>
              <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {eintraege.map((l) => (
                  <li key={l.id}>
                    <Link
                      href={`/ligen/${l.id}`}
                      className="flex items-center justify-between gap-3 px-4 py-3 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm hover:border-blue-400 dark:hover:border-blue-500 transition-colors"
                    >
                      <span className="font-medium text-gray-900 dark:text-gray-100">{ligaName(l.label, l.gameClass)}</span>
                      {anzahl.get(l.id) ? (
                        <span className="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                          {anzahl.get(l.id)} Skorer
                        </span>
                      ) : null}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </main>
  );
}
