import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { Spielverlauf } from "@/app/components/Spielverlauf";
import { entscheidung, sekundeVon, trefferfolge } from "@/lib/games";
import { anstosszeit, formatSpieltag, GESPIELT, gespielt, ligaDerPartie, ligenDerTeams } from "@/lib/spiele";
import { currentSeason } from "@/lib/swissunihockey";

export const dynamic = "force-dynamic";

function parseId(raw: string): number | null {
  return /^\d{1,9}$/.test(raw) ? Number(raw) : null;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const id = parseId((await params).id);
  const g = id ? await db.game.findUnique({ where: { id } }) : null;
  if (!g) return { title: "Spiel nicht gefunden" };
  if (!gespielt(g)) {
    const zeit = anstosszeit(g.playedAt);
    return {
      title: `${g.homeName} – ${g.awayName}, ${formatSpieltag(g.playedAt)}`,
      description: `${g.homeName} gegen ${g.awayName} am ${formatSpieltag(g.playedAt)}${zeit ? ` um ${zeit}` : ""}, mit dem Direktvergleich der bisherigen Partien.`,
      alternates: { canonical: `/spiele/${g.id}` },
    };
  }
  return {
    title: `${g.homeName} – ${g.awayName} ${g.homeGoals}:${g.awayGoals}`,
    description: `${g.homeName} gegen ${g.awayName} am ${formatSpieltag(g.playedAt)}: Torfolge, Strafen und beste Spieler.`,
    alternates: { canonical: `/spiele/${g.id}` },
  };
}

function TeamName({ name, teamId }: { name: string; teamId: string | null }) {
  return teamId ? (
    <Link href={`/teams/${teamId}`} className="hover:underline">
      {name}
    </Link>
  ) : (
    <>{name}</>
  );
}

const karte = "bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden";
const kopf = "px-5 py-4 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between gap-3";

export default async function SpielPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const id = parseId((await params).id);
  if (!id) notFound();

  const game = await db.game.findUnique({
    where: { id },
    include: { events: true },
  });
  if (!game) notFound();

  const [ligen, frueher] = await Promise.all([
    ligenDerTeams([game.homeTeamId, game.awayTeamId].filter((t): t is string => t !== null)),
    // Direktvergleich über die Namen: eine teamId gilt beim Upstream je Saison,
    // der Vereinsname bleibt über die Jahre derselbe. Nur gespielte Partien,
    // sonst belegte das Rückspiel einen der zehn Plätze.
    db.game
      .findMany({
        where: {
          id: { not: game.id },
          OR: [
            { homeName: game.homeName, awayName: game.awayName },
            { homeName: game.awayName, awayName: game.homeName },
          ],
          ...GESPIELT,
        },
        orderBy: { playedAt: "desc" },
        take: 10,
      })
      .then((g) => g.filter(gespielt)),
  ]);
  const zeit = anstosszeit(game.playedAt);

  const liga = ligaDerPartie(
    game.homeTeamId ? ligen.get(game.homeTeamId) : undefined,
    game.awayTeamId ? ligen.get(game.awayTeamId) : undefined
  );

  const treffer = trefferfolge(game.events);
  const zusatz = entscheidung(game.events.map((e) => e.roh));
  const nachZeit = (a: { minute: string | null }, b: { minute: string | null }) =>
    (sekundeVon(a.minute) ?? 0) - (sekundeVon(b.minute) ?? 0);
  const strafen = game.events.filter((e) => e.typ === "strafe").sort(nachZeit);
  const beste = game.events.filter((e) => e.typ === "bester" && e.spieler);

  const siegeHeim = frueher.filter((g) =>
    g.homeName === game.homeName ? g.homeGoals > g.awayGoals : g.awayGoals > g.homeGoals
  ).length;
  const siegeGast = frueher.filter((g) =>
    g.homeName === game.awayName ? g.homeGoals > g.awayGoals : g.awayGoals > g.homeGoals
  ).length;

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-3xl mx-auto px-4 py-10 space-y-8">
        <Link
          href="/spiele"
          className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 dark:text-blue-300 hover:text-blue-900 dark:hover:text-blue-200"
        >
          ← Alle Spiele
        </Link>

        <div className="text-center space-y-3">
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {liga} · {formatSpieltag(game.playedAt)}
            {zeit && ` · ${zeit}`}
          </p>
          <h1 className="grid grid-cols-[1fr_auto_1fr] items-center gap-4 text-gray-900 dark:text-gray-100">
            <span className="text-right text-lg sm:text-2xl font-bold">
              <TeamName name={game.homeName} teamId={game.homeTeamId} />
            </span>
            {gespielt(game) ? (
              <span className="font-mono text-3xl sm:text-5xl font-bold tabular-nums">
                {game.homeGoals}:{game.awayGoals}
              </span>
            ) : (
              // Klein und mit "Uhr": gross gesetzt läse sich 19:00 wie ein Resultat.
              <span className="text-lg sm:text-2xl font-semibold tabular-nums text-gray-500 dark:text-gray-400">
                {zeit ? `${zeit} Uhr` : "offen"}
              </span>
            )}
            <span className="text-left text-lg sm:text-2xl font-bold">
              <TeamName name={game.awayName} teamId={game.awayTeamId} />
            </span>
          </h1>
          {zusatz && (
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {zusatz === "n.P." ? "Entschieden im Penaltyschiessen" : "Entschieden in der Verlängerung"}
            </p>
          )}
        </div>

        {!gespielt(game) ? (
          <p className="text-center text-sm text-gray-600 dark:text-gray-400">
            Noch nicht gespielt{zeit ? `, Anstoss um ${zeit}` : ""}. Resultat und Torfolge stehen hier am
            Morgen nach dem Spiel.
          </p>
        ) : game.events.length === 0 ? (
          // Der nächtliche Ereignis-Sync holt nur die laufende Saison. Vergangene
          // Saisons sind seit dem 21.10.2026 vollständig abgefragt - fehlt dort
          // etwas, führt swissunihockey nichts, und "läuft jede Nacht" wäre ein
          // Versprechen, das niemand einlöst.
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {game.season === currentSeason()
              ? "Für diese Partie liegen keine Ereignisse vor. Entweder führt swissunihockey keine, oder sie sind noch nicht abgefragt – der Ereignis-Sync läuft jede Nacht."
              : "Für diese Partie liegen keine Ereignisse vor. swissunihockey führt keine."}
          </p>
        ) : (
          <>
            {treffer.length > 0 && (
              <section className={karte}>
                <div className={kopf}>
                  <h2 className="font-semibold text-gray-900 dark:text-gray-100">Torfolge</h2>
                </div>
                <div className="px-5 pt-4">
                  <Spielverlauf treffer={treffer} heim={game.homeName} gast={game.awayName} />
                </div>
                <ol className="divide-y divide-gray-100 dark:divide-gray-700 text-sm">
                  {treffer.map((t) => (
                    <li
                      key={`${t.sekunde}-${t.standHeim}-${t.standGast}`}
                      className={`flex items-baseline gap-3 px-5 py-2 ${t.heim ? "" : "flex-row-reverse text-right"}`}
                    >
                      <span className="font-mono text-xs text-gray-500 dark:text-gray-400 w-12 shrink-0">{t.minute}</span>
                      <span className="font-mono font-bold text-gray-900 dark:text-gray-100 tabular-nums w-10 shrink-0 text-center">
                        {t.standHeim}:{t.standGast}
                      </span>
                      <span className="text-gray-800 dark:text-gray-200">
                        {t.spieler ?? (t.roh.startsWith("Eigentor") ? "Eigentor" : "–")}
                        {t.assist && (
                          <span className="text-gray-500 dark:text-gray-400"> ({t.assist})</span>
                        )}
                      </span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {strafen.length > 0 && (
              <section className={karte}>
                <div className={kopf}>
                  <h2 className="font-semibold text-gray-900 dark:text-gray-100">Strafen</h2>
                  <span className="text-xs text-gray-600 dark:text-gray-400">{strafen.length}</span>
                </div>
                <ul className="divide-y divide-gray-100 dark:divide-gray-700 text-sm">
                  {strafen.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-baseline gap-x-3 px-5 py-2">
                      <span className="font-mono text-xs text-gray-500 dark:text-gray-400 w-12">{s.minute ?? "–"}</span>
                      <span className="text-gray-800 dark:text-gray-200">{s.spieler ?? "–"}</span>
                      <span className="text-gray-500 dark:text-gray-400">{s.team}</span>
                      <span className="text-gray-600 dark:text-gray-400 sm:ml-auto">{s.roh}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {beste.length > 0 && (
              <section className={karte}>
                <div className={kopf}>
                  <h2 className="font-semibold text-gray-900 dark:text-gray-100">Beste Spieler</h2>
                </div>
                <ul className="divide-y divide-gray-100 dark:divide-gray-700 text-sm">
                  {beste.map((b) => (
                    <li key={b.id} className="flex justify-between gap-3 px-5 py-2">
                      <span className="text-gray-800 dark:text-gray-200">{b.spieler}</span>
                      <span className="text-gray-500 dark:text-gray-400">{b.team}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <p className="text-xs text-gray-600 dark:text-gray-400">
              swissunihockey nennt die Spieler hier nur mit abgekürztem Namen und ohne ID –
              deshalb gibt es keine Links zu den Spielerprofilen.
            </p>
          </>
        )}

        {frueher.length > 0 && (
          <section className={karte}>
            <div className={kopf}>
              <h2 className="font-semibold text-gray-900 dark:text-gray-100">Direktvergleich</h2>
              <span className="text-xs text-gray-600 dark:text-gray-400">
                Siege {game.homeName} {siegeHeim} · {game.awayName} {siegeGast}
              </span>
            </div>
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {frueher.map((g) => (
                <li key={g.id}>
                  <Link
                    href={`/spiele/${g.id}`}
                    className="grid grid-cols-[auto_1fr_auto_1fr] items-center gap-3 px-5 py-2 text-sm hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors"
                  >
                    <span className="text-xs text-gray-500 dark:text-gray-400 w-24">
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
            <p className="px-5 py-2.5 bg-gray-50 dark:bg-gray-900 border-t border-gray-100 dark:border-gray-700 text-xs text-gray-600 dark:text-gray-400">
              Erfasste Partien seit 2022, inklusive Cup. Unentschieden zählen für keine Seite.
            </p>
          </section>
        )}
      </div>
    </main>
  );
}
