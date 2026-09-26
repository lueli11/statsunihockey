import type { Treffer } from "@/lib/games";

// Zeitachse einer Partie: Heimtore oberhalb, Gasttore unterhalb, Drittel als
// Trennlinien. Handgeschrieben wie die Karrierekurve - für ein Dutzend Punkte
// braucht es keine Chart-Bibliothek.

const BREITE = 640;
const HOEHE = 96;
const RAND = { links: 8, rechts: 8 };
const MITTE = HOEHE / 2;
const DRITTEL = 20 * 60;

export function Spielverlauf({
  treffer,
  heim,
  gast,
}: {
  treffer: Treffer[];
  heim: string;
  gast: string;
}) {
  if (treffer.length === 0) return null;

  // Mindestens 60 Minuten; eine Verlängerung zieht die Achse nach rechts.
  const ende = Math.max(3 * DRITTEL, ...treffer.map((t) => t.sekunde));
  const innen = BREITE - RAND.links - RAND.rechts;
  const x = (s: number) => RAND.links + (s / ende) * innen;

  const grenzen = [DRITTEL, 2 * DRITTEL, ...(ende > 3 * DRITTEL ? [3 * DRITTEL] : [])];

  return (
    <figure className="m-0">
      <svg
        viewBox={`0 0 ${BREITE} ${HOEHE}`}
        className="w-full h-auto"
        role="img"
        aria-label={`Torfolge: ${treffer
          .map((t) => `${t.minute} ${t.standHeim}:${t.standGast}`)
          .join(", ")}`}
      >
        <line
          x1={RAND.links}
          y1={MITTE}
          x2={BREITE - RAND.rechts}
          y2={MITTE}
          stroke="currentColor"
          className="text-gray-300 dark:text-gray-600"
        />
        {grenzen.map((s) => (
          <line
            key={s}
            x1={x(s)}
            y1={8}
            x2={x(s)}
            y2={HOEHE - 8}
            stroke="currentColor"
            strokeDasharray="3 3"
            className="text-gray-300 dark:text-gray-600"
          />
        ))}
        <text x={RAND.links} y={12} className="fill-gray-500 dark:fill-gray-400 text-[10px]">
          {heim}
        </text>
        <text x={RAND.links} y={HOEHE - 4} className="fill-gray-500 dark:fill-gray-400 text-[10px]">
          {gast}
        </text>
        {treffer.map((t) => (
          <circle
            key={`${t.sekunde}-${t.standHeim}-${t.standGast}`}
            cx={x(t.sekunde)}
            cy={t.heim ? MITTE - 16 : MITTE + 16}
            r={5}
            className={t.heim ? "fill-blue-600 dark:fill-blue-400" : "fill-orange-600 dark:fill-orange-400"}
          >
            <title>{`${t.minute} ${t.standHeim}:${t.standGast}${t.spieler ? ` ${t.spieler}` : ""}`}</title>
          </circle>
        ))}
      </svg>
    </figure>
  );
}
