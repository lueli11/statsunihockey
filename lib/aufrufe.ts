import { db } from "./db";

// Profilaufrufe je Person. Schlüssel ist die swissunihockey-ID, sonst würde
// sich eine Person über ihre Saisonzeilen auf mehrere Einträge verteilen.
// Wie RateLimitBucket legt die App die Tabelle selbst an; sie steht trotzdem
// im Schema, sonst löscht der nächste `db push` sie (betrieb.md).
// ponytail: zählt auch Crawler, Bot-Filter erst wenn die Liste davon verfälscht wird.
const TABELLE = `CREATE TABLE IF NOT EXISTS "PlayerView" (
  "key" TEXT PRIMARY KEY,
  "playerId" INTEGER NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 0
)`;

// Jonas Leuenberger selbst gehört nicht in die Liste.
const AUSGENOMMEN = "488072";

const g = globalThis as unknown as { __playerViewReady?: Promise<unknown> };
function bereit() {
  g.__playerViewReady ??= db.$executeRawUnsafe(TABELLE).catch((e) => {
    g.__playerViewReady = undefined;
    throw e;
  });
  return g.__playerViewReady;
}

export async function zaehleAufruf(key: string, playerId: number) {
  await bereit();
  await db.$executeRaw`
    INSERT INTO "PlayerView" ("key", "playerId", "count") VALUES (${key}, ${playerId}, 1)
    ON CONFLICT ("key") DO UPDATE SET "count" = "PlayerView"."count" + 1, "playerId" = ${playerId}
  `;
}

export async function meistgesucht(anzahl = 5) {
  await bereit();
  return db.$queryRaw<
    Array<{ id: number; firstName: string; lastName: string; clubName: string; count: number }>
  >`
    SELECT p."id", p."firstName", p."lastName", p."clubName", v."count"
    FROM "PlayerView" v JOIN "Player" p ON p."id" = v."playerId"
    WHERE v."key" <> ${AUSGENOMMEN}
    ORDER BY v."count" DESC
    LIMIT ${anzahl}
  `;
}
