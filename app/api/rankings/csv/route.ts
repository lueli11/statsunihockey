import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "../../../../lib/db";
import { punkteProSpiel, torAnteil } from "../../../../lib/kennzahlen";
import { getClientIp, rateLimit } from "../../../../lib/rate-limit";
import { ligaText, ligaWhere } from "../../../../lib/rangliste";

export const dynamic = "force-dynamic";

// Obergrenze: ein Export ist eine Datei, kein Datenbankabzug. Ohne Deckel zieht
// ein Aufruf ohne Filter den ganzen Bestand durch den Speicher.
const MAX_ZEILEN = 5000;

// RFC 4180: Anführungszeichen verdoppeln, Feld einpacken, sobald Komma,
// Anführungszeichen oder Zeilenumbruch vorkommen. Schweizer Vereinsnamen
// enthalten Kommas ("Chur Unihockey, Sektion A") - ohne das zerfällt die Zeile.
// Texte, die mit = + - @ Tab oder CR beginnen, liest Excel als Formel. Ein
// vorangestelltes ' macht sie zu Text. Zahlen bleiben unangetastet, sonst würde
// aus einem negativen Wert ein String.
function csvFeld(wert: string | number | null | undefined): string {
  if (wert === null || wert === undefined) return "";
  const text = typeof wert === "string" && /^[=+\-@\t\r]/.test(wert) ? `'${wert}` : String(wert);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export async function GET(req: NextRequest) {
  const limiter = await rateLimit(`rankings-csv:${getClientIp(req)}`, 10, 60_000);
  if (!limiter.ok) {
    return NextResponse.json(
      { error: "Zu viele Exporte. Bitte kurz warten." },
      {
        status: 429,
        headers: {
          "Retry-After": String(Math.max(1, Math.ceil((limiter.resetAt - Date.now()) / 1000))),
        },
      }
    );
  }

  const sp = req.nextUrl.searchParams;
  const season = sp.get("season")?.trim() ?? "";
  // Die Saison landet im Dateinamen des Content-Disposition-Headers.
  if (season && !/^\d{4}$/.test(season)) {
    return NextResponse.json({ error: "Ungültige Saison." }, { status: 400 });
  }
  const league = sp.get("league")?.trim() ?? "";
  const team = sp.get("team")?.trim() ?? "";
  const position = sp.get("position")?.trim() ?? "";

  const where: Prisma.PlayerWhereInput = {
    AND: [
      ...(season ? [{ season: { equals: season } }] : []),
      ...ligaWhere(league),
      ...(team ? [{ teamId: team }] : []),
      ...(position ? [{ position: { equals: position, mode: "insensitive" as const } }] : []),
      { points: { not: null } },
      // Gleiche Regel wie in der Rangliste: ohne Positionsfilter keine Goalies,
      // und das OR, weil `not` in SQL die NULL-Zeilen mitnähme.
      ...(position ? [] : [{ OR: [{ position: null }, { position: { not: "Goalie" } }] }]),
    ],
  };

  const players = await db.player.findMany({
    where,
    orderBy: [{ points: "desc" }, { goals: "desc" }],
    take: MAX_ZEILEN,
    include: { league: { select: { label: true, gameClass: true } } },
  });

  const kopf = [
    "Rang", "Vorname", "Nachname", "Verein", "Liga/Team", "Saison",
    "Spiele", "Tore", "Assists", "Punkte", "PunkteProSpiel", "Toranteil", "Strafminuten",
  ];

  const zeilen = players.map((p, i) => {
    const schnitt = punkteProSpiel(p.points, p.games);
    const anteil = torAnteil(p.goals, p.assists);
    return [
      i + 1, p.firstName, p.lastName, p.clubName, ligaText(p), p.season,
      p.games, p.goals, p.assists, p.points,
      schnitt === null ? "" : schnitt.toFixed(2),
      anteil === null ? "" : anteil.toFixed(3),
      p.penaltyMin,
    ].map(csvFeld).join(",");
  });

  // BOM voran: ohne ihn liest Excel die Datei als ANSI und macht aus "Sjögren"
  // ein "SjÃ¶gren". Für eine Datei, die in der Schweiz geöffnet wird, zwingend.
  const csv = "﻿" + [kopf.join(","), ...zeilen].join("\r\n") + "\r\n";
  const name = `rangliste${season ? `-${season}` : ""}.csv`;

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
    },
  });
}
