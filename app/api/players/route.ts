import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "../../../lib/db";
import { getClientIp, rateLimit } from "../../../lib/rate-limit";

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

  const offset = Math.max(0, parseInt(sp.get("offset") ?? "0", 10) || 0);
  const limit = Math.min(100, Math.max(1, parseInt(sp.get("limit") ?? "30", 10) || 30));

  const seen = new Map<string, Awaited<ReturnType<typeof db.player.findMany>>[number]>();
  const batchSize = 300;
  let skip = 0;

  while (true) {
    const rows = await db.player.findMany({
      where,
      skip,
      take: batchSize,
      orderBy: [{ season: "desc" }, { lastName: "asc" }, { id: "asc" }],
    });

    for (const row of rows) {
      const key = `${row.firstName.toLowerCase()}|||${row.lastName.toLowerCase()}`;
      if (!seen.has(key)) seen.set(key, row);
    }

    if (rows.length < batchSize) break;
    skip += rows.length;
  }

  const deduped = [...seen.values()];
  return NextResponse.json({ players: deduped.slice(offset, offset + limit), total: deduped.length });
}
