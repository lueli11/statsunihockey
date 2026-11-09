// E5: "Bitte versuche es erneut" ist bei einem Upstream-Ausfall ein falscher
// Rat - erneut versuchen hilft dort gerade nicht. Der Statuscode weiss, was los
// ist; er darf nicht auf dem Weg zur Anzeige verloren gehen.
export function fehlertext(status: number, was: string): string {
  if (status === 429) {
    return "Zu viele Anfragen in kurzer Zeit. Bitte einen Moment warten.";
  }
  if (status === 401 || status === 403) {
    return "Der Zugang zu den Daten von swissunihockey.ch ist derzeit gesperrt. Das liegt nicht an dieser Seite; die gespeicherten Daten stehen weiter zur Verfügung.";
  }
  if (status === 502 || status === 503 || status === 504) {
    return "Die Daten von swissunihockey.ch sind gerade nicht erreichbar. Das liegt nicht an dieser Seite; später nochmals versuchen.";
  }
  if (status >= 500) {
    return `${was} konnte nicht geladen werden - ein Fehler auf dem Server.`;
  }
  if (status === 404) {
    return `${was} gibt es nicht (mehr).`;
  }
  if (status >= 400) {
    return `${was} konnte mit dieser Auswahl nicht geladen werden.`;
  }
  // Kein Statuscode, also Netzwerk oder Abbruch.
  return `${was} konnte nicht geladen werden. Besteht eine Verbindung?`;
}

// Der Status aus einem UpstreamFehler, ohne die Klasse zu importieren: diese
// Datei läuft auch im Browser, lib/swissunihockey.ts gehört auf den Server.
// Ohne Status (Timeout, Netzwerk) gilt der Upstream als nicht erreichbar, ein
// 5xx des Upstreams ebenso - fehlertext(500) hiesse "Fehler auf dem Server"
// und meinte diese Seite.
export function upstreamStatus(error: unknown): number {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status < 500 ? status : 503;
}

// Leeres Ergebnis ist kein Fehler. Der Unterschied muss im Text stehen, sonst
// liest sich ein Filter ohne Treffer wie eine kaputte Seite - genau die
// Verwechslung, die den 404 in /api/teamgoals/su so lange verdeckt hat.
export function leerText(was: string): string {
  return `Keine ${was} für diese Auswahl. Die Filter sind gültig, es gibt nur nichts dazu.`;
}
