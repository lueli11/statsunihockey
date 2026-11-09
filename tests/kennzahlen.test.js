require("ts-node/register/transpile-only");

const assert = require("node:assert/strict");

const {
  MIN_SPIELE_FUER_SCHNITT,
  punkteProSpiel,
  torAnteil,
  perzentil,
  altersbild,
  karriere,
  werdegang,
  topLiga,
} = require("../lib/kennzahlen.ts");

// P/Spiel: unterhalb der Mindestspielzahl gibt es bewusst keinen Wert, sonst
// führt ein Hattrick aus einem einzigen Spiel die Rangliste an.
assert.equal(punkteProSpiel(30, 12), 2.5);
assert.equal(punkteProSpiel(9, MIN_SPIELE_FUER_SCHNITT), 1.125);
assert.equal(punkteProSpiel(3, 1), null);
assert.equal(punkteProSpiel(3, MIN_SPIELE_FUER_SCHNITT - 1), null);
// games fehlt bei vielen Spielern - das darf keine Division durch null geben.
assert.equal(punkteProSpiel(30, null), null);
assert.equal(punkteProSpiel(null, 20), null);
assert.equal(punkteProSpiel(0, 20), 0);

assert.equal(torAnteil(30, 10), 0.75);
assert.equal(torAnteil(0, 10), 0);
// Ein Torhüter mit 0 Toren und 0 Assists hat kein Verhältnis, nicht 0/0.
assert.equal(torAnteil(0, 0), null);
assert.equal(torAnteil(null, 5), null);

// Wer in einer Gruppe von 101 genau 94 hinter sich lässt, liegt bei 94 %.
assert.equal(perzentil(94, 101), 94);
assert.equal(perzentil(0, 50), 0);
assert.equal(perzentil(49, 50), 100);
// Eine Gruppe aus einer Person hat kein Perzentil.
assert.equal(perzentil(0, 1), null);
assert.equal(perzentil(0, 0), null);

// Alter zum Stichjahr der Saison, nicht zum heutigen Datum - ein Kader von
// 2021 darf nicht mit jedem Jahr mitaltern.
const alter = altersbild([2000, 1995, 2005, null], "2025");
assert.equal(alter.erfasst, 3);
assert.equal(alter.ohneJahrgang, 1);
assert.equal(alter.juengster, 20);
assert.equal(alter.aeltester, 30);
assert.equal(alter.schnitt, (25 + 30 + 20) / 3);
// Unsinnige Jahrgänge fliegen raus, statt den Schnitt zu verderben.
assert.equal(altersbild([1800, 2050], "2025"), null);
assert.equal(altersbild([null, null], "2025"), null);
assert.equal(altersbild([2000], "keine"), null);

const k = karriere([
  { season: "2023", games: 36, goals: 40, assists: 55, points: 95 },
  { season: "2024", games: 30, goals: 20, assists: 20, points: 40 },
  // Saison ohne erfasste Spielzahl: zählt als Saison, addiert bei games nichts.
  { season: "2025", games: null, goals: 5, assists: 5, points: 10 },
]);
assert.equal(k.saisons, 3);
assert.equal(k.games, 66);
assert.equal(k.points, 145);
assert.equal(k.goals, 65);
assert.equal(karriere([]), null);
// Zwei Ligen in einer Saison sind zwei Zeilen, aber eine Saison.
const parallel = karriere([
  { season: "2024", games: 10, goals: 5, assists: 5, points: 10 },
  { season: "2024", games: 4, goals: 1, assists: 0, points: 1 },
]);
assert.equal(parallel.saisons, 1);
assert.equal(parallel.games, 14);

// Aufeinanderfolgende Saisons in derselben Liga werden zu einem Abschnitt.
const weg = werdegang([
  { season: "2023", league: "L-UPL" },
  { season: "2021", league: "NLB" },
  { season: "2020", league: "NLB" },
  { season: "2024", league: "L-UPL" },
  { season: "2022", league: "NLB" },
  { season: "2025", league: "" },
]);
assert.deepEqual(weg, [
  { von: "2020", bis: "2022", league: "NLB" },
  { von: "2023", bis: "2024", league: "L-UPL" },
]);

// Rückkehr in eine frühere Liga ist ein eigener Abschnitt, kein Zusammenfall.
assert.deepEqual(
  werdegang([
    { season: "2020", league: "NLA" },
    { season: "2021", league: "NLB" },
    { season: "2022", league: "NLA" },
  ]),
  [
    { von: "2020", bis: "2020", league: "NLA" },
    { von: "2021", bis: "2021", league: "NLB" },
    { von: "2022", bis: "2022", league: "NLA" },
  ]
);

// Parallele Ligen in einer Saison: die fortgesetzte Liga bleibt ein Abschnitt,
// unabhängig von der Reihenfolge der Zeilen.
for (const zeilen of [
  [
    { season: "2020", league: "NLA" },
    { season: "2020", league: "U21" },
    { season: "2021", league: "NLA" },
  ],
  [
    { season: "2021", league: "NLA" },
    { season: "2020", league: "U21" },
    { season: "2020", league: "NLA" },
  ],
]) {
  assert.deepEqual(werdegang(zeilen), [
    { von: "2020", bis: "2020", league: "U21" },
    { von: "2020", bis: "2021", league: "NLA" },
  ]);
}
// Eine Liga, die weiterläuft, wird nicht von der parallelen unterbrochen.
assert.deepEqual(
  werdegang([
    { season: "2019", league: "U21" },
    { season: "2020", league: "U21" },
    { season: "2020", league: "NLB" },
  ]),
  [
    { von: "2019", bis: "2020", league: "U21" },
    { von: "2020", bis: "2020", league: "NLB" },
  ]
);
// Doppelte Zeilen (Vereinswechsel in der Saison) ergeben keinen zweiten Abschnitt.
assert.deepEqual(
  werdegang([
    { season: "2020", league: "NLB" },
    { season: "2020", league: "NLB" },
  ]),
  [{ von: "2020", bis: "2020", league: "NLB" }]
);

// Standardliga: L-UPL, vor ihrer Einführung die NLA, ohne Saison keine.
const ligen = [
  { wert: "1:11", label: "Herren NLA", gruppe: "Herren", seasons: ["2020", "2021"] },
  { wert: "24:11", label: "Herren L-UPL", gruppe: "Herren", seasons: ["2022", "2026"] },
];
assert.equal(topLiga(ligen, "2026"), "24:11");
assert.equal(topLiga(ligen, "2020"), "1:11");
assert.equal(topLiga(ligen, "2019"), "");
assert.equal(topLiga(ligen, ""), "");

console.log("PASS kennzahlen");
