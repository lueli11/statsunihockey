import type { Liga } from "@/lib/kennzahlen";

// Nach Gruppe gegliedert und auf die gewählte Saison beschränkt.
export function LigaOptionen({ ligen, season }: { ligen: Liga[]; season: string }) {
  const sichtbar = season ? ligen.filter((l) => l.seasons.includes(season)) : ligen;
  return [...new Set(sichtbar.map((l) => l.gruppe))].map((gruppe) => (
    <optgroup key={gruppe} label={gruppe}>
      {sichtbar
        .filter((l) => l.gruppe === gruppe)
        .map((l) => (
          <option key={l.wert} value={l.wert}>{l.label}</option>
        ))}
    </optgroup>
  ));
}
