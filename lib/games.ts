// Spiele aus /api/games?mode=team. Dieser Modus ist belegt: das Spielerprofil
// zieht damit seit jeher "Letzte Spiele". Ein mode=league wäre pro Liga ein
// Call statt pro Team - ungeprüft, und ein erfundener Endpunkt hat dieses
// Projekt schon einmal eine stille 404-Schleife gekostet (verbesserungen.md).

export interface ParsedGame {
  season: string;
  playedAt: Date;
  homeName: string;
  awayName: string;
  // Beide null: die Partie kommt erst noch.
  homeGoals: number | null;
  awayGoals: number | null;
  // Beim Team-Modus steht in jeder Zeile eines der beiden Teams für das
  // abgefragte; der Upstream hebt dessen Zelle hervor. Ohne diese Angabe
  // liesse sich die teamId keiner Seite zuordnen.
  ownIsHome: boolean;
  // Spiel-ID des Upstreams aus row.link.ids - der einzige Weg zu den
  // Ereignissen unter /api/game_events.
  apiId: number | null;
}

// "21.09.2026\n16:00" - Tag zuerst, Schweizer Schreibweise. Date.parse() liest
// das als Monat zuerst oder gar nicht, deshalb von Hand.
// Um den heutigen Tag herum schreibt der Upstream "gestern", "heute" usw.
// statt eines Datums. Ohne Übersetzung fielen gerade die Partien des letzten
// Wochenendes heraus und blieben ohne Resultat (gefunden am 25.10.2026).
const RELATIVE_TAGE: Record<string, number> = {
  vorgestern: -2,
  gestern: -1,
  heute: 0,
  morgen: 1,
  übermorgen: 2,
};

export function parseSwissDateTime(raw: string, now = new Date()): Date | null {
  const [datePart, timePart] = raw.split("\n").map((s) => s.trim());
  const m = datePart?.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  const offset = RELATIVE_TAGE[datePart?.toLowerCase() ?? ""];
  let day: string, month: string, year: string;
  if (m) {
    [, day, month, year] = m;
  } else if (offset !== undefined) {
    // "Heute" ist der Schweizer Kalendertag, nicht der des Servers.
    // sv-SE schreibt YYYY-MM-DD wie lib/spiele.ts; en-CA hängt an der ICU-Version.
    const heute = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" });
    const [y, mo, d] = heute.split("-").map(Number);
    const tag = new Date(Date.UTC(y, mo - 1, d + offset));
    [day, month, year] = [tag.getUTCDate(), tag.getUTCMonth() + 1, tag.getUTCFullYear()].map(String);
  } else {
    return null;
  }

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
  rows: Array<{
    cells: Array<{ text?: string[]; highlight?: boolean }>;
    link?: { ids?: number[] };
  }>,
  season: string
): ParsedGame[] {
  const games: ParsedGame[] = [];

  for (const row of rows) {
    const cells = row.cells ?? [];
    const tx = (i: number) => cells[i]?.text?.[0]?.trim() ?? "";

    // Datum und Anstosszeit stehen als zwei Einträge in text:
    // ["12.09.2026", "19:00"]. Bis zum 21.10.2026 las der Parser nur den
    // ersten, deshalb stand playedAt überall auf 00:00.
    const playedAt = parseSwissDateTime((cells[0]?.text ?? []).join("\n"));
    const homeName = tx(2);
    const awayName = tx(3);
    const result = tx(4);

    // Abgesagte Partien tragen "Abgesagt" statt eines Datums und "-:-" als
    // Resultat. Ohne Datum gibt es nichts anzuzeigen.
    if (!playedAt || !homeName || !awayName) continue;

    // Leeres Resultat: die Partie kommt noch. Sie wird gespeichert, damit es
    // einen Spielplan gibt; jede Auswertung von Resultaten filtert sie aus.
    let homeGoals: number | null = null;
    let awayGoals: number | null = null;
    // "-" oder "-:-" ohne Absage: noch kein Resultat, wie ein leeres.
    if (result && !/^-(\s*:\s*-)?$/.test(result)) {
      // Forfait steht als "5:0 (ff)" da und zählt wie ein Resultat. Jede
      // andere Form wird übersprungen statt geraten.
      const m = result.match(/^(\d+)\s*:\s*(\d+)(?:\s*\(ff\))?$/);
      if (!m) continue;
      homeGoals = Number(m[1]);
      awayGoals = Number(m[2]);
    }

    games.push({
      season,
      playedAt,
      homeName,
      awayName,
      homeGoals,
      awayGoals,
      ownIsHome: cells[2]?.highlight === true,
      apiId: row.link?.ids?.[0] ?? null,
    });
  }

  return games;
}

// Spiel-IDs der abgesagten Zeilen. Eine Partie, die als kommend gespeichert
// war, verschwindet sonst nie: Playoff-Spiele, die es nicht mehr braucht,
// stünden bis zu ihrem Datum im Spielplan.
export function abgesagteIds(
  rows: Array<{ cells: Array<{ text?: string[] }>; link?: { ids?: number[] } }>
): number[] {
  return rows
    .filter((r) => r.cells?.[0]?.text?.[0]?.trim() === "Abgesagt")
    .map((r) => r.link?.ids?.[0])
    .filter((id): id is number => typeof id === "number");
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

// ── Spielereignisse (B3) ──────────────────────────────────────────────────────

export interface ParsedEvent {
  minute: string | null;
  typ: "tor" | "strafe" | "bester" | "sonstiges";
  roh: string;
  team: string;
  spieler: string | null;
  assist: string | null;
  standHeim: number | null;
  standGast: number | null;
}

// Der Upstream schreibt den Torschützen als "N. Püntener (O. Weissbach)" -
// Vorlage in Klammern, oft aber auch gar keine. Namen sind abgekürzt und ohne
// ID; eine Zuordnung zu Player wäre geraten, nicht gewusst.
function teileSpieler(text: string): { spieler: string | null; assist: string | null } {
  const roh = text.trim();
  if (!roh) return { spieler: null, assist: null };
  const m = roh.match(/^(.+?)\s*\((.+)\)\s*$/);
  return m
    ? { spieler: m[1].trim(), assist: m[2].trim() }
    : { spieler: roh, assist: null };
}

function typVon(ereignis: string): ParsedEvent["typ"] {
  if (/^Torsch/i.test(ereignis)) return "tor";
  if (/Strafe/i.test(ereignis)) return "strafe";
  if (/^Bester Spieler/i.test(ereignis)) return "bester";
  return "sonstiges";
}

// Spalten: 0=Minute, 1=Ereignis, 2=Mannschaft, 3=Spielername.
export function parseEventRows(
  rows: Array<{ cells: Array<{ text?: string[] }> }>
): ParsedEvent[] {
  const events: ParsedEvent[] = [];

  for (const row of rows) {
    const cells = row.cells ?? [];
    const tx = (i: number) => cells[i]?.text?.[0]?.trim() ?? "";

    const ereignis = tx(1);
    if (!ereignis) continue;

    // "Torschütze 1:6" trägt den Spielstand nach dem Treffer mit.
    const stand = ereignis.match(/(\d+)\s*:\s*(\d+)/);
    const { spieler, assist } = teileSpieler(tx(3));

    events.push({
      minute: tx(0) || null,
      typ: typVon(ereignis),
      roh: ereignis,
      team: tx(2),
      spieler,
      assist,
      standHeim: stand ? Number(stand[1]) : null,
      standGast: stand ? Number(stand[2]) : null,
    });
  }

  return events;
}

// "58:15" -> 3495. Verlängerung läuft einfach über 60:00 hinaus weiter.
export function sekundeVon(minute: string | null): number | null {
  const m = minute?.match(/^(\d{1,3}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export interface Treffer {
  sekunde: number;
  minute: string;
  heim: boolean;
  standHeim: number;
  standGast: number;
  spieler: string | null;
  assist: string | null;
  roh: string;
}

// Tore in zeitlicher Folge. Erkannt am Spielstand, nicht am Typ: "Eigentor 1:0"
// läuft unter "sonstiges" und ist trotzdem ein Treffer. Aus demselben Grund
// kommt die Seite aus der Standänderung und nicht aus dem Teamnamen - bei einem
// Eigentor steht dort womöglich die Mannschaft, die es kassiert hat.
export function trefferfolge(
  events: Array<{
    minute: string | null;
    roh: string;
    spieler: string | null;
    assist: string | null;
    standHeim: number | null;
    standGast: number | null;
  }>
): Treffer[] {
  const tore = events
    .map((e) => ({ e, sekunde: sekundeVon(e.minute) }))
    .filter(
      (x): x is { e: typeof x.e & { standHeim: number; standGast: number }; sekunde: number } =>
        x.sekunde !== null && x.e.standHeim !== null && x.e.standGast !== null
    )
    // Gleiche Minute: nach Spielstand, damit 2:1 nicht vor 1:1 steht.
    .sort(
      (a, b) =>
        a.sekunde - b.sekunde ||
        a.e.standHeim + a.e.standGast - (b.e.standHeim + b.e.standGast)
    );

  let vorher = 0;
  return tore.map(({ e, sekunde }) => {
    const heim = e.standHeim > vorher;
    vorher = e.standHeim;
    return {
      sekunde,
      minute: e.minute ?? "",
      heim,
      standHeim: e.standHeim,
      standGast: e.standGast,
      spieler: e.spieler,
      assist: e.assist,
      roh: e.roh,
    };
  });
}

// "n.V." / "n.P." aus den Rahmenereignissen - sonst passt die Torfolge beim
// Penaltyschiessen nicht zum Resultat, und niemand sieht, warum.
export function entscheidung(roh: string[]): "n.V." | "n.P." | null {
  if (roh.includes("Penaltyschiessen")) return "n.P.";
  if (roh.includes("Beginn Verlängerung")) return "n.V.";
  return null;
}

export interface Skorer {
  name: string;
  tore: number;
  assists: number;
  punkte: number;
}

// Skorerliste aus Toren. Gruppiert nach dem Namen, wie ihn der Upstream
// schreibt - mehr gibt die Quelle nicht her (keine IDs).
export function skorerAusEvents(
  events: Array<{ typ: string; team: string; spieler: string | null; assist: string | null }>,
  team?: string
): Skorer[] {
  const proName = new Map<string, Skorer>();
  const zaehle = (name: string, feld: "tore" | "assists") => {
    const e = proName.get(name) ?? { name, tore: 0, assists: 0, punkte: 0 };
    e[feld]++;
    e.punkte = e.tore + e.assists;
    proName.set(name, e);
  };

  for (const ev of events) {
    if (ev.typ !== "tor") continue;
    if (team && ev.team !== team) continue;
    if (ev.spieler) zaehle(ev.spieler, "tore");
    if (ev.assist) zaehle(ev.assist, "assists");
  }

  return [...proName.values()].sort(
    (a, b) => b.punkte - a.punkte || b.tore - a.tore || a.name.localeCompare(b.name)
  );
}
