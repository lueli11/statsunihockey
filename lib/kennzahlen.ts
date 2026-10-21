// Abgeleitete Werte. Alle rechnen auf Zahlen, die schon in der Datenbank
// stehen - keine davon braucht einen Upstream-Call.

// Unter dieser Spielzahl sagt "Punkte pro Spiel" mehr über den Zufall als über
// den Spieler: wer ein Spiel bestreitet und dreimal trifft, stünde sonst vor
// jedem, der eine ganze Saison durchgespielt hat.
export const MIN_SPIELE_FUER_SCHNITT = 8;

export function punkteProSpiel(
  points: number | null,
  games: number | null
): number | null {
  if (points === null || games === null || games < MIN_SPIELE_FUER_SCHNITT) return null;
  return points / games;
}

// Anteil der Tore an den eigenen Skorerpunkten. 1 = reiner Vollstrecker,
// 0 = reiner Vorbereiter. Ohne Punkte gibt es nichts aufzuteilen.
export function torAnteil(
  goals: number | null,
  assists: number | null
): number | null {
  if (goals === null || assists === null) return null;
  const summe = goals + assists;
  if (summe === 0) return null;
  return goals / summe;
}

// "Besser als X % der Vergleichsgruppe". Verglichen wird gegen die Zahl derer,
// die strikt weniger Punkte haben - Gleichstand zählt nicht als geschlagen.
export function perzentil(besserAls: number, gruppe: number): number | null {
  if (gruppe <= 1) return null;
  return (besserAls / (gruppe - 1)) * 100;
}

export interface Altersbild {
  schnitt: number;
  juengster: number;
  aeltester: number;
  erfasst: number;
  ohneJahrgang: number;
}

// Alter zum Stichjahr der Saison, nicht zum heutigen Datum: ein Kader von 2021
// soll nicht mit jedem Jahr altern.
export function altersbild(
  jahrgaenge: Array<number | null>,
  season: string
): Altersbild | null {
  const stichjahr = Number.parseInt(season, 10);
  if (Number.isNaN(stichjahr)) return null;

  const jahre = jahrgaenge.filter((j): j is number => j !== null && j > 1900 && j <= stichjahr);
  const ohneJahrgang = jahrgaenge.length - jahre.length;
  if (jahre.length === 0) return null;

  const alter = jahre.map((j) => stichjahr - j);
  return {
    schnitt: alter.reduce((a, b) => a + b, 0) / alter.length,
    juengster: Math.min(...alter),
    aeltester: Math.max(...alter),
    erfasst: jahre.length,
    ohneJahrgang,
  };
}

export interface Karriere {
  saisons: number;
  games: number;
  goals: number;
  assists: number;
  points: number;
}

// Summe über alle Saisons. Fehlende Einzelwerte zählen als nicht vorhanden,
// nicht als null - sonst wäre die Summe kleiner als die sichtbaren Zeilen.
export function karriere(
  zeilen: Array<{
    games: number | null;
    goals: number | null;
    assists: number | null;
    points: number | null;
  }>
): Karriere | null {
  if (zeilen.length === 0) return null;
  const summe = (f: (z: (typeof zeilen)[number]) => number | null) =>
    zeilen.reduce((acc, z) => acc + (f(z) ?? 0), 0);

  return {
    saisons: zeilen.length,
    games: summe((z) => z.games),
    goals: summe((z) => z.goals),
    assists: summe((z) => z.assists),
    points: summe((z) => z.points),
  };
}

// Verdichtet die Liga-Spalte der Saisonstatistik zu Abschnitten: aus sieben
// Zeilen wird "2020-2022 NLB, seit 2023 L-UPL". Erwartet die Zeilen in
// beliebiger Reihenfolge und sortiert selbst aufsteigend.
export function werdegang(
  zeilen: Array<{ season: string; league: string }>
): Array<{ von: string; bis: string; league: string }> {
  const sauber = zeilen
    .filter((z) => z.league && z.season)
    .sort((a, b) => a.season.localeCompare(b.season));

  const abschnitte: Array<{ von: string; bis: string; league: string }> = [];
  for (const z of sauber) {
    const letzter = abschnitte[abschnitte.length - 1];
    if (letzter && letzter.league === z.league) {
      letzter.bis = z.season;
    } else {
      abschnitte.push({ von: z.season, bis: z.season, league: z.league });
    }
  }
  return abschnitte;
}

export interface Liga {
  wert: string; // "league:gameClass"
  label: string;
  gruppe: string;
  seasons: string[];
}

// Standardfilter der Rangliste: die oberste Herrenliga der Saison - L-UPL, bis
// 2021 hiess sie NLA.
export function topLiga(ligen: Liga[], season: string): string {
  return ["24:11", "1:11"].find((w) => ligen.some((l) => l.wert === w && l.seasons.includes(season))) ?? "";
}

// Seitengrösse der Rangliste. Server (erste Seite) und Browser ("Weitere
// laden") müssen denselben Wert benutzen, sonst verrutscht der Offset.
export const RANGLISTE_SEITE = 50;
