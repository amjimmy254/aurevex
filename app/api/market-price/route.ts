import { NextRequest, NextResponse } from "next/server";

import { getAuthenticatedUserId } from "@/lib/auth";
import { getMarketSeries, MARKET_SYMBOLS } from "@/lib/market-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return NextResponse.json(
      { error: "Please log in again." },
      { status: 401 }
    );
  }

  const asset = request.nextUrl.searchParams.get("asset") || "";

  if (!Object.prototype.hasOwnProperty.call(MARKET_SYMBOLS, asset)) {
    return NextResponse.json(
      { error: "Invalid market asset." },
      { status: 400 }
    );
  }

  try {
    const market = await getMarketSeries(asset, "1m");

    return NextResponse.json(market, {
      headers: {
        "Cache-Control": "no-store"
      }
    });
  } catch {
    return NextResponse.json(
      { error: "Market price unavailable." },
      { status: 503 }
    );
  }
}
