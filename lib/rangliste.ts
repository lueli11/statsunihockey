import { unstable_cache } from "next/cache";
import { Prisma } from "@prisma/client";
import { db } from "./db";
import { MIN_SPIELE_FUER_SCHNITT, type Liga } from "./kennzahlen";
import { ligaGruppe, ligaName } from "./ligen";

// Rangliste und Filter, geteilt von den API-Routen und der Server-Seite
// /rankings - die rendert die erste Seite vor, damit Crawler die Links auf die
// Spielerprofile im HTML finden.

// Der Liga-Filter ist "league:gameClass". Die League-ID taugt nicht, sie wird je
// Saison neu vergeben - so bleibt die Auswahl beim Saisonwechsel stehen. Früher
// filterte er mit `teamName contains`, und das Dropdown zeigte jede Schreibweise
// des Upstreams als eigene Liga ("Damen NLB", "Damen NLB 2020/2021", ...).
export function parseLiga(raw: string): { league: number; gameClass: number } | null {
  const m = /^(\d+):(\d+)$/.exec(raw);
  return m ? { league: Number(m[1]), gameClass: Number(m[2]) } : null;
}

export function ligaWhere(raw: string): Prisma.PlayerWhereInput[] {
  const liga = parseLiga(raw);
  return liga ? [{ league: { league: liga.league, gameClass: liga.gameClass } }] : [];
}

// Dieselbe Bedingung für Rohabfragen, ohne führendes AND.
export function ligaSql(raw: string): Prisma.Sql | null {
  const liga = parseLiga(raw);
  return liga
    ? Prisma.sql`"leagueId" IN (SELECT "id" FROM "League" WHERE "league" = ${liga.league} AND "gameClass" = ${liga.gameClass})`
    : null;
}

// D7: erlaubte Sortierspalten. "ppg" ist kein Spaltenname, sondern ein
// Rechenweg und deshalb weiter unten gesondert behandelt.
export const SORTIERBAR: Record<string, "points" | "goals" | "assists" | "games" | "penaltyMin"> = {
  points: "points",
  goals: "goals",
  assists: "assists",
  games: "games",
  penaltyMin: "penaltyMin",
};

// Gecacht wird die Abfrage, nicht die Route - der Rate-Limiter braucht die IP
// und muss bei jedem Aufruf laufen. Die Argumente gehen automatisch in den
// Cache-Key, jede Filterkombination bekommt also ihren eigenen Eintrag.
// Der Sync läuft nachts um 04:00; eine Stunde Verzug ist unkritisch.
// ponytail: unstable_cache statt `use cache`, Begründung bei getFilters.
export const getRankings = unstable_cache(
  async (season: string, league: string, position: string, page: number, limit: number, sort: string) => {
    const where: Prisma.PlayerWhereInput = {
      AND: [
        ...(season ? [{ season: { equals: season } }] : []),
        ...ligaWhere(league),
        ...(position ? [{ position: { equals: position, mode: "insensitive" as const } }] : []),
        { points: { not: null } },
        // B4: Torhüter gehören nicht in eine Skorerliste - sie stehen dort mit
        // 0 Punkten am Ende und ihre eigentliche Leistung (Gegentore, Fangquote)
        // führt der Upstream in keinem genutzten Endpunkt. Greift nur, wenn eine
        // Position erfasst ist; das sind laut verbesserungen.md 3-6 % der
        // Spieler. Vollständig wird das erst mit B3.
        //
        // Das OR ist zwingend: Prisma übersetzt `not` zu `position <> 'Goalie'`,
        // und in SQL ist das für NULL nicht wahr. Ohne den ersten Zweig fielen
        // alle Spieler ohne erfasste Position aus der Liste - also fast alle.
        ...(position
          ? []
          : [{ OR: [{ position: null }, { position: { not: "Goalie" } }] }]),
      ],
    };

    // C1: Nach Punkten pro Spiel sortieren geht nicht über Prisma - orderBy
    // kennt nur Spalten, keine Ausdrücke. Deshalb eine Rohabfrage mit dem
    // Quotienten im ORDER BY. Alles laden und in JS sortieren wäre die
    // Alternative - genau der Fehler, der in der Suche steckt (D1).
    if (sort === "ppg") {
      const ligaBedingung = ligaSql(league);
      const bedingungen = Prisma.sql`
        "points" IS NOT NULL
        AND "games" >= ${MIN_SPIELE_FUER_SCHNITT}
        ${season ? Prisma.sql`AND "season" = ${season}` : Prisma.empty}
        ${ligaBedingung ? Prisma.sql`AND ${ligaBedingung}` : Prisma.empty}
        ${position
          ? Prisma.sql`AND "position" ILIKE ${position}`
          : Prisma.sql`AND ("position" IS NULL OR "position" <> 'Goalie')`}
      `;

      const [players, zaehlung] = await Promise.all([
        db.$queryRaw<Array<Record<string, unknown>>>`
          SELECT * FROM "Player"
          WHERE ${bedingungen}
          ORDER BY "points"::numeric / "games" DESC, "points" DESC
          LIMIT ${limit} OFFSET ${(page - 1) * limit}
        `,
        db.$queryRaw<Array<{ anzahl: bigint }>>`
          SELECT COUNT(*) AS anzahl FROM "Player" WHERE ${bedingungen}
        `,
      ]);

      // COUNT(*) kommt aus Postgres als bigint zurück und ist nicht
      // JSON-serialisierbar - ohne Number() wirft die Antwort einen TypeError.
      return { players, total: Number(zaehlung[0]?.anzahl ?? 0) };
    }

    // D7: Sortierspalte aus einer festen Zuordnung, nie direkt aus dem
    // Parameter - sonst wäre der Spaltenname aus der URL steuerbar.
    const spalte = SORTIERBAR[sort] ?? "points";
    const [players, total] = await Promise.all([
      db.player.findMany({
        where,
        orderBy: [{ [spalte]: { sort: "desc", nulls: "last" } }, { goals: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      db.player.count({ where }),
    ]);

    return { players, total };
  },
  ["rankings"],
  { revalidate: 3600 }
);

// ponytail: unstable_cache ist in Next 16 zugunsten von `use cache` abgelöst.
// Der Umstieg verlangt `cacheComponents: true` und damit Suspense-Grenzen auf
// jeder dynamischen Seite - zu viel Umbau für eine Abfrage, die sich einmal
// täglich ändert. Wechseln, sobald das Projekt cacheComponents ohnehin setzt.
export const getFilters = unstable_cache(
  async () => {
    const [seasonRows, positionRows, leagueRows] = await Promise.all([
      db.player.findMany({
        distinct: ["season"],
        select: { season: true },
        orderBy: { season: "desc" },
      }),
      db.player.findMany({
        distinct: ["position"],
        select: { position: true },
        where: { position: { not: null } },
        orderBy: { position: "asc" },
      }),
      // Nur Ligen, in denen auch Spieler stehen - der Upstream führt Einträge
      // wie "Herren Test" oder Regionalligen ohne Topscorer-Liste.
      db.league.findMany({
        where: { players: { some: {} } },
        select: { season: true, league: true, gameClass: true, label: true },
        orderBy: { season: "desc" },
      }),
    ]);

    const ligen = new Map<string, Liga>();
    for (const r of leagueRows) {
      const wert = `${r.league}:${r.gameClass}`;
      // Absteigend nach Saison: der erste Eintrag trägt den aktuellen Namen.
      const liga = ligen.get(wert) ?? {
        wert,
        label: ligaName(r.label, r.gameClass),
        gruppe: ligaGruppe(r.gameClass),
        seasons: [],
      };
      liga.seasons.push(r.season);
      ligen.set(wert, liga);
    }

    const gruppen = ["Herren", "Damen", "Nachwuchs und Senioren"];
    // L-UPL (24) und davor NLA (1) sind die oberste Liga, die Nummern darunter
    // steigen mit der Spielklasse ab.
    const stufe = (wert: string) => {
      const [league, gameClass] = wert.split(":").map(Number);
      return (league === 24 ? 0 : league) * 100 + gameClass;
    };
    const leagues = [...ligen.values()].sort(
      (a, b) => gruppen.indexOf(a.gruppe) - gruppen.indexOf(b.gruppe) || stufe(a.wert) - stufe(b.wert)
    );

    return {
      seasons: seasonRows.map((r) => r.season),
      positions: positionRows.map((r) => r.position).filter(Boolean) as string[],
      leagues,
    };
  },
  ["filters"],
  { revalidate: 3600 }
);
