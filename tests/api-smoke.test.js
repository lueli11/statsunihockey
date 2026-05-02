require("ts-node/register/transpile-only");

const assert = require("node:assert/strict");
const { NextRequest } = require("next/server");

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
  await runTest("players search smoke test returns deduped players", async () => {
    process.env.RATE_LIMIT_STORAGE = "memory";
    __resetRateLimitStoreForTests();

    const originalFindMany = db.player.findMany;
    db.player.findMany = async () => [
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
      {
        id: 2,
        apiId: "player-2",
        firstName: "Lia",
        lastName: "Muster",
        number: "9",
        position: "F",
        teamId: "team-1",
        teamName: "L-UPL",
        clubId: "club-1",
        clubName: "Red Ants",
        season: "2024",
        goals: 19,
        assists: 8,
        points: 27,
        games: 11,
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
      db.player.findMany = originalFindMany;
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

      if (url.includes("/teamgoals/su?season=2025&league=1&game_class=2")) {
        return makeJsonResponse({
          data: {
            regions: [
              {
                rows: [
                  {
                    cells: [
                      { text: ["1"] },
                      { text: ["Kloten-Dietlikon Jets"] },
                      { text: ["10"] },
                      { text: ["42"] },
                      { text: ["4.20"] },
                      { text: ["18"] },
                      { text: ["1.80"] },
                      { text: ["31"] },
                      { text: ["3.10"] },
                      { text: ["14"] },
                      { text: ["1.40"] },
                      { text: ["7"] },
                      { text: ["0.70"] },
                      { text: ["3"] },
                      { text: ["0.30"] },
                      { text: ["2"] },
                      { text: ["0.20"] },
                      { text: ["4"] },
                      { text: ["0.40"] },
                    ],
                  },
                ],
              },
            ],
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
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await runTest("sync smoke test returns sync summary for authorized requests", async () => {
    process.env.RATE_LIMIT_STORAGE = "memory";
    process.env.SYNC_SECRET = "super-secret";
    __resetRateLimitStoreForTests();

    const originalRunFullSync = syncApi.runFullSync;
    syncApi.runFullSync = async () => ({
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

      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.ok, true);
      assert.equal(data.total, 200);
    } finally {
      syncApi.runFullSync = originalRunFullSync;
    }
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
