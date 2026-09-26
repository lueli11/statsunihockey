import type { Metadata } from "next";
import Link from "next/link";
import { db } from "@/lib/db";
import { DataStand } from "@/app/components/DataNote";
import { formatSpieltag, ligaDerPartie, ligenDerTeams } from "@/lib/spiele";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Resultate",
  description: "Resultate der Schweizer Unihockey-Ligen, Woche für Woche, mit Torfolge und Strafen je Partie.",
  alternates: { canonical: "/spiele" },
};

const TAG = 24 * 60 * 60 * 1000;

function isoTag(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parseTag(raw: string | undefined): Date | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(`${raw}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export default async function SpielePage({
  searchParams,
}: {
  searchParams: Promise<{ bis?: string; liga?: string }>;
}) {
  const sp = await searchParams;

  const [max, letzterLauf] = await Promise.all([
    db.game.aggregate({ _max: { playedAt: true } }),
    db.syncRun.findFirst({
      where: { art: "games", erfolg: true },
      orderBy: { beendet: "desc" },
      select: { beendet: true },
    }),
  ]);
  const neueste = max._max.playedAt;

  // Das Fenster endet am jüngsten Spieltag in der Datenbank, nicht am heutigen
  // Datum: in der Pause zwischen zwei Runden zeigte "heute minus sieben Tage"
  // sonst eine leere Seite.
  const bis = parseTag(sp.bis) ?? neueste;
  const von = bis ? new Date(bis.getTime() - 6 * TAG) : null;

  const games =
    bis && von
      ? await db.game.findMany({
          where: { playedAt: { gte: von, lt: new Date(bis.getTime() + TAG) } },
          orderBy: [{ playedAt: "desc" }, { homeName: "asc" }],
        })
      : [];

  const teamIds = [
    ...new Set(games.flatMap((g) => [g.homeTeamId, g.awayTeamId]).filter((t): t is string => t !== null)),
  ];
  const ligen = await ligenDerTeams(teamIds);
  const mitLiga = games.map((g) => ({
    ...g,
    liga: ligaDerPartie(
      g.homeTeamId ? ligen.get(g.homeTeamId) : undefined,
      g.awayTeamId ? ligen.get(g.awayTeamId) : undefined
    ),
  }));

  const ligaListe = [...new Set(mitLiga.map((g) => g.liga))].sort((a, b) => a.localeCompare(b, "de"));
  const liga = sp.liga && ligaListe.includes(sp.liga) ? sp.liga : "";
  const sichtbar = liga ? mitLiga.filter((g) => g.liga === liga) : mitLiga;

  // Tag -> Liga -> Partien. Die Map hält die Reihenfolge der Abfrage, also
  // neuester Tag zuerst.
  const nachTag = new Map<string, Map<string, typeof sichtbar>>();
  for (const g of sichtbar) {
    const tag = isoTag(g.playedAt);
    const proLiga = nachTag.get(tag) ?? new Map();
    proLiga.set(g.liga, [...(proLiga.get(g.liga) ?? []), g]);
    nachTag.set(tag, proLiga);
  }

  const link = (neuesBis: Date | null) => {
    const q = new URLSearchParams();
    if (neuesBis && neueste && neuesBis < neueste) q.set("bis", isoTag(neuesBis));
    if (liga) q.set("liga", liga);
    const s = q.toString();
    return s ? `/spiele?${s}` : "/spiele";
  };
  const aelter = von ? link(new Date(von.getTime() - TAG)) : null;
  const neuer = bis && neueste && bis < neueste ? link(new Date(bis.getTime() + 7 * TAG)) : null;

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-3xl mx-auto px-4 py-10 space-y-6">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">Resultate</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            {von && bis
              ? `${formatSpieltag(von)} bis ${formatSpieltag(bis)}`
              : "Noch keine Spiele erfasst."}
          </p>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4 p-4 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm">
          {/* Ein gewöhnliches GET-Formular: der Filter braucht kein JavaScript. */}
          <form action="/spiele" className="flex items-end gap-2">
            {sp.bis && parseTag(sp.bis) && <input type="hidden" name="bis" value={sp.bis} />}
            <div className="flex flex-col gap-1 min-w-52">
              <label htmlFor="spiele-liga" className="text-xs font-medium text-gray-500 dark:text-gray-400">
                Liga
              </label>
              <select
                id="spiele-liga"
                name="liga"
                defaultValue={liga}
                className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Alle Ligen</option>
                {ligaListe.map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="px-3 py-1.5 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              Anzeigen
            </button>
          </form>
          <nav aria-label="Woche wechseln" className="flex gap-2 text-sm font-medium">
            {aelter && (
              <Link href={aelter} className="px-3 py-1.5 rounded-lg text-blue-700 dark:text-blue-300 hover:bg-gray-100 dark:hover:bg-gray-700">
                ← Ältere
              </Link>
            )}
            {neuer && (
              <Link href={neuer} className="px-3 py-1.5 rounded-lg text-blue-700 dark:text-blue-300 hover:bg-gray-100 dark:hover:bg-gray-700">
                Neuere →
              </Link>
            )}
          </nav>
        </div>

        {nachTag.size === 0 && (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Keine Spiele in dieser Woche{liga ? ` für ${liga}` : ""}.
          </p>
        )}

        {[...nachTag].map(([tag, proLiga]) => (
          <section key={tag} className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-600 dark:text-gray-400">
              {formatSpieltag(new Date(`${tag}T00:00:00.000Z`))}
            </h2>
            {[...proLiga]
              .sort(([a], [b]) => a.localeCompare(b, "de"))
              .map(([ligaName, partien]) => (
                <div
                  key={ligaName}
                  className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden"
                >
                  <p className="px-4 py-2 text-xs font-medium text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-gray-700">
                    {ligaName}
                  </p>
                  <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                    {partien.map((g) => (
                      <li key={g.id}>
                        <Link
                          href={`/spiele/${g.id}`}
                          className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-2.5 text-sm hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors"
                        >
                          <span className={`text-right ${g.homeGoals > g.awayGoals ? "font-semibold text-gray-900 dark:text-gray-100" : "text-gray-700 dark:text-gray-300"}`}>
                            {g.homeName}
                          </span>
                          <span className="font-mono font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                            {g.homeGoals}:{g.awayGoals}
                          </span>
                          <span className={g.awayGoals > g.homeGoals ? "font-semibold text-gray-900 dark:text-gray-100" : "text-gray-700 dark:text-gray-300"}>
                            {g.awayName}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </section>
        ))}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <DataStand syncedAt={letzterLauf?.beendet} />
          <span className="text-xs text-gray-600 dark:text-gray-400">
            Liga aus den Kadern abgeleitet; Partien zwischen Teams verschiedener Ligen stehen unter „Ligaübergreifend“.
          </span>
        </div>
      </div>
    </main>
  );
}
