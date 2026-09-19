import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

function fmt(v: number | null | undefined): string {
  return v === null || v === undefined ? "-" : String(v);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const first = await db.player.findFirst({ where: { teamId: id }, select: { teamName: true, season: true } });
  if (!first) return { title: "Team nicht gefunden | Swiss Unihockey" };
  return {
    title: `${first.teamName} | Swiss Unihockey`,
    description: `Kader von ${first.teamName} (Saison ${first.season})`,
  };
}

export default async function TeamPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const players = await db.player.findMany({
    where: { teamId: id },
    orderBy: [{ points: "desc" }, { goals: "desc" }],
  });

  if (players.length === 0) notFound();

  const teamName = players[0].teamName;
  const season = players[0].season;
  const clubName = players[0].clubName;

  return (
    <main className="min-h-screen bg-gray-50">
      <div className="max-w-5xl mx-auto px-4 py-10 space-y-8">

        <Link
          href="/"
          className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:text-blue-900"
        >
          ← Zurück zur Suche
        </Link>

        <div>
          <p className="text-sm text-gray-500 mb-1">Team</p>
          <h1 className="text-3xl font-bold text-gray-900">{clubName}</h1>
          <p className="text-gray-500 mt-1 text-sm">{teamName} · Saison {season}</p>
        </div>

        <section className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
            <h2 className="font-semibold text-gray-900">Kader</h2>
            <span className="text-xs text-gray-500">{players.length} Spieler</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-100">
                <tr>
                  {["Nr.", "Name", "Pos", "SP", "T", "A", "Pkt"].map((h) => (
                    <th
                      key={h}
                      className={`px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-gray-500 ${
                        ["SP", "T", "A", "Pkt"].includes(h) ? "text-right" : "text-left"
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {players.map((p) => (
                  <tr key={p.id} className="hover:bg-blue-50 transition-colors">
                    <td className="px-4 py-2.5 text-gray-500 font-mono text-xs">{p.number ?? "–"}</td>
                    <td className="px-4 py-2.5 font-medium text-gray-900">
                      <Link
                        href={`/players/${p.id}`}
                        className="text-blue-700 hover:text-blue-900 hover:underline"
                      >
                        {p.firstName} {p.lastName}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 text-gray-500">{p.position ?? "–"}</td>
                    <td className="px-4 py-2.5 text-gray-700 text-right">{fmt(p.games)}</td>
                    <td className="px-4 py-2.5 text-gray-700 text-right">{fmt(p.goals)}</td>
                    <td className="px-4 py-2.5 text-gray-700 text-right">{fmt(p.assists)}</td>
                    <td className="px-4 py-2.5 font-bold text-blue-700 text-right">{fmt(p.points)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

      </div>
    </main>
  );
}
