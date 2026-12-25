import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function error(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return error("Please log in again.", 401);
  }

  try {
    const result = await db.query(
      `SELECT
         id,
         asset,
         contract_type,
         direction,
         contract_prediction,
         amount,
         currency,
         expiry_seconds,
         multiplier,
         risk_multiplier,
         usd_per_kes,
         entry_digit,
         expiry_digit,
         selected_digit,
         status,
         payout,
         profit,
         consecutive_loss_usd,
       session_net_profit_usd,
       processed_movement_count,
       close_reason,
       last_checked_round_id,
       last_checked_movement_index,
       exit_round_id,
       exit_movement_index,
         round_id,
         entry_movement_index,
         expiry_movement_index,
         created_at,
         settled_at
       FROM public.real_trades
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [userId]
    );

    return NextResponse.json({ trades: result.rows });
  } catch (err) {
    console.error("Genuine trade history error:", err);
    return error("Unable to load genuine trade history.", 500);
  }
}

export async function POST(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) return error("Please log in again.", 401);

  // Genuine-money mutations are permanently disabled, including legacy cash-out.
  // This endpoint intentionally performs no trade or wallet database access.
  return NextResponse.json(
    {
      error: "AUREVEX is a virtual demo-only simulator. Genuine-money trade actions are disabled.",
      simulationOnly: true
    },
    { status: 410, headers: { "Cache-Control": "no-store" } }
  );
}
