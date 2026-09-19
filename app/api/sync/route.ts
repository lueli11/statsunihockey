import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { getClientIp, rateLimit } from "../../../lib/rate-limit";
import { syncApi } from "../../../lib/sync";
import { currentSeason } from "../../../lib/swissunihockey";

export const dynamic = "force-dynamic";

// ponytail: ein Flag im Modul-Scope verhindert, dass sich zwei Durchläufe
// überholen. Das reicht, solange genau ein Container läuft - bei mehreren
// Replicas braucht es eine Sperre in der Datenbank.
let syncLaeuft = false;

function isAuthorized(request: Request): boolean {
  const secret = process.env.SYNC_SECRET;
  if (!secret) return false;

  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;

  const a = Buffer.from(auth);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  const limiter = await rateLimit(`sync:${getClientIp(request)}`, 6, 15 * 60_000);
  if (!limiter.ok) {
    return NextResponse.json(
      { error: "Zu viele Sync-Anfragen. Bitte kurz warten." },
      {
        status: 429,
        headers: {
          "Retry-After": String(Math.max(1, Math.ceil((limiter.resetAt - Date.now()) / 1000))),
        },
      }
    );
  }

  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Ohne Angabe läuft der Sync für die laufende Saison. Der Parameter ist da,
  // um eine frühere Saison nachzuziehen - etwa wenn deren Zahlen beim
  // Saisonwechsel überschrieben wurden.
  const seasonParam = new URL(request.url).searchParams.get("season");
  if (seasonParam && !/^\d{4}$/.test(seasonParam)) {
    return NextResponse.json(
      { error: "season muss eine vierstellige Jahreszahl sein." },
      { status: 400 }
    );
  }

  if (syncLaeuft) {
    return NextResponse.json(
      { error: "Es läuft bereits ein Sync." },
      { status: 409 }
    );
  }

  // Ein Durchlauf dauert rund sechs Minuten - länger, als ein Cron-Runner auf
  // eine HTTP-Antwort wartet. Die Route bestätigt darum nur den Start; das
  // Ergebnis landet im Container-Log.
  syncLaeuft = true;
  const gestartet = Date.now();
  const season = seasonParam ?? currentSeason();

  syncApi
    .runFullSync(seasonParam ? { season: seasonParam } : undefined)
    .then((r) =>
      console.log(
        `Sync fertig (Saison ${r.season}): ${r.topScorers} Topscorer, ` +
          `${r.teamRosters} Kader, ${r.deleted} entfernt, ` +
          `${Math.round((Date.now() - gestartet) / 1000)}s`
      )
    )
    .catch((err) => console.error(`Sync fehlgeschlagen (Saison ${season}):`, err))
    .finally(() => {
      syncLaeuft = false;
    });

  return NextResponse.json({ ok: true, gestartet: true, season }, { status: 202 });
}
