require("ts-node/register/transpile-only");

const assert = require("node:assert/strict");

// unstable_cache braucht die Next-Laufzeit; für die Logik genügt ein Durchreicher.
require("next/cache").unstable_cache = (fn) => fn;

const { mannschaften } = require("../lib/clubs.ts");

const upstream = [
  { id: "1", name: "Herren I" },
  { id: "2", name: "U16 B" },
  { id: "1", name: "Herren I" },
  { id: "3", name: "U14" },
];
const ausDb = [{ id: "1", name: "Herren I" }];

// Der Upstream führt: auch Teams ohne Kader erscheinen, in seiner Reihenfolge,
// ohne Doppel. Verlinkt ist nur, was einen Kader hat.
assert.deepEqual(mannschaften(upstream, ausDb, new Set(["1"])), [
  { id: "1", name: "Herren I", verlinkt: true },
  { id: "2", name: "U16 B", verlinkt: false },
  { id: "3", name: "U14", verlinkt: false },
]);

// Fällt der Upstream aus, bleiben die Teams aus der Datenbank.
assert.deepEqual(mannschaften([], ausDb, new Set(["1"])), [
  { id: "1", name: "Herren I", verlinkt: true },
]);

assert.deepEqual(mannschaften([], [], new Set()), []);

console.log("PASS clubs");
