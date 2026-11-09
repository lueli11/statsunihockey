/**
 * Einmaliger historischer Import der Lizenzhistory von unihockeystats.ch.
 * Verwendung: node scripts/scrape-licenses.mjs
 *
 * Liest alle Spieler-IDs aus der DB, scrapt die Lizenzhistory pro Spieler
 * von unihockeystats.ch und speichert sie in der PlayerLicense-Tabelle.
 */

import { readFileSync } from "fs";
import { resolve } from "path";
import pg from "../node_modules/pg/lib/index.js";

const { Pool } = pg;

const envContent = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
const env = {};
for (const line of envContent.split(/\r?\n/)) {
  const m = line.match(/^([^#=]+)=["']?(.+?)["']?\s*$/);
  if (m) env[m[1].trim()] = m[2].trim();
}

const pool = new Pool({ connectionString: env["DATABASE_URL"], max: 3, idleTimeoutMillis: 30000, keepAlive: true });
pool.on("error", (err) => console.error("Pool error:", err.message));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseLicenses(html) {
  const idx = html.indexOf("Lizenzhistory");
  if (idx < 0) return [];

  // "Lizenzhistory" is inside the <table>, so search backwards
  const tStart = html.lastIndexOf("<table", idx);
  const tEnd   = html.indexOf("</table>", tStart);
  if (tStart < 0 || tEnd < 0) return [];

  const table = html.slice(tStart, tEnd + 8);
  const results = [];

  // Match each data row (3 <td> cells)
  const rowRe = /<tr[^>]*>[\s\S]*?<td[^>]*>([\s\S]*?)<\/td>[\s\S]*?<td[^>]*>([\s\S]*?)<\/td>[\s\S]*?<td[^>]*>([\s\S]*?)<\/td>[\s\S]*?<\/tr>/g;
  for (const m of table.matchAll(rowRe)) {
    const season  = m[1].replace(/<[^>]+>/g, "").trim();
    const license = m[2].replace(/<[^>]+>/g, "").trim();
    const art     = m[3].replace(/<[^>]+>/g, "").trim();
    if (/^\d{4}$/.test(season) && license) {
      results.push({ season, license, art });
    }
  }
  return results;
}

// Alle eindeutigen numerischen Swiss-IDs aus der DB holen
const { rows } = await pool.query(
  // Seit dem 18.09.2026 heisst die apiId "ps-<saison>-<id>"; das Muster
  // "^player-" fand danach still 0 Spieler. swissId füllt der Sync.
  `SELECT DISTINCT "swissId" FROM "Player" WHERE "swissId" IS NOT NULL`
);
const swissIds = rows.map((r) => r.swissId).filter(Boolean);

console.log(`${swissIds.length} Spieler gefunden. Starte Scraping von unihockeystats.ch...\n`);

let scraped = 0, skipped = 0, totalLicenses = 0;

for (let i = 0; i < swissIds.length; i++) {
  const swissId = swissIds[i];
  await sleep(150); // Höfliche Rate

  try {
    const res = await fetch(`https://unihockeystats.ch/player.php?player_id=${swissId}`, {
      headers: { "User-Agent": "statsunihockey.ch research bot (+https://statsunihockey.ch)" },
    });

    if (!res.ok) { skipped++; continue; }

    const html = await res.text();
    const licenses = parseLicenses(html);

    if (licenses.length === 0) { skipped++; continue; }

    for (const lic of licenses) {
      await pool.query(
        `INSERT INTO "PlayerLicense" ("swissId","season","license","art")
         VALUES ($1,$2,$3,$4)
         ON CONFLICT ("swissId","season") DO UPDATE SET "license"=$3,"art"=$4`,
        [swissId, lic.season, lic.license, lic.art]
      );
      totalLicenses++;
    }
    scraped++;
  } catch {
    skipped++;
  }

  if ((i + 1) % 250 === 0 || i + 1 === swissIds.length) {
    console.log(`  ${i + 1}/${swissIds.length} Spieler | ${totalLicenses} Lizenzen gespeichert`);
  }
}

await pool.end();
console.log(`\n✓ ${scraped} Spieler gescrapt, ${totalLicenses} Lizenzen importiert, ${skipped} ohne Daten.`);
