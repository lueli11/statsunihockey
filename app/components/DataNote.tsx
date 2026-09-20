// Zwei Fussnoten, die unter fast jeder Tabelle stehen: woher der Stand kommt
// (A4) und was ein leeres Feld bedeutet (A5).

// Feste Zeitzone: der Container läuft auf UTC, die Leser sitzen in der Schweiz.
// Ohne timeZone zeigte die Seite je nach Ort eine andere Uhrzeit für denselben
// Sync - und beim Server-Rendering eine andere als im Browser.
export function formatStand(value: Date | string): string | null {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  // Felder einzeln statt dateStyle: "short" - das kürzt in de-CH auf ein
  // zweistelliges Jahr ("20.09.26"), was bei einem Datenstand niemand lesen will.
  return new Intl.DateTimeFormat("de-CH", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Zurich",
  }).format(d);
}

export function DataStand({ syncedAt }: { syncedAt: Date | string | null | undefined }) {
  if (!syncedAt) return null;
  const stand = formatStand(syncedAt);
  if (!stand) return null;
  return (
    <span className="text-xs text-gray-600 dark:text-gray-400 whitespace-nowrap">Stand: {stand}</span>
  );
}

// "–" heisst nicht "null Tore", sondern "der Upstream führt diesen Wert nicht".
// Ohne diesen Hinweis liest sich eine leere Spalte wie ein Fehler der Seite.
export function MissingValueNote() {
  return (
    <span className="text-xs text-gray-600 dark:text-gray-400">
      <span className="font-semibold">–</span> = nicht erfasst,{" "}
      <span className="font-semibold">0</span> = erfasst und null
    </span>
  );
}

// E6: Woher ein Block seine Zahlen hat. Drei Quellen treffen auf diesen Seiten
// aufeinander - die eigene Datenbank, swissunihockey.ch live und der Scrape von
// unihockeystats.ch. Ohne Kennzeichnung stehen widersprüchliche Zahlen
// nebeneinander, als wären sie dasselbe.
export function Quelle({ name, live }: { name: string; live?: boolean }) {
  return (
    <span className="text-xs text-gray-600 dark:text-gray-400 whitespace-nowrap">
      Quelle: {name}
      {live ? " (direkt abgefragt)" : ""}
    </span>
  );
}
