"use client";

import { useEffect, useRef, useState } from "react";

interface TeamStatRow {
  league: string;
  leagueKey: string;
  team: string;
  gp: number | null;
  gf: number | null;
  gfPerGp: number | null;
  ga: number | null;
  gaPerGp: number | null;
  gfEven: number | null;
  gfEvenPerGp: number | null;
  gaEven: number | null;
  gaEvenPerGp: number | null;
  ppg: number | null;
  ppgPerGp: number | null;
  ppGa: number | null;
  ppGaPerGp: number | null;
  shg: number | null;
  pkGfPerGp: number | null;
  pkGa: number | null;
  pkGaPerGp: number | null;
}

interface LeagueContext {
  label: string;
  key: string;
}

function fmt(v: number | null | undefined, decimals = 0): string {
  if (v === null || v === undefined) return "-";
  return decimals > 0 ? v.toFixed(decimals) : String(v);
}

function formatSeasonLabel(season: string): string {
  if (!/^\d{4}$/.test(season)) return season;
  return `${season}/${Number(season) + 1}`;
}

export default function TeamStatsPage() {
  const [season, setSeason] = useState("");
  const [leagueKey, setLeagueKey] = useState("");
  const [seasons, setSeasons] = useState<string[]>([]);
  const [contexts, setContexts] = useState<LeagueContext[]>([]);
  const [teams, setTeams] = useState<TeamStatRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    fetch("/api/filters")
      .then((r) => r.json())
      .then((data) => {
        setSeasons(data.seasons ?? []);
        if (data.seasons?.length > 0) setSeason(data.seasons[0]);
      })
      .catch(() => console.warn("Filter konnten nicht geladen werden"));
  }, []);

  async function loadStats() {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (season) params.set("season", season);
      if (leagueKey) params.set("leagueKey", leagueKey);
      const res = await fetch(`/api/teamstats?${params}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setTeams(data.teams ?? []);
      setContexts(data.contexts ?? []);
    } catch {
      setError("Team-Statistiken konnten nicht geladen werden. Bitte versuche es erneut.");
      setTeams([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!season) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      loadStats();
    }, 200);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [season, leagueKey]);

  return (
    <main className="min-h-screen bg-gray-50">
      <div className="max-w-7xl mx-auto px-4 py-10">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">Team Stats</h1>
          <p className="text-gray-500 mt-1">Tore, Überzahl und Unterzahl nach Saison und Liga</p>
        </div>

        <div className="mb-6 p-4 bg-white rounded-xl border border-gray-200 shadow-sm flex flex-wrap gap-4">
          <div className="flex flex-col gap-1 min-w-36">
            <label className="text-xs font-medium text-gray-500">Saison</label>
            <select
              value={season}
              onChange={(e) => {
                setSeason(e.target.value);
                setLeagueKey("");
                setContexts([]);
              }}
              className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {seasons.map((s) => (
                <option key={s} value={s}>{formatSeasonLabel(s)}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1 min-w-52">
            <label className="text-xs font-medium text-gray-500">Liga / Kategorie</label>
            <select
              value={leagueKey}
              onChange={(e) => setLeagueKey(e.target.value)}
              className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">Alle Ligen</option>
              {contexts.map((c) => (
                <option key={c.key} value={c.key}>{c.label}</option>
              ))}
            </select>
          </div>
        </div>

        <p className="sm:hidden text-xs text-gray-400 mb-2 text-right">Tabelle horizontal scrollbar -&gt;</p>

        {loading ? (
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-[1400px] text-sm">
                <tbody className="divide-y divide-gray-100">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <tr key={i}>
                      {Array.from({ length: 20 }).map((__, j) => (
                        <td key={j} className="px-3 py-3">
                          <div className={`h-3 bg-gray-100 rounded animate-pulse ${j === 1 ? "w-28" : "w-8"}`} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : error ? (
          <p className="text-center text-red-500 py-12">{error}</p>
        ) : teams.length > 0 ? (
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1400px] text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200 text-xs">
                    <th className="px-3 py-3 text-left font-semibold text-gray-500 w-8">R</th>
                    <th className="px-3 py-3 text-left font-semibold text-gray-600 min-w-36">Team</th>
                    {!leagueKey && (
                      <th className="px-3 py-3 text-left font-semibold text-gray-500 min-w-28">Liga</th>
                    )}
                    <th className="px-3 py-3 text-right font-semibold text-gray-600" title="Games Played">GP</th>
                    <th className="px-3 py-3 text-right font-semibold text-gray-600" title="Goals For">GF</th>
                    <th className="px-3 py-3 text-right font-semibold text-gray-500" title="Goals For per Game">GF/GP</th>
                    <th className="px-3 py-3 text-right font-semibold text-gray-600" title="Goals Against">GA</th>
                    <th className="px-3 py-3 text-right font-semibold text-gray-500" title="Goals Against per Game">GA/GP</th>
                    <th className="px-3 py-3 text-right font-semibold text-gray-600" title="Goals For at Even Strength">GF ev</th>
                    <th className="px-3 py-3 text-right font-semibold text-gray-500" title="Goals For at Even Strength per Game">GF ev/GP</th>
                    <th className="px-3 py-3 text-right font-semibold text-gray-600" title="Goals Against at Even Strength">GA ev</th>
                    <th className="px-3 py-3 text-right font-semibold text-gray-500" title="Goals Against at Even Strength per Game">GA ev/GP</th>
                    <th className="px-3 py-3 text-right font-semibold text-blue-600" title="Powerplay Goals">PPG</th>
                    <th className="px-3 py-3 text-right font-semibold text-blue-400" title="Powerplay Goals per Game">PPG/GP</th>
                    <th className="px-3 py-3 text-right font-semibold text-orange-600" title="Powerplay Goals Against">PP GA</th>
                    <th className="px-3 py-3 text-right font-semibold text-orange-400" title="Powerplay Goals Against per Game">PP GA/GP</th>
                    <th className="px-3 py-3 text-right font-semibold text-green-600" title="Shorthanded Goals">SHG</th>
                    <th className="px-3 py-3 text-right font-semibold text-green-400" title="Shorthanded Goals per Game">SHG/GP</th>
                    <th className="px-3 py-3 text-right font-semibold text-red-600" title="Penalty Kill Goals Against">PK GA</th>
                    <th className="px-3 py-3 text-right font-semibold text-red-400 pr-4" title="Penalty Kill Goals Against per Game">PK GA/GP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {teams.map((row, i) => (
                    <tr key={`${row.leagueKey}-${row.team}`} className="hover:bg-blue-50 transition-colors">
                      <td className="px-3 py-2.5 text-gray-400 font-mono text-xs">{i + 1}</td>
                      <td className="px-3 py-2.5 font-medium text-gray-900 whitespace-nowrap">{row.team}</td>
                      {!leagueKey && (
                        <td className="px-3 py-2.5 text-gray-400 text-xs whitespace-nowrap">{row.league}</td>
                      )}
                      <td className="px-3 py-2.5 text-gray-700 text-right">{fmt(row.gp)}</td>
                      <td className="px-3 py-2.5 font-semibold text-gray-900 text-right">{fmt(row.gf)}</td>
                      <td className="px-3 py-2.5 text-gray-400 text-right">{fmt(row.gfPerGp, 2)}</td>
                      <td className="px-3 py-2.5 font-semibold text-gray-900 text-right">{fmt(row.ga)}</td>
                      <td className="px-3 py-2.5 text-gray-400 text-right">{fmt(row.gaPerGp, 2)}</td>
                      <td className="px-3 py-2.5 text-gray-700 text-right">{fmt(row.gfEven)}</td>
                      <td className="px-3 py-2.5 text-gray-400 text-right">{fmt(row.gfEvenPerGp, 2)}</td>
                      <td className="px-3 py-2.5 text-gray-700 text-right">{fmt(row.gaEven)}</td>
                      <td className="px-3 py-2.5 text-gray-400 text-right">{fmt(row.gaEvenPerGp, 2)}</td>
                      <td className="px-3 py-2.5 text-blue-700 font-semibold text-right">{fmt(row.ppg)}</td>
                      <td className="px-3 py-2.5 text-blue-400 text-right">{fmt(row.ppgPerGp, 2)}</td>
                      <td className="px-3 py-2.5 text-orange-700 font-semibold text-right">{fmt(row.ppGa)}</td>
                      <td className="px-3 py-2.5 text-orange-400 text-right">{fmt(row.ppGaPerGp, 2)}</td>
                      <td className="px-3 py-2.5 text-green-700 font-semibold text-right">{fmt(row.shg)}</td>
                      <td className="px-3 py-2.5 text-green-400 text-right">{fmt(row.pkGfPerGp, 2)}</td>
                      <td className="px-3 py-2.5 text-red-700 font-semibold text-right">{fmt(row.pkGa)}</td>
                      <td className="px-3 py-2.5 text-red-400 text-right pr-4">{fmt(row.pkGaPerGp, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-2 bg-gray-50 border-t border-gray-100 text-xs text-gray-400">
              {teams.length} Teams
            </div>
          </div>
        ) : (
          <p className="text-center text-gray-400 py-12">Keine Daten gefunden</p>
        )}

        {teams.length > 0 && (
          <div className="mt-4 p-4 bg-white rounded-xl border border-gray-200 text-xs text-gray-400 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-x-6 gap-y-1">
            <span><b>GP</b> Gespielte Spiele</span>
            <span><b>GF</b> Erzielte Tore</span>
            <span><b>GA</b> Erhaltene Tore</span>
            <span><b>GF ev</b> Tore bei Gleichzahl</span>
            <span><b>GA ev</b> Gegentore bei Gleichzahl</span>
            <span><b className="text-blue-500">PPG</b> Tore in Überzahl</span>
            <span><b className="text-orange-500">PP GA</b> Gegentore in Überzahl</span>
            <span><b className="text-green-500">SHG</b> Tore in Unterzahl</span>
            <span><b className="text-red-500">PK GA</b> Gegentore in Unterzahl</span>
          </div>
        )}
      </div>
    </main>
  );
}
