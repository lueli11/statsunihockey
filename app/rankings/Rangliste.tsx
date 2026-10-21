"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { DataStand, MissingValueNote } from "../components/DataNote";
import { LigaOptionen } from "../components/LigaOptionen";
import { type Liga, MIN_SPIELE_FUER_SCHNITT, punkteProSpiel, RANGLISTE_SEITE, topLiga } from "../../lib/kennzahlen";
import { fehlertext, leerText } from "../../lib/fehlertext";

export interface Player {
  id: number;
  firstName: string;
  lastName: string;
  teamId: string | null;
  teamName: string;
  liga: string;
  clubName: string;
  season: string;
  goals: number | null;
  assists: number | null;
  points: number | null;
  games: number | null;
  syncedAt?: string | null;
}

export interface Filters {
  seasons: string[];
  positions: string[];
  leagues: Liga[];
}

function fmt(v: number | null | undefined): string {
  return v === null || v === undefined ? "–" : String(v);
}

// D7: Ein Spaltenkopf, der sortiert. Nur absteigend - bei einer Rangliste will
// niemand die schlechtesten Skorer zuoberst, und ein zweiter Zustand je Spalte
// wäre eine Bedienung, die keiner sucht.
function Kopf({
  feld,
  sort,
  setSort,
  children,
  nurDesktop,
  letzte,
  titel,
}: {
  feld: string;
  sort: string;
  setSort: (s: string) => void;
  children: React.ReactNode;
  nurDesktop?: boolean;
  letzte?: boolean;
  titel?: string;
}) {
  const aktiv = sort === feld;
  return (
    <th
      scope="col"
      aria-sort={aktiv ? "descending" : "none"}
      className={`${nurDesktop ? "hidden sm:table-cell px-4" : "px-2 sm:px-4"} py-3 text-right font-semibold ${
        letzte ? "pr-3 sm:pr-5" : ""
      } ${aktiv ? "text-blue-700 dark:text-blue-300" : "text-gray-600 dark:text-gray-400"}`}
    >
      <button
        type="button"
        title={titel ?? `Nach ${feld} sortieren`}
        onClick={() => setSort(feld)}
        className="inline-flex items-center gap-1 hover:underline"
      >
        {children}
        {aktiv && <span aria-hidden="true">↓</span>}
      </button>
    </th>
  );
}

export interface Team {
  teamId: string;
  label: string;
}

export interface Startwerte {
  season: string;
  league: string;
  team: string;
  teams: Team[];
  sort: string;
  filters: Filters;
  players: Player[];
  total: number;
}

// Die erste Seite kommt fertig vom Server (page.tsx), damit die Links auf die
// Spielerprofile im HTML stehen. Erst ein Filterwechsel lädt im Browser nach.
export function Rangliste({ start }: { start: Startwerte }) {
  // D3: Die URL ist der Zustand. Ohne das liess sich eine gefilterte Rangliste
  // nicht verlinken und der Zurück-Knopf sprang aus der Seite heraus.
  const [season, setSeason] = useState(start.season);
  const [league, setLeague] = useState(start.league);
  const [team, setTeam] = useState(start.team);
  const [teams, setTeams] = useState<Team[]>(start.teams);
  const filterOptions = start.filters;
  const [players, setPlayers] = useState<Player[]>(start.players);
  const [total, setTotal] = useState(start.total);
  const [page, setPage] = useState(1);
  // C1: "points" ist die Punkteliste, "ppg" der Schnitt je Spiel.
  const [sort, setSort] = useState<string>(start.sort);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestKeyRef = useRef("");
  const ersterLauf = useRef(true);

  useEffect(() => {
    // replace statt push: Filtern soll keinen Eintrag im Verlauf je Tastendruck
    // hinterlassen, sondern die aktuelle Ansicht adressierbar halten. Die native
    // History-API statt router.replace, sonst rendert der Server die Seite bei
    // jedem Filterwechsel ein zweites Mal.
    const naechste = new URLSearchParams();
    if (season) naechste.set("season", season);
    if (league) naechste.set("league", league);
    if (team) naechste.set("team", team);
    if (sort !== "points") naechste.set("sort", sort);
    const query = naechste.toString();
    window.history.replaceState(null, "", query ? `/rankings?${query}` : "/rankings");

    // Die Startwerte hat der Server schon geladen.
    if (ersterLauf.current) {
      ersterLauf.current = false;
      return;
    }

    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setPage(1);
      loadRankings(1);
    }, 200);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [season, league, team, sort]);

  async function loadRankings(nextPage: number) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestKey = JSON.stringify({ season, league, team, sort, page: nextPage });
    requestKeyRef.current = requestKey;

    setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams({ page: String(nextPage), limit: String(RANGLISTE_SEITE) });
      if (season) params.set("season", season);
      if (league) params.set("league", league);
      if (team) params.set("team", team);
      if (sort !== "points") params.set("sort", sort);
      const res = await fetch(`/api/rankings?${params}`, { signal: controller.signal });
      if (!res.ok) {
        if (controller.signal.aborted || requestKeyRef.current !== requestKey) return;
        setError(fehlertext(res.status, "Die Rangliste"));
        if (nextPage === 1) setPlayers([]);
        return;
      }
      const data = await res.json();
      if (controller.signal.aborted || requestKeyRef.current !== requestKey) return;

      if (nextPage === 1) {
        setPlayers(Array.isArray(data?.players) ? data.players : []);
      } else {
        const morePlayers = Array.isArray(data?.players) ? data.players : [];
        setPlayers((prev) => [...prev, ...morePlayers]);
      }

      setTotal(typeof data?.total === "number" ? data.total : 0);
      if (Array.isArray(data?.teams)) setTeams(data.teams);
      setPage(nextPage);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      setError(fehlertext(0, "Die Rangliste"));
      if (nextPage === 1) setPlayers([]);
    } finally {
      if (!controller.signal.aborted && requestKeyRef.current === requestKey) {
        setLoading(false);
      }
    }
  }

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-5xl mx-auto px-4 py-10">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">Top-Scorer Rangliste</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">Beste Punktesammler nach Saison und Liga</p>
        </div>

        <div className="mb-6 p-4 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm flex flex-wrap gap-4">
          <div className="flex flex-col gap-1 min-w-36">
            <label htmlFor="rang-saison" className="text-xs font-medium text-gray-500 dark:text-gray-400">Saison</label>
            <select
              id="rang-saison"
              value={season}
              onChange={(e) => {
                const gewaehlt = e.target.value;
                setSeason(gewaehlt);
                setTeam("");
                // Die oberste Liga hiess bis 2021 NLA. Der Standardfilter wandert
                // deshalb mit, ebenso eine Liga, die es in der neuen Saison nicht
                // gibt - sonst stünde ein Filter da, der nichts findet.
                const gewaehlteLiga = filterOptions.leagues.find((l) => l.wert === league);
                if (
                  !league ||
                  league === topLiga(filterOptions.leagues, season) ||
                  (gewaehlt && !gewaehlteLiga?.seasons.includes(gewaehlt))
                ) {
                  setLeague(topLiga(filterOptions.leagues, gewaehlt));
                }
              }}
              className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">Alle Saisons</option>
              {filterOptions.seasons.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1 min-w-48">
            <label htmlFor="rang-liga" className="text-xs font-medium text-gray-500 dark:text-gray-400">Liga</label>
            <select
              id="rang-liga"
              value={league}
              onChange={(e) => {
                setLeague(e.target.value);
                setTeam("");
              }}
              className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">Alle Ligen</option>
              <LigaOptionen ligen={filterOptions.leagues} season={season} />
            </select>
          </div>
          {league && (
            <div className="flex flex-col gap-1 min-w-48">
              <label htmlFor="rang-team" className="text-xs font-medium text-gray-500 dark:text-gray-400">Team</label>
              <select
                id="rang-team"
                value={team}
                onChange={(e) => setTeam(e.target.value)}
                className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Alle Teams</option>
                {teams.map((t) => (
                  <option key={t.teamId} value={t.teamId}>{t.label}</option>
                ))}
              </select>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-gray-500 dark:text-gray-400">Sortierung</span>
            <div className="inline-flex rounded-lg border border-gray-300 dark:border-gray-600 overflow-hidden">
              {([
                { wert: "points", text: "Punkte" },
                { wert: "ppg", text: "P/Spiel" },
              ] as const).map(({ wert, text }) => (
                <button
                  key={wert}
                  type="button"
                  aria-pressed={sort === wert}
                  onClick={() => setSort(wert)}
                  className={`px-3 py-1.5 text-sm font-medium transition-colors ${
                    sort === wert
                      ? "bg-blue-600 text-white"
                      : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
                  }`}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="-mt-3 mb-5 flex flex-wrap items-center gap-3">
          <a
            href={`/api/rankings/csv?${new URLSearchParams({
              ...(season ? { season } : {}),
              ...(league ? { league } : {}),
              ...(team ? { team } : {}),
            })}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 py-1.5 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
            download
          >
            <span aria-hidden="true">↓</span> Als CSV
          </a>
          <span className="text-xs text-gray-600 dark:text-gray-400">
            Mit den aktuellen Filtern, höchstens 5000 Zeilen.
          </span>
        </div>

        {sort === "ppg" && (
          <p className="-mt-3 mb-5 text-xs text-gray-600 dark:text-gray-400">
            Nur Spieler mit mindestens {MIN_SPIELE_FUER_SCHNITT} Spielen. Ohne diese Grenze
            stünde zuoberst, wer einmal gespielt und dreimal getroffen hat.
          </p>
        )}

        {players.length > 0 ? (
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
                    <th className="px-2 sm:px-4 py-3 text-left font-semibold text-gray-600 dark:text-gray-400 w-12">Rang</th>
                    <th className="px-2 sm:px-4 py-3 text-left font-semibold text-gray-600 dark:text-gray-400">Name</th>
                    <th className="hidden sm:table-cell px-4 py-3 text-left font-semibold text-gray-600 dark:text-gray-400">Verein</th>
                    {!league && (
                      <th className="hidden sm:table-cell px-4 py-3 text-left font-semibold text-gray-500 dark:text-gray-400">Liga</th>
                    )}
                    <Kopf feld="games" sort={sort} setSort={setSort} nurDesktop>SP</Kopf>
                    <Kopf feld="ppg" sort={sort} setSort={setSort} nurDesktop titel="Punkte pro Spiel">
                      P/SP
                    </Kopf>
                    <Kopf feld="goals" sort={sort} setSort={setSort}>T</Kopf>
                    <Kopf feld="assists" sort={sort} setSort={setSort}>A</Kopf>
                    <Kopf feld="points" sort={sort} setSort={setSort} letzte>Pkt</Kopf>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {players.map((p, i) => (
                    <tr key={p.id} className="hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors">
                      <td className="px-2 sm:px-4 py-3 text-gray-500 dark:text-gray-400 font-mono text-xs">{i + 1}</td>
                      <td className="px-2 sm:px-4 py-3 font-medium text-gray-900 dark:text-gray-100">
                        <Link href={`/players/${p.id}`} className="block max-w-40 sm:max-w-none text-blue-700 dark:text-blue-300 hover:text-blue-900 dark:hover:text-blue-200 hover:underline">
                          {p.firstName} {p.lastName}
                        </Link>
                        {/* Verein und Liga haben auf dem Handy keine eigene Spalte
                            mehr, darum stehen sie dort unter dem Namen. */}
                        <span className="sm:hidden block text-xs text-gray-500 dark:text-gray-400 mt-0.5 max-w-40">
                          {p.clubName}
                          {!league && p.liga ? ` · ${p.liga}` : ""}
                        </span>
                      </td>
                      <td className="hidden sm:table-cell px-4 py-3 text-gray-700 dark:text-gray-300">
                        {p.teamId ? (
                          <Link href={`/teams/${p.teamId}`} className="hover:underline">
                            {p.clubName}
                          </Link>
                        ) : (
                          p.clubName
                        )}
                      </td>
                      {!league && (
                        <td className="hidden sm:table-cell px-4 py-3 text-gray-500 dark:text-gray-400 text-xs whitespace-nowrap">{p.liga}</td>
                      )}
                      <td className="hidden sm:table-cell px-4 py-3 text-gray-700 dark:text-gray-300 text-right">{fmt(p.games)}</td>
                      <td
                        className={`hidden sm:table-cell px-4 py-3 text-right ${
                          sort === "ppg" ? "font-bold text-blue-700 dark:text-blue-300" : "text-gray-700 dark:text-gray-300"
                        }`}
                      >
                        {(() => {
                          const schnitt = punkteProSpiel(p.points, p.games);
                          return schnitt === null ? "–" : schnitt.toFixed(2);
                        })()}
                      </td>
                      <td className="px-2 sm:px-4 py-3 text-gray-700 dark:text-gray-300 text-right">{fmt(p.goals)}</td>
                      <td className="px-2 sm:px-4 py-3 text-gray-700 dark:text-gray-300 text-right">{fmt(p.assists)}</td>
                      <td className="px-2 sm:px-4 py-3 font-bold text-blue-700 dark:text-blue-300 text-right pr-3 sm:pr-5">{fmt(p.points)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-3 bg-gray-50 dark:bg-gray-900 border-t border-gray-100 dark:border-gray-700 flex flex-wrap items-center gap-x-4 gap-y-1.5 justify-between text-xs text-gray-500 dark:text-gray-400">
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{players.length} von {total} Spielern</span>
                <MissingValueNote />
                <DataStand syncedAt={players[0]?.syncedAt} />
              </span>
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
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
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
                        <div className={`h-3 ${col.w} bg-gray-200 dark:bg-gray-700 rounded animate-pulse`} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {Array.from({ length: 10 }).map((_, i) => (
                    <tr key={i}>
                      <td className="px-2 sm:px-4 py-3"><div className="h-3 w-6 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" /></td>
                      <td className="px-2 sm:px-4 py-3"><div className="h-3 w-36 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" /></td>
                      <td className="hidden sm:table-cell px-4 py-3"><div className="h-3 w-28 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" /></td>
                      <td className="hidden sm:table-cell px-4 py-3"><div className="h-3 w-8 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" /></td>
                      <td className="hidden sm:table-cell px-4 py-3"><div className="h-3 w-6 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" /></td>
                      <td className="hidden sm:table-cell px-4 py-3"><div className="h-3 w-6 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" /></td>
                      <td className="px-2 sm:px-4 py-3"><div className="h-3 w-6 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" /></td>
                      <td className="px-2 sm:px-4 py-3 pr-3 sm:pr-5"><div className="h-3 w-8 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : error ? (
          <p className="text-center text-red-600 dark:text-red-300 py-12">{error}</p>
        ) : (
          <p className="text-center text-gray-500 dark:text-gray-400 py-12">{leerText("Spieler")}</p>
        )}
      </div>
    </main>
  );
}
