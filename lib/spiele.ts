import { db } from "./db";
import { ligaName } from "./ligen";

// Liga je Team, abgeleitet aus Player.leagueId. `Game` kennt keine Liga (der
// Team-Modus liefert sie nicht), also gilt die häufigste Liga der Spieler eines
// Teams. Ein Team kann in mehreren Topscorer-Listen stehen - Junioren, die
// auch bei den Aktiven skoren -, deshalb die Mehrheit und nicht irgendeine.
export async function ligenDerTeams(teamIds: string[]): Promise<Map<string, string>> {
  if (teamIds.length === 0) return new Map();
  const zeilen = await db.$queryRaw<Array<{ teamId: string; label: string; gameClass: number }>>`
    SELECT DISTINCT ON (p."teamId") p."teamId", l."label", l."gameClass"
    FROM "Player" p JOIN "League" l ON l."id" = p."leagueId"
    WHERE p."teamId" = ANY(${teamIds})
    GROUP BY p."teamId", l."label", l."gameClass"
    ORDER BY p."teamId", count(*) DESC
  `;
  return new Map(zeilen.map((z) => [z.teamId, ligaName(z.label, z.gameClass)]));
}

export const LIGAUEBERGREIFEND = "Ligaübergreifend";
export const OHNE_LIGA = "Liga unbekannt";

// Beide Teams in verschiedenen Ligen: Cup oder Barrage. Kennt man nur eine
// Seite, gilt deren Liga - die andere fehlt meist nur, weil sie nicht gesynct ist.
export function ligaDerPartie(heim: string | undefined, gast: string | undefined): string {
  if (heim && gast && heim !== gast) return LIGAUEBERGREIFEND;
  return heim ?? gast ?? OHNE_LIGA;
}

// Die Anstosszeit fehlt in allen gespeicherten Partien, playedAt steht auf
// Mitternacht UTC. Deshalb in UTC formatieren - Europe/Zurich zeigte denselben
// Tag, aber nur, solange die Uhrzeit wirklich 00:00 bleibt.
export function formatSpieltag(d: Date): string {
  return d.toLocaleDateString("de-CH", {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
