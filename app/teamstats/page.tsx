"use client";

import { useEffect, useRef, useState } from "react";

interface TeamStatRow {
  league: string;
  leagueKey: string;
  team: string;
  rank: number | null;
  gp: number | null;
  wins: number | null;
  losses: number | null;
  gf: number | null;
  gfPerGp: number | null;
  ga: number | null;
  gaPerGp: number | null;
  gd: number | null;
  points: number | null;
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
          <p className="text-gray-500 mt-1">Tore und Tabellenstand nach Saison und Liga</p>
        </div>

        <div className="mb-6 p-4 bg-white rounded-xl border border-gray-200 shadow-sm flex flex-wrap gap-4">
          <div className="flex flex-col gap-1 min-w-36">
            <label htmlFor="ts-saison" className="text-xs font-medium text-gray-500">Saison</label>
            <select
              id="ts-saison"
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
            <label htmlFor="ts-liga" className="text-xs font-medium text-gray-500">Liga / Kategorie</label>
            <select
              id="ts-liga"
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

        {loading ? (
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full sm:min-w-[760px] text-sm">
                <tbody className="divide-y divide-gray-100">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <tr key={i}>
                      {Array.from({ length: 12 }).map((__, j) => (
                        <td
                          key={j}
                          className={`${[0, 1, 6, 8, 11].includes(j) ? "" : "hidden sm:table-cell"} px-2 sm:px-3 py-3`}
                        >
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
              <table className="w-full sm:min-w-[760px] text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200 text-xs">
                    <th className="px-2 sm:px-3 py-3 text-left font-semibold text-gray-500 w-8" title="Rang in der Liga">Rg.</th>
                    <th className="px-2 sm:px-3 py-3 text-left font-semibold text-gray-600 sm:min-w-36">Team</th>
                    {!leagueKey && (
                      <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-left font-semibold text-gray-500 min-w-28">Liga</th>
                    )}
                    <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-right font-semibold text-gray-600" title="Gespielte Spiele">Sp</th>
                    <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-right font-semibold text-gray-500" title="Siege">S</th>
                    <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-right font-semibold text-gray-500" title="Niederlagen">N</th>
                    <th className="px-2 sm:px-3 py-3 text-right font-semibold text-gray-600" title="Erzielte Tore">T+</th>
                    <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-right font-semibold text-gray-500" title="Erzielte Tore pro Spiel">T+/Sp</th>
                    <th className="px-2 sm:px-3 py-3 text-right font-semibold text-gray-600" title="Erhaltene Tore">T-</th>
                    <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-right font-semibold text-gray-500" title="Erhaltene Tore pro Spiel">T-/Sp</th>
                    <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-right font-semibold text-gray-600" title="Tordifferenz">TD</th>
                    <th className="px-2 sm:px-3 py-3 text-right font-semibold text-blue-600 pr-4" title="Punkte">Pkt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {teams.map((row) => (
                    <tr key={`${row.leagueKey}-${row.team}`} className="hover:bg-blue-50 transition-colors">
                      <td className="px-2 sm:px-3 py-2.5 text-gray-500 font-mono text-xs">{fmt(row.rank)}</td>
                      <td className="px-2 sm:px-3 py-2.5 font-medium text-gray-900">
                        <span className="block max-w-36 sm:max-w-none sm:whitespace-nowrap">{row.team}</span>
                        {/* Liga und Spielzahl haben auf dem Handy keine eigene
                            Spalte mehr und stehen darum unter dem Teamnamen. */}
                        <span className="sm:hidden block text-xs text-gray-500 mt-0.5 max-w-36">
                          {row.gp !== null ? `${row.gp} Sp` : ""}
                          {!leagueKey && row.league ? ` · ${row.league}` : ""}
                        </span>
                      </td>
                      {!leagueKey && (
                        <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-500 text-xs whitespace-nowrap">{row.league}</td>
                      )}
                      <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-700 text-right">{fmt(row.gp)}</td>
                      <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-500 text-right">{fmt(row.wins)}</td>
                      <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-500 text-right">{fmt(row.losses)}</td>
                      <td className="px-2 sm:px-3 py-2.5 font-semibold text-gray-900 text-right">{fmt(row.gf)}</td>
                      <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-500 text-right">{fmt(row.gfPerGp, 2)}</td>
                      <td className="px-2 sm:px-3 py-2.5 font-semibold text-gray-900 text-right">{fmt(row.ga)}</td>
                      <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-500 text-right">{fmt(row.gaPerGp, 2)}</td>
                      <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-700 text-right">{fmt(row.gd)}</td>
                      <td className="px-2 sm:px-3 py-2.5 text-blue-700 font-semibold text-right pr-4">{fmt(row.points)}</td>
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
            <span><b>Rg.</b> Rang in der Liga</span>
            <span><b>Sp</b> Gespielte Spiele</span>
            <span><b>S</b> Siege</span>
            <span><b>N</b> Niederlagen</span>
            <span><b>T+</b> Erzielte Tore</span>
            <span><b>T-</b> Erhaltene Tore</span>
            <span><b>TD</b> Tordifferenz</span>
            <span><b className="text-blue-500">Pkt</b> Punkte</span>
            <span className="col-span-2 sm:col-span-3 md:col-span-4 pt-1">Sortiert nach erzielten Toren; die Liste kann mehrere Ligen mischen.</span>
          </div>
        )}
      </div>
    </main>
  );
}
