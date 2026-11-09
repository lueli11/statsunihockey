import type { Metadata } from "next";
import Link from "next/link";
import { db } from "@/lib/db";
import { DataStand } from "@/app/components/DataNote";
import { textParam } from "@/lib/param";
import {
  anstosszeit,
  formatSpieltag,
  GESPIELT,
  heuteInDerSchweiz,
  ligaDerPartie,
  ligenDerTeams,
} from "@/lib/spiele";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Resultate und Spielplan",
  description:
    "Resultate und kommende Partien der Schweizer Unihockey-Ligen, Woche für Woche, mit Anstosszeit, Torfolge und Strafen je Partie.",
  alternates: { canonical: "/spiele" },
};

const TAG = 24 * 60 * 60 * 1000;

function isoTag(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// Jahr begrenzt: 9999-12-31 plus ein paar Tage ergibt Jahr 10000, und daran
// scheitert toISOString mit einem 500.
function parseTag(raw: string | string[] | undefined): Date | null {
  if (typeof raw !== "string" || !/^(20\d{2}|2100)-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(`${raw}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Seit playedAt die Anstosszeit trägt, liegt der jüngste Spieltag nicht mehr auf
// Mitternacht. Ohne Kürzen auf den Tag fielen am ersten Tag des Fensters die
// früheren Partien heraus, und "Neuere" erschiene, wo es nichts Neueres gibt.
function tagVon(d: Date): Date {
  return new Date(`${isoTag(d)}T00:00:00.000Z`);
}

export default async function SpielePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const plan = sp.ansicht === "plan";
  const heute = heuteInDerSchweiz();
  // Kommend heisst: ohne Resultat und ab heute. Eine offene Partie von gestern
  // ist entweder noch nicht nachgeführt oder ausgefallen - beides gehört nicht
  // in den Spielplan.
  const kommend = { homeGoals: null, playedAt: { gte: heute } };

  const [gespielteSpanne, kommendeSpanne, letzterLauf] = await Promise.all([
    db.game.aggregate({ where: GESPIELT, _max: { playedAt: true } }),
    db.game.aggregate({ where: kommend, _min: { playedAt: true }, _max: { playedAt: true } }),
    db.syncRun.findFirst({
      where: { art: "games", erfolg: true },
      orderBy: { beendet: "desc" },
      select: { beendet: true },
    }),
  ]);

  // Resultate: Das Fenster endet am jüngsten Spieltag mit Resultat, nicht am
  // heutigen Datum - in der Pause zwischen zwei Runden zeigte "heute minus
  // sieben Tage" sonst eine leere Seite.
  // Spielplan: Das Fenster beginnt am nächsten Spieltag ab heute, aus demselben
  // Grund.
  const letzterSpieltag = gespielteSpanne._max.playedAt ? tagVon(gespielteSpanne._max.playedAt) : null;
  const naechsterSpieltag = kommendeSpanne._min.playedAt ? tagVon(kommendeSpanne._min.playedAt) : null;

  let von: Date | null = null;
  let bis: Date | null = null; // letzter Tag des Fensters, eingeschlossen
  if (plan) {
    const ab = parseTag(sp.ab) ?? naechsterSpieltag;
    if (ab) {
      von = ab < heute ? heute : ab;
      bis = new Date(von.getTime() + 6 * TAG);
    }
  } else {
    bis = parseTag(sp.bis) ?? letzterSpieltag;
    if (bis) von = new Date(bis.getTime() - 6 * TAG);
  }

  const zeitraum = von && bis ? { gte: von, lt: new Date(bis.getTime() + TAG) } : null;
  const games = zeitraum
    ? await db.game.findMany({
        where: plan ? { homeGoals: null, playedAt: zeitraum } : { ...GESPIELT, playedAt: zeitraum },
        // Im Spielplan in der Reihenfolge des Tages, bei den Resultaten das
        // Neueste zuerst.
        orderBy: plan ? [{ playedAt: "asc" }, { homeName: "asc" }] : [{ playedAt: "desc" }, { homeName: "asc" }],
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

  // Die gewählte Liga bleibt stehen, auch wenn sie in diesem Fenster nicht
  // spielt. Sonst ginge sie beim Blättern über eine spielfreie Woche verloren,
  // und die Woche danach zeigte wieder alle Ligen.
  const liga = textParam(sp.liga)?.slice(0, 100) ?? "";
  const ligaListe = [...new Set([...mitLiga.map((g) => g.liga), ...(liga ? [liga] : [])])].sort((a, b) =>
    a.localeCompare(b, "de")
  );
  const sichtbar = liga ? mitLiga.filter((g) => g.liga === liga) : mitLiga;

  // Tag -> Liga -> Partien. Die Map hält die Reihenfolge der Abfrage, bei den
  // Resultaten also den neuesten Tag zuerst.
  const nachTag = new Map<string, Map<string, typeof sichtbar>>();
  for (const g of sichtbar) {
    const tag = isoTag(g.playedAt);
    const proLiga = nachTag.get(tag) ?? new Map();
    proLiga.set(g.liga, [...(proLiga.get(g.liga) ?? []), g]);
    nachTag.set(tag, proLiga);
  }

  // Ein Datum, das dem Standardfenster entspricht, bleibt aus der URL - so
  // zeigt /spiele immer die aktuelle Woche.
  const link = (ansicht: "plan" | "resultate", tag: Date | null) => {
    const q = new URLSearchParams();
    if (ansicht === "plan") {
      q.set("ansicht", "plan");
      if (tag && naechsterSpieltag && tag > naechsterSpieltag) q.set("ab", isoTag(tag));
    } else if (tag && letzterSpieltag && tag < letzterSpieltag) {
      q.set("bis", isoTag(tag));
    }
    if (liga) q.set("liga", liga);
    const s = q.toString();
    return s ? `/spiele?${s}` : "/spiele";
  };

  let zurueck: { href: string; text: string } | null = null;
  let weiter: { href: string; text: string } | null = null;
  if (plan && von && bis) {
    if (naechsterSpieltag && von > naechsterSpieltag) {
      zurueck = { href: link("plan", new Date(von.getTime() - 7 * TAG)), text: "← Früher" };
    }
    const letzteKommende = kommendeSpanne._max.playedAt;
    if (letzteKommende && letzteKommende >= new Date(bis.getTime() + TAG)) {
      weiter = { href: link("plan", new Date(bis.getTime() + TAG)), text: "Später →" };
    }
  } else if (von && bis) {
    zurueck = { href: link("resultate", new Date(von.getTime() - TAG)), text: "← Ältere" };
    if (letzterSpieltag && bis < letzterSpieltag) {
      weiter = { href: link("resultate", new Date(bis.getTime() + 7 * TAG)), text: "Neuere →" };
    }
  }

  const reiter = (aktiv: boolean) =>
    `px-3 py-1.5 rounded-lg text-sm font-medium ${
      aktiv
        ? "bg-blue-600 text-white"
        : "text-blue-700 dark:text-blue-300 hover:bg-gray-100 dark:hover:bg-gray-700"
    }`;

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-3xl mx-auto px-4 py-10 space-y-6">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">{plan ? "Spielplan" : "Resultate"}</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            {von && bis
              ? `${formatSpieltag(von)} bis ${formatSpieltag(bis)}`
              : plan
                ? "Keine kommenden Partien erfasst."
                : "Noch keine Spiele erfasst."}
          </p>
        </div>

        <nav aria-label="Ansicht" className="flex gap-2">
          <Link href={link("resultate", null)} aria-current={plan ? undefined : "page"} className={reiter(!plan)}>
            Resultate
          </Link>
          <Link href={link("plan", null)} aria-current={plan ? "page" : undefined} className={reiter(plan)}>
            Spielplan
          </Link>
        </nav>

        <div className="flex flex-wrap items-end justify-between gap-4 p-4 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm">
          {/* Ein gewöhnliches GET-Formular: der Filter braucht kein JavaScript. */}
          <form action="/spiele" className="flex items-end gap-2">
            {plan && <input type="hidden" name="ansicht" value="plan" />}
            {!plan && sp.bis && parseTag(sp.bis) && <input type="hidden" name="bis" value={sp.bis} />}
            {plan && sp.ab && parseTag(sp.ab) && <input type="hidden" name="ab" value={sp.ab} />}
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
            {zurueck && (
              <Link href={zurueck.href} className="px-3 py-1.5 rounded-lg text-blue-700 dark:text-blue-300 hover:bg-gray-100 dark:hover:bg-gray-700">
                {zurueck.text}
              </Link>
            )}
            {weiter && (
              <Link href={weiter.href} className="px-3 py-1.5 rounded-lg text-blue-700 dark:text-blue-300 hover:bg-gray-100 dark:hover:bg-gray-700">
                {weiter.text}
              </Link>
            )}
          </nav>
        </div>

        {nachTag.size === 0 && (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {plan ? "Keine kommenden Partien" : "Keine Spiele"} in dieser Woche{liga ? ` für ${liga}` : ""}.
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
                    {/* Innerhalb des Tages nach Anstoss, so wie der Spieltag ablief. */}
                    {[...partien].sort((a, b) => a.playedAt.getTime() - b.playedAt.getTime()).map((g) => {
                      const heimSieg = g.homeGoals !== null && g.awayGoals !== null && g.homeGoals > g.awayGoals;
                      const gastSieg = g.homeGoals !== null && g.awayGoals !== null && g.awayGoals > g.homeGoals;
                      return (
                        <li key={g.id}>
                          <Link
                            href={`/spiele/${g.id}`}
                            className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-2.5 text-sm hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors"
                          >
                            <span className={`text-right ${heimSieg ? "font-semibold text-gray-900 dark:text-gray-100" : "text-gray-700 dark:text-gray-300"}`}>
                              {g.homeName}
                            </span>
                            {g.homeGoals !== null && g.awayGoals !== null ? (
                              <span className="font-mono font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                                {g.homeGoals}:{g.awayGoals}
                              </span>
                            ) : (
                              <span className="font-mono text-gray-600 dark:text-gray-400 tabular-nums">
                                {anstosszeit(g.playedAt) ?? "–:–"}
                              </span>
                            )}
                            <span className={gastSieg ? "font-semibold text-gray-900 dark:text-gray-100" : "text-gray-700 dark:text-gray-300"}>
                              {g.awayName}
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
          </section>
        ))}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <DataStand syncedAt={letzterLauf?.beendet} />
          <span className="text-xs text-gray-600 dark:text-gray-400">
            Liga aus den Kadern abgeleitet; Partien zwischen Teams verschiedener Ligen stehen unter „Ligaübergreifend“.
            {plan && " Verschiebungen kommen mit dem nächtlichen Sync herein."}
          </span>
        </div>
      </div>
    </main>
  );
}
