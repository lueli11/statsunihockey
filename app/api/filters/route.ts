import { NextResponse } from "next/server";
import { getFilters } from "../../../lib/rangliste";

// Die Route bleibt dynamisch: mit `revalidate` würde Next sie beim Build
// prerendern, und der Build-Container hat keine DATABASE_URL. Gecacht wird
// deshalb die Abfrage, nicht die Route.
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await getFilters());
}
