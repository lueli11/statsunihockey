import { db } from "./db";
import {
  currentSeason,
  fetchClubs,
  fetchPlayers,
  fetchTeamsByClub,
} from "./swissunihockey";

const BASE = "https://api-v2.swissunihockey.ch/api";

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function authParam() {
  const token = process.env.SWISS_UNIHOCKEY_AUTH_TOKEN;
  if (!token) throw new Error("SWISS_UNIHOCKEY_AUTH_TOKEN ist nicht gesetzt");
  return `auth_token=${encodeURIComponent(token)}`;
}

async function apiFetch(path: string) {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${BASE}${path}${sep}${authParam()}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${path}`);
  return res.json();
}

interface LeagueDropdownEntry {
  text: string;
  set_in_context?: {
    league?: number;
    game_class?: number;
  };
  entries?: LeagueDropdownEntry[];
}

interface LeagueContext {
  label: string;
  league: number;
  gameClass: number;
}

interface PlayerUpsert {
  apiId: string;
  firstName: string;
  lastName: string;
  number: string | null;
  position: string | null;
  teamId: string | null;
  teamName: string;
  clubId: string | null;
  clubName: string;
  season: string;
  goals: number | null;
  assists: number | null;
  points: number | null;
  games: number | null;
}

// Ein Spieler kommt aus mehreren Quellen: die Topscorer-Liste kennt die Spiele,
// die Kaderliste die Position - jede lässt offen, was sie nicht weiss. Beim
// Update dürfen darum nur gefüllte Werte geschrieben werden, sonst löscht der
// zweite Durchlauf, was der erste geliefert hat.
function withoutNulls<T extends object>(values: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== null)
  ) as Partial<T>;
}

async function upsertPlayer(p: PlayerUpsert, syncedAt: Date) {
  const { apiId: _apiId, season: _season, ...updatable } = p;
  await db.player.upsert({
    where: { apiId: p.apiId },
    update: { ...withoutNulls(updatable), syncedAt },
    create: { ...p, syncedAt },
  });
}

function parsePlayerName(fullName: string) {
  const parts = fullName.split(" ");
  return {
    firstName: parts.length > 1 ? parts.slice(0, -1).join(" ") : fullName,
    lastName: parts.length > 1 ? parts[parts.length - 1] : "",
  };
}

function collectLeagueContexts(entries: LeagueDropdownEntry[]): LeagueContext[] {
  const byKey = new Map<string, LeagueContext>();

  function walk(nodes: LeagueDropdownEntry[]) {
    for (const node of nodes) {
      const league = node.set_in_context?.league;
      const gameClass = node.set_in_context?.game_class;
      if (typeof league === "number" && typeof gameClass === "number") {
        const key = `${league}:${gameClass}`;
        if (!byKey.has(key)) {
          byKey.set(key, {
            label: node.text,
            league,
            gameClass,
          });
        }
      }

      if (Array.isArray(node.entries) && node.entries.length > 0) {
        walk(node.entries);
      }
    }
  }

  walk(entries);
  return [...byKey.values()];
}

// Team-Kader Sync (wo API verfügbar)

export async function syncTeamRosters(
  season: string,
  syncedAt: Date,
  onProgress?: (msg: string) => void
): Promise<number> {
  const clubs = await fetchClubs(season);
  onProgress?.(`Kader-API: ${clubs.length} Vereine gefunden`);

  let synced = 0;

  for (const club of clubs) {
    await sleep(60);
    let teams;
    try {
      teams = await fetchTeamsByClub(club.id, season);
    } catch {
      continue;
    }

    for (const team of teams) {
      await sleep(60);
      let players;
      try {
        players = await fetchPlayers(
          team.id, team.name, club.id, club.name, season
        );
      } catch {
        continue;
      }

      for (const p of players) {
        await upsertPlayer(p, syncedAt);
        synced++;
      }
    }
  }

  return synced;
}

// Topscorer Sync für alle Ligen/Kategorien

export async function syncAllLeagueTopscorers(
  season: string,
  syncedAt: Date,
  onProgress?: (msg: string) => void
): Promise<{ synced: number; leagues: number }> {
  const leagueData = await apiFetch(`/leagues?season=${season}`);
  const leagueEntries: LeagueDropdownEntry[] = leagueData?.entries ?? [];
  const leagueContexts = collectLeagueContexts(leagueEntries);

  onProgress?.(`Topscorer: ${leagueContexts.length} Liga/Kategorie-Kombinationen gefunden`);

  let synced = 0;

  for (const context of leagueContexts) {
    await sleep(80);
    let rows: Array<{ cells: Array<{ text: string[]; link?: { ids?: number[] } }> }>;
    try {
      const data = await apiFetch(
        `/topscorers/su?season=${season}&league=${context.league}&game_class=${context.gameClass}&amount=9999`
      );
      rows = data?.data?.regions?.[0]?.rows ?? [];
    } catch {
      continue;
    }

    for (const row of rows) {
      const cells = row.cells ?? [];
      if (cells.length < 7) continue;

      const ct = (i: number) => cells[i]?.text?.[0]?.trim() ?? "";
      const ci = (i: number) => {
        const v = parseInt(ct(i));
        return isNaN(v) ? null : v;
      };

      const fullName = ct(1);
      if (!fullName) continue;

      const playerKey = String(
        cells[1]?.link?.ids?.[0] ??
          `${season}-${context.league}-${context.gameClass}-${fullName}`
      );
      const teamId = String(cells[2]?.link?.ids?.[0] ?? "");
      const { firstName, lastName } = parsePlayerName(fullName);
      const teamOrClub = ct(2);

      await upsertPlayer(
        {
          apiId: `ps-${season}-${playerKey}`,
          firstName,
          lastName,
          number: null,
          position: null,
          teamId: teamId || null,
          teamName: `${context.label} ${season}/${parseInt(season) + 1}`,
          clubId: null,
          clubName: teamOrClub || context.label,
          season,
          games: ci(3),
          goals: ci(4),
          assists: ci(5),
          points: ci(6),
        },
        syncedAt
      );
      synced++;
    }

    onProgress?.(
      `Topscorer ${context.label} (league=${context.league}, class=${context.gameClass}): ${rows.length} Zeilen`
    );
  }

  return { synced, leagues: leagueContexts.length };
}

// Der Altbestand trägt noch die Formen, die der Upstream früher geliefert hat.
// Neue Werte werden schon beim Einlesen normalisiert, aber "Nicht bekannt" wird
// dabei zu null und ein null-Wert überschreibt beim Upsert nichts mehr - ohne
// diesen Durchgang bliebe der alte Wert für immer stehen.
async function normalizeStoredPositions(): Promise<void> {
  await db.player.updateMany({
    where: { position: "Stürmerin" },
    data: { position: "Stürmer" },
  });
  await db.player.updateMany({
    where: { position: "Verteidigerin" },
    data: { position: "Verteidiger" },
  });
  await db.player.updateMany({
    where: { position: "Nicht bekannt" },
    data: { position: null },
  });
}

// Bis zum 18.09.2026 war die apiId saisonlos ("player-<id>"), ein Spieler hatte
// also genau einen Datensatz. Beim Saisonwechsel überschrieb der Sync damit die
// Zahlen der Vorsaison, während das season-Feld auf dem alten Wert stehenblieb.
// Diese Umschreibung hebt den Altbestand auf das neue Schema; sie läuft vor dem
// ersten Schreibvorgang und ist danach ein No-Op, weil kein "player-%" mehr übrig
// ist. Eine Kollision ist ausgeschlossen: die alten apiId sind eindeutig, und
// season unterscheidet zwei Zeilen mit gleichem Rest.
async function migrateLegacyApiIds(): Promise<number> {
  return db.$executeRaw`
    UPDATE "Player"
    SET "apiId" = 'ps-' || "season" || '-' || substring("apiId" from 8)
    WHERE "apiId" LIKE 'player-%'
  `;
}

async function cleanupStaleSeason(season: string, syncedAt: Date): Promise<number> {
  const deleted = await db.player.deleteMany({
    where: {
      season,
      syncedAt: { lt: syncedAt },
    },
  });
  return deleted.count;
}

// Vollständiger inkrementeller Sync

export async function runFullSync(
  options?: { season?: string; onProgress?: (msg: string) => void }
): Promise<{
  season: string;
  topScorers: number;
  teamRosters: number;
  leagueContexts: number;
  deleted: number;
  total: number;
}> {
  if (!process.env.SWISS_UNIHOCKEY_AUTH_TOKEN) {
    throw new Error(
      "SWISS_UNIHOCKEY_AUTH_TOKEN ist nicht gesetzt. API-Key bei it@swissunihockey.ch beantragen."
    );
  }

  const syncedAt = new Date();
  const season = options?.season ?? currentSeason();
  const onProgress = options?.onProgress;

  onProgress?.(`Sync gestartet - Saison ${season}, syncedAt=${syncedAt.toISOString()}`);

  const migrated = await migrateLegacyApiIds();
  if (migrated > 0) {
    onProgress?.(`${migrated} Datensätze auf das saisonbezogene apiId-Schema gehoben`);
  }

  const topScorersResult = await syncAllLeagueTopscorers(season, syncedAt, onProgress);
  const teamRosters = await syncTeamRosters(season, syncedAt, onProgress);
  const deleted = await cleanupStaleSeason(season, syncedAt);
  await normalizeStoredPositions();

  onProgress?.(
    `Saison ${season}: ${topScorersResult.synced} Topscorer + ${teamRosters} Kader, ${deleted} veraltet entfernt`
  );

  return {
    season,
    topScorers: topScorersResult.synced,
    teamRosters,
    leagueContexts: topScorersResult.leagues,
    deleted,
    total: topScorersResult.synced + teamRosters,
  };
}

export const syncApi = {
  runFullSync,
};
