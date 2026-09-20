"use client";

import { useEffect, useRef, useState } from "react";
import { fehlertext, leerText } from "../../lib/fehlertext";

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
  // Beim ersten Rendern steht die Anfrage noch aus. Mit false blitzt für einen
  // Moment "Keine Treffer" auf, bevor die Daten ankommen - also genau die
  // Verwechslung von "leer" und "lädt", die E5 beseitigen sollte.
  const [loading, setLoading] = useState(true);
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
      if (!res.ok) {
        // Den Statuscode mitnehmen: ein 502 vom Upstream ist etwas anderes als
        // ein Tippfehler im Filter, und der Text soll das sagen.
        setError(fehlertext(res.status, "Team-Statistiken"));
        setTeams([]);
        return;
      }
      const data = await res.json();
      setTeams(data.teams ?? []);
      setContexts(data.contexts ?? []);
    } catch {
      setError(fehlertext(0, "Team-Statistiken"));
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
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-7xl mx-auto px-4 py-10">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">Team Stats</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">Tore und Tabellenstand nach Saison und Liga</p>
        </div>

        <div className="mb-6 p-4 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm flex flex-wrap gap-4">
          <div className="flex flex-col gap-1 min-w-36">
            <label htmlFor="ts-saison" className="text-xs font-medium text-gray-500 dark:text-gray-400">Saison</label>
            <select
              id="ts-saison"
              value={season}
              onChange={(e) => {
                setSeason(e.target.value);
                setLeagueKey("");
                setContexts([]);
              }}
              className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {seasons.map((s) => (
                <option key={s} value={s}>{formatSeasonLabel(s)}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1 min-w-52">
            <label htmlFor="ts-liga" className="text-xs font-medium text-gray-500 dark:text-gray-400">Liga / Kategorie</label>
            <select
              id="ts-liga"
              value={leagueKey}
              onChange={(e) => setLeagueKey(e.target.value)}
              className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">Alle Ligen</option>
              {contexts.map((c) => (
                <option key={c.key} value={c.key}>{c.label}</option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full sm:min-w-[760px] text-sm">
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <tr key={i}>
                      {Array.from({ length: 12 }).map((__, j) => (
                        <td
                          key={j}
                          className={`${[0, 1, 6, 8, 11].includes(j) ? "" : "hidden sm:table-cell"} px-2 sm:px-3 py-3`}
                        >
                          <div className={`h-3 bg-gray-100 dark:bg-gray-700 rounded animate-pulse ${j === 1 ? "w-28" : "w-8"}`} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : error ? (
          <p className="text-center text-red-600 dark:text-red-300 py-12">{error}</p>
        ) : teams.length > 0 ? (
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full sm:min-w-[760px] text-sm">
                <thead>
                  <tr className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 text-xs">
                    <th className="px-2 sm:px-3 py-3 text-left font-semibold text-gray-500 dark:text-gray-400 w-8" title="Rang in der Liga">Rg.</th>
                    <th className="px-2 sm:px-3 py-3 text-left font-semibold text-gray-600 dark:text-gray-400 sm:min-w-36">Team</th>
                    {!leagueKey && (
                      <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-left font-semibold text-gray-500 dark:text-gray-400 min-w-28">Liga</th>
                    )}
                    <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-right font-semibold text-gray-600 dark:text-gray-400" title="Gespielte Spiele">Sp</th>
                    <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-right font-semibold text-gray-500 dark:text-gray-400" title="Siege">S</th>
                    <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-right font-semibold text-gray-500 dark:text-gray-400" title="Niederlagen">N</th>
                    <th className="px-2 sm:px-3 py-3 text-right font-semibold text-gray-600 dark:text-gray-400" title="Erzielte Tore">T+</th>
                    <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-right font-semibold text-gray-500 dark:text-gray-400" title="Erzielte Tore pro Spiel">T+/Sp</th>
                    <th className="px-2 sm:px-3 py-3 text-right font-semibold text-gray-600 dark:text-gray-400" title="Erhaltene Tore">T-</th>
                    <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-right font-semibold text-gray-500 dark:text-gray-400" title="Erhaltene Tore pro Spiel">T-/Sp</th>
                    <th className="hidden sm:table-cell px-2 sm:px-3 py-3 text-right font-semibold text-gray-600 dark:text-gray-400" title="Tordifferenz">TD</th>
                    <th className="px-2 sm:px-3 py-3 text-right font-semibold text-blue-600 dark:text-blue-300 pr-4" title="Punkte">Pkt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {teams.map((row) => (
                    <tr key={`${row.leagueKey}-${row.team}`} className="hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors">
                      <td className="px-2 sm:px-3 py-2.5 text-gray-500 dark:text-gray-400 font-mono text-xs">{fmt(row.rank)}</td>
                      <td className="px-2 sm:px-3 py-2.5 font-medium text-gray-900 dark:text-gray-100">
                        <span className="block max-w-36 sm:max-w-none sm:whitespace-nowrap">{row.team}</span>
                        {/* Liga und Spielzahl haben auf dem Handy keine eigene
                            Spalte mehr und stehen darum unter dem Teamnamen. */}
                        <span className="sm:hidden block text-xs text-gray-500 dark:text-gray-400 mt-0.5 max-w-36">
                          {row.gp !== null ? `${row.gp} Sp` : ""}
                          {!leagueKey && row.league ? ` · ${row.league}` : ""}
                        </span>
                      </td>
                      {!leagueKey && (
                        <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-500 dark:text-gray-400 text-xs whitespace-nowrap">{row.league}</td>
                      )}
                      <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-700 dark:text-gray-300 text-right">{fmt(row.gp)}</td>
                      <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-500 dark:text-gray-400 text-right">{fmt(row.wins)}</td>
                      <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-500 dark:text-gray-400 text-right">{fmt(row.losses)}</td>
                      <td className="px-2 sm:px-3 py-2.5 font-semibold text-gray-900 dark:text-gray-100 text-right">{fmt(row.gf)}</td>
                      <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-500 dark:text-gray-400 text-right">{fmt(row.gfPerGp, 2)}</td>
                      <td className="px-2 sm:px-3 py-2.5 font-semibold text-gray-900 dark:text-gray-100 text-right">{fmt(row.ga)}</td>
                      <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-500 dark:text-gray-400 text-right">{fmt(row.gaPerGp, 2)}</td>
                      <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-gray-700 dark:text-gray-300 text-right">{fmt(row.gd)}</td>
                      <td className="px-2 sm:px-3 py-2.5 text-blue-700 dark:text-blue-300 font-semibold text-right pr-4">{fmt(row.points)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-2 bg-gray-50 dark:bg-gray-900 border-t border-gray-100 dark:border-gray-700 text-xs text-gray-500 dark:text-gray-400">
              {teams.length} Teams
            </div>
          </div>
        ) : (
          <p className="text-center text-gray-500 dark:text-gray-400 py-12">{leerText("Team-Statistiken")}</p>
        )}

        {teams.length > 0 && (
          <div className="mt-4 p-4 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 text-xs text-gray-500 dark:text-gray-400 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-x-6 gap-y-1">
            <span><b>Rg.</b> Rang in der Liga</span>
            <span><b>Sp</b> Gespielte Spiele</span>
            <span><b>S</b> Siege</span>
            <span><b>N</b> Niederlagen</span>
            <span><b>T+</b> Erzielte Tore</span>
            <span><b>T-</b> Erhaltene Tore</span>
            <span><b>TD</b> Tordifferenz</span>
            <span><b className="text-blue-600 dark:text-blue-300">Pkt</b> Punkte</span>
            <span className="col-span-2 sm:col-span-3 md:col-span-4 pt-1">Sortiert nach erzielten Toren; die Liste kann mehrere Ligen mischen.</span>
          </div>
        )}
      </div>
    </main>
  );
}
