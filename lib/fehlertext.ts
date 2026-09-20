// E5: "Bitte versuche es erneut" ist bei einem Upstream-Ausfall ein falscher
// Rat - erneut versuchen hilft dort gerade nicht. Der Statuscode weiss, was los
// ist; er darf nicht auf dem Weg zur Anzeige verloren gehen.
export function fehlertext(status: number, was: string): string {
  if (status === 429) {
    return "Zu viele Anfragen in kurzer Zeit. Bitte einen Moment warten.";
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

// Leeres Ergebnis ist kein Fehler. Der Unterschied muss im Text stehen, sonst
// liest sich ein Filter ohne Treffer wie eine kaputte Seite - genau die
// Verwechslung, die den 404 in /api/teamgoals/su so lange verdeckt hat.
export function leerText(was: string): string {
  return `Keine ${was} für diese Auswahl. Die Filter sind gültig, es gibt nur nichts dazu.`;
}
