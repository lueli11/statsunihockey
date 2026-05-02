"use client";

import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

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

function ppg(p: Player): number | null {
  if (p.points === null || p.games === null || p.games === 0) return null;
  return Math.round((p.points / p.games) * 100) / 100;
}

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
      <div className="flex-1 min-w-0 bg-white rounded-xl border border-gray-200 shadow-sm p-4">
        <div className="flex items-start justify-between gap-2 mb-1">
          <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{label}</span>
          <button onClick={onClear} className="text-xs text-gray-400 hover:text-gray-600">Ändern</button>
        </div>
        <Link href={`/players/${player.id}`} className="text-lg font-bold text-blue-700 hover:underline block">
          {player.firstName} {player.lastName}
        </Link>
        <p className="text-sm text-gray-500 mt-0.5">{player.clubName} · {player.season}</p>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="flex-1 min-w-0 relative">
      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">{label}</label>
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => results.length > 0 && setOpen(true)}
        placeholder="Spieler suchen..."
        className="w-full px-4 py-3 border border-gray-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
      />
      {open && results.length > 0 && (
        <div className="absolute top-full mt-1 left-0 right-0 bg-white rounded-xl border border-gray-200 shadow-lg z-20 max-h-64 overflow-y-auto">
          {results.map((p) => (
            <button
              key={p.id}
              onMouseDown={() => {
                onSelect(p);
                setQuery("");
                setResults([]);
                setOpen(false);
              }}
              className="w-full text-left px-4 py-2.5 hover:bg-blue-50 text-sm border-b border-gray-50 last:border-0"
            >
              <span className="font-medium text-gray-900">{p.firstName} {p.lastName}</span>
              <span className="ml-2 text-xs text-gray-400">{p.clubName} · {p.season}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function CompareInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [playerA, setPlayerA] = useState<Player | null>(null);
  const [playerB, setPlayerB] = useState<Player | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const aId = searchParams.get("a");
    const bId = searchParams.get("b");
    if (aId && /^\d+$/.test(aId)) {
      fetch(`/api/players?id=${encodeURIComponent(aId)}`, { signal: controller.signal })
        .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
        .then((p) => p && setPlayerA(p))
        .catch((err) => {
          if (err?.name !== "AbortError") console.warn("Spieler A konnte nicht geladen werden");
        });
    }
    if (bId && /^\d+$/.test(bId)) {
      fetch(`/api/players?id=${encodeURIComponent(bId)}`, { signal: controller.signal })
        .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
        .then((p) => p && setPlayerB(p))
        .catch((err) => {
          if (err?.name !== "AbortError") console.warn("Spieler B konnte nicht geladen werden");
        });
    }
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function updateUrl(a: Player | null, b: Player | null) {
    const params = new URLSearchParams();
    if (a) params.set("a", String(a.id));
    if (b) params.set("b", String(b.id));
    router.replace(`/compare?${params}`, { scroll: false });
  }

  function selectA(p: Player) {
    setPlayerA(p);
    updateUrl(p, playerB);
  }

  function selectB(p: Player) {
    setPlayerB(p);
    updateUrl(playerA, p);
  }

  function clearA() {
    setPlayerA(null);
    updateUrl(null, playerB);
  }

  function clearB() {
    setPlayerB(null);
    updateUrl(playerA, null);
  }

  const ppgA = playerA ? ppg(playerA) : null;
  const ppgB = playerB ? ppg(playerB) : null;

  type CompareRow = {
    label: string;
    a: string;
    b: string;
    aNum: number | null;
    bNum: number | null;
    higherIsBetter: boolean;
  };

  const rows: CompareRow[] = playerA && playerB
    ? [
        { label: "Verein", a: playerA.clubName, b: playerB.clubName, aNum: null, bNum: null, higherIsBetter: true },
        { label: "Position", a: playerA.position ?? "-", b: playerB.position ?? "-", aNum: null, bNum: null, higherIsBetter: true },
        { label: "Saison", a: playerA.season, b: playerB.season, aNum: null, bNum: null, higherIsBetter: true },
        { label: "Spiele", a: fmt(playerA.games), b: fmt(playerB.games), aNum: playerA.games, bNum: playerB.games, higherIsBetter: true },
        { label: "Tore", a: fmt(playerA.goals), b: fmt(playerB.goals), aNum: playerA.goals, bNum: playerB.goals, higherIsBetter: true },
        { label: "Assists", a: fmt(playerA.assists), b: fmt(playerB.assists), aNum: playerA.assists, bNum: playerB.assists, higherIsBetter: true },
        { label: "Punkte", a: fmt(playerA.points), b: fmt(playerB.points), aNum: playerA.points, bNum: playerB.points, higherIsBetter: true },
        { label: "P/Spiel", a: ppgA !== null ? ppgA.toFixed(2) : "-", b: ppgB !== null ? ppgB.toFixed(2) : "-", aNum: ppgA, bNum: ppgB, higherIsBetter: true },
      ]
    : [];

  return (
    <main className="min-h-screen bg-gray-50">
      <div className="max-w-4xl mx-auto px-4 py-10">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">Spielervergleich</h1>
          <p className="text-gray-500 mt-1">Zwei Spieler direkt vergleichen</p>
        </div>

        <div className="flex gap-4 mb-8 items-start">
          <PlayerSlot label="Spieler A" player={playerA} onSelect={selectA} onClear={clearA} />
          <div className="pt-7 text-gray-300 font-bold text-xl">vs</div>
          <PlayerSlot label="Spieler B" player={playerB} onSelect={selectB} onClear={clearB} />
        </div>

        {playerA && playerB && (
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200">
                  <th className="px-5 py-3 text-left font-semibold text-gray-500 w-28"></th>
                  <th className="px-5 py-3 text-left font-semibold text-gray-900">
                    {playerA.firstName} {playerA.lastName}
                  </th>
                  <th className="px-5 py-3 text-left font-semibold text-gray-900">
                    {playerB.firstName} {playerB.lastName}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map(({ label, a, b, aNum, bNum, higherIsBetter }) => {
                  const aWins = aNum !== null && bNum !== null && (higherIsBetter ? aNum > bNum : aNum < bNum);
                  const bWins = aNum !== null && bNum !== null && (higherIsBetter ? bNum > aNum : bNum < aNum);
                  return (
                    <tr key={label} className="hover:bg-gray-50 transition-colors">
                      <td className="px-5 py-3 text-gray-500 font-medium text-xs uppercase tracking-wide">{label}</td>
                      <td className={`px-5 py-3 font-semibold ${aWins ? "text-green-700" : "text-gray-800"}`}>
                        {a} {aWins && <span className="text-green-500 text-xs ml-1">OK</span>}
                      </td>
                      <td className={`px-5 py-3 font-semibold ${bWins ? "text-green-700" : "text-gray-800"}`}>
                        {b} {bWins && <span className="text-green-500 text-xs ml-1">OK</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {(!playerA || !playerB) && (
          <div className="text-center py-16 text-gray-400">
            <p className="text-lg font-medium mb-1">Wähle zwei Spieler aus</p>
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
        <main className="min-h-screen bg-gray-50 flex items-center justify-center">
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
