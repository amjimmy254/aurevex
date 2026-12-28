import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * AUREVEX is a virtual demo-only simulator.
 * This endpoint intentionally contains no authentication, database, or provider
 * calls: no request can create a real-money deposit.
 */
export async function POST() {
  return NextResponse.json(
    {
      error: "AUREVEX is demo-only. Real-money deposits are permanently disabled.",
      simulationOnly: true,
    },
    {
      status: 410,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
