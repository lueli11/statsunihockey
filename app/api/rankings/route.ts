import { NextRequest, NextResponse } from "next/server";
import { getFilters, getRankings, getTeams, SORTIERBAR } from "../../../lib/rangliste";
import { ganzzahl } from "../../../lib/param";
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
  // Jeder Wert geht in den Cache-Schlüssel von getRankings/getTeams. Nur
  // bekannte Werte zulassen, sonst legt jede erfundene Saison neue Einträge an.
  const filters = await getFilters();
  const seasonParam = sp.get("season")?.trim() ?? "";
  const season = filters.seasons.includes(seasonParam) ? seasonParam : "";
  const leagueParam = sp.get("league")?.trim() ?? "";
  const league = filters.leagues.some((l) => l.wert === leagueParam) ? leagueParam : "";
  const teamParam = sp.get("team")?.trim() ?? "";
  const team = /^\d{1,12}$/.test(teamParam) ? teamParam : "";
  const positionParam = sp.get("position")?.trim() ?? "";
  const position = filters.positions.find((p) => p.toLowerCase() === positionParam.toLowerCase()) ?? "";
  const page = ganzzahl(sp.get("page"), 1, 10_000, 1);
  const limit = ganzzahl(sp.get("limit"), 1, 100, 50);
  // "ppg" rechnet, alles andere ist eine Spalte aus SORTIERBAR; was dort nicht
  // steht, fällt auf die Punkteliste zurück. Object.hasOwn statt `in`, sonst
  // gälten "constructor" und "__proto__" als Spalte.
  const sortParam = sp.get("sort") ?? "points";
  const sort = sortParam === "ppg" || Object.hasOwn(SORTIERBAR, sortParam) ? sortParam : "points";

  // Die Teams kommen mit, damit das Team-Dropdown beim Liga-Wechsel ohne
  // zweiten Aufruf nachzieht.
  const [rangliste, teams] = await Promise.all([
    getRankings(season, league, team, position, page, limit, sort),
    getTeams(season, league),
  ]);
  return NextResponse.json({ ...rangliste, teams });
}
