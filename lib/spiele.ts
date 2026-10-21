import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { ligaName } from "./ligen";

// Seit dem 21.10.2026 stehen auch kommende Partien in Game, mit homeGoals und
// awayGoals null. Jede Abfrage, die Resultate zeigt, zählt oder sortiert,
// braucht diesen Filter. TypeScript merkt es nur dort, wo gerechnet wird -
// ein Zähler, ein ORDER BY oder ein take mit offenen Partien bleibt still
// falsch. Der Parser setzt beide Tore gemeinsam, eine Spalte genügt.
export const GESPIELT = { homeGoals: { not: null } } satisfies Prisma.GameWhereInput;

// Prisma verengt den Typ nach dem Filter nicht, das macht dieser Wächter. Nie
// mit `?? 0` auflösen: Das machte aus einer kommenden Partie ein 0:0.
export function gespielt<T extends { homeGoals: number | null; awayGoals: number | null }>(
  g: T
): g is T & { homeGoals: number; awayGoals: number } {
  return g.homeGoals !== null && g.awayGoals !== null;
}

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

// playedAt ist die Schweizer Ortszeit, als UTC abgelegt (parseSwissDateTime).
// Deshalb in UTC formatieren: Europe/Zurich verschöbe die Anzeige um eine
// oder zwei Stunden, und eine Partie um 23:30 landete am Folgetag.
export function formatSpieltag(d: Date): string {
  return d.toLocaleDateString("de-CH", {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

// "19:00". Partien, die vor dem 21.10.2026 gezogen und seither nicht neu
// abgefragt wurden, stehen auf 00:00 - das heisst "Zeit unbekannt", nicht
// Anstoss um Mitternacht.
export function anstosszeit(d: Date): string | null {
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0) return null;
  return d.toLocaleTimeString("de-CH", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
}

// Der heutige Tag in der Schweiz, im selben Format wie playedAt: Mitternacht
// als UTC. Ein Vergleich mit new Date() läge eine oder zwei Stunden daneben.
export function heuteInDerSchweiz(): Date {
  const tag = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Zurich" }).format(new Date());
  return new Date(`${tag}T00:00:00.000Z`);
}
