"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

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

interface Filters {
  seasons: string[];
  positions: string[];
  leagues: string[];
}

const LIMIT = 50;

function fmt(v: number | null | undefined): string {
  return v === null || v === undefined ? "-" : String(v);
}

export default function RankingsPage() {
  const [season, setSeason] = useState("");
  const [position, setPosition] = useState("");
  const [league, setLeague] = useState("");
  const [filterOptions, setFilterOptions] = useState<Filters>({ seasons: [], positions: [], leagues: [] });
  const [players, setPlayers] = useState<Player[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestKeyRef = useRef("");

  useEffect(() => {
    fetch("/api/filters")
      .then((r) => r.json())
      .then((data: Filters) => {
        setFilterOptions(data);
        if (data.seasons.length > 0) setSeason(data.seasons[0]);
      })
      .catch(() => console.warn("Filter konnten nicht geladen werden"));
  }, []);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setPage(1);
      loadRankings(1);
    }, 200);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [season, position, league]);

  async function loadRankings(nextPage: number) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestKey = JSON.stringify({ season, position, league, page: nextPage });
    requestKeyRef.current = requestKey;

    setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams({ page: String(nextPage), limit: String(LIMIT) });
      if (season) params.set("season", season);
      if (position) params.set("position", position);
      if (league) params.set("league", league);
      const res = await fetch(`/api/rankings?${params}`, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (controller.signal.aborted || requestKeyRef.current !== requestKey) return;

      if (nextPage === 1) {
        setPlayers(Array.isArray(data?.players) ? data.players : []);
      } else {
        const morePlayers = Array.isArray(data?.players) ? data.players : [];
        setPlayers((prev) => [...prev, ...morePlayers]);
      }

      setTotal(typeof data?.total === "number" ? data.total : 0);
      setPage(nextPage);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      setError("Rangliste konnte nicht geladen werden. Bitte versuche es erneut.");
      if (nextPage === 1) setPlayers([]);
    } finally {
      if (!controller.signal.aborted && requestKeyRef.current === requestKey) {
        setLoading(false);
      }
    }
  }

  return (
    <main className="min-h-screen bg-gray-50">
      <div className="max-w-5xl mx-auto px-4 py-10">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">Top-Scorer Rangliste</h1>
          <p className="text-gray-500 mt-1">Beste Punktesammler nach Saison und Liga</p>
        </div>

        <div className="mb-6 p-4 bg-white rounded-xl border border-gray-200 shadow-sm flex flex-wrap gap-4">
          <div className="flex flex-col gap-1 min-w-36">
            <label htmlFor="rang-saison" className="text-xs font-medium text-gray-500">Saison</label>
            <select
              id="rang-saison"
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
            <label htmlFor="rang-position" className="text-xs font-medium text-gray-500">Position</label>
            <select
              id="rang-position"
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
            <label htmlFor="rang-liga" className="text-xs font-medium text-gray-500">Liga / Team</label>
            <select
              id="rang-liga"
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

        {players.length > 0 ? (
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200">
                    <th className="px-2 sm:px-4 py-3 text-left font-semibold text-gray-600 w-12">Rang</th>
                    <th className="px-2 sm:px-4 py-3 text-left font-semibold text-gray-600">Name</th>
                    <th className="hidden sm:table-cell px-4 py-3 text-left font-semibold text-gray-600">Verein</th>
                    {!league && (
                      <th className="hidden sm:table-cell px-4 py-3 text-left font-semibold text-gray-500">Liga</th>
                    )}
                    <th className="hidden sm:table-cell px-4 py-3 text-left font-semibold text-gray-600">Pos</th>
                    <th className="hidden sm:table-cell px-4 py-3 text-right font-semibold text-gray-600">SP</th>
                    <th className="px-2 sm:px-4 py-3 text-right font-semibold text-gray-600">T</th>
                    <th className="px-2 sm:px-4 py-3 text-right font-semibold text-gray-600">A</th>
                    <th className="px-2 sm:px-4 py-3 text-right font-semibold text-gray-600 pr-3 sm:pr-5">Pkt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {players.map((p, i) => (
                    <tr key={p.id} className="hover:bg-blue-50 transition-colors">
                      <td className="px-2 sm:px-4 py-3 text-gray-400 font-mono text-xs">{i + 1}</td>
                      <td className="px-2 sm:px-4 py-3 font-medium text-gray-900">
                        <Link href={`/players/${p.id}`} className="block max-w-40 sm:max-w-none text-blue-700 hover:text-blue-900 hover:underline">
                          {p.firstName} {p.lastName}
                        </Link>
                        {/* Verein und Liga haben auf dem Handy keine eigene Spalte
                            mehr, darum stehen sie dort unter dem Namen. */}
                        <span className="sm:hidden block text-xs text-gray-500 mt-0.5 max-w-40">
                          {p.clubName}
                          {!league && p.teamName ? ` · ${p.teamName}` : ""}
                        </span>
                      </td>
                      <td className="hidden sm:table-cell px-4 py-3 text-gray-700">
                        {p.teamId ? (
                          <Link href={`/teams/${p.teamId}`} className="hover:underline">
                            {p.clubName}
                          </Link>
                        ) : (
                          p.clubName
                        )}
                      </td>
                      {!league && (
                        <td className="hidden sm:table-cell px-4 py-3 text-gray-400 text-xs whitespace-nowrap">{p.teamName}</td>
                      )}
                      <td className="hidden sm:table-cell px-4 py-3 text-gray-500">{p.position ?? "-"}</td>
                      <td className="hidden sm:table-cell px-4 py-3 text-gray-700 text-right">{fmt(p.games)}</td>
                      <td className="px-2 sm:px-4 py-3 text-gray-700 text-right">{fmt(p.goals)}</td>
                      <td className="px-2 sm:px-4 py-3 text-gray-700 text-right">{fmt(p.assists)}</td>
                      <td className="px-2 sm:px-4 py-3 font-bold text-blue-700 text-right pr-3 sm:pr-5">{fmt(p.points)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-3 bg-gray-50 border-t border-gray-100 flex items-center justify-between text-xs text-gray-400">
              <span>{players.length} von {total} Spielern</span>
              {players.length < total && (
                <button
                  onClick={() => loadRankings(page + 1)}
                  disabled={loading}
                  className="px-4 py-1.5 bg-blue-600 text-white text-xs font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
                >
                  {loading ? "Laden..." : "Weitere laden"}
                </button>
              )}
            </div>
          </div>
        ) : loading ? (
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200">
                    {[
                      { w: "w-12", onMobile: true },
                      { w: "flex-1", onMobile: true },
                      { w: "w-32", onMobile: false },
                      { w: "w-12", onMobile: false },
                      { w: "w-10", onMobile: false },
                      { w: "w-10", onMobile: false },
                      { w: "w-10", onMobile: true },
                      { w: "w-12", onMobile: true },
                    ].map((col, i) => (
                      <th key={i} className={`${col.onMobile ? "" : "hidden sm:table-cell"} px-2 sm:px-4 py-3`}>
                        <div className={`h-3 ${col.w} bg-gray-200 rounded animate-pulse`} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {Array.from({ length: 10 }).map((_, i) => (
                    <tr key={i}>
                      <td className="px-2 sm:px-4 py-3"><div className="h-3 w-6 bg-gray-100 rounded animate-pulse" /></td>
                      <td className="px-2 sm:px-4 py-3"><div className="h-3 w-36 bg-gray-100 rounded animate-pulse" /></td>
                      <td className="hidden sm:table-cell px-4 py-3"><div className="h-3 w-28 bg-gray-100 rounded animate-pulse" /></td>
                      <td className="hidden sm:table-cell px-4 py-3"><div className="h-3 w-8 bg-gray-100 rounded animate-pulse" /></td>
                      <td className="hidden sm:table-cell px-4 py-3"><div className="h-3 w-6 bg-gray-100 rounded animate-pulse" /></td>
                      <td className="hidden sm:table-cell px-4 py-3"><div className="h-3 w-6 bg-gray-100 rounded animate-pulse" /></td>
                      <td className="px-2 sm:px-4 py-3"><div className="h-3 w-6 bg-gray-100 rounded animate-pulse" /></td>
                      <td className="px-2 sm:px-4 py-3 pr-3 sm:pr-5"><div className="h-3 w-8 bg-gray-100 rounded animate-pulse" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : error ? (
          <p className="text-center text-red-500 py-12">{error}</p>
        ) : (
          <p className="text-center text-gray-400 py-12">Keine Spieler gefunden</p>
        )}
      </div>
    </main>
  );
}
