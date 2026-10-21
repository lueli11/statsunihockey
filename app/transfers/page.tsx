import type { Metadata } from "next";
import Link from "next/link";
import { LigaOptionen } from "@/app/components/LigaOptionen";
import { getFilters } from "@/lib/rangliste";
import { saisonText } from "@/lib/startseite";
import { getTransfers, type Seite, type Transfer } from "@/lib/transfers";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Transfers",
  description: "Vereinswechsel im Schweizer Unihockey: wer zur neuen Saison von wo nach wo gewechselt hat, mit Liga und Punkten.",
  alternates: { canonical: "/transfers" },
};

const SELECT =
  "px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500";
const LABEL = "text-xs font-medium text-gray-500 dark:text-gray-400";

function Verein({ s, ausrichtung }: { s: Seite; ausrichtung?: "rechts" }) {
  return (
    <span className={`min-w-0 ${ausrichtung === "rechts" ? "text-right" : ""}`}>
      {s.teamId ? (
        <Link href={`/teams/${s.teamId}`} className="text-gray-900 dark:text-gray-100 hover:underline">
          {s.club}
        </Link>
      ) : (
        <span className="text-gray-900 dark:text-gray-100">{s.club}</span>
      )}
      {s.liga && <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">{s.liga}</span>}
    </span>
  );
}

function Liste({ titel, transfers }: { titel?: string; transfers: Transfer[] }) {
  return (
    <section className="space-y-3">
      {titel && (
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {titel} <span className="text-gray-500 dark:text-gray-400 font-normal">({transfers.length})</span>
        </h2>
      )}
      {transfers.length === 0 ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">Keine.</p>
      ) : (
        <ul className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm divide-y divide-gray-100 dark:divide-gray-700">
          {transfers.map((t) => (
            <li key={t.playerId} className="px-4 py-3 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <Link
                  href={`/players/${t.playerId}`}
                  className="font-medium text-blue-700 dark:text-blue-300 hover:text-blue-900 dark:hover:text-blue-200 hover:underline"
                >
                  {t.name}
                </Link>
                {t.von.points !== null && (
                  <span className="text-xs text-gray-500 dark:text-gray-400 tabular-nums whitespace-nowrap">
                    {t.von.points} Pkt. Vorsaison
                  </span>
                )}
              </div>
              <div className="mt-1.5 grid grid-cols-[1fr_auto_1fr] items-start gap-3">
                <Verein s={t.von} ausrichtung="rechts" />
                <span aria-label="nach" className="text-gray-400 dark:text-gray-500">→</span>
                <Verein s={t.nach} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default async function TransfersPage({
  searchParams,
}: {
  searchParams: Promise<{ saison?: string; liga?: string; verein?: string }>;
}) {
  const sp = await searchParams;
  const filters = await getFilters();
  // Transfers brauchen eine Vorsaison - die älteste Saison hat keine.
  const saisons = filters.seasons.slice(0, -1);
  const season = sp.saison && saisons.includes(sp.saison) ? sp.saison : saisons[0];

  if (!season) {
    return (
      <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
        <div className="max-w-3xl mx-auto px-4 py-10">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">Transfers</h1>
          <p className="mt-2 text-gray-600 dark:text-gray-400">Noch keine zwei Saisons erfasst.</p>
        </div>
      </main>
    );
  }

  const { transfers, ohneVorsaison } = await getTransfers(season);

  const vorsaison = String(Number(season) - 1);
  const ligen = filters.leagues.filter((l) => l.seasons.includes(season) || l.seasons.includes(vorsaison));
  const liga = sp.liga && ligen.some((l) => l.wert === sp.liga) ? sp.liga : "";
  // Die Liga zählt auf beiden Seiten: ein Wechsel in die NLB und einer aus ihr
  // heraus gehören beide in ihre Transferliste.
  const inLiga = liga ? transfers.filter((t) => t.von.ligaWert === liga || t.nach.ligaWert === liga) : transfers;

  const vereine = [...new Set(inLiga.flatMap((t) => [t.von.club, t.nach.club]))].sort((a, b) => a.localeCompare(b, "de"));
  const verein = sp.verein && vereine.includes(sp.verein) ? sp.verein : "";

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-3xl mx-auto px-4 py-10 space-y-6">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">Transfers {saisonText(season)}</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            Wer zur Saison {saisonText(season)} den Verein gewechselt hat, sortiert nach Punkten der Vorsaison.
          </p>
        </div>

        {/* Ein gewöhnliches GET-Formular wie auf /spiele: kein JavaScript nötig. */}
        <form
          action="/transfers"
          className="flex flex-wrap items-end gap-3 p-4 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm"
        >
          <div className="flex flex-col gap-1">
            <label htmlFor="tr-saison" className={LABEL}>Saison</label>
            <select id="tr-saison" name="saison" defaultValue={season} className={SELECT}>
              {saisons.map((s) => (
                <option key={s} value={s}>{saisonText(s)}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1 min-w-44">
            <label htmlFor="tr-liga" className={LABEL}>Liga</label>
            <select id="tr-liga" name="liga" defaultValue={liga} className={SELECT}>
              <option value="">Alle Ligen</option>
              <LigaOptionen ligen={ligen} season="" />
            </select>
          </div>
          <div className="flex flex-col gap-1 min-w-44">
            <label htmlFor="tr-verein" className={LABEL}>Verein</label>
            <select id="tr-verein" name="verein" defaultValue={verein} className={SELECT}>
              <option value="">Alle Vereine</option>
              {vereine.map((v) => (
                <option key={v} value={v}>{v}</option>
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

        {verein ? (
          <>
            <Liste titel={`Zugänge ${verein}`} transfers={inLiga.filter((t) => t.nach.club === verein)} />
            <Liste titel={`Abgänge ${verein}`} transfers={inLiga.filter((t) => t.von.club === verein)} />
          </>
        ) : (
          <>
            <p className="text-sm text-gray-600 dark:text-gray-400">{inLiga.length} Wechsel</p>
            <Liste transfers={inLiga} />
          </>
        )}

        <p className="text-xs text-gray-600 dark:text-gray-400">
          Abgeglichen über die Spieler-ID von swissunihockey, nicht über den Namen. Nicht aufgeführt sind{" "}
          {ohneVorsaison.toLocaleString("de-CH")} Spieler·innen ohne Eintrag in der Vorsaison: Ob sie neu
          anfangen oder aus einer nicht erfassten Liga kommen, ist unbekannt. Wer für zwei Vereine spielt
          (etwa in Junioren-Kooperationen), kann als Wechsel erscheinen.
        </p>
      </div>
    </main>
  );
}
