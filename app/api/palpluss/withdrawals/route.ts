import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * AUREVEX is a virtual demo-only simulator.
 * This endpoint intentionally contains no authentication, database, or provider
 * calls: no request can create a real-money withdrawal.
 * Historical reconciliation remains handled by separate internal callbacks.
 */
export async function POST() {
  return NextResponse.json(
    {
      error: "AUREVEX is demo-only. Real-money withdrawals are permanently disabled.",
      simulationOnly: true,
    },
    {
      status: 410,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
