import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { db } from "../../../lib/db";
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

// E2: Die letzten Läufe, ohne Secret. Die Antwort verrät nur, wann der Sync
// lief und wie viel er geschrieben hat - dieselbe Auskunft, die der Datenstand
// auf jeder Tabelle ohnehin gibt. /api/health bleibt bewusst frei davon: dort
// hängt der HEALTHCHECK dran, und ein Datenbankausfall darf keine laufenden
// Container killen.
export async function GET(request: Request) {
  const limiter = await rateLimit(`sync-status:${getClientIp(request)}`, 30, 60_000);
  if (!limiter.ok) {
    return NextResponse.json({ error: "Zu viele Anfragen." }, { status: 429 });
  }

  try {
    const laeufe = await db.syncRun.findMany({
      orderBy: { gestartet: "desc" },
      take: 10,
    });
    // M10: Der Fehlertext kann Interna enthalten (eine Prisma-Meldung nennt
    // die Adresse der Datenbank). Ohne Secret nur, ob es einen gab.
    const offen = isAuthorized(request)
      ? laeufe
      : laeufe.map((l) => ({ ...l, fehler: l.fehler ? "(ausgeblendet)" : null }));
    return NextResponse.json({ laeuft: syncLaeuft, laeufe: offen });
  } catch {
    // Die Tabelle fehlt, solange kein db push lief. Das ist kein Serverfehler,
    // sondern ein bekannter Zwischenzustand.
    return NextResponse.json(
      { laeuft: syncLaeuft, laeufe: [], hinweis: "SyncRun-Tabelle nicht vorhanden - db push ausstehend" },
      { status: 200 }
    );
  }
}

export async function POST(request: Request) {
  // H3: Das Limit zählt nur Fehlversuche. Zählte es vor der Prüfung, konnte
  // jeder ohne Secret den Topf des nächtlichen Schedules leeren und den Sync
  // blockieren. Wer das Secret hat, schützt das Schloss unten vor Doppelläufen.
  if (!isAuthorized(request)) {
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

  // N3: Das Flag kennt nur diesen Container. Beim Deploy (Swarm start-first)
  // laufen kurz zwei, und die Skripte gehen ganz daran vorbei - darum auch
  // nach einem offenen Lauf in der Datenbank fragen. Ein abgestürzter Lauf
  // bleibt offen und sperrt höchstens zwei Stunden.
  const offenerLauf = await db.syncRun
    .findFirst({
      where: { beendet: null, gestartet: { gt: new Date(Date.now() - 2 * 3600_000) } },
      select: { id: true },
    })
    .catch(() => null);
  if (syncLaeuft || offenerLauf) {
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

  // Der Spiele-Sync läuft über dieselben Teams wie der Kader-Sync und würde die
  // sechs Minuten verdoppeln. Deshalb ein eigener Auslöser statt eines zweiten
  // Schritts in runFullSync - dasselbe Schloss, damit sich beide nicht kreuzen.
  const sp2 = new URL(request.url).searchParams;
  const nurSpiele = sp2.get("games") === "1";
  // B3: Ereignisse je Partie. Setzt voraus, dass der Spiele-Sync schon lief -
  // ohne Game-Zeilen mit apiId gibt es nichts abzufragen.
  const nurEreignisse = sp2.get("events") === "1";

  const lauf = nurEreignisse
    ? syncApi
        .syncGameEvents(season, (msg) => console.log(msg))
        .then((r) =>
          console.log(
            `Ereignis-Sync fertig (Saison ${season}): ${r.ereignisse} aus ${r.partien} Partien, ` +
              `${r.ohneDaten} ohne Daten, ${r.failed} fehlgeschlagen, ` +
              `${Math.round((Date.now() - gestartet) / 1000)}s`
          )
        )
    : nurSpiele
    ? syncApi
        .syncGames(season, (msg) => console.log(msg))
        .then((r) =>
          console.log(
            `Spiele-Sync fertig (Saison ${season}): ${r.games} neu aus ${r.teams} Teams, ` +
              `${r.failed} fehlgeschlagen, ${Math.round((Date.now() - gestartet) / 1000)}s`
          )
        )
    : syncApi
        .runFullSync(seasonParam ? { season: seasonParam } : undefined)
        .then((r) =>
          console.log(
            `Sync fertig (Saison ${r.season}): ${r.topScorers} Topscorer, ` +
              `${r.teamRosters} Kader, ${r.deleted} entfernt, ` +
              `${Math.round((Date.now() - gestartet) / 1000)}s`
          )
        );

  lauf
    .catch((err) => console.error(`Sync fehlgeschlagen (Saison ${season}):`, err))
    .finally(() => {
      syncLaeuft = false;
    });

  return NextResponse.json(
    { ok: true, gestartet: true, season, modus: nurEreignisse ? "events" : nurSpiele ? "games" : "full" },
    { status: 202 }
  );
}
