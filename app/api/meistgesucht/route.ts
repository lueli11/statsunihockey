import { NextResponse } from "next/server";
import { meistgesucht } from "../../../lib/aufrufe";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await meistgesucht());
}
