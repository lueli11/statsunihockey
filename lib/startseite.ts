import { unstable_cache } from "next/cache";
import { db } from "./db";
import { ligaName } from "./ligen";
import { formatSpieltag, ligaDerPartie, ligenDerTeams } from "./spiele";

// "2026" -> "2026/27"
export function saisonText(season: string): string {
  return `${season}/${String(Number(season) + 1).slice(2)}`;
}

const SPIELER_FELDER = {
  id: true,
  firstName: true,
  lastName: true,
  clubName: true,
  season: true,
  games: true,
  goals: true,
  assists: true,
  points: true,
  league: { select: { label: true, gameClass: true } },
} as const;

type SpielerZeile = {
  id: number;
  firstName: string;
  lastName: string;
  clubName: string;
  season: string;
  games: number | null;
  goals: number | null;
  assists: number | null;
  points: number | null;
  league: { label: string; gameClass: number } | null;
};

function mitLiga(p: SpielerZeile) {
  const { league, ...rest } = p;
  return { ...rest, liga: league ? ligaName(league.label, league.gameClass) : null };
}

// Alles, was die Startseite neben der Suche zeigt. unstable_cache legt das
// Ergebnis als JSON ab - deshalb stehen Daten hier schon als Text, ein Date
// käme beim nächsten Treffer als String zurück.
export const getStartseite = unstable_cache(
  async () => {
    const neueste = (await db.player.findFirst({ orderBy: { season: "desc" }, select: { season: true } }))
      ?.season;
    if (!neueste) return null;

    const ohneGoalie = { OR: [{ position: null }, { position: { not: "Goalie" } }] };

    const [zaehler, spielerAnzahl, top, rekordIds, hoechste] = await Promise.all([
      db.game.aggregate({
        where: { season: neueste },
        _count: { _all: true },
        _sum: { homeGoals: true, awayGoals: true },
      }),
      db.player.count({ where: { season: neueste } }),
      db.player.findMany({
        where: { season: neueste, points: { not: null }, ...ohneGoalie },
        orderBy: [{ points: "desc" }, { goals: "desc" }],
        take: 10,
        select: SPIELER_FELDER,
      }),
      db.$queryRaw<Array<{ id: number }>>`
        SELECT DISTINCT ON ("season") "id" FROM "Player"
        WHERE "points" IS NOT NULL
        ORDER BY "season" DESC, "points" DESC, "goals" DESC
      `,
      // Höchster Sieg = grösste Tordifferenz, bei Gleichstand das torreichere Spiel.
      db.$queryRaw<
        Array<{
          id: number;
          playedAt: Date;
          homeName: string;
          awayName: string;
          homeTeamId: string | null;
          awayTeamId: string | null;
          homeGoals: number;
          awayGoals: number;
        }>
      >`
        SELECT "id", "playedAt", "homeName", "awayName", "homeTeamId", "awayTeamId", "homeGoals", "awayGoals"
        FROM "Game"
        ORDER BY abs("homeGoals" - "awayGoals") DESC, "homeGoals" + "awayGoals" DESC
        LIMIT 10
      `,
    ]);

    const [rekorde, ligen] = await Promise.all([
      db.player.findMany({
        where: { id: { in: rekordIds.map((r) => r.id) } },
        orderBy: { season: "desc" },
        select: SPIELER_FELDER,
      }),
      ligenDerTeams(
        hoechste.flatMap((g) => [g.homeTeamId, g.awayTeamId]).filter((t): t is string => t !== null)
      ),
    ]);

    return {
      season: neueste,
      zaehler: {
        spiele: zaehler._count._all,
        tore: (zaehler._sum.homeGoals ?? 0) + (zaehler._sum.awayGoals ?? 0),
        spieler: spielerAnzahl,
      },
      top: top.map(mitLiga),
      rekorde: rekorde.map(mitLiga),
      hoechste: hoechste.map((g) => {
        const heim = g.homeTeamId ? ligen.get(g.homeTeamId) : undefined;
        const gast = g.awayTeamId ? ligen.get(g.awayTeamId) : undefined;
        return {
          id: g.id,
          datum: formatSpieltag(g.playedAt),
          // Kantersiege sind oft Cupspiele gegen ein nicht erfasstes Team. Mit nur
          // einer bekannten Seite stünde dort deren Liga - beim 42:1 im Cup die
          // L-UPL. Deshalb nur mit beiden Seiten.
          liga: heim && gast ? ligaDerPartie(heim, gast) : null,
          homeName: g.homeName,
          awayName: g.awayName,
          homeGoals: g.homeGoals,
          awayGoals: g.awayGoals,
        };
      }),
    };
  },
  ["startseite"],
  { revalidate: 3600 }
);
