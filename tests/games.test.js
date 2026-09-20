require("ts-node/register/transpile-only");

const assert = require("node:assert/strict");

const { parseSwissDateTime, parseGameRows, buildRecord } = require("../lib/games.ts");

// Schweizer Schreibweise, Tag zuerst. Date.parse() läse "09.10.2026" als
// 9. Oktober oder als September - je nach Laufzeit. Deshalb von Hand.
const d = parseSwissDateTime("09.10.2026\n20:00");
assert.equal(d.toISOString(), "2026-10-09T20:00:00.000Z");
assert.equal(parseSwissDateTime("21.09.2026").toISOString(), "2026-09-21T00:00:00.000Z");
assert.equal(parseSwissDateTime("2026-10-09"), null);
assert.equal(parseSwissDateTime(""), null);

function row(datum, heim, gast, resultat, heimHervorgehoben) {
  return {
    cells: [
      { text: [datum] },
      { text: ["Halle"] },
      { text: [heim], highlight: heimHervorgehoben },
      { text: [gast] },
      { text: [resultat] },
    ],
  };
}

const parsed = parseGameRows(
  [
    row("09.10.2026\n20:00", "Zug United", "Alligator Malans", "7:4", true),
    row("16.10.2026\n18:00", "Grasshopper Club", "Zug United", "3:5", false),
    // Kommt noch: kein Resultat, darf nicht in die Datenbank.
    row("23.10.2026\n20:00", "Zug United", "SV Wiler-Ersigen", "", false),
    // Abgesagt: Upstream schreibt einen Strich statt eines Resultats.
    row("30.10.2026\n20:00", "Zug United", "Tigers Langnau", "-", false),
    // Unbrauchbares Datum.
    row("demnächst", "Zug United", "Floorball Köniz", "5:2", true),
  ],
  "2026"
);

assert.equal(parsed.length, 2, "nur gespielte Partien mit gültigem Datum");
assert.equal(parsed[0].homeName, "Zug United");
assert.equal(parsed[0].homeGoals, 7);
assert.equal(parsed[0].awayGoals, 4);
assert.equal(parsed[0].ownIsHome, true);
// Zweite Zeile: das abgefragte Team steht auswärts, die Heimzelle ist nicht
// hervorgehoben. Ohne diese Unterscheidung bekäme die falsche Seite die teamId.
assert.equal(parsed[1].ownIsHome, false);

const record = buildRecord(
  [
    { homeName: "OWN", homeGoals: 7, awayGoals: 4 }, // Heimsieg
    { homeName: "Gegner", homeGoals: 3, awayGoals: 5 }, // Auswärtssieg
    { homeName: "OWN", homeGoals: 2, awayGoals: 6 }, // Heimniederlage
    { homeName: "Gegner", homeGoals: 4, awayGoals: 4 }, // Unentschieden auswärts
  ],
  "OWN"
);

assert.equal(record.played, 4);
assert.equal(record.won, 2);
// Das Unentschieden zählt weder als Sieg noch als Niederlage.
assert.equal(record.lost, 1);
assert.equal(record.goalsFor, 7 + 5 + 2 + 4);
assert.equal(record.goalsAgainst, 4 + 3 + 6 + 4);
assert.equal(record.homePlayed, 2);
assert.equal(record.homeWon, 1);
assert.equal(record.awayPlayed, 2);
assert.equal(record.awayWon, 1);

console.log("PASS games");
