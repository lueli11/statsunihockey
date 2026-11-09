// D8: Punkte je Saison als Linie. Bewusst ein handgeschriebenes SVG - eine
// Chart-Bibliothek für sieben Datenpunkte wäre mehr Abhängigkeit als Inhalt.

interface Punkt {
  season: string;
  points: number | null;
}

const BREITE = 640;
const HOEHE = 160;
const RAND = { oben: 12, unten: 24, links: 32, rechts: 12 };

export function Karrierekurve({ zeilen }: { zeilen: Punkt[] }) {
  // Aufsteigend, damit die Zeit nach rechts läuft; Saisons ohne Punktzahl
  // fallen raus, statt die Linie auf null zu ziehen. Zwei Ligen in einer
  // Saison ergeben einen Punkt mit der Summe, nicht zwei auf derselben Saison.
  const proSaison = new Map<string, number>();
  for (const z of zeilen) {
    if (z.points !== null) proSaison.set(z.season, (proSaison.get(z.season) ?? 0) + z.points);
  }
  const daten = [...proSaison]
    .map(([season, points]) => ({ season, points }))
    .sort((a, b) => a.season.localeCompare(b.season));

  // Eine Linie braucht zwei Punkte. Bei einem einzigen zeigt die Tabelle
  // darunter dasselbe, nur genauer.
  if (daten.length < 2) return null;

  const maxPunkte = Math.max(...daten.map((d) => d.points));
  const skala = maxPunkte > 0 ? maxPunkte : 1;

  const innenBreite = BREITE - RAND.links - RAND.rechts;
  const innenHoehe = HOEHE - RAND.oben - RAND.unten;

  const x = (i: number) => RAND.links + (i / (daten.length - 1)) * innenBreite;
  const y = (p: number) => RAND.oben + innenHoehe - (p / skala) * innenHoehe;

  const linie = daten
    .map((d, i) => `${i === 0 ? "M" : "L"} ${x(i).toFixed(1)} ${y(d.points).toFixed(1)}`)
    .join(" ");
  const boden = RAND.oben + innenHoehe;
  const flaeche = `${linie} L ${x(daten.length - 1).toFixed(1)} ${boden} L ${x(0).toFixed(1)} ${boden} Z`;

  return (
    <figure className="m-0">
      <svg
        viewBox={`0 0 ${BREITE} ${HOEHE}`}
        className="w-full h-auto"
        role="img"
        aria-label={`Punkte je Saison: ${daten.map((d) => `${d.season} ${d.points}`).join(", ")}`}
      >
        <line
          x1={RAND.links}
          y1={boden}
          x2={BREITE - RAND.rechts}
          y2={boden}
          stroke="currentColor"
          className="text-gray-300"
          strokeWidth="1"
        />
        <text x={RAND.links - 6} y={RAND.oben + 4} textAnchor="end" className="fill-gray-500 dark:fill-gray-400 text-[10px]">
          {maxPunkte}
        </text>
        <text x={RAND.links - 6} y={boden} textAnchor="end" className="fill-gray-500 dark:fill-gray-400 text-[10px]">
          0
        </text>

        <path d={flaeche} className="fill-blue-600/10" />
        <path d={linie} fill="none" stroke="currentColor" className="text-blue-700 dark:text-blue-300" strokeWidth="2" />

        {daten.map((d, i) => (
          <g key={d.season}>
            <circle cx={x(i)} cy={y(d.points)} r="3.5" className="fill-blue-700" />
            <title>{`${d.season}: ${d.points} Punkte`}</title>
            {/* Die äusseren Beschriftungen sitzen auf dem Rand; zentriert
                ragen sie über die Zeichenfläche hinaus und werden abgeschnitten. */}
            <text
              x={x(i)}
              y={HOEHE - 6}
              textAnchor={i === 0 ? "start" : i === daten.length - 1 ? "end" : "middle"}
              className="fill-gray-500 dark:fill-gray-400 text-[10px]"
            >
              {d.season}
            </text>
          </g>
        ))}
      </svg>
    </figure>
  );
}
