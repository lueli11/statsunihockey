"use client";

import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { punkteProSpiel } from "@/lib/kennzahlen";

interface Player {
  id: number;
  firstName: string;
  lastName: string;
  position: string | null;
  teamId: string | null;
  teamName: string;
  clubName: string;
  season: string;
  goals: number | null;
  assists: number | null;
  points: number | null;
  games: number | null;
}

function fmt(v: number | null | undefined): string {
  return v === null || v === undefined ? "-" : String(v);
}

// Erst ab MIN_SPIELE_FUER_SCHNITT, wie in der Rangliste: sonst gewinnt hier,
// wer in einem einzigen Spiel dreimal traf.
function ppg(p: Player): number | null {
  const v = punkteProSpiel(p.points, p.games);
  return v === null ? null : Math.round(v * 100) / 100;
}

// Ein Platz im Vergleich. Der Schlüssel bleibt beim Entfernen eines anderen
// Platzes stehen, mit key={i} wanderte der Suchtext in den Nachbarplatz.
interface Platz {
  key: number;
  player: Player | null;
}
let naechsterKey = 0;
const platz = (player: Player | null = null): Platz => ({ key: naechsterKey++, player });

function PlayerSlot({
  label,
  player,
  onSelect,
  onClear,
}: {
  label: string;
  player: Player | null;
  onSelect: (p: Player) => void;
  onClear: () => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Player[]>([]);
  const [open, setOpen] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (query.trim().length < 2) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setResults([]);
      return;
    }
    const controller = new AbortController();
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/players?q=${encodeURIComponent(query)}`, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const list = Array.isArray(data?.players) ? data.players : Array.isArray(data) ? data : [];
        setResults(list);
        setOpen(true);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        setResults([]);
      }
    }, 200);
    return () => {
      controller.abort();
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  if (player) {
    return (
      <div className="flex-1 min-w-0 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm p-4">
        <div className="flex items-start justify-between gap-2 mb-1">
          <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">{label}</span>
          <button onClick={onClear} className="text-xs text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300">Ändern</button>
        </div>
        <Link href={`/players/${player.id}`} className="text-lg font-bold text-blue-700 dark:text-blue-300 hover:underline block">
          {player.firstName} {player.lastName}
        </Link>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{player.clubName} · {player.season}</p>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="flex-1 min-w-0 relative">
      <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">{label}</label>
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => results.length > 0 && setOpen(true)}
        placeholder="Spieler suchen..."
        className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
      />
      {open && results.length > 0 && (
        <div className="absolute top-full mt-1 left-0 right-0 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-lg z-20 max-h-64 overflow-y-auto">
          {results.map((p) => (
            <button
              key={p.id}
              onMouseDown={() => {
                onSelect(p);
                setQuery("");
                setResults([]);
                setOpen(false);
              }}
              className="w-full text-left px-4 py-2.5 hover:bg-blue-50 dark:hover:bg-gray-700 text-sm border-b border-gray-50 last:border-0"
            >
              <span className="font-medium text-gray-900 dark:text-gray-100">{p.firstName} {p.lastName}</span>
              <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">{p.clubName} · {p.season}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// D5: bis zu vier Spieler. Mehr passt auf einem Telefon nicht nebeneinander,
// und wer fuenf vergleichen will, meint in Wahrheit eine Rangliste.
const MAX_VERGLEICH = 4;

// Eine Zeile der Vergleichstabelle. `zahl` ist null, wo sich nichts vergleichen
// laesst (Verein, Position) - dort wird kein Bestwert markiert.
const FELDER: Array<{
  label: string;
  text: (p: Player) => string;
  zahl: (p: Player) => number | null;
}> = [
  { label: "Verein",   text: (p) => p.clubName,        zahl: () => null },
  { label: "Position", text: (p) => p.position ?? "–", zahl: () => null },
  { label: "Saison",   text: (p) => p.season,          zahl: () => null },
  { label: "Spiele",   text: (p) => fmt(p.games),      zahl: (p) => p.games },
  { label: "Tore",     text: (p) => fmt(p.goals),      zahl: (p) => p.goals },
  { label: "Assists",  text: (p) => fmt(p.assists),    zahl: (p) => p.assists },
  { label: "Punkte",   text: (p) => fmt(p.points),     zahl: (p) => p.points },
  {
    label: "P/Spiel",
    text: (p) => { const v = ppg(p); return v !== null ? v.toFixed(2) : "–"; },
    zahl: (p) => ppg(p),
  },
];

function CompareInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [plaetze, setPlaetze] = useState<Platz[]>(() => [platz(), platz()]);

  useEffect(() => {
    // Neu: ?p=1,2,3. Die alten ?a=&b= werden weiter gelesen, damit geteilte
    // Links von frueher nicht ins Leere laufen.
    const roh = searchParams.get("p");
    const ids = [
      ...new Set(
        (roh ? roh.split(",") : [searchParams.get("a"), searchParams.get("b")]).filter(
          (x): x is string => !!x && /^\d{1,9}$/.test(x)
        )
      ),
    ].slice(0, MAX_VERGLEICH);
    if (ids.length === 0) return;

    const controller = new AbortController();
    Promise.all(
      ids.map((id) =>
        fetch(`/api/players?id=${encodeURIComponent(id)}`, { signal: controller.signal })
          .then((r) => (r.ok ? r.json() : null))
          .catch((err) => {
            if (err?.name !== "AbortError") console.warn(`Spieler ${id} konnte nicht geladen werden`);
            return null;
          })
      )
    ).then((geladen) => {
      if (controller.signal.aborted) return;
      const gefunden = geladen.filter((p): p is Player => p !== null);
      // Immer mindestens zwei Plaetze zeigen, damit die Seite nicht leer wirkt.
      setPlaetze([...gefunden, null, null].slice(0, Math.max(2, gefunden.length)).map((p) => platz(p)));
    });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function uebernehmen(naechste: Platz[]) {
    setPlaetze(naechste);
    const ids = naechste.flatMap((s) => (s.player ? [s.player.id] : []));
    router.replace(ids.length ? `/compare?p=${ids.join(",")}` : "/compare", { scroll: false });
  }

  // Wer schon im Vergleich steht, kommt nicht ein zweites Mal hinein.
  const setzen = (i: number, p: Player) => {
    if (plaetze.some((s) => s.player?.id === p.id)) return;
    uebernehmen(plaetze.map((s, j) => (j === i ? { ...s, player: p } : s)));
  };

  const leeren = (i: number) =>
    uebernehmen(plaetze.map((s, j) => (j === i ? { ...s, player: null } : s)));

  // Einen Platz ganz entfernen, nicht nur leeren - sonst bliebe eine tote
  // Spalte stehen, sobald mehr als zwei im Vergleich sind.
  const entfernen = (i: number) =>
    uebernehmen(
      plaetze.length > 2
        ? plaetze.filter((_, j) => j !== i)
        : plaetze.map((s, j) => (j === i ? { ...s, player: null } : s))
    );

  const gewaehlt = plaetze.flatMap((s) => (s.player ? [s.player] : []));
  const zeigeTabelle = gewaehlt.length >= 2;

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-5xl mx-auto px-4 py-10">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">Spielervergleich</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            Zwei bis {MAX_VERGLEICH} Spieler nebeneinander
          </p>
        </div>

        <div className="flex flex-wrap gap-4 mb-8 items-start">
          {plaetze.map((s, i) => (
            <div key={s.key} className="flex items-start gap-2">
              <PlayerSlot
                label={`Spieler ${String.fromCharCode(65 + i)}`}
                player={s.player}
                onSelect={(gewaehlterSpieler) => setzen(i, gewaehlterSpieler)}
                onClear={() => leeren(i)}
              />
              {plaetze.length > 2 && (
                <button
                  type="button"
                  onClick={() => entfernen(i)}
                  aria-label={`Platz ${String.fromCharCode(65 + i)} entfernen`}
                  className="mt-7 text-gray-400 dark:text-gray-500 hover:text-red-700 dark:hover:text-red-300"
                >
                  &times;
                </button>
              )}
            </div>
          ))}
          {plaetze.length < MAX_VERGLEICH && (
            <button
              type="button"
              onClick={() => setPlaetze([...plaetze, platz()])}
              className="mt-7 rounded-lg border border-dashed border-gray-300 dark:border-gray-600 px-3 py-1.5 text-sm font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700"
            >
              + Spieler
            </button>
          )}
        </div>

        {zeigeTabelle && (
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
                  <th className="px-5 py-3 text-left font-semibold text-gray-500 dark:text-gray-400 w-28" />
                  {gewaehlt.map((p) => (
                    <th
                      key={p.id}
                      className="px-5 py-3 text-left font-semibold text-gray-900 dark:text-gray-100 whitespace-nowrap"
                    >
                      {p.firstName} {p.lastName}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {FELDER.map(({ label, text, zahl }) => {
                  const zahlen = gewaehlt.map(zahl);
                  const vergleichbar = zahlen.filter((z): z is number => z !== null);
                  // Bestwert nur markieren, wenn es ueberhaupt einen Unterschied
                  // gibt - bei lauter gleichen Zahlen leuchtet sonst alles auf.
                  const best =
                    vergleichbar.length >= 2 && new Set(vergleichbar).size > 1
                      ? Math.max(...vergleichbar)
                      : null;

                  return (
                    <tr key={label} className="hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
                      <td className="px-5 py-3 text-gray-500 dark:text-gray-400 font-medium text-xs uppercase tracking-wide whitespace-nowrap">
                        {label}
                      </td>
                      {gewaehlt.map((p, i) => {
                        const fuehrt = best !== null && zahlen[i] === best;
                        return (
                          <td
                            key={p.id}
                            className={`px-5 py-3 font-semibold whitespace-nowrap ${
                              fuehrt
                                ? "text-emerald-800 dark:text-emerald-300"
                                : "text-gray-800 dark:text-gray-200"
                            }`}
                          >
                            {text(p)}
                            {fuehrt && <span className="sr-only"> (Bestwert)</span>}
                            {fuehrt && <span aria-hidden="true" className="ml-1 text-xs">&#9650;</span>}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!zeigeTabelle && (
          <div className="text-center py-16 text-gray-500 dark:text-gray-400">
            <p className="text-lg font-medium mb-1">Waehle mindestens zwei Spieler aus</p>
            <p className="text-sm">Suche nach Spielernamen in den Feldern oben</p>
          </div>
        )}
      </div>
    </main>
  );
}

export default function ComparePage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
          <svg className="animate-spin h-6 w-6 text-blue-500" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        </main>
      }
    >
      <CompareInner />
    </Suspense>
  );
}
