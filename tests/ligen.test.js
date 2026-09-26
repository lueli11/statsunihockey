require("ts-node/register/transpile-only");

const assert = require("node:assert/strict");

// unstable_cache braucht die Next-Laufzeit; für den Parser genügt ein Durchreicher.
require("next/cache").unstable_cache = (fn) => fn;

const { parseTabelle, ligaName, ligaGruppe } = require("../lib/ligen.ts");

function tabelle(header, zeilen) {
  return {
    data: {
      headers: header.map((text) => ({ text })),
      regions: [
        {
          rows: zeilen.map(([id, ...zellen]) => ({
            data: id ? { team: { id } } : undefined,
            cells: zellen.map((t) => ({ text: [t] })),
          })),
        },
      ],
    },
  };
}

// Die zweite Spalte ist beim Upstream das Logo ohne Titel - sie darf die
// Zuordnung nicht verschieben, deshalb wird über die Spaltentitel indiziert.
const t = parseTabelle(
  tabelle(
    ["Rg.", "", "Team", "Sp", "SoW", "S", "SnV", "NnV", "N", "T", "TD", "PQ", "P"],
    [
      [429561, "1", "", "UHC Thun", "22", "0", "17", "2", "1", "2", "140:80", "60", "2.5", "56"],
      [null, "2", "", "Ohne ID", "22", "0", "10", "0", "0", "12", "90:95", "-5", "1.4", "30"],
      [null, "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ]
  ),
  "Gruppe 1"
);

assert.equal(t.gruppe, "Gruppe 1");
assert.deepEqual(t.spalten, ["Sp", "S", "SnV", "NnV", "N", "T", "TD", "P"], "U fehlt in dieser Liga und wird nicht angezeigt");
assert.equal(t.zeilen.length, 2, "Zeile ohne Teamnamen fällt weg");
assert.equal(t.zeilen[0].team, "UHC Thun");
assert.equal(t.zeilen[0].teamId, "429561", "Team-ID aus row.data, als String wie Player.teamId");
assert.equal(t.zeilen[0].werte.T, "140:80");
assert.equal(t.zeilen[0].werte.P, "56");
assert.equal(t.zeilen[1].teamId, null);

// Kleinfeld trägt beim Upstream denselben Namen wie Grossfeld.
assert.equal(ligaName("Herren 1. Liga", 11), "Herren 1. Liga");
assert.equal(ligaName("Herren 1. Liga", 12), "Herren 1. Liga (Kleinfeld)");
assert.equal(ligaName("Damen 2. Liga", 22), "Damen 2. Liga (Kleinfeld)");
assert.equal(ligaName("Junioren U21 A", 19), "Junioren U21 A");

assert.equal(ligaGruppe(11), "Herren");
assert.equal(ligaGruppe(22), "Damen");
assert.equal(ligaGruppe(19), "Nachwuchs und Senioren");

console.log("PASS ligen");
