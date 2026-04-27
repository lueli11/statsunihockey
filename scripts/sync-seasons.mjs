import { runFullSync } from "../lib/sync.ts";

const seasons = ["2025", "2024", "2023"];

for (const season of seasons) {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`Starte Sync für Saison ${season}...`);
  console.log("=".repeat(60));

  try {
    const result = await runFullSync({
      season,
      onProgress: (msg) => console.log(`  [${season}] ${msg}`),
    });
    console.log(`\nSaison ${season} fertig:`);
    console.log(`  Topscorer:   ${result.topScorers}`);
    console.log(`  Kader:       ${result.teamRosters}`);
    console.log(`  Total:       ${result.total}`);
    console.log(`  Gelöscht:    ${result.deleted}`);
  } catch (err) {
    console.error(`\nFehler bei Saison ${season}:`, err.message);
  }
}

console.log("\nAlle Saisons synchronisiert.");
