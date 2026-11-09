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
// N5: ohne Zeitstempel wuchs die Tabelle ohne Grenze. Nachträglich, weil die
// Tabelle live schon steht; im Schema steht die Spalte ebenfalls.
const SPALTE = `ALTER TABLE "PlayerVisit" ADD COLUMN IF NOT EXISTS "gesehen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP`;
const AUFBEWAHREN_TAGE = 90;

// Erst ab so vielen verschiedenen Besuchern erscheint jemand in der Liste -
// sonst stünde jede gerade gesuchte Person sofort drin.
const MINDESTENS = 5;

// Jonas Leuenberger selbst gehört nicht in die Liste.
const AUSGENOMMEN = "488072";

const g = globalThis as unknown as { __playerVisitReady?: Promise<unknown> };
function bereit() {
  g.__playerVisitReady ??= db
    .$executeRawUnsafe(TABELLE)
    .then(() => db.$executeRawUnsafe(SPALTE))
    .catch((e) => {
      g.__playerVisitReady = undefined;
      throw e;
    });
  return g.__playerVisitReady;
}

// Crawler gehen über die Sitemap durch alle Profile; jeder Aufruf wäre ein
// Schreibvorgang und kein Mensch, der jemanden sucht.
const BOT = /bot|crawl|spider|slurp|preview|curl|wget|python|headless|monitor/i;

export async function zaehleAufruf(key: string, playerId: number, ip: string, userAgent?: string | null) {
  if (!userAgent || BOT.test(userAgent) || ip === "unknown") return;
  // Nur der Hash wird gespeichert, nie die IP. Ohne geheimes Salz liesse sich
  // der IPv4-Raum durchrechnen. ponytail: das Salz ist SYNC_SECRET; wird es
  // gewechselt, zählen alle Besucher neu.
  const salz = process.env.SYNC_SECRET ?? "";
  const visitor = createHash("sha256").update(`statsunihockey:${salz}:${ip}`).digest("hex").slice(0, 32);
  await bereit();
  await db.$executeRaw`
    INSERT INTO "PlayerVisit" ("key", "visitor", "playerId", "gesehen") VALUES (${key}, ${visitor}, ${playerId}, NOW())
    ON CONFLICT ("key", "visitor") DO UPDATE SET "playerId" = ${playerId}, "gesehen" = NOW()
  `;
  // Selten aufräumen reicht; jeder hundertste Aufruf.
  if (Math.random() < 0.01) {
    await db.$executeRaw`
      DELETE FROM "PlayerVisit" WHERE "gesehen" < NOW() - make_interval(days => ${AUFBEWAHREN_TAGE})
    `;
  }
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
