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

// Relative Tage um heute herum, gerechnet in Schweizer Zeit: 23:30 UTC am
// 24.10. ist in Zürich schon der 25.10.
const jetzt = new Date("2026-10-24T23:30:00Z");
assert.equal(parseSwissDateTime("gestern\n10:00", jetzt).toISOString(), "2026-10-24T10:00:00.000Z");
assert.equal(parseSwissDateTime("heute\n18:30", jetzt).toISOString(), "2026-10-25T18:30:00.000Z");
assert.equal(parseSwissDateTime("vorgestern", new Date("2026-11-01T12:00:00Z")).toISOString(), "2026-10-30T00:00:00.000Z");
assert.equal(parseSwissDateTime("Abgesagt\n10:00", jetzt), null);

// Zellen wie vom Upstream: Datum und Zeit als zwei Einträge, das Resultat mit
// "n.V." oder "n.P." als zweitem. Die Testdaten hatten bis zum 21.10.2026 ein
// "\n" in einem einzigen Eintrag - ein Format, das der Upstream nie liefert,
// und genau deshalb blieb der Verlust der Anstosszeit unbemerkt.
function row(datum, heim, gast, resultat, heimHervorgehoben) {
  return {
    cells: [
      { text: datum },
      { text: ["Halle", "Ort"] },
      { text: [heim], highlight: heimHervorgehoben },
      { text: [gast] },
      { text: resultat },
    ],
    link: { ids: [1097000 + heim.length] },
  };
}

const parsed = parseGameRows(
  [
    row(["09.10.2026", "20:00"], "Zug United", "Alligator Malans", ["7:4"], true),
    row(["16.10.2026", "18:00"], "Grasshopper Club", "Zug United", ["3:5"], false),
    row(["17.10.2026", "19:30"], "Zug United", "UHC Uster", ["7:6", "n.V."], true),
    // Kommt noch: kein Resultat, aber Datum und Anstosszeit.
    row(["23.10.2026", "20:00"], "Zug United", "SV Wiler-Ersigen", [""], false),
    // Abgesagt: kein Datum, "-:-" als Resultat.
    row(["Abgesagt"], "Zug United", "Tigers Langnau", ["-:-"], false),
    // "-" ohne Absage: noch offen, wie ein leeres Resultat.
    row(["30.10.2026", "20:00"], "Zug United", "Floorball Köniz", ["-"], true),
    // Unbekannte Form im Resultat: lieber weglassen als falsch zählen.
    row(["30.10.2026", "21:00"], "Zug United", "UHC Lejon", ["abc"], true),
    // Forfait: gilt als Resultat, wie vor dem 21.10.2026.
    row(["31.10.2026", "14:00"], "Zug United", "UHC Thun", ["5:0 (ff)"], true),
  ],
  "2026"
);

assert.equal(parsed.length, 6, "gespielte und kommende Partien, nichts Abgesagtes");
assert.equal(parsed[4].homeGoals, null, "\"-\" ist noch offen");
assert.equal(parsed[5].homeGoals, 5, "Forfait als 5:0");
assert.equal(parsed[5].awayGoals, 0);
assert.equal(parsed[0].homeName, "Zug United");
assert.equal(parsed[0].playedAt.toISOString(), "2026-10-09T20:00:00.000Z", "Anstosszeit aus dem zweiten Eintrag");
assert.equal(parsed[0].homeGoals, 7);
assert.equal(parsed[0].awayGoals, 4);
assert.equal(parsed[0].ownIsHome, true);
assert.equal(parsed[0].apiId, 1097010);
// Zweite Zeile: das abgefragte Team steht auswärts, die Heimzelle ist nicht
// hervorgehoben. Ohne diese Unterscheidung bekäme die falsche Seite die teamId.
assert.equal(parsed[1].ownIsHome, false);
assert.equal(parsed[2].homeGoals, 7, "n.V. ändert das Resultat nicht");
assert.equal(parsed[2].awayGoals, 6);
assert.equal(parsed[3].homeGoals, null, "kommende Partie ohne Tore");
assert.equal(parsed[3].awayGoals, null);
assert.equal(parsed[3].playedAt.toISOString(), "2026-10-23T20:00:00.000Z");

// Abgesagte Zeilen behalten ihre Spiel-ID - darüber verschwindet eine Partie,
// die vorher als kommend gespeichert war.
const { abgesagteIds } = require("../lib/games.ts");
assert.deepEqual(
  abgesagteIds([
    row(["Abgesagt"], "Tigers Langnau", "HC Rychenberg", ["-:-"], true),
    row(["24.10.2026", "19:00"], "Tigers Langnau", "Kloten-Dietlikon Jets", [""], true),
  ]),
  [1097014]
);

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

// --- B3: Spielereignisse -----------------------------------------------------
const { parseEventRows, skorerAusEvents } = require("../lib/games.ts");

function ereignis(minute, text, team, spieler) {
  return { cells: [{ text: [minute] }, { text: [text] }, { text: [team] }, { text: [spieler] }] };
}

const events = parseEventRows([
  ereignis("56:22", "Torschütze 1:6", "HC Rychenberg", "N. Püntener (O. Weissbach)"),
  ereignis("53:24", "Torschütze 1:5", "SV Wiler", "J. Bürki (L. Persson)"),
  // Tor ohne Vorlage - der haeufige Fall, die Klammer fehlt dann ganz.
  ereignis("12:01", "Torschütze 0:1", "HC Rychenberg", "O. Weissbach"),
  ereignis("31:00", "2'-Strafe (Überharter Körpereinsatz)", "SV Wiler", "R. Gasparik"),
  ereignis("", "Bester Spieler", "SV Wiler", "R. Gasparik"),
  ereignis("", "Spielende", "", ""),
]);

assert.equal(events.length, 6);
assert.equal(events[0].typ, "tor");
assert.equal(events[0].spieler, "N. Püntener");
assert.equal(events[0].assist, "O. Weissbach");
assert.equal(events[0].standHeim, 1);
assert.equal(events[0].standGast, 6);
// Ohne Klammer gibt es keine Vorlage, nicht eine leere.
assert.equal(events[2].assist, null);
assert.equal(events[2].spieler, "O. Weissbach");
// Die Strafe traegt ihre Art in Klammern - das ist keine Vorlage. Bekannte
// Grenze des Parsers: fuer die Skorerliste ohne Belang, weil nur Tore zaehlen.
assert.equal(events[3].typ, "strafe");
assert.equal(events[4].typ, "bester");
assert.equal(events[5].typ, "sonstiges");
assert.equal(events[5].minute, null);

const skorer = skorerAusEvents(events);
// Weissbach: 1 Tor + 1 Assist = 2 Punkte, damit vor den Einzelpunktern.
assert.equal(skorer[0].name, "O. Weissbach");
assert.equal(skorer[0].tore, 1);
assert.equal(skorer[0].assists, 1);
assert.equal(skorer[0].punkte, 2);
// Strafen und "Bester Spieler" zaehlen nicht mit.
assert.ok(!skorer.some((s) => s.name === "R. Gasparik"));

const nurHeim = skorerAusEvents(events, "HC Rychenberg");
assert.deepEqual(
  nurHeim.map((s) => s.name).sort(),
  ["N. Püntener", "O. Weissbach"],
  "Teamfilter nimmt nur Tore dieser Mannschaft"
);
assert.deepEqual(skorerAusEvents([]), []);

// Trefferfolge: Der Upstream liefert neueste zuerst, die Seite zeigt sie
// chronologisch. Das Eigentor läuft unter "sonstiges" und zählt trotzdem.
const { trefferfolge, entscheidung, sekundeVon } = require("../lib/games.ts");

assert.equal(sekundeVon("58:15"), 3495);
assert.equal(sekundeVon("64:10"), 3850);
assert.equal(sekundeVon(null), null);
assert.equal(sekundeVon(""), null);

function ev(minute, roh, spieler, standHeim, standGast) {
  return { minute, roh, spieler, assist: null, standHeim, standGast };
}
const folge = trefferfolge([
  ev(null, "Spielende", null, null, null),
  ev("31:12", "Torschütze 2:1", "A. Heim", 2, 1),
  ev("20:00", "Beginn 2. Drittel", null, null, null),
  ev("15:22", "Eigentor 1:1", null, 1, 1),
  ev("15:22", "Torschütze 1:0", "B. Heim", 1, 0),
  ev("24:55", "2'-Strafe (Bodenspiel)", "C. Gast", null, null),
]);
assert.deepEqual(folge.map((t) => `${t.standHeim}:${t.standGast}`), ["1:0", "1:1", "2:1"]);
assert.deepEqual(folge.map((t) => t.heim), [true, false, true]);
assert.equal(folge[1].roh, "Eigentor 1:1");

assert.equal(entscheidung(["Spielbeginn", "Beginn Verlängerung", "Penaltyschiessen"]), "n.P.");
assert.equal(entscheidung(["Beginn Verlängerung"]), "n.V.");
assert.equal(entscheidung(["Spielende"]), null);

console.log("PASS games (inkl. Ereignisse)");
