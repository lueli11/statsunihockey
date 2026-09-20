require("ts-node/register/transpile-only");

const assert = require("node:assert/strict");

const { extractSwissId, previousSeason, apiIdFor } = require("../lib/player-id.ts");
const { formatStand } = require("../app/components/DataNote.tsx");

// extractSwissId hat schon einmal stillschweigend aufgehört zu greifen und
// damit Jahrgang, Grösse und Statistik von jedem Profil entfernt. Die beiden
// Altformate müssen deshalb mitgeprüft bleiben.
assert.equal(extractSwissId("ps-2025-12345"), "12345");
assert.equal(extractSwissId("player-12345"), "12345");
assert.equal(extractSwissId("player-12345-2024"), "12345");
assert.equal(extractSwissId("ps-2025-12345-2024"), "12345");
assert.equal(extractSwissId("12345"), null);
assert.equal(extractSwissId("team-7-Meier"), null);
assert.equal(extractSwissId(""), null);

assert.equal(previousSeason("2025"), "2024");
assert.equal(previousSeason("2020"), "2019");
assert.equal(previousSeason("keine"), null);

// Hin und zurück: die apiId der Vorsaison muss dieselbe Person treffen.
const swissId = extractSwissId("ps-2025-12345");
assert.equal(apiIdFor(previousSeason("2025"), swissId), "ps-2024-12345");
assert.equal(extractSwissId(apiIdFor("2024", swissId)), swissId);

// Feste Zeitzone: der Container läuft auf UTC, angezeigt wird Schweizer Zeit.
// 02:12 UTC am 20.09. ist dort 04:12 - genau die Stunde, in der der Sync läuft.
assert.equal(formatStand("2026-09-20T02:12:44.000Z"), "20.09.2026, 04:12");
assert.equal(formatStand(new Date("2026-09-20T02:12:44.000Z")), "20.09.2026, 04:12");
assert.equal(formatStand("kein Datum"), null);

console.log("PASS player-id + formatStand");
