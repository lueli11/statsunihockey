import { Prisma } from "@prisma/client";
import { db } from "./db";

type Entry = {
  count: number;
  resetAt: number;
};

type RateLimitResult = {
  ok: boolean;
  remaining: number;
  resetAt: number;
};

const RATE_LIMIT_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS "RateLimitBucket" (
    "key" TEXT PRIMARY KEY,
    "count" INTEGER NOT NULL,
    "resetAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`;
const CLEANUP_INTERVAL_MS = 5 * 60_000;

const globalStore = globalThis as typeof globalThis & {
  __rateLimitCleanupAt?: number;
  __rateLimitStore?: Map<string, Entry>;
  __rateLimitTableReady?: Promise<void>;
  __rateLimitWarned?: boolean;
};

const store = globalStore.__rateLimitStore ?? new Map<string, Entry>();

if (!globalStore.__rateLimitStore) {
  globalStore.__rateLimitStore = store;
}

function shouldUsePersistentStore() {
  return process.env.RATE_LIMIT_STORAGE !== "memory";
}

function prune(now: number) {
  for (const [key, entry] of store.entries()) {
    if (entry.resetAt <= now) {
      store.delete(key);
    }
  }
}

function memoryRateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  prune(now);

  const entry = store.get(key);
  if (!entry || entry.resetAt <= now) {
    const resetAt = now + windowMs;
    store.set(key, { count: 1, resetAt });
    return { ok: true, remaining: limit - 1, resetAt };
  }

  if (entry.count >= limit) {
    return { ok: false, remaining: 0, resetAt: entry.resetAt };
  }

  entry.count += 1;
  return {
    ok: true,
    remaining: Math.max(0, limit - entry.count),
    resetAt: entry.resetAt,
  };
}

async function ensureRateLimitTable() {
  if (globalStore.__rateLimitTableReady) {
    return globalStore.__rateLimitTableReady;
  }

  // Bei Fehler zurücksetzen, sonst bliebe der Limiter nach einem kurzen
  // DB-Ausfall bis zum Neustart im Speicher-Modus (wie lib/aufrufe.ts).
  globalStore.__rateLimitTableReady = db
    .$executeRawUnsafe(RATE_LIMIT_TABLE_SQL)
    .then(() => undefined)
    .catch((error) => {
      globalStore.__rateLimitTableReady = undefined;
      throw error;
    });
  return globalStore.__rateLimitTableReady;
}

async function cleanupPersistentStore(now: number) {
  const lastCleanupAt = globalStore.__rateLimitCleanupAt ?? 0;
  if (now - lastCleanupAt < CLEANUP_INTERVAL_MS) {
    return;
  }

  globalStore.__rateLimitCleanupAt = now;
  await db.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "resetAt" <= NOW()`;
}

function normalizeCount(value: number | bigint) {
  return typeof value === "bigint" ? Number(value) : value;
}

function normalizeResetAt(value: Date | string | number) {
  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "string") {
    return new Date(value).getTime();
  }

  return value;
}

async function persistentRateLimit(
  key: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  const now = Date.now();
  const nextResetAt = now + windowMs;

  await ensureRateLimitTable();
  await cleanupPersistentStore(now);

  const rows = await db.$queryRaw<Array<{ count: number | bigint; resetAt: Date | string | number }>>(
    Prisma.sql`
      INSERT INTO "RateLimitBucket" ("key", "count", "resetAt", "updatedAt")
      VALUES (${key}, 1, to_timestamp(${nextResetAt} / 1000.0), NOW())
      ON CONFLICT ("key")
      DO UPDATE
      SET
        "count" = CASE
          WHEN "RateLimitBucket"."resetAt" <= NOW() THEN 1
          ELSE "RateLimitBucket"."count" + 1
        END,
        "resetAt" = CASE
          WHEN "RateLimitBucket"."resetAt" <= NOW() THEN to_timestamp(${nextResetAt} / 1000.0)
          ELSE "RateLimitBucket"."resetAt"
        END,
        "updatedAt" = NOW()
      RETURNING "count", "resetAt"
    `
  );

  const row = rows[0];
  const count = normalizeCount(row.count);
  const resetAt = normalizeResetAt(row.resetAt);

  if (count > limit) {
    return { ok: false, remaining: 0, resetAt };
  }

  return {
    ok: true,
    remaining: Math.max(0, limit - count),
    resetAt,
  };
}

export async function rateLimit(
  key: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  if (!shouldUsePersistentStore()) {
    return memoryRateLimit(key, limit, windowMs);
  }

  try {
    return await persistentRateLimit(key, limit, windowMs);
  } catch (error) {
    if (!globalStore.__rateLimitWarned) {
      globalStore.__rateLimitWarned = true;
      console.warn("Persistent rate limit unavailable, falling back to in-memory store.", error);
    }

    return memoryRateLimit(key, limit, windowMs);
  }
}

// H3: Den ersten Eintrag in X-Forwarded-For schreibt der Client selbst,
// Cloudflare hängt nur an - jedes Limit war damit per Header umgehbar.
// CF-Connecting-IP setzt Cloudflare und überschreibt einen mitgeschickten Wert.
// ponytail: wer den Origin an Cloudflare vorbei erreicht, kann auch diesen
// Header fälschen; dicht wird es erst mit einer Firewall nur für Cloudflare-IPs.
export function getClientIp(request: { headers: Pick<Headers, "get"> }): string {
  return (
    request.headers.get("cf-connecting-ip")?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown"
  );
}

export function __resetRateLimitStoreForTests() {
  store.clear();
  globalStore.__rateLimitCleanupAt = 0;
  globalStore.__rateLimitTableReady = undefined;
  globalStore.__rateLimitWarned = false;
}
