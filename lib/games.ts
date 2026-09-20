// Spiele aus /api/games?mode=team. Dieser Modus ist belegt: das Spielerprofil
// zieht damit seit jeher "Letzte Spiele". Ein mode=league wäre pro Liga ein
// Call statt pro Team - ungeprüft, und ein erfundener Endpunkt hat dieses
// Projekt schon einmal eine stille 404-Schleife gekostet (verbesserungen.md).

export interface ParsedGame {
  season: string;
  playedAt: Date;
  homeName: string;
  awayName: string;
  homeGoals: number;
  awayGoals: number;
  // Beim Team-Modus steht in jeder Zeile eines der beiden Teams für das
  // abgefragte; der Upstream hebt dessen Zelle hervor. Ohne diese Angabe
  // liesse sich die teamId keiner Seite zuordnen.
  ownIsHome: boolean;
}

// Der Upstream liefert "21.09.2026\n16:00" - Tag zuerst, Schweizer Schreibweise.
// Date.parse() liest das als Monat zuerst oder gar nicht, deshalb von Hand.
export function parseSwissDateTime(raw: string): Date | null {
  const [datePart, timePart] = raw.split("\n").map((s) => s.trim());
  const m = datePart?.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (!m) return null;

  const [, day, month, year] = m;
  const t = timePart?.match(/^(\d{1,2}):(\d{2})/);
  const hour = t ? Number(t[1]) : 0;
  const minute = t ? Number(t[2]) : 0;

  // Als UTC bauen: die Uhrzeit ist Anzeigewert, keine Zeitzonenrechnung.
  // Ein lokales new Date(...) würde je nach Serverzeitzone den Tag verschieben.
  const d = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), hour, minute));
  return Number.isNaN(d.getTime()) ? null : d;
}

// Zeilenformat wie in fetchRecentGames: 0=Datum/Zeit, 2=Heim, 3=Gast, 4=Resultat.
export function parseGameRows(
  rows: Array<{ cells: Array<{ text?: string[]; highlight?: boolean }> }>,
  season: string
): ParsedGame[] {
  const games: ParsedGame[] = [];

  for (const row of rows) {
    const cells = row.cells ?? [];
    const tx = (i: number) => cells[i]?.text?.[0]?.trim() ?? "";

    const playedAt = parseSwissDateTime(tx(0));
    const homeName = tx(2);
    const awayName = tx(3);
    const result = tx(4);

    // Noch nicht gespielt, abgesagt oder forfait: kein Resultat, keine Zeile.
    if (!playedAt || !homeName || !awayName || !result.includes(":")) continue;
    const [homeGoals, awayGoals] = result.split(":").map((s) => Number.parseInt(s.trim(), 10));
    if (Number.isNaN(homeGoals) || Number.isNaN(awayGoals)) continue;

    games.push({
      season,
      playedAt,
      homeName,
      awayName,
      homeGoals,
      awayGoals,
      ownIsHome: cells[2]?.highlight === true,
    });
  }

  return games;
}

export interface TeamRecord {
  played: number;
  won: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  homeWon: number;
  homePlayed: number;
  awayWon: number;
  awayPlayed: number;
}

// Unihockey kennt im Grunddurchgang keine Unentschieden mehr, aber alte Saisons
// und abgebrochene Partien haben welche - deshalb wird "nicht gewonnen" nicht
// pauschal als Niederlage gezählt.
export function buildRecord(
  games: Array<{ homeName: string; homeGoals: number; awayGoals: number }>,
  teamName: string
): TeamRecord {
  const r: TeamRecord = {
    played: 0, won: 0, lost: 0, goalsFor: 0, goalsAgainst: 0,
    homeWon: 0, homePlayed: 0, awayWon: 0, awayPlayed: 0,
  };

  for (const g of games) {
    const isHome = g.homeName === teamName;
    const own = isHome ? g.homeGoals : g.awayGoals;
    const other = isHome ? g.awayGoals : g.homeGoals;

    r.played++;
    r.goalsFor += own;
    r.goalsAgainst += other;
    if (own > other) r.won++;
    else if (own < other) r.lost++;

    if (isHome) {
      r.homePlayed++;
      if (own > other) r.homeWon++;
    } else {
      r.awayPlayed++;
      if (own > other) r.awayWon++;
    }
  }

  return r;
}
