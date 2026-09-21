import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// ponytail: reiner Liveness-Check ohne DB-Abfrage. Der HEALTHCHECK steuert, wann
// Swarm bei start-first auf den neuen Container umschaltet - hänge die DB mit
// rein, killt ein DB-Ausfall zusätzlich die laufenden Container.
// Die Laufzeit des Prozesses verrät, was Logs nach einem Deploy nicht mehr
// hergeben: ob der Container zwischendurch neu gestartet ist. Am 21.09.2026
// brachen mehrere Sync-Läufe ohne Fehlereintrag ab - ein Eintrag ohne
// "beendet" in SyncRun plus eine zurückgesetzte Laufzeit hier ist der Beweis
// für einen Neustart statt für ein Datenbankproblem.
export function GET() {
  const uptime = Math.round(process.uptime());
  return NextResponse.json({
    ok: true,
    uptimeSekunden: uptime,
    gestartet: new Date(Date.now() - uptime * 1000).toISOString(),
  });
}
