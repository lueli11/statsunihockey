import { runFullSync } from "../lib/sync";

const seasons = ["2025", "2024", "2023"];

async function main() {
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
      console.error(`\nFehler bei Saison ${season}:`, (err as Error).message);
    }
  }
  console.log("\nAlle Saisons synchronisiert.");
}

main();
