"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

// D6: Merkliste im Browser. Kein Konto, kein Backend, keine Datenschutzfrage -
// die Liste verlässt das Gerät nie. Der Preis: sie wandert nicht mit.

const SCHLUESSEL = "statsunihockey:merkliste";

export interface Gemerkt {
  id: number;
  name: string;
  club: string;
}

// Leer und referenzstabil: useSyncExternalStore vergleicht Snapshots mit ===,
// ein frisches [] bei jedem Aufruf ergäbe eine Endlosschleife.
const LEER: Gemerkt[] = [];

// localStorage kann werfen (privater Modus, blockierte Site-Daten) und beim
// Server-Rendern gibt es ihn gar nicht. Jeder Zugriff deshalb gekapselt.
function rohLesen(): string | null {
  try {
    return window.localStorage.getItem(SCHLUESSEL);
  } catch {
    return null;
  }
}

// Der geparste Wert wird zwischengespeichert und nur neu gebaut, wenn sich der
// Rohtext geändert hat - sonst bekäme React bei jedem Render eine neue
// Referenz und liefe erneut durch.
let letzterRohtext: string | null = null;
let letzterWert: Gemerkt[] = LEER;

function schnappschuss(): Gemerkt[] {
  const roh = rohLesen();
  if (roh === letzterRohtext) return letzterWert;
  letzterRohtext = roh;
  try {
    const daten = roh ? JSON.parse(roh) : [];
    letzterWert = Array.isArray(daten)
      ? // Alles, was gerendert wird, muss ein String sein: ein Objekt in club
        // liesse React werfen und die ganze Startseite abstürzen.
        daten.filter(
          (e): e is Gemerkt =>
            Number.isInteger(e?.id) && typeof e?.name === "string" && typeof e?.club === "string"
        )
      : LEER;
  } catch {
    letzterWert = LEER;
  }
  return letzterWert;
}

function abonnieren(melden: () => void): () => void {
  window.addEventListener("merkliste-geaendert", melden);
  window.addEventListener("storage", melden);
  return () => {
    window.removeEventListener("merkliste-geaendert", melden);
    window.removeEventListener("storage", melden);
  };
}

function schreiben(liste: Gemerkt[]) {
  try {
    window.localStorage.setItem(SCHLUESSEL, JSON.stringify(liste));
    // Das storage-Ereignis feuert nur in *anderen* Tabs. Damit eine zweite
    // Merkliste auf derselben Seite mitbekommt, was hier passiert, braucht es
    // ein eigenes Signal.
    window.dispatchEvent(new CustomEvent("merkliste-geaendert"));
  } catch {
    // Kein Speicher verfügbar: die Liste bleibt für diese Sitzung im Zustand.
  }
}

// Der dritte Parameter ist der Snapshot fuer das Server-Rendern: dort gibt es
// keinen localStorage, also eine leere Liste. React gleicht das nach dem
// Einhaengen selbst ab - deshalb braucht es hier kein "bereit"-Flag.
function useMerkliste(): Gemerkt[] {
  return useSyncExternalStore(abonnieren, schnappschuss, () => LEER);
}

export function MerkKnopf({ spieler }: { spieler: Gemerkt }) {
  const liste = useMerkliste();
  const gemerkt = liste.some((e) => e.id === spieler.id);

  return (
    <button
      type="button"
      aria-pressed={gemerkt}
      onClick={() =>
        schreiben(gemerkt ? liste.filter((e) => e.id !== spieler.id) : [...liste, spieler])
      }
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
        gemerkt
          ? "border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900 text-amber-900 dark:text-amber-200 hover:bg-amber-100"
          : "border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
      }`}
    >
      <span aria-hidden="true">{gemerkt ? "★" : "☆"}</span>
      {gemerkt ? "Gemerkt" : "Merken"}
    </button>
  );
}

export function MerklisteAnzeige() {
  const liste = useMerkliste();

  if (liste.length === 0) return null;

  return (
    <section className="mb-6 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between gap-3">
        <h2 className="font-semibold text-gray-900 dark:text-gray-100 text-sm">Gemerkte Spieler</h2>
        <button
          type="button"
          onClick={() => schreiben([])}
          className="text-xs text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100 hover:underline"
        >
          Alle entfernen
        </button>
      </div>
      <ul className="divide-y divide-gray-100 dark:divide-gray-700">
        {liste.map((e) => (
          <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
            <Link href={`/players/${e.id}`} className="text-blue-700 dark:text-blue-300 hover:underline font-medium">
              {e.name}
            </Link>
            <span className="flex items-center gap-3">
              <span className="text-gray-500 dark:text-gray-400 text-xs">{e.club}</span>
              <button
                type="button"
                aria-label={`${e.name} entfernen`}
                onClick={() => schreiben(liste.filter((x) => x.id !== e.id))}
                className="text-gray-400 dark:text-gray-500 hover:text-red-700 dark:hover:text-red-300"
              >
                ×
              </button>
            </span>
          </li>
        ))}
      </ul>
      <p className="px-4 py-2 bg-gray-50 dark:bg-gray-900 border-t border-gray-100 dark:border-gray-700 text-xs text-gray-600 dark:text-gray-400">
        Nur in diesem Browser gespeichert – kein Konto, keine Übertragung.
      </p>
    </section>
  );
}
