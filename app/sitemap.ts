import type { MetadataRoute } from "next";
import { unstable_cache } from "next/cache";
import { db } from "../lib/db";
import { GESPIELT } from "../lib/spiele";

export const baseUrl =
  process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
  "https://statsunihockey.jonasleuenberger.com";

// Dynamisch, weil Spieler und Teams aus der Datenbank kommen - und der
// Build-Container keine DATABASE_URL hat.
export const dynamic = "force-dynamic";

const routes = ["", "/rankings", "/spiele", "/ligen", "/transfers", "/compare"];

// Ein DISTINCT ON über alle Spieler plus alle Partien, rund 1.7 s - nicht bei
// jedem Crawler-Aufruf. unstable_cache liefert Date-Werte als String zurück;
// lastModified nimmt beides.
// ponytail: unstable_cache statt `use cache`, Begründung bei getFilters in lib/rangliste.ts.
// Grenze: Einträge über 2 MB speichert der Data Cache nicht (heute rund 1 MB);
// darüber die Abfragen einzeln cachen oder generateSitemaps nutzen.
const ladeEintraege = unstable_cache(
  () =>
    Promise.all([
      db.$queryRaw<Array<{ id: number; syncedAt: Date }>>`
        SELECT DISTINCT ON (lower("firstName"), lower("lastName")) "id", "syncedAt"
        FROM "Player"
        ORDER BY lower("firstName"), lower("lastName"), "season" DESC, "id" ASC
      `,
      db.$queryRaw<Array<{ teamId: string; syncedAt: Date }>>`
        SELECT "teamId", MAX("syncedAt") AS "syncedAt"
        FROM "Player" WHERE "teamId" IS NOT NULL
        GROUP BY "teamId"
      `,
      // Nur gespielte Partien. Eine kommende hat ausser Datum und Paarung
      // noch nichts zu bieten, und ihr Inhalt ändert sich bis zum Spieltag.
      db.game.findMany({ where: GESPIELT, select: { id: true, syncedAt: true } }),
      db.league.findMany({ select: { id: true } }),
      db.$queryRaw<Array<{ clubId: string; syncedAt: Date }>>`
        SELECT "clubId", MAX("syncedAt") AS "syncedAt"
        FROM "Player" WHERE "clubId" IS NOT NULL
        GROUP BY "clubId"
      `,
    ]),
  ["sitemap"],
  { revalidate: 3600 }
);

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const statisch: MetadataRoute.Sitemap = routes.map((route) => ({
    url: `${baseUrl}${route || "/"}`,
    changeFrequency: "weekly",
    priority: route === "" ? 1 : 0.7,
  }));

  // Je Person eine URL, und zwar die der jüngsten Saison - dieselbe Regel wie
  // in der Suche. Rund 14'000 Personen und 600 Teams, weit unter Googles
  // Grenze von 50'000 URLs je Sitemap. Dazu gut 4000 Partien.
  // ponytail: eine Sitemap; generateSitemaps erst, wenn es gegen 50'000 geht.
  try {
    const [spieler, teams, spiele, ligen, clubs] = await ladeEintraege();

    return [
      ...statisch,
      ...teams.map((t) => ({
        url: `${baseUrl}/teams/${t.teamId}`,
        lastModified: t.syncedAt,
        changeFrequency: "weekly" as const,
        priority: 0.6,
      })),
      ...clubs.map((c) => ({
        url: `${baseUrl}/clubs/${c.clubId}`,
        lastModified: c.syncedAt,
        changeFrequency: "weekly" as const,
        priority: 0.6,
      })),
      ...ligen.map((l) => ({
        url: `${baseUrl}/ligen/${l.id}`,
        changeFrequency: "weekly" as const,
        priority: 0.6,
      })),
      ...spiele.map((g) => ({
        url: `${baseUrl}/spiele/${g.id}`,
        lastModified: g.syncedAt,
        changeFrequency: "yearly" as const,
        priority: 0.4,
      })),
      ...spieler.map((p) => ({
        url: `${baseUrl}/players/${p.id}`,
        lastModified: p.syncedAt,
        changeFrequency: "weekly" as const,
        priority: 0.5,
      })),
    ];
  } catch (error) {
    // Ohne Datenbank lieber die statischen Seiten als gar keine Sitemap.
    console.error("Sitemap: Spieler und Teams nicht ladbar", error);
    return statisch;
  }
}
