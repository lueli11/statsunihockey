import { NextResponse } from "next/server";
import { db } from "../../../lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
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

  return NextResponse.json({
    seasons: seasonRows.map((r) => r.season),
    positions: positionRows.map((r) => r.position).filter(Boolean) as string[],
    leagues: leagueRows.map((r) => r.teamName),
  });
}
