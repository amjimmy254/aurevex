import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";
import { AUTO_SETTINGS_DEFAULTS, parseAutoSettings } from "@/lib/auto-settings.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store, max-age=0" };

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: noStore });
}

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) return errorResponse("Session expired. Please sign in again.", 401);

  try {
    const result = await db.query(
      `SELECT stop_loss, profit_target, multiplier
       FROM public.user_auto_settings
       WHERE user_id = $1
       LIMIT 1`,
      [userId]
    );
    const row = result.rows[0];
    return NextResponse.json({
      settings: row ? {
        stopLoss: Number(row.stop_loss),
        profitTarget: Number(row.profit_target),
        multiplier: Number(row.multiplier)
      } : AUTO_SETTINGS_DEFAULTS
    }, { headers: noStore });
  } catch (error) {
    console.error("AUTO settings read failed:", error);
    return errorResponse("AUTO settings are temporarily unavailable.", 500);
  }
}

export async function PATCH(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) return errorResponse("Session expired. Please sign in again.", 401);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse("Request body must be valid JSON.", 400);
  }

  const settings = parseAutoSettings(body);
  if (!settings) {
    return errorResponse("Stop Loss and Profit Target must be between 1 and 1,000,000. Multiplier must be a whole number from 2× to 10×.", 400);
  }

  try {
    const result = await db.query(
      `INSERT INTO public.user_auto_settings
         (user_id, stop_loss, profit_target, multiplier, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         stop_loss = EXCLUDED.stop_loss,
         profit_target = EXCLUDED.profit_target,
         multiplier = EXCLUDED.multiplier,
         updated_at = NOW()
       RETURNING stop_loss, profit_target, multiplier`,
      [userId, settings.stopLoss, settings.profitTarget, settings.multiplier]
    );
    const row = result.rows[0];
    return NextResponse.json({
      success: true,
      settings: {
        stopLoss: Number(row.stop_loss),
        profitTarget: Number(row.profit_target),
        multiplier: Number(row.multiplier)
      }
    }, { headers: noStore });
  } catch (error) {
    console.error("AUTO settings write failed:", error);
    return errorResponse("AUTO settings could not be saved. Please retry.", 500);
  }
}
