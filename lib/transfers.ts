import { unstable_cache } from "next/cache";
import { db } from "./db";
import { ligaName } from "./ligen";
import { previousSeason } from "./player-id";

export interface Seite {
  club: string;
  teamId: string | null;
  liga: string | null;
  ligaWert: string | null; // "league:gameClass", wie im Liga-Filter
  points: number | null;
}

export interface Transfer {
  playerId: number;
  name: string;
  von: Seite;
  nach: Seite;
}

type Zeile = {
  id: number;
  firstName: string;
  lastName: string;
  nClub: string;
  nTeam: string | null;
  nPoints: number | null;
  nLabel: string | null;
  nLeague: number | null;
  nKlasse: number | null;
  vClub: string;
  vTeam: string | null;
  vPoints: number | null;
  vLabel: string | null;
  vLeague: number | null;
  vKlasse: number | null;
};

function seite(
  club: string,
  teamId: string | null,
  points: number | null,
  label: string | null,
  league: number | null,
  klasse: number | null
): Seite {
  return {
    club,
    teamId,
    points,
    liga: label && klasse !== null ? ligaName(label, klasse) : null,
    ligaWert: league !== null && klasse !== null ? `${league}:${klasse}` : null,
  };
}

// R3: Wer in dieser Saison bei einem anderen Verein steht als in der Vorsaison.
// Abgeglichen über swissId, also exakt - kein Namensvergleich.
//
// Bewusst nur aus Player, ohne ClubHistory als Rückfall: ClubHistory stammt
// von unihockeystats.ch und schreibt Vereine anders ("Skorpion Emmental
// Zollbrück" statt "UHV Skorpion Emmental"). Jeder solche Fall stünde hier
// als Transfer. Wer in der Vorsaison nicht in Player steht, zählt als
// "Herkunft unbekannt" und erscheint nicht in der Liste.
//
// Eine Grenze bleibt: Player hat je Person und Saison eine Zeile. Spielt
// jemand in zwei Teams verschiedener Vereine (Junioren-Kooperationen), gewinnt
// eines davon - ein Wechsel zwischen den beiden kann dann nur scheinbar sein.
export const getTransfers = unstable_cache(
  async (season: string) => {
    const prev = previousSeason(season);
    if (!prev) return { transfers: [] as Transfer[], ohneVorsaison: 0 };

    const [zeilen, ohne] = await Promise.all([
      db.$queryRaw<Zeile[]>`
        SELECT n."id", n."firstName", n."lastName",
               n."clubName" AS "nClub", n."teamId" AS "nTeam", n."points" AS "nPoints",
               ln."label" AS "nLabel", ln."league" AS "nLeague", ln."gameClass" AS "nKlasse",
               v."clubName" AS "vClub", v."teamId" AS "vTeam", v."points" AS "vPoints",
               lv."label" AS "vLabel", lv."league" AS "vLeague", lv."gameClass" AS "vKlasse"
        FROM "Player" n
        JOIN "Player" v ON v."swissId" = n."swissId" AND v."season" = ${prev}
        LEFT JOIN "League" ln ON ln."id" = n."leagueId"
        LEFT JOIN "League" lv ON lv."id" = v."leagueId"
        WHERE n."season" = ${season}
          -- Über die Vereins-ID, damit eine Umbenennung kein Wechsel ist. Der
          -- Name nur, wo eine Seite keine ID hat (Team fehlte in /teams).
          AND CASE WHEN n."clubId" IS NOT NULL AND v."clubId" IS NOT NULL
                   THEN n."clubId" <> v."clubId"
                   ELSE n."clubName" <> v."clubName" END
        ORDER BY v."points" DESC NULLS LAST, n."points" DESC NULLS LAST, n."lastName"
      `,
      db.$queryRaw<Array<{ anzahl: bigint }>>`
        SELECT COUNT(*) AS "anzahl" FROM "Player" n
        WHERE n."season" = ${season} AND n."swissId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "Player" v WHERE v."swissId" = n."swissId" AND v."season" = ${prev})
      `,
    ]);

    return {
      transfers: zeilen.map(
        (z): Transfer => ({
          playerId: z.id,
          name: `${z.firstName} ${z.lastName}`.trim(),
          von: seite(z.vClub, z.vTeam, z.vPoints, z.vLabel, z.vLeague, z.vKlasse),
          nach: seite(z.nClub, z.nTeam, z.nPoints, z.nLabel, z.nLeague, z.nKlasse),
        })
      ),
      // bigint ist nicht JSON-serialisierbar, und unstable_cache legt JSON ab.
      ohneVorsaison: Number(ohne[0]?.anzahl ?? 0),
    };
  },
  ["transfers"],
  { revalidate: 3600 }
);
