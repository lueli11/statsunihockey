import { NextRequest, NextResponse } from "next/server";
import { getRankings, getTeams, SORTIERBAR } from "../../../lib/rangliste";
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
  const team = sp.get("team")?.trim() ?? "";
  const position = sp.get("position")?.trim() ?? "";
  const page = Math.max(1, Number.parseInt(sp.get("page") ?? "1", 10));
  const limit = Math.min(100, Math.max(1, Number.parseInt(sp.get("limit") ?? "50", 10)));
  // "ppg" rechnet, alles andere ist eine Spalte aus SORTIERBAR; was dort nicht
  // steht, fällt auf die Punkteliste zurück.
  const sortParam = sp.get("sort") ?? "points";
  const sort = sortParam === "ppg" || sortParam in SORTIERBAR ? sortParam : "points";

  // Die Teams kommen mit, damit das Team-Dropdown beim Liga-Wechsel ohne
  // zweiten Aufruf nachzieht.
  const [rangliste, teams] = await Promise.all([
    getRankings(season, league, team, position, page, limit, sort),
    getTeams(season, league),
  ]);
  return NextResponse.json({ ...rangliste, teams });
}
