import { getFilters, getRankings, parseLiga, SORTIERBAR } from "@/lib/rangliste";
import { RANGLISTE_SEITE, topLiga } from "@/lib/kennzahlen";
import { Rangliste, type Player } from "./Rangliste";

export const dynamic = "force-dynamic";

export default async function RankingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const param = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim() : undefined);

  const filters = await getFilters();
  // Dieselben Standardwerte wie bisher im Browser: ohne Saison in der URL die
  // jüngste Saison und deren oberste Herrenliga. Steht die Saison in der URL,
  // bleibt die Liga leer, solange sie nicht ebenfalls dort steht.
  const season = param("season") ?? filters.seasons[0] ?? "";
  // Ein Wert im alten Format ("Herren L-UPL 2025/2026") aus geteilten Links
  // zählt wie ein fehlender.
  const ligaParam = param("league") ?? "";
  const league = parseLiga(ligaParam) ? ligaParam : param("season") ? "" : topLiga(filters.leagues, season);
  const sortParam = param("sort") ?? "points";
  const sort = sortParam === "ppg" || sortParam in SORTIERBAR ? sortParam : "points";

  const { players, total } = await getRankings(season, league, "", 1, RANGLISTE_SEITE, sort);

  return (
    <Rangliste
      start={{
        season,
        league,
        sort,
        filters,
        // Wie die API-Antwort: Datumswerte als String, keine Prisma-Typen.
        players: JSON.parse(JSON.stringify(players)) as Player[],
        total,
      }}
    />
  );
}
