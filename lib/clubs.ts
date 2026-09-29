import { unstable_cache } from "next/cache";
import { db } from "./db";
import { fetchTeamsByClub, type Team } from "./swissunihockey";

export interface Mannschaft {
  id: string;
  name: string;
  // Nur Teams mit Kader in der Datenbank haben eine Teamseite - die übrigen
  // (oft Junioren ohne Kaderliste) liefen sonst in einen 404.
  verlinkt: boolean;
}

// Die Mannschaften eines Clubs. Der Upstream führt alle Teams, auch die ohne
// Kaderliste; die Datenbank kennt nur die mit. Deshalb führt der Upstream, und
// die Datenbank springt nur ein, wenn er nichts liefert.
export function mannschaften(
  upstream: Team[],
  ausDb: Array<{ id: string; name: string }>,
  mitKader: Set<string>
): Mannschaft[] {
  const quelle = upstream.length > 0 ? upstream : ausDb;
  const gesehen = new Set<string>();
  const liste: Mannschaft[] = [];
  for (const t of quelle) {
    if (!t.id || gesehen.has(t.id)) continue;
    gesehen.add(t.id);
    liste.push({ id: t.id, name: t.name, verlinkt: mitKader.has(t.id) });
  }
  return liste;
}

// Eine Stunde gecacht wie die Ligatabellen: die Teams eines Clubs ändern sich
// höchstens zum Saisonstart.
export const clubTeams = unstable_cache(fetchTeamsByClub, ["club-teams"], { revalidate: 3600 });

// Nur der Kader-Sync kennt den Club; Zeilen aus den Topscorer-Listen haben
// clubId null. Über das Team findet sich der Club trotzdem, sofern jemand aus
// demselben Team über den Kader hereinkam.
export async function clubIdFuer(clubId: string | null, teamId: string | null): Promise<string | null> {
  if (clubId) return clubId;
  if (!teamId) return null;
  const nachbar = await db.player.findFirst({
    where: { teamId, clubId: { not: null } },
    orderBy: { season: "desc" },
    select: { clubId: true },
  });
  return nachbar?.clubId ?? null;
}
