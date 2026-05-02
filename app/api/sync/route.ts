import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { getClientIp, rateLimit } from "../../../lib/rate-limit";
import { syncApi } from "../../../lib/sync";

export const dynamic = "force-dynamic";

function isAuthorized(request: Request): boolean {
  const secret = process.env.SYNC_SECRET;
  if (!secret) return false;

  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;

  const a = Buffer.from(auth);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  const limiter = await rateLimit(`sync:${getClientIp(request)}`, 6, 15 * 60_000);
  if (!limiter.ok) {
    return NextResponse.json(
      { error: "Zu viele Sync-Anfragen. Bitte kurz warten." },
      {
        status: 429,
        headers: {
          "Retry-After": String(Math.max(1, Math.ceil((limiter.resetAt - Date.now()) / 1000))),
        },
      }
    );
  }

  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await syncApi.runFullSync();
    return NextResponse.json({
      ok: true,
      season: result.season,
      topScorers: result.topScorers,
      teamRosters: result.teamRosters,
      leagueContexts: result.leagueContexts,
      deleted: result.deleted,
      total: result.total,
    });
  } catch (err) {
    console.error("Sync failed:", err);
    return NextResponse.json({ error: "Sync failed" }, { status: 500 });
  }
}
