import { NextRequest, NextResponse } from "next/server";
import { currentSeason } from "../../../lib/swissunihockey";
import { getClientIp, rateLimit } from "../../../lib/rate-limit";

const BASE = "https://api-v2.swissunihockey.ch/api";
// Gemessen am 19.09.2026 über alle 50 Ligen einer Saison: parallel 3 braucht
// 6,2 s, parallel 8 noch 2,8 s, parallel 12 bringt nichts mehr.
const TEAMSTATS_CONCURRENCY = 8;

export const dynamic = "force-dynamic";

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
  rank: number | null;
  gp: number | null;
  wins: number | null;
  losses: number | null;
  gf: number | null;
  gfPerGp: number | null;
  ga: number | null;
  gaPerGp: number | null;
  gd: number | null;
  points: number | null;
}

interface TableHeader {
  text?: string;
}

interface TableRow {
  cells: Array<{ text?: string[] } | null>;
}

// Die Rangliste hat je nach Liga 12 oder 13 Spalten (mal "U", mal "SnV"/"NnV"),
// darum wird über die Spaltentitel indiziert statt über feste Positionen.
function headerIndex(headers: TableHeader[]): Map<string, number> {
  const index = new Map<string, number>();
  headers.forEach((h, i) => {
    const key = (h?.text ?? "").trim();
    if (key && !index.has(key)) index.set(key, i);
  });
  return index;
}

function parseRows(
  rows: TableRow[],
  headers: TableHeader[],
  ctx: LeagueContext
): TeamStatRow[] {
  const index = headerIndex(headers);
  const result: TeamStatRow[] = [];

  for (const row of rows) {
    const cells = row.cells ?? [];
    const text = (header: string) => {
      const i = index.get(header);
      if (i === undefined) return "";
      return cells[i]?.text?.[0]?.trim() ?? "";
    };
    const int = (header: string) => {
      const v = parseInt(text(header), 10);
      return Number.isNaN(v) ? null : v;
    };
    const ratio = (value: number | null, gp: number | null) =>
      value === null || gp === null || gp === 0
        ? null
        : Math.round((value / gp) * 100) / 100;

    const team = text("Team");
    if (!team) continue;

    // "T" enthält Tore als "198:101" - erzielt vor dem Doppelpunkt, erhalten danach.
    const [gfText, gaText] = text("T").split(":");
    const toInt = (v: string | undefined) => {
      const n = parseInt((v ?? "").trim(), 10);
      return Number.isNaN(n) ? null : n;
    };
    const gf = toInt(gfText);
    const ga = toInt(gaText);
    const gp = int("Sp");

    result.push({
      league: ctx.label,
      leagueKey: ctx.key,
      team,
      rank: int("Rg."),
      gp,
      wins: int("S"),
      losses: int("N"),
      gf,
      gfPerGp: ratio(gf, gp),
      ga,
      gaPerGp: ratio(ga, gp),
      gd: int("TD"),
      points: int("P"),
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
    if (!/^\d{4}$/.test(season)) {
      return NextResponse.json(
        { error: "season muss eine vierstellige Jahreszahl sein." },
        { status: 400 }
      );
    }
    const leagueKey = sp.get("leagueKey") || "";

    const leagueData = await apiFetch(`/leagues?season=${season}`);
    const allContexts = collectLeagueContexts(leagueData?.entries ?? []);
    const selectedContexts = leagueKey
      ? allContexts.filter((c) => c.key === leagueKey)
      : allContexts;

    const settled = await mapWithConcurrency(
      selectedContexts,
      TEAMSTATS_CONCURRENCY,
      async (ctx) => {
        const data = await apiFetch(
          `/rankings?season=${season}&league=${ctx.league}&game_class=${ctx.gameClass}`
        );
        const rows: TableRow[] = data?.data?.regions?.[0]?.rows ?? [];
        const headers: TableHeader[] = data?.data?.headers ?? [];
        return parseRows(rows, headers, ctx);
      }
    );

    const failed = settled.filter((r) => r.status === "rejected");
    if (failed.length) {
      console.error(
        `teamstats: ${failed.length}/${settled.length} Ligen fehlgeschlagen (Saison ${season})`,
        (failed[0] as PromiseRejectedResult).reason
      );
    }
    if (settled.length > 0 && failed.length === settled.length) {
      return NextResponse.json(
        { error: "Team-Statistiken sind beim Datenanbieter nicht erreichbar." },
        { status: 502 }
      );
    }

    const teams: TeamStatRow[] = [];
    for (const result of settled) {
      if (result.status === "fulfilled") teams.push(...result.value);
    }

    // Innerhalb einer Liga ist der Tabellenrang die natürliche Ordnung; über
    // mehrere Ligen hinweg ist er bedeutungslos, dort wird nach Toren sortiert.
    if (leagueKey) teams.sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));
    else teams.sort((a, b) => (b.gf ?? 0) - (a.gf ?? 0));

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
