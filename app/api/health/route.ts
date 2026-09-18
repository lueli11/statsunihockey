import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// ponytail: reiner Liveness-Check ohne DB-Abfrage. Der HEALTHCHECK steuert, wann
// Swarm bei start-first auf den neuen Container umschaltet - hänge die DB mit
// rein, killt ein DB-Ausfall zusätzlich die laufenden Container.
export function GET() {
  return NextResponse.json({ ok: true });
}
