import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  getAssetDecimals,
  getSimulatedPrice
} from "@/lib/market-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";


function getPriceDigit(asset: string, price: number) {
  const decimals = getAssetDecimals(asset);

  return Number(
    price.toFixed(decimals).replace(".", "").slice(-1)
  );
}

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return NextResponse.json(
      { error: "Please log in again." },
      { status: 401 }
    );
  }

  const mode = request.nextUrl.searchParams.get("mode");
  const tradeId = request.nextUrl.searchParams.get("tradeId");

  if (mode !== "DEMO") {
    return NextResponse.json(
      { error: "Real-money trading is not available. Use the virtual demo simulator." },
      { status: 410, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (!tradeId) {
    return NextResponse.json(
      { error: "Invalid quote request." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

try {
    const table = "demo_trades";
    const activeStatus = "PENDING";

    const result = await db.query(
  `SELECT id, asset, amount, risk_multiplier, expiry_seconds, created_at,
        simulated_result, processed_movement_count,
        contract_type, contract_prediction, direction,
        entry_price, entry_digit, entry_digit AS selected_digit
       FROM ${table}
       WHERE id::text = $1
         AND user_id = $2
         AND status = $3
       LIMIT 1`,
      [tradeId, userId, activeStatus]
    );

    const trade = result.rows[0];

    if (!trade) {
      return NextResponse.json(
        { error: "No active trade found." },
        { status: 404 }
      );
    }

   const now = Date.now();
const stake = Number(trade.amount) * Number(trade.risk_multiplier ?? 1);

if (!Number.isFinite(stake) || stake <= 0) {
  throw new Error("Invalid trade stake.");
}

    const currentPrice = getSimulatedPrice(
      trade.asset,
      now
    );

    const currentDigit = getPriceDigit(
      trade.asset,
      currentPrice
    );

    const prediction =
      trade.contract_prediction || trade.direction;

    const entryPrice = Number(trade.entry_price);
    const entryDigit =
      trade.contract_type === "OVER_UNDER"
        ? (trade.selected_digit == null ? null : Number(trade.selected_digit))
        : (trade.entry_digit == null ? null : Number(trade.entry_digit));

    let winningNow = false;

    switch (trade.contract_type) {
      case "DIRECTIONAL":
        winningNow =
          prediction === "CALL"
            ? currentPrice > entryPrice
            : prediction === "PUT"
              ? currentPrice < entryPrice
              : false;
        break;

      case "EVEN_ODD":
        winningNow =
          prediction === "EVEN"
            ? currentDigit % 2 === 0
            : prediction === "ODD"
              ? currentDigit % 2 !== 0
              : false;
        break;

      case "OVER_UNDER":
        winningNow =
          entryDigit !== null &&
          (prediction === "OVER"
            ? currentDigit > entryDigit
            : prediction === "UNDER"
              ? currentDigit < entryDigit
              : false);
        break;

      case "MATCHES_DIFFERS":
        winningNow =
          entryDigit !== null &&
          (prediction === "MATCHES"
            ? currentDigit === entryDigit
            : prediction === "DIFFERS"
              ? currentDigit !== entryDigit
              : false);
        break;

      default:
        throw new Error("Unsupported trade type.");
    }

   // Cumulative P/L settled by the per-second Demo monitor.
    const cashOutAmount = stake;
    const netResult = Number(Number(trade.simulated_result ?? 0).toFixed(2));
    return NextResponse.json(
     {
  tradeId: trade.id,
  cashOutAmount,
  netResult,
  currentDigit,
  winningNow,
  processedMovementCount: Number(trade.processed_movement_count ?? 0),
  simulationOnly: true
},
      {
        headers: {
          "Cache-Control": "no-store"
        }
      }
    );
  } catch (error) {
    console.error("Live trade quote error:", error);

    return NextResponse.json(
      { error: "Could not calculate live trade result." },
      { status: 500 }
    );
  }
}
