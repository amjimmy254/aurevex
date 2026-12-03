import { NextRequest, NextResponse } from "next/server";

import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  getMarketSeries,
  MARKET_SYMBOLS,
} from "@/lib/market-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_TIMEFRAMES = ["1m", "5m", "15m", "1h"];

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return NextResponse.json(
      { error: "Please log in again." },
      { status: 401 }
    );
  }

  const asset = request.nextUrl.searchParams.get("asset") || "";
  const timeframe =
    request.nextUrl.searchParams.get("timeframe") || "1m";

  if (!Object.prototype.hasOwnProperty.call(MARKET_SYMBOLS, asset)) {
    return NextResponse.json(
      { error: "Invalid market asset." },
      { status: 400 }
    );
  }

  if (!ALLOWED_TIMEFRAMES.includes(timeframe)) {
    return NextResponse.json(
      { error: "Invalid chart timeframe." },
      { status: 400 }
    );
  }

  try {
    const [market, movementResult] = await Promise.all([
      getMarketSeries(asset, timeframe),
      db.query(
        `SELECT
           m.digit,
           m.movement_index,
           r.id AS round_id
         FROM public.market_rounds r
         JOIN LATERAL (
           SELECT digit, movement_index
           FROM public.market_round_movements
           WHERE round_id = r.id
           ORDER BY movement_index DESC
           LIMIT 1
         ) m ON TRUE
         WHERE r.asset = $1
           AND r.status = 'ACTIVE'
         ORDER BY r.starts_at DESC
         LIMIT 1`,
        [asset]
      )
    ]);

    const latestMovement = movementResult.rows[0] ?? null;

    return NextResponse.json(
      {
        ...market,
        latestRecordedDigit: latestMovement
          ? Number(latestMovement.digit)
          : null,
        latestMovementIndex: latestMovement
          ? Number(latestMovement.movement_index)
          : null,
        latestRoundId: latestMovement?.round_id ?? null
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (error) {
    console.error("Market price API error:", error);

    return NextResponse.json(
      { error: "Market price unavailable." },
      { status: 503 }
    );
  }
}
