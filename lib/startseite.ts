import { unstable_cache } from "next/cache";
import { db } from "./db";
import { ligaName } from "./ligen";
import { formatSpieltag, GESPIELT, ligaDerPartie, ligenDerTeams } from "./spiele";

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

// Bis 2022/23 stehen nur die beiden obersten Ligen in der Datenbank, danach
// alle. Das gilt für jede Auswertung über mehrere Saisons und gehört deshalb
// direkt unter die Überschrift, nicht in eine Fussnote. Die erste Saison kommt
// aus den Daten, damit der Satz einen Nachzug älterer Saisons überlebt.
// Playoffs fehlen, weil /topscorers/su ohne phase nur die Qualifikation
// liefert. Das Profil fragt live ab und zeigt deshalb mehr Punkte.
export function erfasstText(ersteSaison: string): string {
  return `Erfasst ab ${saisonText(ersteSaison)}, bis 2022/23 nur die obersten zwei Ligen, ohne Playoffs.`;
}

// Karriere-Rekorde: so viele Plätze je Liste. Drei Listen zu zehn wären auf
// dem Telefon 30 Zeilen untereinander.
const KARRIERE_PLAETZE = 5;

type KarriereZeile = {
  id: number;
  firstName: string;
  lastName: string;
  clubName: string;
  points: number | null;
  goals: number | null;
  assists: number | null;
  saisons: number;
  rPunkte: number;
  rTore: number;
  rAssists: number;
};

// Alles, was die Startseite neben der Suche zeigt. unstable_cache legt das
// Ergebnis als JSON ab - deshalb stehen Daten hier schon als Text, ein Date
// käme beim nächsten Treffer als String zurück.
export const getStartseite = unstable_cache(
  async () => {
    const saisons = await db.player.aggregate({ _min: { season: true }, _max: { season: true } });
    const neueste = saisons._max.season;
    const aelteste = saisons._min.season;
    if (!neueste || !aelteste) return null;

    const ohneGoalie = { OR: [{ position: null }, { position: { not: "Goalie" } }] };

    const [zaehler, spielerAnzahl, top, rekordIds, hoechste, karriere] = await Promise.all([
      db.game.aggregate({
        where: { season: neueste, ...GESPIELT },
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
      // Höchster Sieg = grösste Tordifferenz, bei Gleichstand das torreichere
      // Spiel. Ohne den Filter auf gespielte Partien stünden die kommenden
      // zuoberst: Postgres sortiert NULL bei DESC zuerst.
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
        WHERE "homeGoals" IS NOT NULL
        ORDER BY abs("homeGoals" - "awayGoals") DESC, "homeGoals" + "awayGoals" DESC
        LIMIT 10
      `,
      // Karriere je Person über swissId: Player hat genau eine Zeile je Person
      // und Saison, die Summe zählt also nichts doppelt. Ein Durchgang für alle
      // drei Listen, die Ränge kommen aus row_number. Name, Verein und Link
      // stammen aus der jüngsten Saison der Person.
      db.$queryRaw<KarriereZeile[]>`
        WITH k AS (
          SELECT "swissId",
                 SUM("points")::int AS "points", SUM("goals")::int AS "goals", SUM("assists")::int AS "assists",
                 COUNT(*)::int AS "saisons"
          FROM "Player"
          WHERE "swissId" IS NOT NULL
          GROUP BY "swissId"
        ), r AS (
          SELECT *,
                 row_number() OVER (ORDER BY "points" DESC NULLS LAST, "goals" DESC NULLS LAST, "swissId")::int AS "rPunkte",
                 row_number() OVER (ORDER BY "goals" DESC NULLS LAST, "points" DESC NULLS LAST, "swissId")::int AS "rTore",
                 row_number() OVER (ORDER BY "assists" DESC NULLS LAST, "points" DESC NULLS LAST, "swissId")::int AS "rAssists"
          FROM k
        )
        SELECT DISTINCT ON (r."swissId") p."id", p."firstName", p."lastName", p."clubName",
               r."points", r."goals", r."assists", r."saisons",
               r."rPunkte", r."rTore", r."rAssists"
        FROM r JOIN "Player" p ON p."swissId" = r."swissId"
        WHERE r."rPunkte" <= ${KARRIERE_PLAETZE} OR r."rTore" <= ${KARRIERE_PLAETZE} OR r."rAssists" <= ${KARRIERE_PLAETZE}
        ORDER BY r."swissId", p."season" DESC
      `,
    ]);

    const karriereListe = (rang: "rPunkte" | "rTore" | "rAssists") =>
      karriere
        .filter((k) => k[rang] <= KARRIERE_PLAETZE)
        .sort((a, b) => a[rang] - b[rang])
        .map(({ rPunkte: _p, rTore: _t, rAssists: _a, ...k }) => k);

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
      ersteSaison: aelteste,
      karriere: {
        punkte: karriereListe("rPunkte"),
        tore: karriereListe("rTore"),
        assists: karriereListe("rAssists"),
      },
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
