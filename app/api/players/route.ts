import { NextRequest, NextResponse } from "next/server";
import { db } from "../../../lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const q =
    req.nextUrl.searchParams
      .get("q")
      ?.replace(/\s+/g, " ")
      .trim() ?? "";

  if (q.length < 2) {
    return NextResponse.json([]);
  }

  const terms = q.split(" ").filter((term) => term.length > 0);

  const players = await db.player.findMany({
    where: {
      AND: terms.map((term) => ({
        OR: [
          { firstName: { contains: term, mode: "insensitive" } },
          { lastName: { contains: term, mode: "insensitive" } },
          { teamName: { contains: term, mode: "insensitive" } },
          { clubName: { contains: term, mode: "insensitive" } },
        ],
      })),
    },
    take: 30,
    orderBy: [{ points: "desc" }, { lastName: "asc" }],
  });

  return NextResponse.json(players);
}
