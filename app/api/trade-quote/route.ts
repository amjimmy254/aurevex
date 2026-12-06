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
    if (mode === "REAL") {
      const tradeResult = await db.query(
  `SELECT
     id,
     asset,
     contract_type,
     direction,
     contract_prediction,
     amount,
     multiplier,
     risk_multiplier,
     usd_per_kes,
     selected_digit,
     entry_digit,
     round_id,
     entry_movement_index
   FROM public.real_trades
   WHERE id = $1
     AND user_id = $2
     AND status = 'OPEN'
   LIMIT 1`,
  [tradeId, userId]
);

      const trade = tradeResult.rows[0];

      if (!trade) {
        return NextResponse.json(
          { error: "No active genuine trade found." },
          { status: 404 }
        );
      }
const movementResult = await db.query(
  `SELECT
     r.id AS round_id,
     r.starts_at,
     m.movement_index,
     m.digit
   FROM public.market_rounds entry_round
   JOIN public.market_rounds r
     ON r.asset = entry_round.asset
    AND r.starts_at >= entry_round.starts_at
   JOIN public.market_round_movements m
     ON m.round_id = r.id
   WHERE entry_round.id = $1
     AND (
       (
         r.id = entry_round.id
         AND m.movement_index > $2
       )
       OR r.starts_at > entry_round.starts_at
     )
   ORDER BY r.starts_at ASC, m.movement_index ASC`,
  [trade.round_id, Number(trade.entry_movement_index)]
);

const movements = movementResult.rows;

if (movements.length === 0) {
  return NextResponse.json(
    { error: "No market movements are available for this trade." },
    { status: 409 }
  );
}

const latestMovement = movements[movements.length - 1];
const currentDigit = Number(latestMovement.digit);

const movementUpdates = movements.map((movement: any) => ({
  roundId: movement.round_id,
  movementIndex: Number(movement.movement_index),
  digit: Number(movement.digit)
}));
      const selectedDigit = Number(trade.selected_digit);
      const prediction =
        trade.contract_prediction || trade.direction;

      let winningNow = false;

      if (trade.contract_type === "EVEN_ODD") {
        winningNow =
          prediction === "EVEN"
            ? currentDigit % 2 === 0
            : prediction === "ODD"
              ? currentDigit % 2 !== 0
              : false;
      } else if (trade.contract_type === "OVER_UNDER") {
        winningNow =
          prediction === "OVER"
            ? currentDigit > selectedDigit
            : prediction === "UNDER"
              ? currentDigit < selectedDigit
              : false;
      } else {
        return NextResponse.json(
          { error: "Unsupported genuine trade contract." },
          { status: 400 }
        );
      }

      const stakeKES = Number(trade.amount) * Number(trade.risk_multiplier ?? 1);
      const usdPerKes = Number(trade.usd_per_kes);
      const multiplier = Number(trade.multiplier);

      if (
        !Number.isFinite(stakeKES) ||
        stakeKES <= 0 ||
        !Number.isFinite(usdPerKes) ||
        usdPerKes <= 0 ||
        !Number.isFinite(multiplier) ||
        multiplier <= 0
      ) {
        throw new Error("Invalid genuine trade quote values.");
      }

      const cashOutKES = winningNow
        ? stakeKES * multiplier
        : 0;

      const cashOutUSD = cashOutKES * usdPerKes;
      const stakeUSD = stakeKES * usdPerKes;

      return NextResponse.json(
       {
  tradeId: trade.id,
  cashOutAmount: Number(cashOutUSD.toFixed(2)),
  netResult: Number((cashOutUSD - stakeUSD).toFixed(2)),
  currentDigit,
  winningNow,
  movementUpdates,
  latestMovementIndex: Number(latestMovement.movement_index),
  simulationOnly: false,
quoteType: "INDICATIVE"
},
{
  headers: {
    "Cache-Control": "no-store"
  }
}
      );
    }

    const table =
      "demo_trades";
    const activeStatus =
      mode === "DEMO" ? "PENDING" : "OPEN";

    const result = await db.query(
  `SELECT id, asset, amount, risk_multiplier, expiry_seconds, created_at,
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
