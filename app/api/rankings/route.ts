import { NextRequest, NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { Prisma } from "@prisma/client";
import { db } from "../../../lib/db";
import { MIN_SPIELE_FUER_SCHNITT } from "../../../lib/kennzahlen";
import { getClientIp, rateLimit } from "../../../lib/rate-limit";

export const dynamic = "force-dynamic";

// D7: erlaubte Sortierspalten. "ppg" ist kein Spaltenname, sondern ein
// Rechenweg und deshalb weiter unten gesondert behandelt.
const SORTIERBAR: Record<string, "points" | "goals" | "assists" | "games" | "penaltyMin"> = {
  points: "points",
  goals: "goals",
  assists: "assists",
  games: "games",
  penaltyMin: "penaltyMin",
};

// Gecacht wird die Abfrage, nicht die Route - der Rate-Limiter braucht die IP
// und muss bei jedem Aufruf laufen. Die Argumente gehen automatisch in den
// Cache-Key, jede Filterkombination bekommt also ihren eigenen Eintrag.
// Der Sync läuft nachts um 04:00; eine Stunde Verzug ist unkritisch.
// ponytail: unstable_cache statt `use cache`, Begründung in api/filters/route.ts.
const getRankings = unstable_cache(
  async (season: string, league: string, position: string, page: number, limit: number, sort: string) => {
    const where: Prisma.PlayerWhereInput = {
      AND: [
        ...(season ? [{ season: { equals: season } }] : []),
        ...(league ? [{ teamName: { contains: league, mode: "insensitive" as const } }] : []),
        ...(position ? [{ position: { equals: position, mode: "insensitive" as const } }] : []),
        { points: { not: null } },
        // B4: Torhüter gehören nicht in eine Skorerliste - sie stehen dort mit
        // 0 Punkten am Ende und ihre eigentliche Leistung (Gegentore, Fangquote)
        // führt der Upstream in keinem genutzten Endpunkt. Greift nur, wenn eine
        // Position erfasst ist; das sind laut verbesserungen.md 3-6 % der
        // Spieler. Vollständig wird das erst mit B3.
        //
        // Das OR ist zwingend: Prisma übersetzt `not` zu `position <> 'Goalie'`,
        // und in SQL ist das für NULL nicht wahr. Ohne den ersten Zweig fielen
        // alle Spieler ohne erfasste Position aus der Liste - also fast alle.
        ...(position
          ? []
          : [{ OR: [{ position: null }, { position: { not: "Goalie" } }] }]),
      ],
    };

    // C1: Nach Punkten pro Spiel sortieren geht nicht über Prisma - orderBy
    // kennt nur Spalten, keine Ausdrücke. Deshalb eine Rohabfrage mit dem
    // Quotienten im ORDER BY. Alles laden und in JS sortieren wäre die
    // Alternative - genau der Fehler, der in der Suche steckt (D1).
    if (sort === "ppg") {
      const bedingungen = Prisma.sql`
        "points" IS NOT NULL
        AND "games" >= ${MIN_SPIELE_FUER_SCHNITT}
        ${season ? Prisma.sql`AND "season" = ${season}` : Prisma.empty}
        ${league ? Prisma.sql`AND "teamName" ILIKE ${"%" + league + "%"}` : Prisma.empty}
        ${position
          ? Prisma.sql`AND "position" ILIKE ${position}`
          : Prisma.sql`AND ("position" IS NULL OR "position" <> 'Goalie')`}
      `;

      const [players, zaehlung] = await Promise.all([
        db.$queryRaw<Array<Record<string, unknown>>>`
          SELECT * FROM "Player"
          WHERE ${bedingungen}
          ORDER BY "points"::numeric / "games" DESC, "points" DESC
          LIMIT ${limit} OFFSET ${(page - 1) * limit}
        `,
        db.$queryRaw<Array<{ anzahl: bigint }>>`
          SELECT COUNT(*) AS anzahl FROM "Player" WHERE ${bedingungen}
        `,
      ]);

      // COUNT(*) kommt aus Postgres als bigint zurück und ist nicht
      // JSON-serialisierbar - ohne Number() wirft die Antwort einen TypeError.
      return { players, total: Number(zaehlung[0]?.anzahl ?? 0) };
    }

    // D7: Sortierspalte aus einer festen Zuordnung, nie direkt aus dem
    // Parameter - sonst wäre der Spaltenname aus der URL steuerbar.
    const spalte = SORTIERBAR[sort] ?? "points";
    const [players, total] = await Promise.all([
      db.player.findMany({
        where,
        orderBy: [{ [spalte]: { sort: "desc", nulls: "last" } }, { goals: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      db.player.count({ where }),
    ]);

    return { players, total };
  },
  ["rankings"],
  { revalidate: 3600 }
);

export async function GET(req: NextRequest) {
  const limiter = await rateLimit(`rankings:${getClientIp(req)}`, 120, 60_000);
  if (!limiter.ok) {
    return NextResponse.json(
      { error: "Zu viele Anfragen. Bitte kurz warten." },
      {
        status: 429,
        headers: {
          "Retry-After": String(Math.max(1, Math.ceil((limiter.resetAt - Date.now()) / 1000))),
        },
      }
    );
  }

  const sp = req.nextUrl.searchParams;
  const season = sp.get("season")?.trim() ?? "";
  const league = sp.get("league")?.trim() ?? "";
  const position = sp.get("position")?.trim() ?? "";
  const page = Math.max(1, Number.parseInt(sp.get("page") ?? "1", 10));
  const limit = Math.min(100, Math.max(1, Number.parseInt(sp.get("limit") ?? "50", 10)));
  // "ppg" rechnet, alles andere ist eine Spalte aus SORTIERBAR; was dort nicht
  // steht, fällt auf die Punkteliste zurück.
  const sortParam = sp.get("sort") ?? "points";
  const sort = sortParam === "ppg" || sortParam in SORTIERBAR ? sortParam : "points";

  return NextResponse.json(await getRankings(season, league, position, page, limit, sort));
}
