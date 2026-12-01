import { NextRequest, NextResponse } from "next/server";

import { getAuthenticatedUserId } from "@/lib/auth";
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
    const market = await getMarketSeries(asset, timeframe);

    return NextResponse.json(market, {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Market price unavailable." },
      { status: 503 }
    );
  }
}
