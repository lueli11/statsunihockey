import { unstable_cache } from "next/cache";
import { mapWithConcurrency } from "./concurrency";
import { apiFetch } from "./swissunihockey";

// Der Upstream führt Gross- und Kleinfeld unter demselben Text: "Herren 1. Liga"
// gibt es als game_class 11 und 12. Ohne Zusatz stünden zwei verschiedene Ligen
// mit gleichem Namen nebeneinander.
export function ligaName(label: string, gameClass: number): string {
  return gameClass === 12 || gameClass === 22 ? `${label} (Kleinfeld)` : label;
}

// Grobe Gruppierung für die Übersicht, aus der game_class: 1x Herren, 2x Damen,
// alles andere Nachwuchs und Senioren.
export function ligaGruppe(gameClass: number): "Herren" | "Damen" | "Nachwuchs und Senioren" {
  if (gameClass === 11 || gameClass === 12) return "Herren";
  if (gameClass === 21 || gameClass === 22) return "Damen";
  return "Nachwuchs und Senioren";
}

// Spalten, die angezeigt werden, sofern die Liga sie führt. Je nach Liga gibt es
// "U" (Unentschieden) oder "SnV"/"NnV" (nach Verlängerung) - deshalb über die
// Spaltentitel und nicht über feste Positionen.
export const TABELLEN_SPALTEN = ["Sp", "S", "SnV", "U", "NnV", "N", "T", "TD", "P"] as const;
export type Spalte = (typeof TABELLEN_SPALTEN)[number];

export interface TabellenZeile {
  rang: string;
  team: string;
  teamId: string | null;
  werte: Partial<Record<Spalte, string>>;
}

export interface Tabelle {
  gruppe: string;
  spalten: Spalte[];
  zeilen: TabellenZeile[];
}

interface RohTabelle {
  data?: {
    headers?: Array<{ text?: string }>;
    regions?: Array<{
      rows?: Array<{
        data?: { team?: { id?: number } };
        cells?: Array<{ text?: string[] } | null>;
      }>;
    }>;
  };
}

export function parseTabelle(roh: RohTabelle, gruppe: string): Tabelle {
  const index = new Map<string, number>();
  (roh.data?.headers ?? []).forEach((h, i) => {
    const key = (h?.text ?? "").trim();
    if (key && !index.has(key)) index.set(key, i);
  });

  const spalten = TABELLEN_SPALTEN.filter((s) => index.has(s));
  const zeilen: TabellenZeile[] = [];

  // N9: Ohne Spalte "Team" fiele jede Zeile weg, und eine Formatänderung sähe
  // eine Stunde lang aus wie eine Liga ohne Tabelle.
  if (!index.has("Team") && (roh.data?.regions?.[0]?.rows?.length ?? 0) > 0) {
    throw new Error(`Tabelle ${gruppe || "ohne Gruppe"}: Spalte "Team" fehlt`);
  }

  for (const row of roh.data?.regions?.[0]?.rows ?? []) {
    const cells = row.cells ?? [];
    const text = (h: string) => {
      const i = index.get(h);
      return i === undefined ? "" : cells[i]?.text?.[0]?.trim() ?? "";
    };
    const team = text("Team");
    if (!team) continue;

    const werte: TabellenZeile["werte"] = {};
    for (const s of spalten) werte[s] = text(s);

    // Die Team-ID steht in row.data und ist dieselbe wie Player.teamId -
    // damit verlinkt die Tabelle ohne Namensabgleich auf die Teamseite.
    const id = row.data?.team?.id;
    zeilen.push({ rang: text("Rg."), team, teamId: id ? String(id) : null, werte });
  }

  return { gruppe, spalten, zeilen };
}

// Ohne group-Parameter liefert /rankings nur "Gruppe 1". Die alte Team-Stats-
// Seite zeigte deshalb von der 2. Liga nur ein Viertel der Teams. Erst die
// Gruppen holen, dann je Gruppe die Tabelle.
async function ladeTabellen(season: string, league: number, gameClass: number): Promise<Tabelle[]> {
  const kontext = `season=${season}&league=${league}&game_class=${gameClass}`;
  const gruppenRoh = await apiFetch(`/groups?${kontext}`);
  const gruppen: string[] = (gruppenRoh?.entries ?? [])
    .map((e: { set_in_context?: { group?: string } }) => e.set_in_context?.group)
    .filter((g: unknown): g is string => typeof g === "string");

  const ergebnisse = await mapWithConcurrency(gruppen.length ? gruppen : [""], 6, async (gruppe) => {
    const q = gruppe ? `&group=${encodeURIComponent(gruppe)}` : "";
    return parseTabelle(await apiFetch(`/rankings?${kontext}${q}`), gruppe);
  });

  const tabellen: Tabelle[] = [];
  for (const r of ergebnisse) {
    if (r.status === "fulfilled" && r.value.zeilen.length > 0) tabellen.push(r.value);
  }
  // Einzelne Gruppen dürfen fehlen, alle nicht - sonst sähe ein Upstream-Ausfall
  // wie eine Liga ohne Tabelle aus.
  if (tabellen.length === 0 && ergebnisse.some((r) => r.status === "rejected")) {
    throw new Error(`Tabellen für ${kontext} nicht ladbar`);
  }
  return tabellen;
}

// Eine Stunde gecacht wie die Rangliste (E3): die Tabelle ändert sich nur an
// Spieltagen, und eine Liga mit 20 Regionalgruppen wären sonst 21 Upstream-Calls
// pro Seitenaufruf.
export const ligaTabellen = unstable_cache(ladeTabellen, ["liga-tabellen"], { revalidate: 3600 });
