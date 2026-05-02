import { NextRequest, NextResponse } from "next/server";
import { currentSeason } from "../../../lib/swissunihockey";
import { getClientIp, rateLimit } from "../../../lib/rate-limit";

const BASE = "https://api-v2.swissunihockey.ch/api";
const TEAMSTATS_CONCURRENCY = 3;

export const dynamic = "force-dynamic";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function authParam() {
  const token = process.env.SWISS_UNIHOCKEY_AUTH_TOKEN;
  if (!token) throw new Error("Missing upstream API credentials");
  return `auth_token=${encodeURIComponent(token)}`;
}

async function apiFetch(path: string) {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${BASE}${path}${sep}${authParam()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Upstream API request failed with ${res.status}`);
  return res.json();
}

interface LeagueDropdownEntry {
  text: string;
  set_in_context?: { league?: number; game_class?: number };
  entries?: LeagueDropdownEntry[];
}

interface LeagueContext {
  label: string;
  league: number;
  gameClass: number;
  key: string;
}

function collectLeagueContexts(entries: LeagueDropdownEntry[]): LeagueContext[] {
  const byKey = new Map<string, LeagueContext>();

  function walk(nodes: LeagueDropdownEntry[]) {
    for (const node of nodes) {
      const league = node.set_in_context?.league;
      const gameClass = node.set_in_context?.game_class;
      if (typeof league === "number" && typeof gameClass === "number") {
        const key = `${league}:${gameClass}`;
        if (!byKey.has(key)) byKey.set(key, { label: node.text, league, gameClass, key });
      }
      if (Array.isArray(node.entries)) walk(node.entries);
    }
  }

  walk(entries);
  return [...byKey.values()];
}

export interface TeamStatRow {
  league: string;
  leagueKey: string;
  team: string;
  gp: number | null;
  gf: number | null;
  gfPerGp: number | null;
  ga: number | null;
  gaPerGp: number | null;
  gfEven: number | null;
  gfEvenPerGp: number | null;
  gaEven: number | null;
  gaEvenPerGp: number | null;
  ppg: number | null;
  ppgPerGp: number | null;
  ppGa: number | null;
  ppGaPerGp: number | null;
  shg: number | null;
  pkGfPerGp: number | null;
  pkGa: number | null;
  pkGaPerGp: number | null;
}

function parseRows(
  rows: Array<{ cells: Array<{ text: string[] }> }>,
  ctx: LeagueContext
): TeamStatRow[] {
  const result: TeamStatRow[] = [];
  for (const row of rows) {
    const cells = row.cells ?? [];
    if (cells.length < 5) continue;
    const ct = (i: number) => cells[i]?.text?.[0]?.trim() ?? "";
    const ci = (i: number) => {
      const v = parseInt(ct(i), 10);
      return Number.isNaN(v) ? null : v;
    };
    const cf = (i: number) => {
      const v = parseFloat(ct(i));
      return Number.isNaN(v) ? null : v;
    };

    const team = ct(1);
    if (!team) continue;

    result.push({
      league: ctx.label,
      leagueKey: ctx.key,
      team,
      gp: ci(2),
      gf: ci(3),
      gfPerGp: cf(4),
      ga: ci(5),
      gaPerGp: cf(6),
      gfEven: ci(7),
      gfEvenPerGp: cf(8),
      gaEven: ci(9),
      gaEvenPerGp: cf(10),
      ppg: ci(11),
      ppgPerGp: cf(12),
      ppGa: ci(13),
      ppGaPerGp: cf(14),
      shg: ci(15),
      pkGfPerGp: cf(16),
      pkGa: ci(17),
      pkGaPerGp: cf(18),
    });
  }
  return result;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex++;
      try {
        results[currentIndex] = {
          status: "fulfilled",
          value: await fn(items[currentIndex], currentIndex),
        };
      } catch (error) {
        results[currentIndex] = {
          status: "rejected",
          reason: error,
        };
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker())
  );

  return results;
}

export async function GET(req: NextRequest) {
  const limiter = await rateLimit(`teamstats:${getClientIp(req)}`, 30, 60_000);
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

  try {
    const sp = req.nextUrl.searchParams;
    const season = sp.get("season") || currentSeason();
    const leagueKey = sp.get("leagueKey") || "";

    const leagueData = await apiFetch(`/leagues?season=${season}`);
    const allContexts = collectLeagueContexts(leagueData?.entries ?? []);
    const selectedContexts = leagueKey
      ? allContexts.filter((c) => c.key === leagueKey)
      : allContexts;

    const settled = await mapWithConcurrency(
      selectedContexts,
      TEAMSTATS_CONCURRENCY,
      async (ctx, index) => {
        if (index > 0) await sleep(80);
        const data = await apiFetch(
          `/teamgoals/su?season=${season}&league=${ctx.league}&game_class=${ctx.gameClass}`
        );
        const rows: Array<{ cells: Array<{ text: string[] }> }> =
          data?.data?.regions?.[0]?.rows ?? [];
        return parseRows(rows, ctx);
      }
    );

    const teams: TeamStatRow[] = [];
    for (const result of settled) {
      if (result.status === "fulfilled") teams.push(...result.value);
    }

    teams.sort((a, b) => (b.gf ?? 0) - (a.gf ?? 0));

    return NextResponse.json({
      teams,
      contexts: allContexts.map((c) => ({ label: c.label, key: c.key })),
    });
  } catch (error) {
    console.error("Teamstats failed:", error);
    return NextResponse.json(
      { error: "Team-Statistiken konnten nicht geladen werden." },
      { status: 500 }
    );
  }
}
