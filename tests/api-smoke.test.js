require("ts-node/register/transpile-only");

const assert = require("node:assert/strict");
const { NextRequest } = require("next/server");

// unstable_cache braucht den Cache der Next-Laufzeit, den es in diesem Skript
// nicht gibt. Vor dem Laden der Routen durch einen Durchreicher ersetzen.
require("next/cache").unstable_cache = (fn) => fn;

const { GET: getPlayers } = require("../app/api/players/route.ts");
const { GET: getRankings } = require("../app/api/rankings/route.ts");
const { POST: postSync } = require("../app/api/sync/route.ts");
const { db } = require("../lib/db.ts");
const { __resetRateLimitStoreForTests } = require("../lib/rate-limit.ts");
const { syncApi } = require("../lib/sync.ts");

function makeJsonResponse(body) {
  return new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json",
    },
  });
}

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

async function main() {
  // Seit D1 dedupliziert die Datenbank (DISTINCT ON) - das lässt sich ohne
  // echte Datenbank nicht prüfen. Geprüft wird, dass die Route Trefferseite und
  // Zählung zusammensetzt und den bigint aus COUNT(*) in eine Zahl wandelt.
  await runTest("players search smoke test returns page and total", async () => {
    process.env.RATE_LIMIT_STORAGE = "memory";
    __resetRateLimitStoreForTests();

    const originalQueryRaw = db.$queryRaw;
    db.$queryRaw = async (strings) =>
      strings.join("").includes("COUNT(*)") ? [{ anzahl: 1n }] :
      strings.join("").includes("AS clubs") ? [{ clubId: "club-1", clubName: "Red Ants" }] : [
      {
        id: 1,
        apiId: "player-1",
        firstName: "Lia",
        lastName: "Muster",
        number: "9",
        position: "F",
        teamId: "team-1",
        teamName: "L-UPL",
        clubId: "club-1",
        clubName: "Red Ants",
        season: "2025",
        goals: 20,
        assists: 10,
        points: 30,
        games: 12,
        syncedAt: new Date(),
      },
    ];

    try {
      const response = await getPlayers(
        new NextRequest("http://localhost/api/players?q=Lia", {
          headers: { "cf-connecting-ip": "10.0.0.1" },
        })
      );

      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.total, 1);
      assert.equal(data.players[0].firstName, "Lia");
      assert.deepEqual(data.clubs, [{ clubId: "club-1", clubName: "Red Ants" }]);
    } finally {
      db.$queryRaw = originalQueryRaw;
    }
  });

  await runTest("rankings smoke test returns players and total", async () => {
    process.env.RATE_LIMIT_STORAGE = "memory";
    __resetRateLimitStoreForTests();

    const originalFindMany = db.player.findMany;
    const originalCount = db.player.count;
    db.player.findMany = async (args) => {
      // NaN als skip war der 500 bei ?page=abc.
      if (args && "skip" in args) assert.ok(Number.isFinite(args.skip) && Number.isFinite(args.take));
      return findManyZeilen;
    };
    const findManyZeilen = [
      {
        id: 7,
        firstName: "Nina",
        lastName: "Topscorer",
        position: "C",
        teamId: "team-7",
        teamName: "NLA",
        clubName: "Jets",
        season: "2025",
        goals: 14,
        assists: 19,
        points: 33,
        games: 12,
      },
    ];
    db.player.count = async () => 1;
    const originalGroupBy = db.player.groupBy;
    db.player.groupBy = async () => [
      { teamId: "team-7", clubName: "Jets", _count: { _all: 20 } },
      { teamId: "team-8", clubName: "Jets", _count: { _all: 3 } },
      { teamId: "team-9", clubName: "Red Ants", _count: { _all: 18 } },
    ];
    // Die Route prüft Saison und Liga gegen getFilters; die Saison kommt aus
    // dem findMany-Ersatz oben, die Liga von hier.
    const originalLeagueFindMany = db.league.findMany;
    db.league.findMany = async () => [{ season: "2025", league: 24, gameClass: 11, label: "L-UPL" }];

    try {
      const response = await getRankings(
        new NextRequest("http://localhost/api/rankings?season=2025&league=24:11", {
          headers: { "cf-connecting-ip": "10.0.0.2" },
        })
      );

      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.total, 1);
      assert.equal(data.players[0].points, 33);
      // Ohne Liga-Relation bleibt teamName stehen.
      assert.equal(data.players[0].liga, "NLA");
      // Gleiche Clubnamen werden unterscheidbar, eindeutige bleiben, wie sie sind.
      assert.deepEqual(data.teams.map((t) => t.label), ["Jets (20 Spieler)", "Jets (3 Spieler)", "Red Ants"]);

      // M3: kaputte Parameter fallen auf Standardwerte zurück statt auf 500.
      for (const q of ["page=abc", "limit=abc", "sort=constructor", "sort=__proto__", "page=99999999999999", "league=99999999999:1"]) {
        const r = await getRankings(
          new NextRequest(`http://localhost/api/rankings?${q}`, { headers: { "cf-connecting-ip": "10.0.0.2" } })
        );
        assert.equal(r.status, 200, q);
      }
    } finally {
      db.player.findMany = originalFindMany;
      db.player.count = originalCount;
      db.player.groupBy = originalGroupBy;
      db.league.findMany = originalLeagueFindMany;
    }
  });

  await runTest("sync smoke test returns sync summary for authorized requests", async () => {
    process.env.RATE_LIMIT_STORAGE = "memory";
    process.env.SYNC_SECRET = "super-secret";
    __resetRateLimitStoreForTests();

    const originalRunFullSync = syncApi.runFullSync;
    let aufgerufen = 0;
    syncApi.runFullSync = async () => (aufgerufen++, {
      season: "2025",
      topScorers: 120,
      teamRosters: 80,
      leagueContexts: 14,
      deleted: 5,
      total: 200,
    });

    try {
      const response = await postSync(
        new Request("http://localhost/api/sync", {
          method: "POST",
          headers: {
            authorization: "Bearer super-secret",
            "cf-connecting-ip": "10.0.0.4",
          },
        })
      );

      // Der Sync läuft im Hintergrund; die Route bestätigt nur den Start.
      assert.equal(response.status, 202);
      const data = await response.json();
      assert.equal(data.ok, true);
      assert.equal(data.gestartet, true);
      assert.equal(data.modus, "full");
      assert.equal(aufgerufen, 1);
    } finally {
      syncApi.runFullSync = originalRunFullSync;
    }
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
