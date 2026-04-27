import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "../../../lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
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
  const league = sp.get("league")?.trim() ?? "";

  if (q.length < 2) {
    return NextResponse.json([]);
  }

  const terms = q.split(" ").filter((t) => t.length > 0);

  const where: Prisma.PlayerWhereInput = {
    AND: [
      ...terms.map((term) => ({
        OR: [
          { firstName: { contains: term, mode: "insensitive" as const } },
          { lastName: { contains: term, mode: "insensitive" as const } },
          { teamName: { contains: term, mode: "insensitive" as const } },
          { clubName: { contains: term, mode: "insensitive" as const } },
        ],
      })),
      ...(position ? [{ position: { equals: position, mode: "insensitive" as const } }] : []),
      ...(season ? [{ season: { equals: season } }] : []),
      ...(league ? [{ teamName: { contains: league, mode: "insensitive" as const } }] : []),
    ],
  };

  const rows = await db.player.findMany({
    where,
    take: 300,
    orderBy: [{ season: "desc" }, { lastName: "asc" }],
  });

  const seen = new Map<string, (typeof rows)[0]>();
  for (const row of rows) {
    const key = `${row.firstName.toLowerCase()}|||${row.lastName.toLowerCase()}`;
    if (!seen.has(key)) seen.set(key, row);
  }

  return NextResponse.json([...seen.values()].slice(0, 30));
}
