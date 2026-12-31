import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";
import { getAssetDecimals, getSimulatedPrice } from "@/lib/market-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function response(
  body: Record<string, unknown>,
  status = 200
) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

function getPriceDigit(asset: string, price: number) {
  const decimals = getAssetDecimals(asset);
  return Number(price.toFixed(decimals).replace(".", "").slice(-1));
}

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return response({ error: "Please log in again." }, 401);
  }

  const mode = request.nextUrl.searchParams.get("mode");
  const tradeId = request.nextUrl.searchParams.get("tradeId");

  if (mode !== "DEMO") {
    return response({
      error: "AUREVEX supports virtual demo trading only.",
      simulationOnly: true
    }, 410);
  }

  if (!tradeId || tradeId.length > 128) {
    return response({ error: "Invalid quote request." }, 400);
  }

  try {
    const result = await db.query(
      `SELECT id, asset, amount, risk_multiplier, expiry_seconds, created_at,
              simulated_result, processed_movement_count,
              contract_type, contract_prediction, direction,
              entry_price, entry_digit, entry_digit AS selected_digit
       FROM public.demo_trades
       WHERE id::text = $1
         AND user_id = $2
         AND status = 'PENDING'
       LIMIT 1`,
      [tradeId, userId]
    );

    const trade = result.rows[0];

    if (!trade) {
      return response({ error: "No active demo trade found." }, 404);
    }

    const stake = Number(trade.amount) * Number(trade.risk_multiplier ?? 1);
    if (!Number.isFinite(stake) || stake <= 0) {
      throw new Error("Invalid demo trade stake.");
    }

    const currentPrice = getSimulatedPrice(trade.asset, Date.now());
    const currentDigit = getPriceDigit(trade.asset, currentPrice);
    const prediction = trade.contract_prediction || trade.direction;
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
        return response({ error: "Unsupported demo trade contract." }, 400);
    }

    return response({
      tradeId: trade.id,
      cashOutAmount: stake,
      netResult: Number(Number(trade.simulated_result ?? 0).toFixed(2)),
      currentDigit,
      winningNow,
      processedMovementCount: Number(trade.processed_movement_count ?? 0),
      simulationOnly: true,
      quoteType: "INDICATIVE"
    });
  } catch (error) {
    console.error("Demo trade quote error:", error);
    return response({ error: "Could not calculate the demo trade result." }, 500);
  }
}
