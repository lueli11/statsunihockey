import { createHash } from "node:crypto";
import { db } from "./db";

// Wer ein Profil aufruft, je Person. Schlüssel ist die swissunihockey-ID, sonst
// würde sich eine Person über ihre Saisonzeilen auf mehrere Einträge verteilen.
// Gezählt werden verschiedene Besucher, nicht Aufrufe: wer ein Profil
// fünfzigmal öffnet, bringt es damit nicht in die Liste.
// Wie RateLimitBucket legt die App die Tabelle selbst an; sie steht trotzdem
// im Schema, sonst löscht der nächste `db push` sie (betrieb.md).
// ponytail: Besucher = gehashte IP. Handy und WLAN zählen doppelt, ein Haushalt einfach.
const TABELLE = `CREATE TABLE IF NOT EXISTS "PlayerVisit" (
  "key" TEXT NOT NULL,
  "visitor" TEXT NOT NULL,
  "playerId" INTEGER NOT NULL,
  PRIMARY KEY ("key", "visitor")
)`;

// Erst ab so vielen verschiedenen Besuchern erscheint jemand in der Liste -
// sonst stünde jede gerade gesuchte Person sofort drin.
const MINDESTENS = 5;

// Jonas Leuenberger selbst gehört nicht in die Liste.
const AUSGENOMMEN = "488072";

const g = globalThis as unknown as { __playerVisitReady?: Promise<unknown> };
function bereit() {
  g.__playerVisitReady ??= db.$executeRawUnsafe(TABELLE).catch((e) => {
    g.__playerVisitReady = undefined;
    throw e;
  });
  return g.__playerVisitReady;
}

export async function zaehleAufruf(key: string, playerId: number, ip: string) {
  // Nur der Hash wird gespeichert, nie die IP.
  const visitor = createHash("sha256").update(`statsunihockey:${ip}`).digest("hex").slice(0, 32);
  await bereit();
  await db.$executeRaw`
    INSERT INTO "PlayerVisit" ("key", "visitor", "playerId") VALUES (${key}, ${visitor}, ${playerId})
    ON CONFLICT ("key", "visitor") DO UPDATE SET "playerId" = ${playerId}
  `;
}

export async function meistgesucht(anzahl = 5) {
  await bereit();
  return db.$queryRaw<
    Array<{ id: number; firstName: string; lastName: string; clubName: string; count: number }>
  >`
    SELECT p."id", p."firstName", p."lastName", p."clubName", v."count"
    FROM (
      SELECT "key", MAX("playerId") AS "playerId", COUNT(*)::int AS "count"
      FROM "PlayerVisit"
      WHERE "key" <> ${AUSGENOMMEN}
      GROUP BY "key"
      HAVING COUNT(*) >= ${MINDESTENS}
    ) v
    JOIN "Player" p ON p."id" = v."playerId"
    ORDER BY v."count" DESC
    LIMIT ${anzahl}
  `;
}
