import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "../../../lib/db";
import { getClientIp, rateLimit } from "../../../lib/rate-limit";
import { ligaSql } from "../../../lib/rangliste";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const limiter = await rateLimit(`players:${getClientIp(req)}`, 120, 60_000);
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

  // Single player by DB id
  const idParam = sp.get("id");
  if (idParam) {
    const id = Number.parseInt(idParam, 10);
    if (Number.isNaN(id)) return NextResponse.json(null);
    const player = await db.player.findUnique({ where: { id } });
    return NextResponse.json(player);
  }

  const q = sp.get("q")?.replace(/\s+/g, " ").trim() ?? "";
  const position = sp.get("position")?.trim() ?? "";
  const season = sp.get("season")?.trim() ?? "";
  const ligaBedingung = ligaSql(sp.get("league")?.trim() ?? "");

  if (q.length < 2) {
    return NextResponse.json([]);
  }

  const terms = q.split(" ").filter((t) => t.length > 0);

  const offset = Math.max(0, parseInt(sp.get("offset") ?? "0", 10) || 0);
  const limit = Math.min(100, Math.max(1, parseInt(sp.get("limit") ?? "30", 10) || 30));

  // D1: Die Suche lud früher **alle** Treffer in 300er-Blöcken in den Speicher,
  // deduplizierte in JavaScript und schnitt erst danach die Seite heraus. Bei
  // zwei Buchstaben wie "an" sind das zehntausende Zeilen - pro Tastendruck.
  //
  // Jetzt macht das die Datenbank: DISTINCT ON behält je Namenspaar die Zeile
  // der jüngsten Saison, LIMIT/OFFSET holen nur die sichtbare Seite. Prisma
  // kennt DISTINCT ON nicht, deshalb eine Rohabfrage.
  const bedingungen = Prisma.join(
    [
      ...terms.map(
        (term) => Prisma.sql`(
          "firstName" ILIKE ${`%${term}%`} OR "lastName" ILIKE ${`%${term}%`}
          OR "teamName" ILIKE ${`%${term}%`} OR "clubName" ILIKE ${`%${term}%`}
        )`
      ),
      ...(position ? [Prisma.sql`"position" ILIKE ${position}`] : []),
      ...(season ? [Prisma.sql`"season" = ${season}`] : []),
      ...(ligaBedingung ? [ligaBedingung] : []),
    ],
    " AND "
  );

  // Dieselbe Regel wie zuvor: ein Eintrag je Vor- und Nachname, und zwar der
  // aus der jüngsten Saison. Die Sortierung im DISTINCT ON muss mit dessen
  // Schlüssel beginnen - das verlangt Postgres.
  const eindeutig = Prisma.sql`
    SELECT DISTINCT ON (lower("firstName"), lower("lastName")) *
    FROM "Player"
    WHERE ${bedingungen}
    ORDER BY lower("firstName"), lower("lastName"), "season" DESC, "id" ASC
  `;

  // Clubs zum selben Suchbegriff, nur für die erste Seite - "Mehr laden" braucht
  // sie nicht noch einmal. Jedes Wort muss im Clubnamen stehen; Saison- und
  // Ligafilter gelten für Spieler, nicht für Clubs. Nur Zeilen aus dem
  // Kader-Sync kennen den Club, und je Club zählt der Name der jüngsten Saison.
  const clubSuche =
    offset === 0
      ? db.$queryRaw<Array<{ clubId: string; clubName: string }>>`
          SELECT * FROM (
            SELECT DISTINCT ON ("clubId") "clubId", "clubName"
            FROM "Player"
            WHERE "clubId" IS NOT NULL AND ${Prisma.join(
              terms.map((term) => Prisma.sql`"clubName" ILIKE ${`%${term}%`}`),
              " AND "
            )}
            ORDER BY "clubId", "season" DESC
          ) AS clubs
          ORDER BY clubs."clubName" ASC
          LIMIT 5
        `
      : Promise.resolve([]);

  const [players, zaehlung, clubs] = await Promise.all([
    db.$queryRaw<Array<Record<string, unknown>>>`
      SELECT * FROM (${eindeutig}) AS treffer
      ORDER BY treffer."lastName" ASC, treffer."id" ASC
      LIMIT ${limit} OFFSET ${offset}
    `,
    db.$queryRaw<Array<{ anzahl: bigint }>>`
      SELECT COUNT(*) AS anzahl FROM (${eindeutig}) AS treffer
    `,
    clubSuche,
  ]);

  // COUNT(*) ist in Postgres ein bigint und nicht JSON-serialisierbar.
  return NextResponse.json({ players, total: Number(zaehlung[0]?.anzahl ?? 0), clubs });
}
