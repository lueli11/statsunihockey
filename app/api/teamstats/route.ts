import { NextRequest, NextResponse } from "next/server";
import { currentSeason } from "../../../lib/swissunihockey";

const BASE = "https://api-v2.swissunihockey.ch/api";

export const dynamic = "force-dynamic";

function authParam() {
  const token = process.env.SWISS_UNIHOCKEY_AUTH_TOKEN;
  if (!token) throw new Error("SWISS_UNIHOCKEY_AUTH_TOKEN nicht gesetzt");
  return `auth_token=${encodeURIComponent(token)}`;
}

async function apiFetch(path: string) {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${BASE}${path}${sep}${authParam()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`API ${res.status}: ${path}`);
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
    const ci = (i: number) => { const v = parseInt(ct(i)); return isNaN(v) ? null : v; };
    const cf = (i: number) => { const v = parseFloat(ct(i)); return isNaN(v) ? null : v; };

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

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const season = sp.get("season") || currentSeason();
  const leagueKey = sp.get("leagueKey") || "";

  const leagueData = await apiFetch(`/leagues?season=${season}`);
  let contexts = collectLeagueContexts(leagueData?.entries ?? []);

  if (leagueKey) {
    contexts = contexts.filter((c) => c.key === leagueKey);
  }

  const settled = await Promise.allSettled(
    contexts.map(async (ctx) => {
      const data = await apiFetch(
        `/teamgoals/su?season=${season}&league=${ctx.league}&game_class=${ctx.gameClass}`
      );
      const rows: Array<{ cells: Array<{ text: string[] }> }> =
        data?.data?.regions?.[0]?.rows ?? [];
      return parseRows(rows, ctx);
    })
  );

  const teams: TeamStatRow[] = [];
  for (const result of settled) {
    if (result.status === "fulfilled") teams.push(...result.value);
  }

  teams.sort((a, b) => (b.gf ?? 0) - (a.gf ?? 0));

  return NextResponse.json({
    teams,
    contexts: contexts.map((c) => ({ label: c.label, key: c.key })),
  });
}
