const BASE_URL = "https://api-v2.swissunihockey.ch/api";

function authParam() {
  const token = process.env.SWISS_UNIHOCKEY_AUTH_TOKEN;
  if (!token) throw new Error("SWISS_UNIHOCKEY_AUTH_TOKEN ist nicht gesetzt");
  return `auth_token=${encodeURIComponent(token)}`;
}

export async function apiFetch(path: string) {
  const sep = path.includes("?") ? "&" : "?";
  const url = `${BASE_URL}${path}${sep}${authParam()}`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`API ${res.status} für ${path}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

// Types

export interface Club {
  id: string;
  name: string;
}

export interface Team {
  id: string;
  name: string;
}

export interface ApiPlayer {
  apiId: string;
  firstName: string;
  lastName: string;
  number: string | null;
  position: string | null;
  teamId: string;
  teamName: string;
  clubId: string;
  clubName: string;
  season: string;
  goals: number | null;
  assists: number | null;
  points: number | null;
  games: number | null;
  penaltyMin: number | null;
  yearOfBirth: number | null;
}

// Clubs (dropdown format)
// Response: { type:"dropdown", entries: [{ text, set_in_context:{club_id} }] }

// Der Upstream liefert die Position je nach Liga männlich oder weiblich
// ("Stürmer"/"Stürmerin") und lässt sie oft ganz offen ("Nicht bekannt").
// Für Filter und Anzeige braucht es eine Form pro Position.
export function normalizePosition(raw: string): string | null {
  const value = raw.trim();
  if (!value || value === "Nicht bekannt") return null;
  if (/^stürmer/i.test(value)) return "Stürmer";
  if (/^verteidiger/i.test(value)) return "Verteidiger";
  if (/^goalie|^torhüter/i.test(value)) return "Goalie";
  return value;
}

export async function fetchClubs(season: string): Promise<Club[]> {
  const data = await apiFetch(`/clubs?season=${season}`);
  const entries: Array<{ text: string; set_in_context?: { club_id?: number } }> =
    data?.entries ?? [];
  return entries
    .filter((e) => e.set_in_context?.club_id)
    .map((e) => ({
      id: String(e.set_in_context!.club_id),
      name: e.text,
    }));
}

// Teams per club (dropdown format)
// Response: { type:"dropdown", entries: [{ text, set_in_context:{team_id} }] }

export async function fetchTeamsByClub(clubId: string, season: string): Promise<Team[]> {
  const data = await apiFetch(
    `/teams?mode=by_club&season=${season}&club_id=${clubId}`
  );
  const entries: Array<{ text: string; set_in_context?: { team_id?: number } }> =
    data?.entries ?? [];
  return entries
    .filter((e) => e.set_in_context?.team_id)
    .map((e) => ({
      id: String(e.set_in_context!.team_id),
      name: e.text,
    }));
}

// Players in a team (table format)
// Response: { data: { regions: [{ rows: [{ cells: [{text:[string], link?}] }] }] } }
// Spalten: 0=Nr, 1=Position, 2=Name, 3=Jahrgang, 4=Tore, 5=Assists, 6=Punkte, 7=SM
// Wirft Error bei Nicht-NLA/NLB-Teams -> muss Aufrufer abfangen

export async function fetchPlayers(
  teamId: string,
  teamName: string,
  clubId: string,
  clubName: string,
  season: string
): Promise<ApiPlayer[]> {
  // Ohne season liefert die Kaderliste die Zahlen der laufenden Saison. Beim
  // Sync einer vergangenen Saison überschreibt sie damit die korrekten Werte
  // aus der Topscorer-Liste - der Parameter ist nicht optional.
  const data = await apiFetch(`/teams/${teamId}/players?season=${season}`);
  const rows: Array<{
    cells: Array<{ text: string[]; link?: { ids?: number[] } }>;
  }> = data?.data?.regions?.[0]?.rows ?? [];

  const result: ApiPlayer[] = [];

  for (const row of rows) {
    const cells = row.cells;
    if (!cells || cells.length < 3) continue;

    const cellText = (i: number) => cells[i]?.text?.[0]?.trim() ?? "";
    const cellInt = (i: number) => {
      const v = parseInt(cellText(i));
      return isNaN(v) ? null : v;
    };

    const number = cellText(0) || null;
    const position = normalizePosition(cellText(1));
    const fullName = cellText(2);
    // Spalte 3 ist der Jahrgang. Wurde bis zum 20.09.2026 übersprungen, weshalb
    // Player.yearOfBirth leer blieb und das Profil den Wert live nachladen musste.
    const yearOfBirth = cellInt(3);
    const goals = cellInt(4);
    const assists = cellInt(5);
    const points = cellInt(6);
    const penaltyMin = cellInt(7);

    const playerId = String(cells[2]?.link?.ids?.[0] ?? `${teamId}-${fullName}`);

    // API gibt "Vorname Nachname" zurück (z.B. "Marianne Meier")
    const parts = fullName.split(" ");
    const firstName = parts.length > 1 ? parts.slice(0, -1).join(" ") : fullName;
    const lastName = parts.length > 1 ? parts[parts.length - 1] : "";

    if (!fullName) continue;

    result.push({
      apiId: `ps-${season}-${playerId}`,
      firstName,
      lastName,
      number,
      position,
      teamId,
      teamName,
      clubId,
      clubName,
      season,
      goals,
      assists,
      points,
      games: null, // Nicht im Spieler-Endpoint vorhanden.
      penaltyMin,
      yearOfBirth,
    });
  }

  return result;
}

// Aktuelle Saison
// Schweizer Unihockey: Saison beginnt im August, ID = Startjahr
export function currentSeason(): string {
  const now = new Date();
  return now.getMonth() >= 7
    ? String(now.getFullYear())
    : String(now.getFullYear() - 1);
}
