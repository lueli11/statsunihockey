import Link from "next/link";
import { Suspense } from "react";
import { erfasstText, getStartseite, saisonText } from "@/lib/startseite";
import { Suche } from "./Suche";

// Rendert pro Anfrage: der Build-Container hat keine DATABASE_URL. Gecacht wird
// die Abfrage in getStartseite, nicht die Seite.
export const dynamic = "force-dynamic";

const zahl = (n: number | null) => (n === null ? "–" : n.toLocaleString("de-CH"));

const KARTE = "bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden";
const KOPFZEILE = "bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700";
const TH = "px-3 sm:px-4 py-3 font-semibold text-gray-600 dark:text-gray-400";
const TD = "px-3 sm:px-4 py-3";
const NAME = "text-blue-700 dark:text-blue-300 hover:text-blue-900 dark:hover:text-blue-200 hover:underline font-medium";
const UNTERZEILE = "block text-xs text-gray-500 dark:text-gray-400 mt-0.5";
const HINWEIS = "text-sm text-gray-600 dark:text-gray-400 mt-0.5 mb-3";

export default async function Home() {
  const daten = await getStartseite();

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-4xl mx-auto px-4 py-10">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">Unihockey Stats Schweiz</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            Statistiken von über 14&apos;000 Unihockey-Spielerinnen und -Spielern: Tore, Assists und
            Punkte aus allen Ligen und Saisons. Name eingeben, Profil öffnen.
          </p>
        </div>

        {/* useSearchParams braucht eine Suspense-Grenze, sonst scheitert das Prerendern. */}
        <Suspense
          fallback={<div className="h-12 w-full bg-gray-100 dark:bg-gray-700 rounded-xl animate-pulse" />}
        >
          <Suche />
        </Suspense>

        {daten && (
          <>
            <section className="mt-10">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-3">
                Saison {saisonText(daten.season)} bisher
              </h2>
              <dl className="grid grid-cols-3 gap-3">
                {[
                  { wert: daten.zaehler.spiele, text: "Spiele" },
                  { wert: daten.zaehler.tore, text: "Tore" },
                  { wert: daten.zaehler.spieler, text: "Spieler·innen" },
                ].map(({ wert, text }) => (
                  <div key={text} className={`${KARTE} px-4 py-3`}>
                    <dt className="text-xs text-gray-500 dark:text-gray-400">{text}</dt>
                    <dd className="text-2xl font-bold tabular-nums text-gray-900 dark:text-gray-100">{zahl(wert)}</dd>
                  </div>
                ))}
              </dl>
              {daten.zaehler.spiele > 0 && (
                <p className="mt-2 text-xs text-gray-600 dark:text-gray-400">
                  {(daten.zaehler.tore / daten.zaehler.spiele).toFixed(1)} Tore pro Spiel · gezählt sind die
                  erfassten Partien, nicht jede Liga der Schweiz.
                </p>
              )}
            </section>

            <section className="mt-10">
              <div className="flex items-baseline justify-between mb-3">
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                  Top 10 Skorer {saisonText(daten.season)}
                </h2>
                <Link href={`/rankings?season=${daten.season}`} className="text-sm text-blue-700 dark:text-blue-300 hover:underline">
                  Ganze Rangliste →
                </Link>
              </div>
              <div className={KARTE}>
                <table className="w-full text-sm">
                  <thead>
                    <tr className={KOPFZEILE}>
                      <th className={`${TH} text-left w-10`}>#</th>
                      <th className={`${TH} text-left`}>Name</th>
                      <th className={`${TH} text-right hidden sm:table-cell`}>Sp</th>
                      <th className={`${TH} text-right`}>T</th>
                      <th className={`${TH} text-right`}>A</th>
                      <th className={`${TH} text-right pr-4 sm:pr-5`}>P</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {daten.top.map((p, i) => (
                      <tr key={p.id} className="hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors">
                        <td className={`${TD} text-gray-500 dark:text-gray-400 font-mono text-xs`}>{i + 1}</td>
                        <td className={TD}>
                          <Link href={`/players/${p.id}`} className={NAME}>
                            {p.firstName} {p.lastName}
                          </Link>
                          <span className={UNTERZEILE}>
                            {p.clubName}
                            {p.liga ? ` · ${p.liga}` : ""}
                          </span>
                        </td>
                        <td className={`${TD} text-right tabular-nums text-gray-700 dark:text-gray-300 hidden sm:table-cell`}>{zahl(p.games)}</td>
                        <td className={`${TD} text-right tabular-nums text-gray-700 dark:text-gray-300`}>{zahl(p.goals)}</td>
                        <td className={`${TD} text-right tabular-nums text-gray-700 dark:text-gray-300`}>{zahl(p.assists)}</td>
                        <td className={`${TD} text-right tabular-nums font-bold text-blue-700 dark:text-blue-300 pr-4 sm:pr-5`}>{zahl(p.points)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="mt-10">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Meiste Punkte je Saison</h2>
              <p className={HINWEIS}>Über alle erfassten Ligen. {erfasstText(daten.ersteSaison)}</p>
              <div className={KARTE}>
                <table className="w-full text-sm">
                  <thead>
                    <tr className={KOPFZEILE}>
                      <th className={`${TH} text-left`}>Saison</th>
                      <th className={`${TH} text-left`}>Name</th>
                      <th className={`${TH} text-right hidden sm:table-cell`}>Sp</th>
                      <th className={`${TH} text-right hidden sm:table-cell`}>T</th>
                      <th className={`${TH} text-right hidden sm:table-cell`}>A</th>
                      <th className={`${TH} text-right pr-4 sm:pr-5`}>P</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {daten.rekorde.map((p) => (
                      <tr key={p.id} className="hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors">
                        <td className={`${TD} text-gray-600 dark:text-gray-400 tabular-nums whitespace-nowrap`}>
                          {saisonText(p.season)}
                          {p.season === daten.season && <span className={UNTERZEILE}>läuft</span>}
                        </td>
                        <td className={TD}>
                          <Link href={`/players/${p.id}`} className={NAME}>
                            {p.firstName} {p.lastName}
                          </Link>
                          <span className={UNTERZEILE}>
                            {p.clubName}
                            {p.liga ? ` · ${p.liga}` : ""}
                          </span>
                        </td>
                        <td className={`${TD} text-right tabular-nums text-gray-700 dark:text-gray-300 hidden sm:table-cell`}>{zahl(p.games)}</td>
                        <td className={`${TD} text-right tabular-nums text-gray-700 dark:text-gray-300 hidden sm:table-cell`}>{zahl(p.goals)}</td>
                        <td className={`${TD} text-right tabular-nums text-gray-700 dark:text-gray-300 hidden sm:table-cell`}>{zahl(p.assists)}</td>
                        <td className={`${TD} text-right tabular-nums font-bold text-blue-700 dark:text-blue-300 pr-4 sm:pr-5`}>{zahl(p.points)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="mt-10">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Karriere-Rekorde</h2>
              <p className={HINWEIS}>
                Summe aller erfassten Saisons je Person. {erfasstText(daten.ersteSaison)} Wer in einer Saison in
                zwei Ligen spielte, zählt nur mit einer davon.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                {(
                  [
                    { titel: "Meiste Punkte", liste: daten.karriere.punkte, feld: "points" },
                    { titel: "Meiste Tore", liste: daten.karriere.tore, feld: "goals" },
                    { titel: "Meiste Assists", liste: daten.karriere.assists, feld: "assists" },
                  ] as const
                ).map(({ titel, liste, feld }) => (
                  <div key={feld} className={KARTE}>
                    <h3 className={`${KOPFZEILE} ${TH} text-sm`}>{titel}</h3>
                    <ol className="divide-y divide-gray-100 dark:divide-gray-700">
                      {liste.map((k, i) => (
                        <li key={k.id} className="flex items-baseline gap-3 px-3 sm:px-4 py-2.5 text-sm">
                          <span className="w-4 shrink-0 text-gray-500 dark:text-gray-400 font-mono text-xs">{i + 1}</span>
                          <span className="flex-1 min-w-0">
                            <Link href={`/players/${k.id}`} className={NAME}>
                              {k.firstName} {k.lastName}
                            </Link>
                            <span className={UNTERZEILE}>
                              {k.clubName} · {k.saisons} {k.saisons === 1 ? "Saison" : "Saisons"}
                            </span>
                          </span>
                          <span className="tabular-nums font-bold text-blue-700 dark:text-blue-300">{zahl(k[feld])}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            </section>

            {daten.hoechste.length > 0 && (
              <section className="mt-10">
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-3">Höchste Resultate</h2>
                <div className={KARTE}>
                  <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                    {daten.hoechste.map((g) => (
                      <li key={g.id}>
                        <Link
                          href={`/spiele/${g.id}`}
                          className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-3 sm:px-4 py-3 text-sm hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors"
                        >
                          <span className="text-right text-gray-900 dark:text-gray-100">
                            {g.homeName}
                            <span className={UNTERZEILE}>{g.datum}</span>
                          </span>
                          <span className="font-bold tabular-nums text-blue-700 dark:text-blue-300 whitespace-nowrap">
                            {g.homeGoals}:{g.awayGoals}
                          </span>
                          <span className="text-gray-900 dark:text-gray-100">
                            {g.awayName}
                            {g.liga && <span className={UNTERZEILE}>{g.liga}</span>}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
                <p className="mt-2 text-xs text-gray-600 dark:text-gray-400">
                  Grösste Tordifferenz seit 2022/23, Cupspiele eingeschlossen.
                </p>
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}
