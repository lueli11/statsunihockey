// Scrapes Vereinshistory from unihockeystats.ch for all players in DB.
// Usage: node scripts/scrape-club-history.mjs [--force]
//   --force  Re-scrape players that already have ClubHistory entries

import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const BASE = "https://unihockeystats.ch/player.php?player_id=";
const DELAY_MS = 250;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function extractSwissId(apiId) {
  // Altformat "player-<id>" und seit dem 18.09.2026 "ps-<saison>-<id>".
  const m = apiId.match(/^(?:player-|ps-\d{4}-)(\d+)(?:-\d{4})?$/);
  return m ? m[1] : null;
}

function stripTags(html) {
  return html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim();
}

function parseClubHistory(html) {
  // Find the Vereinshistory section
  const markerIdx = html.indexOf("Vereinshistory");
  if (markerIdx === -1) return [];

  const tableStart = html.lastIndexOf("<table", markerIdx);
  const tableEnd = html.indexOf("</table>", markerIdx);
  if (tableStart === -1 || tableEnd === -1) return [];

  const tableHtml = html.substring(tableStart, tableEnd);

  // Split into <tr> blocks, skip the two header rows (title + column headers)
  const trBlocks = tableHtml.split(/<tr[\s>]/).slice(3);

  const entries = [];
  let currentSeason = "";
  let currentClub = "";
  let seasonRowsLeft = 0;

  for (const block of trBlocks) {
    // Extract all <td> contents
    const tds = [...block.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) =>
      m[1]
    );

    if (tds.length === 5) {
      // Full row: season, club (img), team, games, points
      seasonRowsLeft = parseInt(
        block.match(/rowspan="(\d+)"/)?.[1] ?? "1"
      ) - 1;
      currentSeason = stripTags(tds[0]);
      const altMatch = tds[1].match(/alt="([^"]+)"/);
      currentClub = altMatch ? altMatch[1] : stripTags(tds[1]);
      const team = stripTags(tds[2]);
      const games = parseInt(stripTags(tds[3])) || null;
      const points = parseInt(stripTags(tds[4])) || null;
      if (currentSeason && team) entries.push({ season: currentSeason, club: currentClub, team, games, points });
    } else if (tds.length === 3 && seasonRowsLeft > 0) {
      // Continuation row (rowspan): reuse season + club
      seasonRowsLeft--;
      const team = stripTags(tds[0]);
      const games = parseInt(stripTags(tds[1])) || null;
      const points = parseInt(stripTags(tds[2])) || null;
      if (team) entries.push({ season: currentSeason, club: currentClub, team, games, points });
    }
  }

  return entries;
}

async function scrapePlayer(swissId) {
  const res = await fetch(`${BASE}${swissId}`, {
    headers: { "User-Agent": "statsunihockey.ch research bot" },
  });
  if (!res.ok) return null;
  const html = await res.text();
  return parseClubHistory(html);
}

async function main() {
  const force = process.argv.includes("--force");

  // Get all unique swissIds from DB
  const players = await db.player.findMany({
    select: { apiId: true },
    distinct: ["apiId"],
  });

  const swissIds = [
    ...new Set(
      players.map((p) => extractSwissId(p.apiId)).filter(Boolean)
    ),
  ];

  console.log(`${swissIds.length} eindeutige Spieler gefunden.`);

  if (!force) {
    const existing = await db.clubHistory.findMany({
      select: { swissId: true },
      distinct: ["swissId"],
    });
    const existingSet = new Set(existing.map((e) => e.swissId));
    const toScrape = swissIds.filter((id) => !existingSet.has(id));
    console.log(
      `${existingSet.size} bereits gescrapt, ${toScrape.length} neu. (--force zum Neustart aller)`
    );
    return runScrape(toScrape);
  }

  return runScrape(swissIds);
}

async function runScrape(swissIds) {
  let ok = 0, notFound = 0, errors = 0;

  for (let i = 0; i < swissIds.length; i++) {
    const swissId = swissIds[i];
    process.stdout.write(`[${i + 1}/${swissIds.length}] ${swissId} ... `);

    try {
      await sleep(DELAY_MS);
      const entries = await scrapePlayer(swissId);

      if (entries === null) {
        process.stdout.write("HTTP-Fehler\n");
        errors++;
        continue;
      }

      if (entries.length === 0) {
        process.stdout.write("keine Daten\n");
        notFound++;
        continue;
      }

      for (const entry of entries) {
        await db.clubHistory.upsert({
          where: {
            swissId_season_team: {
              swissId,
              season: entry.season,
              team: entry.team,
            },
          },
          update: { club: entry.club, games: entry.games, points: entry.points },
          create: { swissId, ...entry },
        });
      }

      process.stdout.write(`${entries.length} Einträge\n`);
      ok++;
    } catch (err) {
      process.stdout.write(`Fehler: ${err.message}\n`);
      errors++;
    }
  }

  console.log(`\nFertig: ${ok} gescrapt, ${notFound} keine Daten, ${errors} Fehler.`);
  await db.$disconnect();
}

main().catch((err) => {
  console.error(err);
  db.$disconnect();
  process.exit(1);
});
