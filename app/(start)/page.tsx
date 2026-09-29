"use client";

import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { MerklisteAnzeige } from "@/app/components/Merkliste";
import { fehlertext } from "@/lib/fehlertext";

interface Player {
  id: number;
  firstName: string;
  lastName: string;
  number: string | null;
  teamId: string | null;
  teamName: string;
  clubName: string;
  season: string;
  goals: number | null;
  assists: number | null;
  points: number | null;
  games: number | null;
}

interface Club {
  clubId: string;
  clubName: string;
}

interface Filters {
  seasons: string[];
  positions: string[];
  leagues: string[];
}

// Wie in der Rangliste: useSearchParams braucht eine Suspense-Grenze, sonst
// scheitert das Prerendern beim Build.
export default function Home() {
  // Überschrift und Einleitung stehen ausserhalb der Suspense-Grenze, damit sie
  // im Server-HTML landen - sonst sieht ein Crawler nur das Ladeskelett.
  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-4xl mx-auto px-4 py-10">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">Unihockey Stats Schweiz</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            Statistiken von über 14&apos;000 Unihockey-Spielerinnen und -Spielern: Tore, Assists und
            Punkte aus allen Ligen und Saisons. Name eingeben, Profil öffnen.
          </p>
        </div>
        <Suspense
          fallback={<div className="h-12 w-full bg-gray-100 dark:bg-gray-700 rounded-xl animate-pulse" />}
        >
          <Suche />
        </Suspense>
      </div>
    </main>
  );
}

function Suche() {
  const router = useRouter();
  const urlParams = useSearchParams();
  // D3: Suchbegriff und Filter stehen in der URL - eine Trefferliste lässt
  // sich damit verlinken, und der Zurück-Knopf führt zurück in die Suche.
  const [query, setQuery] = useState(urlParams.get("q") ?? "");
  const [players, setPlayers] = useState<Player[]>([]);
  const [total, setTotal] = useState(0);
  const [clubs, setClubs] = useState<Club[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(
    Boolean(urlParams.get("season") || urlParams.get("league"))
  );
  const [filterOptions, setFilterOptions] = useState<Filters>({ seasons: [], positions: [], leagues: [] });
  const [season, setSeason] = useState(urlParams.get("season") ?? "");
  const [league, setLeague] = useState(urlParams.get("league") ?? "");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const searchKeyRef = useRef("");
  const [top, setTop] = useState<Array<{ id: number; firstName: string; lastName: string; clubName: string; count: number }>>([]);

  useEffect(() => {
    fetch("/api/meistgesucht")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setTop(Array.isArray(d) ? d : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetch("/api/filters")
      .then((r) => r.json())
      .then(setFilterOptions)
      .catch(() => console.warn("Filter konnten nicht geladen werden"));
  }, []);

  useEffect(() => {
    const naechste = new URLSearchParams();
    if (query.trim()) naechste.set("q", query.trim());
    if (season) naechste.set("season", season);
    if (league) naechste.set("league", league);
    const qs = naechste.toString();
    router.replace(qs ? `/?${qs}` : "/", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, season, league]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (query.trim().length < 2) {
      loadMoreAbortRef.current?.abort();
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLoadingMore(false);
      setPlayers([]);
      setTotal(0);
      setClubs([]);
      return;
    }

    loadMoreAbortRef.current?.abort();
    setLoadingMore(false);
    const controller = new AbortController();
    const requestKey = JSON.stringify({ query, season, league });
    searchKeyRef.current = requestKey;

    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      setSearchError(null);
      try {
        const params = new URLSearchParams({ q: query });
        if (season) params.set("season", season);
        if (league) params.set("league", league);
        const res = await fetch(`/api/players?${params}`, { signal: controller.signal });
        if (!res.ok) {
          if (searchKeyRef.current !== requestKey) return;
          setSearchError(fehlertext(res.status, "Die Suche"));
          setPlayers([]);
          setTotal(0);
          setClubs([]);
          return;
        }
        const data = await res.json();
        if (searchKeyRef.current !== requestKey) return;
        setPlayers(Array.isArray(data?.players) ? data.players : []);
        setTotal(typeof data?.total === "number" ? data.total : 0);
        setClubs(Array.isArray(data?.clubs) ? data.clubs : []);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        if (searchKeyRef.current !== requestKey) return;
        setSearchError(fehlertext(0, "Die Suche"));
        setPlayers([]);
        setTotal(0);
        setClubs([]);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 300);

    return () => {
      controller.abort();
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, season, league]);

  async function loadMore() {
    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;
    const requestKey = searchKeyRef.current;
    setLoadingMore(true);

    try {
      const params = new URLSearchParams({ q: query, offset: String(players.length), limit: "30" });
      if (season) params.set("season", season);
      if (league) params.set("league", league);
      const res = await fetch(`/api/players?${params}`, { signal: controller.signal });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (controller.signal.aborted || searchKeyRef.current !== requestKey) return;
      const more = Array.isArray(data?.players) ? data.players : [];
      setPlayers((prev) => [...prev, ...more]);
      if (typeof data?.total === "number") setTotal(data.total);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
    } finally {
      if (!controller.signal.aborted && searchKeyRef.current === requestKey) {
        setLoadingMore(false);
      }
    }
  }

  const activeFilterCount = [season, league].filter(Boolean).length;

  return (
    <>
        <MerklisteAnzeige />

        <div className="relative mb-3">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <svg className="h-5 w-5 text-gray-400 dark:text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z" />
            </svg>
          </div>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Spieler oder Club eingeben (min. 2 Zeichen)..."
            className="w-full pl-10 pr-4 py-3 text-lg border border-gray-300 dark:border-gray-600 rounded-xl shadow-sm bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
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

        <div className="flex items-center gap-3 mb-6">
          <button
            onClick={() => setShowFilters((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors ${
              showFilters || activeFilterCount > 0
                ? "bg-blue-50 dark:bg-blue-950 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300"
                : "bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700"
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
              onClick={() => {
                setSeason("");
                setLeague("");
              }}
              className="text-xs text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
            >
              Filter zurücksetzen
            </button>
          )}
        </div>

        {showFilters && (
          <div className="mb-6 p-4 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm flex flex-wrap gap-4">
            <div className="flex flex-col gap-1 min-w-36">
              <label htmlFor="suche-saison" className="text-xs font-medium text-gray-500 dark:text-gray-400">Saison</label>
              <select
                id="suche-saison"
                value={season}
                onChange={(e) => setSeason(e.target.value)}
                className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Alle Saisons</option>
                {filterOptions.seasons.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1 min-w-48">
              <label htmlFor="suche-liga" className="text-xs font-medium text-gray-500 dark:text-gray-400">Liga / Team</label>
              <select
                id="suche-liga"
                value={league}
                onChange={(e) => setLeague(e.target.value)}
                className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Alle Ligen</option>
                {filterOptions.leagues.map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
            </div>
          </div>
        )}

        {searchError && <p className="text-center text-red-600 dark:text-red-300 py-12">{searchError}</p>}
        {!searchError && query.trim().length >= 2 && !loading && players.length === 0 && clubs.length === 0 && (
          <p className="text-center text-gray-500 dark:text-gray-400 py-12">Keine Spieler oder Clubs gefunden für "{query}"</p>
        )}

        {!searchError && clubs.length > 0 && (
          <div className="mb-6 bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
            <div className="px-4 py-3 bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 text-sm font-semibold text-gray-600 dark:text-gray-400">
              Clubs
            </div>
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {clubs.map((c) => (
                <li key={c.clubId}>
                  <Link
                    href={`/clubs/${c.clubId}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors"
                  >
                    {c.clubName}
                    <span aria-hidden="true">→</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {loading && query.trim().length >= 2 && players.length === 0 && !searchError && (
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
            <table className="w-full text-sm">
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td className="px-4 py-3"><div className="h-3 w-8 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" /></td>
                    <td className="px-4 py-3"><div className="h-3 w-40 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" /></td>
                    <td className="px-4 py-3"><div className="h-3 w-16 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" /></td>
                    <td className="px-4 py-3 pr-5"><div className="h-3 w-28 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {players.length > 0 && (
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
                  <th className="px-4 py-3 text-left font-semibold text-gray-600 dark:text-gray-400">#</th>
                  <th className="px-4 py-3 text-left font-semibold text-gray-600 dark:text-gray-400">Name</th>
                  <th className="px-4 py-3 text-left font-semibold text-gray-600 dark:text-gray-400 pr-5">Verein</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {players.map((p) => (
                  <tr key={p.id} className="hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors">
                    <td className="px-4 py-3 text-gray-500 dark:text-gray-400 font-mono text-xs">{p.number ?? "-"}</td>
                    <td className="px-4 py-3 font-medium text-gray-900 dark:text-gray-100">
                      <Link href={`/players/${p.id}`} className="text-blue-700 dark:text-blue-300 hover:text-blue-900 dark:hover:text-blue-200 hover:underline">
                        {p.firstName} {p.lastName}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-gray-900 dark:text-gray-100 pr-5">
                      {p.teamId ? (
                        <Link href={`/teams/${p.teamId}`} className="hover:underline text-gray-700 dark:text-gray-300">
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
            <div className="px-4 py-2 bg-gray-50 dark:bg-gray-900 border-t border-gray-100 dark:border-gray-700 text-xs text-gray-500 dark:text-gray-400">
              {players.length}{total > players.length ? ` von ${total}` : ""} Spieler{players.length !== 1 ? "" : "in"} gefunden
              <span className="ml-2">· Stats aus neuester verfügbarer Saison · Name anklicken für Profil</span>
            </div>
          </div>
        )}

        {players.length > 0 && players.length < total && (
          <div className="mt-3 flex justify-center">
            <button
              onClick={loadMore}
              disabled={loadingMore}
              className="px-5 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-xl text-sm font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 transition-colors"
            >
              {loadingMore ? "Laden..." : `Weitere laden (${total - players.length} mehr)`}
            </button>
          </div>
        )}

        {top.length > 0 && (
          <div className="mt-10">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-3">Meistgesucht</h2>
            <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
                    <th className="px-4 py-3 text-left font-semibold text-gray-600 dark:text-gray-400">#</th>
                    <th className="px-4 py-3 text-left font-semibold text-gray-600 dark:text-gray-400">Name</th>
                    <th className="px-4 py-3 text-left font-semibold text-gray-600 dark:text-gray-400">Verein</th>
                    <th className="px-4 py-3 text-right font-semibold text-gray-600 dark:text-gray-400 pr-5">Besucher</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {top.map((p, i) => (
                    <tr key={p.id} className="hover:bg-blue-50 dark:hover:bg-gray-700 transition-colors">
                      <td className="px-4 py-3 text-gray-500 dark:text-gray-400 font-mono text-xs">{i + 1}</td>
                      <td className="px-4 py-3 font-medium">
                        <Link href={`/players/${p.id}`} className="text-blue-700 dark:text-blue-300 hover:text-blue-900 dark:hover:text-blue-200 hover:underline">
                          {p.firstName} {p.lastName}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{p.clubName}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-gray-700 dark:text-gray-300 pr-5">{p.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
    </>
  );
}
