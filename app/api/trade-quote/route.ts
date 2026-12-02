import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  getAssetDecimals,
  getSimulatedPrice,
  getTradeCashOutQuote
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

  if (!["DEMO", "REAL"].includes(mode || "") || !tradeId) {
    return NextResponse.json(
      { error: "Invalid quote request." },
      { status: 400 }
    );
  }

  try {
    const table =
      mode === "DEMO"
        ? "demo_trades"
        : "real_mode_simulated_trades";

    const activeStatus =
      mode === "DEMO" ? "PENDING" : "OPEN";

    const result = await db.query(
  `SELECT id, asset, amount, expiry_seconds, created_at,
        contract_type, contract_prediction, direction,
        entry_price, entry_digit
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
const stake = Number(trade.amount);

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
      trade.entry_digit === null
        ? null
        : Number(trade.entry_digit);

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

   const elapsedSeconds =
  (now - new Date(trade.created_at).getTime()) / 1000;

const remainingSeconds = Math.max(
  0,
  Number(trade.expiry_seconds) - elapsedSeconds
);

const quote = getTradeCashOutQuote({
  stake,
  contractType: trade.contract_type,
  direction: prediction,
  asset: trade.asset,
  entryPrice,
  currentPrice,
  winningNow,
  entryDigit,
  currentDigit,
  remainingSeconds,
});

const netResult = quote.netResult;
    return NextResponse.json(
     {
  tradeId: trade.id,
  cashOutAmount: quote.cashOutAmount,
  netResult,
  currentDigit,
  remainingSeconds,
  winningNow,
  simulationOnly: mode === "REAL"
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
