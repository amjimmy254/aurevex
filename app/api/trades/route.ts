import { start } from "workflow/api";
import { monitorTrade } from "@/workflows/monitor-trade";
import { NextRequest, NextResponse } from "next/server";

import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";
import { calculateBinaryExposure, calculateBinaryPayout } from "@/lib/binary-trading";
import {
  getAssetDecimals,
  getMarketSeries,
  getSimulatedPrice,
  getTradeCashOutQuote,
  MARKET_SYMBOLS
} from "@/lib/market-data";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ASSETS = Object.keys(MARKET_SYMBOLS);
const DURATIONS = [1, 5, 10, 15, 30, 60, 86400];

type ContractType =
  | "DIRECTIONAL"
  | "EVEN_ODD"
  | "OVER_UNDER"
  | "MATCHES_DIFFERS";

async function getUser(request: NextRequest): Promise<string | null> {
  return getAuthenticatedUserId(request);
}

function error(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function getPriceDigit(asset: string, price: number) {
  const decimals = getAssetDecimals(asset);

  return Number(
    price.toFixed(decimals).replace(".", "").slice(-1)
  );
}
type DemoTradeCashOutRow = {
  id: string;
  asset: string;
  amount: number | string;
  expiry_seconds: number | string;
  created_at: string | Date;
  contract_type: ContractType;
  contract_prediction: string | null;
  direction: string;
  entry_price: number | string | null;
  entry_digit: number | null;
  selected_digit: number | null;
  risk_multiplier: number | string;
  auto_mode: boolean;
  stop_loss: number | string | null;
  profit_target: number | string | null;
};

function getDemoCashOutQuote(
  trade: DemoTradeCashOutRow,
  now: number
) {
  const baseStake = Number(trade.amount);
  const riskMultiplier = Number(trade.risk_multiplier ?? 1);
  const stake = calculateBinaryExposure(baseStake, riskMultiplier);
  if (!Number.isFinite(stake) || stake <= 0 || !Number.isFinite(riskMultiplier)) {
    throw new Error("Invalid trade data.");
  }
  const currentPrice = getSimulatedPrice(trade.asset, now);
  const currentDigit = getPriceDigit(trade.asset, currentPrice);
  const prediction = trade.contract_prediction || trade.direction;
  let winningNow = false;
  switch (trade.contract_type) {
    case "DIRECTIONAL": {
      const entry = Number(trade.entry_price);
      if (!Number.isFinite(entry)) {
        throw new Error("Invalid entry price.");
      }
      winningNow =
        prediction === "CALL"
          ? currentPrice > entry
          : prediction === "PUT"
            ? currentPrice < entry
            : false;
      break;
    }
    case "EVEN_ODD":
      winningNow =
        prediction === "EVEN"
          ? currentDigit % 2 === 0
          : prediction === "ODD"
            ? currentDigit % 2 !== 0
            : false;
      break;
    case "OVER_UNDER":
      if (trade.selected_digit === null) {
        throw new Error("Missing selected digit.");
      }
      winningNow =
        prediction === "OVER"
          ? currentDigit > trade.selected_digit
          : prediction === "UNDER"
            ? currentDigit < trade.selected_digit
            : false;
      break;
    case "MATCHES_DIFFERS":
      if (trade.entry_digit === null) {
        throw new Error("Missing selected digit.");
      }
      winningNow =
        prediction === "MATCHES"
          ? currentDigit === trade.entry_digit
          : prediction === "DIFFERS"
            ? currentDigit !== trade.entry_digit
            : false;
      break;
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
    entryPrice: Number(trade.entry_price),
    currentPrice,
    winningNow,
    entryDigit:
      trade.contract_type === "OVER_UNDER"
        ? (trade.selected_digit == null ? null : Number(trade.selected_digit))
        : (trade.entry_digit == null ? null : Number(trade.entry_digit)),
    currentDigit,
    remainingSeconds,
  });
  const cashOutAmount =
    trade.contract_type === "EVEN_ODD"
      ? winningNow
        ? calculateBinaryPayout(stake, true)
        : 0
      : quote.cashOutAmount;
  const netResult = Number(
    (cashOutAmount - stake).toFixed(2)
  );
  return {
    currentPrice,
    currentDigit,
    cashOutAmount,
    netResult,
  };
}
async function settleAutoTrades(userId: string) {
  const candidates = await db.query(
    `SELECT id
     FROM demo_trades
     WHERE user_id = $1
       AND status = 'PENDING'
       AND auto_mode = TRUE
     ORDER BY created_at ASC`,
    [userId]
  );

  for (const candidate of candidates.rows) {
    const client = await db.connect();

    try {
      await client.query("BEGIN");

      const locked = await client.query(
        `SELECT id, asset, amount, expiry_seconds,
                created_at, contract_type, contract_prediction,
                direction, entry_price, entry_digit, selected_digit,
                risk_multiplier, auto_mode, stop_loss, profit_target
         FROM demo_trades
         WHERE id = $1
           AND user_id = $2
           AND status = 'PENDING'
           AND auto_mode = TRUE
         FOR UPDATE`,
        [candidate.id, userId]
      );

      const trade = locked.rows[0];

      if (!trade) {
        await client.query("COMMIT");
        continue;
      }

      const stopLoss = Number(trade.stop_loss);
      const profitTarget = Number(trade.profit_target);

      if (
        !Number.isFinite(stopLoss) ||
        stopLoss <= 0 ||
        !Number.isFinite(profitTarget) ||
        profitTarget <= 0
      ) {
        throw new Error("Invalid AUTO trade limits.");
      }

      const quote = getDemoCashOutQuote(trade, Date.now());

      const stopReached = quote.netResult <= -stopLoss;
      const targetReached = quote.netResult >= profitTarget;

      if (!stopReached && !targetReached) {
        await client.query("COMMIT");
        continue;
      }

      const credit = quote.cashOutAmount.toFixed(2);

      const wallet = await client.query(
        `UPDATE demo_wallets
         SET virtual_balance = virtual_balance + $2,
             updated_at = NOW()
         WHERE user_id = $1
         RETURNING virtual_balance`,
        [userId, credit]
      );

      if (!wallet.rows[0]) {
        throw new Error("Demo wallet not found.");
      }

      await client.query(
        `INSERT INTO demo_transactions
         (user_id, wallet_type, transaction_type, amount, note)
         VALUES ($1, 'MAIN', 'DEMO_CREDIT', $2, $3)`,
        [
          userId,
          credit,
          stopReached
            ? "AUTO trade closed - Stop Loss reached"
            : "AUTO trade closed - Profit Target reached"
        ]
      );

      await client.query(
        `UPDATE demo_trades
        SET status = CASE
WHEN $2::numeric >= 0 THEN 'WON'
  ELSE 'LOST'
END,
             simulated_result = $2,
             expiry_price = $3,
             expiry_digit = $4,
             settled_at = NOW()
         WHERE id = $1
           AND user_id = $5
           AND status = 'PENDING'`,
        [
          trade.id,
          quote.netResult.toFixed(2),
          quote.currentPrice,
          quote.currentDigit,
          userId
        ]
      );

      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      console.error("AUTO trade settlement error:", e);
    } finally {
      client.release();
    }
  }
}

export async function GET(request: NextRequest) {
  const userId = await getUser(request);

  if (!userId) {
    return error("Please log in again.", 401);
  }

  try {
 
    const result = await db.query(
      `SELECT id, asset, direction, amount, risk_multiplier,
       expiry_seconds, status, simulated_result,
       created_at, settled_at, contract_type,
       contract_prediction, target_price,
       entry_price, expiry_price, entry_digit,
       expiry_digit
       FROM demo_trades
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [userId]
    );

    return NextResponse.json(
      { trades: result.rows },
      {
        headers: {
          "Cache-Control": "no-store"
        }
      }
    );
  } catch (e) {
    console.error("Trade history error:", e);
    return error("Could not load trades.", 500);
  }
}

export async function POST(request: NextRequest) {
  const userId = await getUser(request);

  if (!userId) {
    return error("Please log in again.", 401);
  }

  let body;

  try {
    body = await request.json();
  } catch {
    return error("Invalid request.");
  }

  if (body.action === "CASH_OUT") {
    const tradeId = String(body.tradeId || "").trim();

    if (!tradeId) {
      return error("Select a trade to cash out.");
    }

    const client = await db.connect();

    try {
      await client.query("BEGIN");

      const locked = await client.query(
        `SELECT id, asset, amount, expiry_seconds,
                created_at, contract_type, contract_prediction,
                direction, entry_price, entry_digit, selected_digit,
         risk_multiplier
         FROM demo_trades
         WHERE id::text = $1
           AND user_id = $2
           AND status = 'PENDING'
         FOR UPDATE`,
        [tradeId, userId]
      );

      const trade = locked.rows[0];

      if (!trade) {
        await client.query("ROLLBACK");
        return error("This trade is no longer active.", 409);
      }

      const now = Date.now();

      let quote;

      try {
        quote = getDemoCashOutQuote(trade, now);
    } catch (quoteError: any) {
        await client.query("ROLLBACK");
        return error(
          quoteError.message || "Could not value this trade."
        );
      }

      const credit = quote.cashOutAmount.toFixed(2);

      const wallet = await client.query(
        `UPDATE demo_wallets
         SET virtual_balance = virtual_balance + $2,
             updated_at = NOW()
         WHERE user_id = $1
         RETURNING virtual_balance`,
        [userId, credit]
      );

      if (!wallet.rows[0]) {
        throw new Error("Demo wallet not found.");
      }

      await client.query(
        `INSERT INTO demo_transactions
         (user_id, wallet_type, transaction_type, amount, note)
         VALUES ($1, 'MAIN', 'DEMO_CREDIT', $2, $3)`,
        [
          userId,
          credit,
          `Demo trade cash out - ${trade.contract_type}`
        ]
      );

      await client.query(
        `UPDATE demo_trades
         SET status = 'CASHED_OUT',
             simulated_result = $2,
             expiry_price = $3,
             expiry_digit = $4,
             settled_at = NOW()
         WHERE id = $1
           AND user_id = $5
           AND status = 'PENDING'`,
        [
          trade.id,
          quote.netResult.toFixed(2),
          quote.currentPrice,
          quote.currentDigit,
          userId
        ]
      );

     await client.query("COMMIT");



return NextResponse.json({
  message: "Demo trade cashed out successfully.",
  cashOutAmount: Number(credit),
  netResult: quote.netResult,
  walletBalance: Number(wallet.rows[0].virtual_balance)
});
    } catch (cashOutError) {
      await client.query("ROLLBACK");
      console.error("Demo cash-out error:", cashOutError);

      return error("Cash out failed. Your demo wallet was not credited.", 500);
    } finally {
      client.release();
    }
  }
  const asset = body.asset;
  const contractType = body.contractType as ContractType;
  const prediction = String(body.prediction || "");
  const amount = Number(body.amount);
  const riskMultiplier = Number(body.riskMultiplier);
  const exposure = Number((amount * riskMultiplier).toFixed(2));
  const expiry = Number(body.expirySeconds);
  const autoMode = body.autoMode === true;
  const stopLoss = autoMode ? Number(body.stopLoss) : null;
  const profitTarget = autoMode ? Number(body.profitTarget) : null;

  const targetPrice =
    body.targetPrice == null
      ? null
      : Number(body.targetPrice);

  const selectedDigit =
    body.selectedDigit == null
      ? null
      : Number(body.selectedDigit);

  if (!ASSETS.includes(asset)) {
    return error("Invalid trading asset.");
  }

  if (
    ![
      "DIRECTIONAL",
      "EVEN_ODD",
      "OVER_UNDER",
      "MATCHES_DIFFERS"
    ].includes(contractType)
  ) {
    return error("Invalid contract type.");
  }

  if (
    !Number.isFinite(amount) ||
    amount < 1 ||
    amount > 100 ||
    !Number.isInteger(riskMultiplier) || riskMultiplier < 2 || riskMultiplier > 10 ||
    !Number.isFinite(exposure) ||
    Math.round(amount * 100) !== amount * 100
  ) {
    return error("Stake must be $1-$100.");
  }

  if (!DURATIONS.includes(expiry)) {
    return error("Invalid trade duration.");
  }
  if (autoMode) {
    if (
      !Number.isFinite(stopLoss) ||
      stopLoss! <= 0 ||
      !Number.isFinite(profitTarget) ||
      profitTarget! <= 0
    ) {
      return error(
        "AUTO trades require a positive Stop Loss and Profit Target."
      );
    }
  }

  if (
    contractType === "DIRECTIONAL" &&
    !["CALL", "PUT"].includes(prediction)
  ) {
    return error("Choose CALL or PUT.");
  }

  if (
    contractType === "EVEN_ODD" &&
    !["EVEN", "ODD"].includes(prediction)
  ) {
    return error("Choose EVEN or ODD.");
  }

  if (contractType === "OVER_UNDER") {
  if (!["OVER", "UNDER"].includes(prediction)) {
    return error("Choose OVER or UNDER.");
  }

  if (
    !Number.isInteger(selectedDigit) ||
     selectedDigit !== (prediction === "OVER" ? 5 : 4)
  ) {
    return error("OVER is strictly above 5 and UNDER is strictly below 4.");
  }
}

  if (contractType === "MATCHES_DIFFERS") {
    if (!["MATCHES", "DIFFERS"].includes(prediction)) {
      return error("Choose MATCHES or DIFFERS.");
    }

    if (
      !Number.isInteger(selectedDigit) ||
      selectedDigit! < 0 ||
      selectedDigit! > 9
    ) {
      return error("Select a digit from 0 to 9.");
    }
  }

  let market;

  try {
    market = await getMarketSeries(asset);
  } catch {
    return error(
      "Market data unavailable. Trade not placed.",
      503
    );
  }

  const entryPrice = market.price;
  const entryDigit = getPriceDigit(asset, entryPrice);
  const client = await db.connect();

  try {
    await client.query("BEGIN");
    // Serialize trade placement requests for this user.
    // This prevents two simultaneous requests from opening trades.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      [userId]
    );

    // Check both demo and real accounts before allowing another trade.
   const activeTrades = await client.query(
  `SELECT
     (SELECT COUNT(*) FROM demo_trades
      WHERE user_id = $1 AND status = 'PENDING')
     +
     (SELECT COUNT(*) FROM real_trades
      WHERE user_id = $1 AND status = 'OPEN')
     +
     (SELECT COUNT(*) FROM real_mode_simulated_trades
      WHERE user_id = $1 AND status = 'OPEN')
     AS active_count`,
  [userId]
);

    if (Number(activeTrades.rows[0]?.active_count || 0) > 0) {
      await client.query("ROLLBACK");
      return error(
        "You already have an active trade. Close it before opening another.",
        409
      );
    }

    const wallet = await client.query(
      `SELECT virtual_balance
       FROM demo_wallets
       WHERE user_id = $1
       FOR UPDATE`,
      [userId]
    );

    if (!wallet.rows[0]) {
      await client.query("ROLLBACK");
      return error("Wallet not found.", 404);
    }

    if (
      Number(wallet.rows[0].virtual_balance) < exposure
    ) {
      await client.query("ROLLBACK");
      return error("Insufficient demo balance.");
    }

    await client.query(
      `UPDATE demo_wallets
       SET virtual_balance = virtual_balance - $2,
           updated_at = NOW()
       WHERE user_id = $1`,
      [userId, exposure.toFixed(2)]
    );

    const result = await client.query(
   `INSERT INTO demo_trades
       (user_id, asset, direction, amount,
        expiry_seconds, status, simulated_result,
        contract_type, contract_prediction,
        target_price, entry_price, entry_digit,
        provider_symbol, auto_mode, stop_loss, profit_target, risk_multiplier)
       VALUES ($1, $2, $3, $4, $5, 'PENDING', 0,
               $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       RETURNING *`,
      [
        userId,
        asset,
        prediction,
        amount.toFixed(2),
        expiry,
        contractType,
        prediction,
        targetPrice,
        entryPrice,
        selectedDigit,
        market.providerSymbol,
        autoMode,
        stopLoss,
        profitTarget,
      riskMultiplier
      ]
    );
    await client.query(
      `INSERT INTO demo_transactions
       (user_id, wallet_type, transaction_type, amount, note)
       VALUES ($1, 'MAIN', 'DEMO_DEBIT', $2, $3)`,
      [
        userId,
        exposure.toFixed(2),
        `Demo ${contractType} contract exposure (${riskMultiplier}x)`
      ]
    );

  await client.query("COMMIT");

  // Monitor every DEMO trade until expiry or automatic limits.
await start(monitorTrade, [result.rows[0].id, "DEMO"]);

    return NextResponse.json(
      {
        message: "Demo contract placed.",
        trade: result.rows[0]
      },
      { status: 201 }
    );
  } catch (e) {
    await client.query("ROLLBACK");
    console.error("Trade placement error:", e);
    return error("Could not place trade.", 500);
  } finally {
    client.release();
  }
}

