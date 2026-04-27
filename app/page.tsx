"use client";

import Link from "next/link";
import { useState, useEffect, useRef } from "react";

interface Player {
  id: number;
  firstName: string;
  lastName: string;
  number: string | null;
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

interface Filters {
  seasons: string[];
  positions: string[];
  leagues: string[];
}

export default function Home() {
  const [query, setQuery] = useState("");
  const [players, setPlayers] = useState<Player[]>([]);
  const [loading, setLoading] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [filterOptions, setFilterOptions] = useState<Filters>({ seasons: [], positions: [], leagues: [] });
  const [season, setSeason] = useState("");
  const [position, setPosition] = useState("");
  const [league, setLeague] = useState("");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    fetch("/api/filters")
      .then((r) => r.json())
      .then(setFilterOptions)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (query.trim().length < 2) {
      setPlayers([]);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ q: query });
        if (season) params.set("season", season);
        if (position) params.set("position", position);
        if (league) params.set("league", league);
        const res = await fetch(`/api/players?${params}`);
        const data = await res.json();
        setPlayers(data);
      } finally {
        setLoading(false);
      }
    }, 300);
  }, [query, season, position, league]);

  const activeFilterCount = [season, position, league].filter(Boolean).length;

  return (
    <main className="min-h-screen bg-gray-50">
      <div className="max-w-4xl mx-auto px-4 py-10">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">Spieler suchen</h1>
          <p className="text-gray-500 mt-1">Swiss Unihockey Spielersuche</p>
        </div>

        {/* Suchfeld */}
        <div className="relative mb-3">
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

        {/* Filter toggle */}
        <div className="flex items-center gap-3 mb-6">
          <button
            onClick={() => setShowFilters((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors ${
              showFilters || activeFilterCount > 0
                ? "bg-blue-50 border-blue-200 text-blue-700"
                : "bg-white border-gray-300 text-gray-600 hover:bg-gray-50"
            }`}
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2a1 1 0 01-.293.707L13 13.414V19a1 1 0 01-.553.894l-4 2A1 1 0 017 21v-7.586L3.293 6.707A1 1 0 013 6V4z" />
            </svg>
            Filter
            {activeFilterCount > 0 && (
              <span className="ml-0.5 bg-blue-600 text-white text-xs rounded-full w-4 h-4 flex items-center justify-center">
                {activeFilterCount}
              </span>
            )}
            <svg className={`h-3.5 w-3.5 transition-transform ${showFilters ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {activeFilterCount > 0 && (
            <button
              onClick={() => { setSeason(""); setPosition(""); setLeague(""); }}
              className="text-xs text-gray-400 hover:text-gray-600"
            >
              Filter zurücksetzen
            </button>
          )}
        </div>

        {/* Filter panel */}
        {showFilters && (
          <div className="mb-6 p-4 bg-white rounded-xl border border-gray-200 shadow-sm flex flex-wrap gap-4">
            <div className="flex flex-col gap-1 min-w-36">
              <label className="text-xs font-medium text-gray-500">Saison</label>
              <select
                value={season}
                onChange={(e) => setSeason(e.target.value)}
                className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Alle Saisons</option>
                {filterOptions.seasons.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1 min-w-36">
              <label className="text-xs font-medium text-gray-500">Position</label>
              <select
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Alle Positionen</option>
                {filterOptions.positions.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1 min-w-48">
              <label className="text-xs font-medium text-gray-500">Liga / Team</label>
              <select
                value={league}
                onChange={(e) => setLeague(e.target.value)}
                className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Alle Ligen</option>
                {filterOptions.leagues.map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
            </div>
          </div>
        )}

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
                  <th className="px-4 py-3 text-left font-semibold text-gray-600 pr-5">Verein</th>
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
                        {p.firstName} {p.lastName}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-gray-500">{p.position ?? "–"}</td>
                    <td className="px-4 py-3 text-gray-900 pr-5">
                      {p.teamId ? (
                        <Link href={`/teams/${p.teamId}`} className="hover:underline text-gray-700">
                          {p.clubName}
                        </Link>
                      ) : (
                        p.clubName
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-2 bg-gray-50 border-t border-gray-100 text-xs text-gray-400">
              {players.length} Spieler{players.length !== 1 ? "" : "in"} gefunden
              <span className="ml-2">· Stats aus neuester verfügbarer Saison · Name anklicken für Profil</span>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
