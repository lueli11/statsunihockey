import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "../../../lib/db";
import { getClientIp, rateLimit } from "../../../lib/rate-limit";

export const dynamic = "force-dynamic";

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

  const where: Prisma.PlayerWhereInput = {
    AND: [
      ...(season ? [{ season: { equals: season } }] : []),
      ...(league ? [{ teamName: { contains: league, mode: "insensitive" as const } }] : []),
      ...(position ? [{ position: { equals: position, mode: "insensitive" as const } }] : []),
      { points: { not: null } },
    ],
  };

  const [players, total] = await Promise.all([
    db.player.findMany({
      where,
      orderBy: [{ points: "desc" }, { goals: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.player.count({ where }),
  ]);

  return NextResponse.json({ players, total });
}
