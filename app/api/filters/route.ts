import { NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { db } from "../../../lib/db";

// Die Route bleibt dynamisch: mit `revalidate` würde Next sie beim Build
// prerendern, und der Build-Container hat keine DATABASE_URL. Gecacht wird
// deshalb die Abfrage, nicht die Route.
export const dynamic = "force-dynamic";

// ponytail: unstable_cache ist in Next 16 zugunsten von `use cache` abgelöst.
// Der Umstieg verlangt `cacheComponents: true` und damit Suspense-Grenzen auf
// jeder dynamischen Seite - zu viel Umbau für eine Abfrage, die sich einmal
// täglich ändert. Wechseln, sobald das Projekt cacheComponents ohnehin setzt.
const getFilters = unstable_cache(
  async () => {
    const [seasonRows, positionRows, leagueRows] = await Promise.all([
      db.player.findMany({
        distinct: ["season"],
        select: { season: true },
        orderBy: { season: "desc" },
      }),
      db.player.findMany({
        distinct: ["position"],
        select: { position: true },
        where: { position: { not: null } },
        orderBy: { position: "asc" },
      }),
      db.player.findMany({
        distinct: ["teamName"],
        select: { teamName: true },
        orderBy: { teamName: "asc" },
      }),
    ]);

    return {
      seasons: seasonRows.map((r) => r.season),
      positions: positionRows.map((r) => r.position).filter(Boolean) as string[],
      leagues: leagueRows.map((r) => r.teamName),
    };
  },
  ["filters"],
  { revalidate: 3600 }
);

export async function GET() {
  return NextResponse.json(await getFilters());
}
