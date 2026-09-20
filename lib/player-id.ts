// Player.apiId trägt die swissunihockey-ID des Spielers als Bestandteil eines
// Strings; ClubHistory und PlayerLicense sind über genau diese ID verknüpft,
// ohne Fremdschlüssel. Jede Auswertung über beide Tabellen geht deshalb durch
// diese drei Funktionen - nicht an zwei Orten parsen.

// Seit dem 18.09.2026 lautet die apiId "ps-<saison>-<id>"; davor "player-<id>",
// teils mit angehängter Saison. Beide Formen müssen gelesen werden, sonst
// fehlen auf dem Profil Jahrgang, Grösse, Statistik und Lizenzen.
export function extractSwissId(apiId: string): string | null {
  const m =
    apiId.match(/^ps-\d{4}-(\d+)(?:-\d{4})?$/) ??
    apiId.match(/^player-(\d+)(?:-\d{4})?$/);
  return m ? m[1] : null;
}

// Saison-IDs sind das Startjahr ("2025" = Saison 2025/26).
export function previousSeason(season: string): string | null {
  const y = Number.parseInt(season, 10);
  return Number.isNaN(y) ? null : String(y - 1);
}

// Gegenstück zu extractSwissId: die apiId derselben Person in einer anderen
// Saison. Nur im neuen Format - den Altbestand hebt migrateLegacyApiIds() an.
export function apiIdFor(season: string, swissId: string): string {
  return `ps-${season}-${swissId}`;
}
