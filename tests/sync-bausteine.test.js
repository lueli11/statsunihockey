require("ts-node/register/transpile-only");

const assert = require("node:assert/strict");

const {
  normalizePosition,
  currentSeason,
  zahl,
  spaltenPlausibel,
  UpstreamFehler,
  istSperre,
} = require("../lib/swissunihockey.ts");
const { withoutNulls } = require("../lib/sync.ts");
const { mapWithConcurrency } = require("../lib/concurrency.ts");

// E4: Diese Funktionen waren laut verbesserungen.md schon Ursache echter Fehler
// im Betrieb. Der Smoke-Test prueft nur, ob Routen antworten - er haette keinen
// davon gefangen.

// --- Audit 09.11.2026: Zahlen, Spaltenprüfung, Sperre -------------------------
assert.equal(zahl("12"), 12);
assert.equal(zahl("1'234"), null, "kein stilles 1");
assert.equal(zahl("12,5"), null);
assert.equal(zahl("99999999999"), null, "nichts über Int4");
assert.equal(zahl(""), null);
const passend = Array.from({ length: 10 }, (_, i) => [i, 1, i + 1]);
assert.equal(spaltenPlausibel(passend), true);
// Spalten um eins verschoben: Spiele/Tore/Assists statt Tore/Assists/Punkte.
assert.equal(spaltenPlausibel(Array.from({ length: 10 }, (_, i) => [20, i, i + 1])), false);
assert.equal(spaltenPlausibel([[1, 1, 5]]), true, "zu wenige Zeilen sagen nichts");
assert.equal(istSperre(new UpstreamFehler(401, "/x")), true);
assert.equal(istSperre(new UpstreamFehler(503, "/x")), false);
assert.equal(istSperre(new Error("x")), false);
assert.ok(!new UpstreamFehler(401, "/clubs").message.includes("auth_token"));

// --- normalizePosition -------------------------------------------------------
// Der Upstream haengt der Position das Geschlecht der Liga an, nicht das der
// Person: "Alexander Galante Carlstroem" stand als "Stuermerin" in der Liste.
assert.equal(normalizePosition("Stürmer"), "Stürmer");
assert.equal(normalizePosition("Stürmerin"), "Stürmer");
assert.equal(normalizePosition("Verteidiger"), "Verteidiger");
assert.equal(normalizePosition("Verteidigerin"), "Verteidiger");
assert.equal(normalizePosition("Goalie"), "Goalie");
assert.equal(normalizePosition("Torhüter"), "Goalie");
// "Nicht bekannt" ist keine Position, sondern eine fehlende Angabe.
assert.equal(normalizePosition("Nicht bekannt"), null);
assert.equal(normalizePosition("   "), null);
assert.equal(normalizePosition(""), null);
// Unbekanntes bleibt stehen, statt still zu verschwinden.
assert.equal(normalizePosition("Trainer"), "Trainer");

// --- withoutNulls ------------------------------------------------------------
// Der Kern der Zwei-Quellen-Logik: die Topscorer-Liste kennt die Spielzahl, die
// Kaderliste die Position. Schreibt der zweite Lauf seine Nullen mit, loescht er
// genau das, was der erste geliefert hat - so verschwand die Spielzahl schon
// einmal vollstaendig.
assert.deepEqual(withoutNulls({ games: 36, position: null }), { games: 36 });
assert.deepEqual(withoutNulls({ games: null, position: null }), {});
// 0 und "" sind erfasste Werte und muessen bleiben - nur null faellt weg.
assert.deepEqual(withoutNulls({ goals: 0, name: "" }), { goals: 0, name: "" });
// undefined ist nicht null und bleibt ebenfalls erhalten.
assert.deepEqual(withoutNulls({ a: undefined }), { a: undefined });

// --- currentSeason -----------------------------------------------------------
// Die Saison beginnt im August; das Etikett ist das Startjahr. Am Jahreswechsel
// und am Saisonwechsel muss das stimmen, sonst synct der Cron die falsche Saison.
const echtesDate = global.Date;
function saisonAm(iso) {
  class FixesDate extends echtesDate {
    constructor(...args) {
      if (args.length === 0) super(iso);
      else super(...args);
    }
  }
  global.Date = FixesDate;
  try {
    return currentSeason();
  } finally {
    global.Date = echtesDate;
  }
}

assert.equal(saisonAm("2026-09-20T10:00:00"), "2026", "September gehoert zur neuen Saison");
assert.equal(saisonAm("2026-08-01T00:00:00"), "2026", "August ist der erste Monat");
assert.equal(saisonAm("2026-07-31T23:59:00"), "2025", "Juli zaehlt noch zur alten");
assert.equal(saisonAm("2026-12-31T23:00:00"), "2026", "Silvester bleibt in der laufenden");
assert.equal(saisonAm("2027-01-01T01:00:00"), "2026", "Neujahr wechselt die Saison nicht");

// --- mapWithConcurrency ------------------------------------------------------
// Traegt seit dem 20.09.2026 den Kader-Sync. Wichtig ist beides: die Reihenfolge
// der Ergebnisse und dass ein Fehlschlag die uebrigen nicht mitreisst.
(async () => {
  const ergebnisse = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
    if (n === 3) throw new Error("kaputt");
    return n * 10;
  });

  assert.equal(ergebnisse.length, 5);
  assert.deepEqual(
    ergebnisse.map((e) => (e.status === "fulfilled" ? e.value : "F")),
    [10, 20, "F", 40, 50],
    "Reihenfolge der Eingabe, Fehler nur an seiner Stelle"
  );

  // Nie mehr gleichzeitig als erlaubt.
  let laufend = 0;
  let hoechstens = 0;
  await mapWithConcurrency([...Array(10).keys()], 3, async () => {
    laufend++;
    hoechstens = Math.max(hoechstens, laufend);
    await new Promise((r) => setTimeout(r, 5));
    laufend--;
  });
  assert.ok(hoechstens <= 3, `hoechstens 3 gleichzeitig, waren ${hoechstens}`);

  assert.deepEqual(await mapWithConcurrency([], 4, async () => 1), []);

  console.log("PASS sync-bausteine");
})();
