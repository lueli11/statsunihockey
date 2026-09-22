import { PrismaClient } from "@prisma/client";

// Der Postgres-Cluster kappt sporadisch Verbindungen (siehe betrieb.md), und
// Prisma reicht die tote Verbindung danach erneut heraus. Ohne Wiederholung
// scheitert dann jede Profil- und Teamseite mit P1017.
export function istVerbindungsfehler(error: unknown): boolean {
  const m = (error as Error)?.message ?? "";
  return /closed the connection|ECONNRESET|Connection reset|connection is closed|terminating connection/i.test(m);
}

// Nur Lesezugriffe: die lassen sich gefahrlos wiederholen. Schreibvorgänge
// wiederholt lib/sync.ts selbst, dort stecken sie in Transaktionen.
const LESEND = new Set([
  "findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow",
  "findMany", "count", "aggregate", "groupBy", "$queryRaw", "$queryRawUnsafe",
]);

function erstelle() {
  const basis = new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });
  return basis.$extends({
    query: {
      async $allOperations({ operation, args, query }) {
        if (!LESEND.has(operation)) return query(args);
        for (let i = 1; ; i++) {
          try {
            return await query(args);
          } catch (error) {
            if (i >= 3 || !istVerbindungsfehler(error)) throw error;
            // Pool verwerfen, sonst kommt dieselbe tote Verbindung zurück.
            await basis.$disconnect().catch(() => {});
            await new Promise((r) => setTimeout(r, 250 * i));
          }
        }
      },
    },
  });
}

const globalForPrisma = globalThis as unknown as { prisma?: ReturnType<typeof erstelle> };

export const db = globalForPrisma.prisma ?? erstelle();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
