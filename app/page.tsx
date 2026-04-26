"use client";

import Link from "next/link";
import { useState, useEffect, useRef } from "react";

interface Player {
  id: number;
  firstName: string;
  lastName: string;
  number: string | null;
  position: string | null;
  teamName: string;
  clubName: string;
  season: string;
  goals: number | null;
  assists: number | null;
  points: number | null;
  games: number | null;
}

export default function Home() {
  const [query, setQuery] = useState("");
  const [players, setPlayers] = useState<Player[]>([]);
  const [loading, setLoading] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (query.trim().length < 2) {
      setPlayers([]);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/players?q=${encodeURIComponent(query)}`);
        const data = await res.json();
        setPlayers(data);
      } finally {
        setLoading(false);
      }
    }, 300);
  }, [query]);

  return (
    <main className="min-h-screen bg-gray-50">
      <div className="max-w-4xl mx-auto px-4 py-10">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">Swiss Unihockey</h1>
          <p className="text-gray-500 mt-1">Spieler suchen</p>
        </div>

        {/* Suchfeld */}
        <div className="relative mb-6">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <svg className="h-5 w-5 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z" />
            </svg>
          </div>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Spielername eingeben (min. 2 Zeichen)..."
            className="w-full pl-10 pr-4 py-3 text-lg border border-gray-300 rounded-xl shadow-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            autoFocus
          />
          {loading && (
            <div className="absolute inset-y-0 right-0 pr-3 flex items-center">
              <svg className="animate-spin h-5 w-5 text-blue-500" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
            </div>
          )}
        </div>

        {/* Ergebnisse */}
        {query.trim().length >= 2 && !loading && players.length === 0 && (
          <p className="text-center text-gray-400 py-12">Keine Spieler gefunden für „{query}"</p>
        )}

        {players.length > 0 && (
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200">
                  <th className="px-4 py-3 text-left font-semibold text-gray-600">#</th>
                  <th className="px-4 py-3 text-left font-semibold text-gray-600">Name</th>
                  <th className="px-4 py-3 text-left font-semibold text-gray-600">Position</th>
                  <th className="px-4 py-3 text-left font-semibold text-gray-600">Verein / Team</th>
                  <th className="px-4 py-3 text-right font-semibold text-gray-600">SP</th>
                  <th className="px-4 py-3 text-right font-semibold text-gray-600">T</th>
                  <th className="px-4 py-3 text-right font-semibold text-gray-600">A</th>
                  <th className="px-4 py-3 text-right font-semibold text-gray-600 pr-5">Pkt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {players.map((p) => (
                  <tr key={p.id} className="hover:bg-blue-50 transition-colors">
                    <td className="px-4 py-3 text-gray-400 font-mono text-xs">{p.number ?? "–"}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">
                      <Link
                        href={`/players/${p.id}`}
                        className="text-blue-700 hover:text-blue-900 hover:underline"
                      >
                        {p.lastName} {p.firstName}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-gray-500">{p.position ?? "–"}</td>
                    <td className="px-4 py-3">
                      <div className="text-gray-900">{p.clubName}</div>
                      <div className="text-xs text-gray-400">{p.teamName}</div>
                    </td>
                    <td className="px-4 py-3 text-right text-gray-600">{p.games ?? "–"}</td>
                    <td className="px-4 py-3 text-right text-gray-600">{p.goals ?? "–"}</td>
                    <td className="px-4 py-3 text-right text-gray-600">{p.assists ?? "–"}</td>
                    <td className="px-4 py-3 text-right font-semibold text-blue-600 pr-5">{p.points ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-2 bg-gray-50 border-t border-gray-100 text-xs text-gray-400">
              {players.length} Ergebnis{players.length !== 1 ? "se" : ""}
              <span className="ml-2">| Name anklicken fur Profil</span>
            </div>
          </div>
        )}

      </div>
    </main>
  );
}
