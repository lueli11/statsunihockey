/**
 * Vollständiger historischer Sync (CLI).
 * Verwendung:
 *   node scripts/sync.mjs              → alle Ligen, Saisons 2020–aktuell
 *   node scripts/sync.mjs --season=2023 → nur eine bestimmte Saison
 *   node scripts/sync.mjs --clean       → Tabelle leeren, dann sync
 */

import { readFileSync } from "fs";
import { resolve } from "path";
import pg from "../node_modules/pg/lib/index.js";

const { Pool } = pg;

// .env.local laden
const envContent = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
const env = {};
for (const line of envContent.split(/\r?\n/)) {
  const m = line.match(/^([^#=]+)=["']?(.+?)["']?\s*$/);
  if (m) env[m[1].trim()] = m[2].trim();
}

const AUTH_TOKEN = env["SWISS_UNIHOCKEY_AUTH_TOKEN"];
const DB_URL = env["DATABASE_URL"];
if (!AUTH_TOKEN) throw new Error("SWISS_UNIHOCKEY_AUTH_TOKEN fehlt in .env.local");

const pool = new Pool({ connectionString: DB_URL, max: 3, idleTimeoutMillis: 30000, keepAlive: true });
pool.on("error", (err) => console.error("Pool idle client error:", err.message));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Hält die DB-Connection aktiv – verhindert "terminating connection due to administrator command"
let _lastPing = Date.now();
async function ping() {
  if (Date.now() - _lastPing > 20000) {
    await pool.query("SELECT 1");
    _lastPing = Date.now();
  }
}

const BASE = "https://api-v2.swissunihockey.ch";
async function apiGet(path, retries = 3) {
  const sep = path.includes("?") ? "&" : "?";
  const url = `${BASE}${path}${sep}auth_token=${encodeURIComponent(AUTH_TOKEN)}`;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url);
      if (res.status === 429) { await sleep(2000 * (i + 1)); continue; }
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${path}`);
      return await res.json();
    } catch (e) {
      if (i === retries - 1) throw e;
      await sleep(500 * (i + 1));
    }
  }
}

// CLI-Argumente
const args = process.argv.slice(2);
const cleanFlag = args.includes("--clean");
const seasonArg = args.find((a) => a.startsWith("--season="))?.split("=")[1];

// Saison-Bereich
const now = new Date();
const CURRENT_SEASON = String(now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1);
const START_YEAR = 2020;

const seasons = seasonArg
  ? [seasonArg]
  : Array.from({ length: parseInt(CURRENT_SEASON) - START_YEAR + 1 }, (_, i) =>
      String(START_YEAR + i)
    );

const SYNCED_AT = new Date();

console.log(`Swiss Unihockey Sync – Saisons ${seasons[0]}–${seasons[seasons.length - 1]}`);
console.log(`Start: ${SYNCED_AT.toISOString()}\n`);

// Tabelle leeren falls --clean
if (cleanFlag) {
  await pool.query(`DELETE FROM "Player"`);
  console.log("Tabelle geleert (--clean).\n");
}

// ── Upsert ────────────────────────────────────────────────────────────────────
// COALESCE: bestehende Werte bleiben erhalten wenn neuer Wert null ist.
// So ergänzen sich Topscorer-Daten (games, stats) und Kader-Daten (number, position).

async function upsert(p) {
  await ping();
  await pool.query(
    `INSERT INTO "Player"
       ("apiId","firstName","lastName","number","position","teamId","teamName","clubId","clubName","season","goals","assists","points","games","syncedAt")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     ON CONFLICT ("apiId") DO UPDATE SET
       "firstName"=$2,
       "lastName"=$3,
       "number"=COALESCE($4, "Player"."number"),
       "position"=COALESCE($5, "Player"."position"),
       "teamId"=$6,
       "teamName"=$7,
       "clubId"=COALESCE($8, "Player"."clubId"),
       "clubName"=$9,
       "season"=$10,
       "goals"=COALESCE($11, "Player"."goals"),
       "assists"=COALESCE($12, "Player"."assists"),
       "points"=COALESCE($13, "Player"."points"),
       "games"=COALESCE($14, "Player"."games"),
       "syncedAt"=$15`,
    [
      p.apiId, p.firstName, p.lastName, p.number, p.position,
      p.teamId, p.teamName, p.clubId, p.clubName, p.season,
      p.goals, p.assists, p.points, p.games, SYNCED_AT,
    ]
  );
}

// ── Hilfsfunktionen ───────────────────────────────────────────────────────────

function parseName(fullName) {
  const parts = fullName.trim().split(" ");
  return {
    firstName: parts.length > 1 ? parts.slice(0, -1).join(" ") : fullName,
    lastName: parts.length > 1 ? parts[parts.length - 1] : "",
  };
}

// Alle league/game_class-Kombinationen aus dem verschachtelten Liga-Dropdown sammeln
function collectLeagueContexts(entries) {
  const byKey = new Map();
  function walk(nodes) {
    for (const node of nodes) {
      const league = node.set_in_context?.league;
      const gameClass = node.set_in_context?.game_class;
      if (typeof league === "number" && typeof gameClass === "number") {
        const key = `${league}:${gameClass}`;
        if (!byKey.has(key)) byKey.set(key, { label: node.text, league, gameClass });
      }
      if (Array.isArray(node.entries) && node.entries.length > 0) walk(node.entries);
    }
  }
  walk(entries);
  return [...byKey.values()];
}

// ── Topscorer-Sync ────────────────────────────────────────────────────────────
// Holt alle Ligen einer Saison aus dem API-Dropdown und lädt Topscorer.
// Deckt alle Alters- und Leistungsklassen ab (NLA, NLB, 1. Liga, U18, U16, U14, ...).

async function syncTopscorers(season) {
  let leagueData;
  try {
    leagueData = await apiGet(`/api/leagues?season=${season}`);
  } catch {
    console.log(`  Saison ${season}: Ligen nicht abrufbar, übersprungen.`);
    return 0;
  }

  const contexts = collectLeagueContexts(leagueData?.entries ?? []);
  console.log(`  ${contexts.length} Liga/Kategorie-Kombinationen gefunden`);

  let synced = 0;

  for (const ctx of contexts) {
    await sleep(80);
    let rows = [];
    try {
      const data = await apiGet(
        `/api/topscorers/su?season=${season}&league=${ctx.league}&game_class=${ctx.gameClass}&amount=100000`
      );
      rows = data?.data?.regions?.[0]?.rows ?? [];
    } catch {
      continue;
    }

    for (const row of rows) {
      const cells = row.cells ?? [];
      if (cells.length < 7) continue;

      const ct = (i) => cells[i]?.text?.[0]?.trim() ?? "";
      const ci = (i) => { const v = parseInt(ct(i)); return isNaN(v) ? null : v; };

      const fullName = ct(1);
      if (!fullName) continue;

      const rawId = cells[1]?.link?.ids?.[0];
      const apiId = rawId
        ? `player-${rawId}-${season}`
        : `player-ts-${season}-${ctx.league}-${ctx.gameClass}-${fullName.replace(/\s+/g, "_")}`;

      const teamRawId = cells[2]?.link?.ids?.[0];
      const { firstName, lastName } = parseName(fullName);

      await upsert({
        apiId,
        firstName, lastName,
        number: null,
        position: null,
        teamId: teamRawId ? String(teamRawId) : null,
        teamName: `${ctx.label} ${season}/${parseInt(season) + 1}`,
        clubId: null,
        clubName: ct(2),
        season,
        games: ci(3), goals: ci(4), assists: ci(5), points: ci(6),
      });
      synced++;
    }
  }

  return synced;
}

// ── Kader-Sync ────────────────────────────────────────────────────────────────
// Holt alle Vereine und ihre Teamkader – ergänzt Nummer und Position
// für Spieler die bereits via Topscorer-Sync vorhanden sind (COALESCE).

async function syncRosters(season) {
  let clubData;
  try {
    clubData = await apiGet(`/api/clubs?season=${season}`);
  } catch {
    return 0;
  }

  const clubs = (clubData.entries ?? [])
    .filter((e) => e.set_in_context?.club_id)
    .map((e) => ({ id: String(e.set_in_context.club_id), name: e.text }));

  let synced = 0;

  for (const club of clubs) {
    await sleep(60);

    let teams = [];
    try {
      const td = await apiGet(`/api/teams?mode=by_club&season=${season}&club_id=${club.id}`);
      teams = (td.entries ?? [])
        .filter((e) => e.set_in_context?.team_id)
        .map((e) => ({ id: String(e.set_in_context.team_id), name: e.text }));
    } catch {
      continue;
    }

    for (const team of teams) {
      await sleep(60);

      let rows = [];
      try {
        const pd = await apiGet(`/api/teams/${team.id}/players`);
        rows = pd?.data?.regions?.[0]?.rows ?? [];
      } catch {
        continue;
      }

      for (const row of rows) {
        const cells = row.cells ?? [];
        if (cells.length < 3) continue;

        const ct = (i) => cells[i]?.text?.[0]?.trim() ?? "";
        const ci = (i) => { const v = parseInt(ct(i)); return isNaN(v) ? null : v; };

        const fullName = ct(2);
        if (!fullName) continue;

        const rawId = cells[2]?.link?.ids?.[0];
        const apiId = rawId
          ? `player-${rawId}-${season}`
          : `player-roster-${season}-${team.id}-${fullName.replace(/\s+/g, "_")}`;

        const { firstName, lastName } = parseName(fullName);

        await upsert({
          apiId,
          firstName, lastName,
          number: ct(0) || null,
          position: ct(1) || null,
          teamId: team.id,
          teamName: team.name,
          clubId: club.id,
          clubName: club.name,
          season,
          goals: ci(4), assists: ci(5), points: ci(6),
          games: null,
        });
        synced++;
      }
    }
  }

  return synced;
}

// ── Lizenz-Sync (ab jetzt, via v2-API) ───────────────────────────────────────

async function syncLicenses() {
  const { rows: idRows } = await pool.query(
    `SELECT DISTINCT (regexp_match("apiId", '^player-(\\d+)'))[1] AS "swissId"
     FROM "Player" WHERE "apiId" ~ '^player-[0-9]'`
  );
  const ids = idRows.map((r) => r.swissId).filter(Boolean);
  console.log(`\nLizenzen: ${ids.length} Spieler, Saison ${CURRENT_SEASON}...`);

  let synced = 0;
  for (let i = 0; i < ids.length; i++) {
    const swissId = ids[i];
    await sleep(100);
    try {
      const data = await apiGet(`/api/players/${swissId}`);
      const cells = data?.data?.regions?.[0]?.rows?.[0]?.cells ?? [];
      const license = cells[7]?.text?.[0]?.trim() ?? "";
      if (license && license !== "-") {
        await pool.query(
          `INSERT INTO "PlayerLicense" ("swissId","season","license","art")
           VALUES ($1,$2,$3,'')
           ON CONFLICT ("swissId","season") DO UPDATE SET "license"=$3`,
          [swissId, CURRENT_SEASON, license]
        );
        synced++;
      }
    } catch { /* ignore */ }
    if ((i + 1) % 500 === 0) console.log(`  ${i + 1}/${ids.length}...`);
  }
  console.log(`Lizenzen: ${synced}/${ids.length} für Saison ${CURRENT_SEASON} gespeichert.`);
}

// ── Hauptprogramm ─────────────────────────────────────────────────────────────

if (args.includes("licenses")) {
  await syncLicenses();
  await pool.end();
  process.exit(0);
}

let totalTopscorers = 0;
let totalRosters = 0;

for (const season of seasons) {
  console.log(`\n── Saison ${season} ──────────────────────────`);

  const t = await syncTopscorers(season);
  console.log(`  Topscorer: ${t} Spieler`);
  totalTopscorers += t;

  const r = await syncRosters(season);
  console.log(`  Kader:     ${r} Spieler`);
  totalRosters += r;
}

// Veraltete Einträge der aktuellen Saison entfernen (Spieler die nicht mehr aktiv sind)
if (!seasonArg) {
  const { rowCount } = await pool.query(
    `DELETE FROM "Player" WHERE season=$1 AND "syncedAt" < $2`,
    [CURRENT_SEASON, SYNCED_AT]
  );
  if (rowCount > 0) console.log(`\nAktuelle Saison: ${rowCount} veraltete Einträge entfernt.`);
}

await pool.end();

const total = totalTopscorers + totalRosters;
console.log(`\n✓ Fertig: ${totalTopscorers} Topscorer + ${totalRosters} Kader = ${total} Einträge total.`);
