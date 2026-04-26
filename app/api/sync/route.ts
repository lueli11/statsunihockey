import { NextResponse } from "next/server";
import { runFullSync } from "../../../lib/sync";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const result = await runFullSync();
    return NextResponse.json({
      ok: true,
      season: result.season,
      topScorers: result.topScorers,
      teamRosters: result.teamRosters,
      leagueContexts: result.leagueContexts,
      deleted: result.deleted,
      total: result.total,
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
