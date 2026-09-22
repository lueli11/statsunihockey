require("ts-node/register/transpile-only");

const assert = require("node:assert/strict");
const { NextRequest } = require("next/server");

// unstable_cache braucht den Cache der Next-Laufzeit, den es in diesem Skript
// nicht gibt. Vor dem Laden der Routen durch einen Durchreicher ersetzen.
require("next/cache").unstable_cache = (fn) => fn;

const { GET: getPlayers } = require("../app/api/players/route.ts");
const { GET: getRankings } = require("../app/api/rankings/route.ts");
const { POST: postSync } = require("../app/api/sync/route.ts");
const { GET: getTeamstats } = require("../app/api/teamstats/route.ts");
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
      strings.join("").includes("COUNT(*)") ? [{ anzahl: 1n }] : [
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
          headers: { "x-forwarded-for": "10.0.0.1" },
        })
      );

      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.total, 1);
      assert.equal(data.players[0].firstName, "Lia");
    } finally {
      db.$queryRaw = originalQueryRaw;
    }
  });

  await runTest("rankings smoke test returns players and total", async () => {
    process.env.RATE_LIMIT_STORAGE = "memory";
    __resetRateLimitStoreForTests();

    const originalFindMany = db.player.findMany;
    const originalCount = db.player.count;
    db.player.findMany = async () => [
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

    try {
      const response = await getRankings(
        new NextRequest("http://localhost/api/rankings?season=2025", {
          headers: { "x-forwarded-for": "10.0.0.2" },
        })
      );

      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.total, 1);
      assert.equal(data.players[0].points, 33);
    } finally {
      db.player.findMany = originalFindMany;
      db.player.count = originalCount;
    }
  });

  await runTest("teamstats smoke test returns contexts and rows", async () => {
    process.env.RATE_LIMIT_STORAGE = "memory";
    process.env.SWISS_UNIHOCKEY_AUTH_TOKEN = "test-token";
    __resetRateLimitStoreForTests();

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input) => {
      const url = String(input);

      if (url.includes("/leagues?season=2025")) {
        return makeJsonResponse({
          entries: [
            {
              text: "L-UPL",
              set_in_context: { league: 1, game_class: 2 },
            },
          ],
        });
      }

      if (url.includes("/rankings?season=2025&league=1&game_class=2")) {
        const header = ["Rg.", "Team", "Sp", "S", "N", "T", "TD", "P"];
        const zeile = ["1", "Kloten-Dietlikon Jets", "10", "8", "2", "42:18", "24", "24"];
        return makeJsonResponse({
          data: {
            headers: header.map((text) => ({ text })),
            regions: [{ rows: [{ cells: zeile.map((t) => ({ text: [t] })) }] }],
          },
        });
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    try {
      const response = await getTeamstats(
        new NextRequest("http://localhost/api/teamstats?season=2025", {
          headers: { "x-forwarded-for": "10.0.0.3" },
        })
      );

      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.contexts[0].key, "1:2");
      assert.equal(data.teams[0].team, "Kloten-Dietlikon Jets");
      assert.equal(data.teams[0].gf, 42);
      assert.equal(data.teams[0].gfPerGp, 4.2);
    } finally {
      globalThis.fetch = originalFetch;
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
            "x-forwarded-for": "10.0.0.4",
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
