import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";

import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";
import { MARKET_SYMBOLS } from "@/lib/market-data";
import { getRoundMovementCount } from "@/lib/market-animation";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ENABLED =
  process.env.AUREVEX_REAL_MONEY_TRADING_ENABLED === "true";



function error(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

async function synchronizeTradeMarket(
  request: NextRequest,
  asset: string
) {
  const creatorSecret = process.env.AUREVEX_ROUND_CREATOR_SECRET;
  const settlementSecret = process.env.AUREVEX_ROUND_SETTLEMENT_SECRET;

  if (!creatorSecret || !settlementSecret) {
    throw new Error("Market round synchronization is not configured.");
  }

  const origin = request.nextUrl.origin;
  const postInternal = async (
    path: string,
    secret: string,
    body: Record<string, string>
  ) => {
    const response = await fetch(new URL(path, origin), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secret}`
      },
      body: JSON.stringify(body),
      cache: "no-store"
    });
    const payload = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, payload };
  };

  let active = await db.query(
    `SELECT id
     FROM public.market_rounds
     WHERE asset = $1
       AND status = 'ACTIVE'
     ORDER BY starts_at DESC
     LIMIT 1`,
    [asset]
  );

  if (!active.rows[0]) {
    const created = await postInternal(
      "/api/internal/rounds/create",
      creatorSecret,
      { asset }
    );
    if (!created.ok && created.status !== 409) {
      throw new Error("Could not create the current market round.");
    }
    active = await db.query(
      `SELECT id
       FROM public.market_rounds
       WHERE asset = $1
         AND status = 'ACTIVE'
       ORDER BY starts_at DESC
       LIMIT 1`,
      [asset]
    );
  }

  const roundId = active.rows[0]?.id;
  if (!roundId) {
    throw new Error("No active market round is available.");
  }

  const advanced = await postInternal(
    "/api/internal/rounds/advance",
    settlementSecret,
    { roundId: String(roundId) }
  );
  if (!advanced.ok) {
    throw new Error("Could not synchronize current market movements.");
  }

  const result = advanced.payload as {
    settled?: boolean;
    alreadySettled?: boolean;
  };

  if (result.settled || result.alreadySettled) {
    const created = await postInternal(
      "/api/internal/rounds/create",
      creatorSecret,
      { asset }
    );
    if (!created.ok && created.status !== 409) {
      throw new Error("Could not prepare the next market round.");
    }

    // A round may roll over during trade opening. Immediately advance the
    // newly active round so the caller's entry movement check sees the
    // latest recorded sequence instead of failing against movement_count=0.
    const nextRound = await db.query(
      `SELECT id
       FROM public.market_rounds
       WHERE asset = $1
         AND status = 'ACTIVE'
       ORDER BY starts_at DESC
       LIMIT 1`,
      [asset]
    );
    const nextRoundId = nextRound.rows[0]?.id;
    if (nextRoundId) {
      const nextAdvanced = await postInternal(
        "/api/internal/rounds/advance",
        settlementSecret,
        { roundId: String(nextRoundId) }
      );
      if (!nextAdvanced.ok) {
        throw new Error("Could not advance the next market round.");
      }
    }
  }
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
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
         COALESCE(contract_prediction, direction) AS prediction,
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
         settled_at,
         latest_settlement.settlement_index AS last_settlement_index,
         latest_settlement.market_digit AS last_settlement_digit,
         latest_settlement.outcome AS last_settlement_outcome
       FROM public.real_trades
       LEFT JOIN LATERAL (
         SELECT settlement_index, market_digit, outcome
         FROM public.real_trade_settlements
         WHERE trade_id = real_trades.id
         ORDER BY settlement_index DESC
         LIMIT 1
       ) AS latest_settlement ON TRUE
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

  if (!userId) {
    return error("Please log in again.", 401);
  }

  let body: any;

  try {
    body = await request.json();
  } catch {
    return error("Invalid request body.");
  }

const action = String(body.action || "").toUpperCase();

  if (!["OPEN", "CASH_OUT"].includes(action)) {
    return error("Unsupported genuine trade action.");
  }
  

  if (action === "OPEN" && !ENABLED) {
    return error("Genuine-money trading is currently disabled.", 503);
  }
  if (action === "CASH_OUT") {
    const tradeId = String(body.tradeId || "").trim();

    if (!isUuid(tradeId)) {
      return error("A valid trade ID is required.");
    }

    const ownerResult = await db.query(
      "SELECT asset, status FROM public.real_trades WHERE id = $1 AND user_id = $2 LIMIT 1",
      [tradeId, userId]
    );
    const ownerTrade = ownerResult.rows[0];
    if (!ownerTrade) return error("Genuine trade was not found.", 404);
    if (ownerTrade.status === "OPEN") {
      try {
        await synchronizeTradeMarket(request, ownerTrade.asset);
      } catch (syncError) {
        console.error("Cash-out market synchronization failed:", syncError);
        return error("Market movements are updating. Please retry Cash Out.", 503);
      }
    }

    const client = await db.connect();

    try {
      await client.query("BEGIN");

     const tradeResult = await client.query(
  `SELECT
     id,
     asset,
     amount,
     currency,
     usd_per_kes,
     status,
     round_id,
     entry_movement_index,
     exit_movement_index
   FROM public.real_trades
   WHERE id = $1
     AND user_id = $2
   LIMIT 1`,
  [tradeId, userId]
);

const trade = tradeResult.rows[0];

if (!trade) {
  await client.query("ROLLBACK");
  return error("Genuine trade was not found.", 404);
}

let activeRound: { id: string; movement_count: number | string } | null = null;
if (trade.status === "OPEN") {
  const roundResult = await client.query(
    "SELECT id, movement_count FROM public.market_rounds WHERE asset = $1 AND status = 'ACTIVE' ORDER BY starts_at DESC LIMIT 1 FOR UPDATE",
    [trade.asset]
  );
  activeRound = roundResult.rows[0] || null;
  if (!activeRound) {
    await client.query("ROLLBACK");
    return error("No active market movement is available. Retry shortly.", 409);
  }

  // Process every due two-second settlement before closing the session.
  await client.query(
    "SELECT public.aurevex_settle_due_real_trades_v2($1::uuid)",
    [activeRound.id]
  );
}

const refreshedResult = await client.query(
  "SELECT id, status, round_id, entry_movement_index, last_checked_round_id, last_checked_movement_index, session_net_profit_usd, consecutive_loss_usd, processed_movement_count, close_reason, payout, profit, usd_per_kes FROM public.real_trades WHERE id = $1 AND user_id = $2 FOR UPDATE",
  [tradeId, userId]
);
const refreshedTrade = refreshedResult.rows[0];
if (!refreshedTrade) throw new Error("Trade session could not be reloaded.");

if (refreshedTrade.status !== "OPEN") {
  await client.query("COMMIT");
  return NextResponse.json({
    success: true,
    genuine: true,
    tradeId,
    status: refreshedTrade.status,
    sessionNetProfitUSD: Number(refreshedTrade.session_net_profit_usd ?? 0),
    consecutiveLossUSD: Number(refreshedTrade.consecutive_loss_usd ?? 0),
    processedMovementCount: Number(refreshedTrade.processed_movement_count ?? 0),
    closeReason: refreshedTrade.close_reason,
    payoutKES: Number(refreshedTrade.payout ?? 0),
    payoutUSD: Number((Number(refreshedTrade.payout ?? 0) * Number(refreshedTrade.usd_per_kes ?? 0)).toFixed(2)),
    netProfitKES: Number(refreshedTrade.profit ?? 0)
  });
}

// Do not cash out across an interval whose fair market movement has
// not yet been recorded. Otherwise a delayed market worker could skip it.
const pendingResult = await client.query(
  `SELECT
     floor(extract(epoch FROM (clock_timestamp() - created_at)) / 2)::BIGINT
       AS due_settlement_count,
     COALESCE(processed_settlement_count, 0)::BIGINT
       AS processed_settlement_count
   FROM public.real_trades
   WHERE id = $1
     AND user_id = $2
   FOR UPDATE`,
  [tradeId, userId]
);
const pending = pendingResult.rows[0];
if (
  pending &&
  Number(pending.processed_settlement_count) <
    Number(pending.due_settlement_count)
) {
  await client.query("ROLLBACK");
  return error(
    "The latest two-second market result is still being recorded. Retry Cash Out shortly.",
    409
  );
}

// The close function requires the current active round snapshot. It
// processes any remaining movements idempotently before releasing the reserve.
if (!activeRound) {
  await client.query("ROLLBACK");
  return error("No active market movement is available. Retry shortly.", 409);
}
const exitRoundId = activeRound.id;
const exitMovementIndex = Number(activeRound.movement_count);

const settlementResult = await client.query(
  "SELECT * FROM public.aurevex_close_real_trade($1::uuid, $2::uuid, $3::integer, 'MANUAL_CASH_OUT')",
  [tradeId, exitRoundId, exitMovementIndex]
);
      const settlement = settlementResult.rows[0];

      if (!settlement) {
        throw new Error("Trade settlement returned no result.");
      }

      const finalTradeResult = await client.query(
        `SELECT
           session_net_profit_usd,
           consecutive_loss_usd,
           processed_movement_count,
           close_reason
         FROM public.real_trades
         WHERE id = $1
           AND user_id = $2`,
        [tradeId, userId]
      );

      const finalTrade = finalTradeResult.rows[0];

      if (!finalTrade) {
        throw new Error("Final session details could not be loaded.");
      }

      await client.query("COMMIT");

      const payoutKES = Number(settlement.payout_amount);
      const usdPerKes = Number(trade.usd_per_kes);

        return NextResponse.json({
        success: true,
        genuine: true,
          sessionNetProfitUSD: Number(finalTrade.session_net_profit_usd),
        consecutiveLossUSD: Number(finalTrade.consecutive_loss_usd),
        processedMovementCount: Number(finalTrade.processed_movement_count),
        closeReason: finalTrade.close_reason,
        tradeId: settlement.trade_id,
        status: settlement.trade_status,
        payoutKES,
        payoutUSD:
          Number.isFinite(usdPerKes) && usdPerKes > 0
            ? Number((payoutKES * usdPerKes).toFixed(2))
            : null,
        netProfitKES: Number(settlement.net_profit)
      });
    } catch (err) {
      await client.query("ROLLBACK");
      console.error("Genuine trade cash-out error:", err);
      return error(
        "Cash-out could not be completed. Refresh the trade and try again.",
        409
      );
    } finally {
      client.release();
    }
  }
  const asset = String(body.asset || "").trim();
  const contractType = String(body.contractType || "");
  const prediction = String(body.prediction || "");
  const amountUSD = Number(body.amount);
// Genuine trades are open-ended; the session ends only by cash-out or configured limits.
  const expirySeconds = null;
  const riskMultiplier = Number(body.riskMultiplier);
  const exposureUSD = Number((amountUSD * riskMultiplier).toFixed(2));
  const idempotencyKey = String(body.idempotencyKey || "").trim();

  const selectedDigit =
    body.selectedDigit == null ? null : Number(body.selectedDigit);
  const autoMode = body.autoMode === true;
  const stopLossUSD =
    body.stopLossUsd == null ? null : Number(body.stopLossUsd);
  const profitTargetUSD =
    body.profitTargetUsd == null ? null : Number(body.profitTargetUsd);

  const validLimit = (value: number | null) =>
    value !== null &&
    Number.isFinite(value) &&
    value > 0 &&
    Math.round(value * 100) === value * 100;

  if (
    autoMode &&
    (!validLimit(stopLossUSD) || !validLimit(profitTargetUSD))
  ) {
    return error("Auto Mode requires valid Stop Loss and Target Profit amounts.");
  }

  if (
    !autoMode &&
    (stopLossUSD !== null || profitTargetUSD !== null)
  ) {
    return error("Manual Mode cannot include automatic session limits.");
  }

  if (!MARKET_SYMBOLS[asset]) {
    return error("Invalid trading asset.");
  }

  if (!["EVEN_ODD", "OVER_UNDER"].includes(contractType)) {
    return error("Unsupported genuine contract type.");
  }

  const validPredictions: Record<string, string[]> = {
    EVEN_ODD: ["EVEN", "ODD"],
    OVER_UNDER: ["OVER", "UNDER"]
  };

  if (!validPredictions[contractType]?.includes(prediction)) {
    return error("Invalid trade prediction.");
  }

  if (
    !Number.isInteger(riskMultiplier) ||
    riskMultiplier < 2 || riskMultiplier > 10 ||
    !Number.isFinite(exposureUSD) ||
    !Number.isFinite(amountUSD) ||
    amountUSD < 1 ||
    amountUSD > 100 ||
    Math.round(amountUSD * 100) !== amountUSD * 100
  ) {
    return error("Stake must be between $1 and $100 USD.");
  }

 

  if (!isUuid(idempotencyKey)) {
    return error("A valid idempotency key is required.");
  }

  if (
    contractType === "OVER_UNDER" &&
    (
      !Number.isInteger(selectedDigit) ||
      selectedDigit === null ||
      selectedDigit < 0 ||
      selectedDigit > 9
    )
  ) {
    return error("OVER is strictly above 5 and UNDER is strictly below 4.");
  }

  if (contractType === "EVEN_ODD" && selectedDigit !== null) {
    return error("A selected digit is not valid for EVEN/ODD.");
  }

  let usdPerKes: number;

  try {
    const response = await fetch(
      "https://open.er-api.com/v6/latest/KES",
      { cache: "no-store" }
    );

    const data = await response.json();
    usdPerKes = Number(data?.rates?.USD);

    if (
      !response.ok ||
      data?.result !== "success" ||
      !Number.isFinite(usdPerKes) ||
      usdPerKes <= 0
    ) {
      throw new Error("Exchange rate unavailable.");
    }
  } catch {
    return error("Exchange rate unavailable. Please try again.", 503);
  }

  const amountKES =
    Math.round((amountUSD / usdPerKes) * 100) / 100;
  const exposureKES = Math.round((amountKES * riskMultiplier) * 100) / 100;
  const platformFeeRate = 0.01;
  const platformFeeKES = Math.round(amountKES * platformFeeRate * 100) / 100;
  const platformFeeUSD = Number((platformFeeKES * usdPerKes).toFixed(2));

  if (!Number.isFinite(amountKES) || amountKES <= 0 || !Number.isFinite(exposureKES) || exposureKES <= 0 || !Number.isFinite(platformFeeKES) || platformFeeKES <= 0) {
    return error("Invalid converted stake.");
  }

  try {
    await synchronizeTradeMarket(request, asset);
  } catch (syncError) {
    console.error("Genuine trade market synchronization error:", syncError);
    return error("Market is preparing the next verified movement. Retry shortly.", 503);
  }

  const client = await db.connect();

  try {
    await client.query("BEGIN");

    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      [userId]
    );

   const previous = await client.query(
  `SELECT
     id,
     user_id,
     asset,
     contract_type,
     direction,
     amount,
     currency,
     expiry_seconds,
     status,
     created_at,
     selected_digit,
     stop_loss_usd,
     profit_target_usd,
     metadata
   FROM public.real_trades
   WHERE idempotency_key = $1
   LIMIT 1`,
  [idempotencyKey]
);

if (previous.rows[0]) {
  const existing = previous.rows[0];

  if (existing.user_id !== userId) {
    await client.query("ROLLBACK");
    return error("Idempotency key already used.", 409);
  }

  const metadata =
    typeof existing.metadata === "string"
      ? JSON.parse(existing.metadata)
      : existing.metadata || {};

  const sameRequest =
    existing.asset === asset &&
    existing.contract_type === contractType &&
    existing.direction === prediction &&
    Number(metadata.amountUSD) === amountUSD &&
      Number(metadata.riskMultiplier ?? 1) === riskMultiplier &&
      existing.expiry_seconds == null &&
      (metadata.autoMode === true) === autoMode &&
    Number(existing.selected_digit ?? -1) ===
      Number(selectedDigit ?? -1) &&
    (existing.stop_loss_usd == null
      ? stopLossUSD === null
      : Number(existing.stop_loss_usd) === stopLossUSD) &&
    (existing.profit_target_usd == null
      ? profitTargetUSD === null
      : Number(existing.profit_target_usd) === profitTargetUSD);

  if (!sameRequest) {
    await client.query("ROLLBACK");
    return error(
      "This idempotency key was already used for a different trade request.",
      409
    );
  }

  await client.query("COMMIT");

  return NextResponse.json({
    trade: existing,
    alreadyCreated: true,
    platformFeeRate: Number(metadata.platformFeeRate ?? 0.01),
    platformFeeKES: Number(metadata.platformFeeKES ?? 0),
    platformFeeUSD: Number(metadata.platformFeeUSD ?? 0)
  });
}
    // Enforce one active trade across Demo and Real accounts.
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

    const clockResult = await client.query(
      `SELECT epoch_started_at
       FROM public.market_animation_clock
       WHERE clock_id = 1`
    );

    if (!clockResult.rows[0]) {
      throw new Error("Market animation clock is unavailable.");
    }

    const now = new Date();

    const roundResult = await client.query(
      `SELECT id, asset, status, starts_at, ends_at, movement_count
       FROM public.market_rounds
       WHERE asset = $1
         AND status = 'ACTIVE'
         AND starts_at <= $2
         AND ends_at > $2
       ORDER BY starts_at DESC
       LIMIT 1
       FOR UPDATE`,
      [asset, now]
    );

    const round = roundResult.rows[0];

    if (!round) {
      await client.query("ROLLBACK");
      return error("No active market round is available for this asset.", 409);
    }

   const entryMovementIndex = getRoundMovementCount(
      clockResult.rows[0].epoch_started_at,
      round.starts_at,
      now
    );
    const expiryMovementIndex = null;

if (
  entryMovementIndex < 1 ||
  entryMovementIndex > 500 ||
  Number(round.movement_count) < entryMovementIndex
) {
  await client.query("ROLLBACK");
  return error(
    "Market movements are not up to date. Please retry shortly.",
    409
  );
}

    const entryResult = await client.query(
      `SELECT digit
       FROM public.market_round_movements
       WHERE round_id = $1
         AND movement_index = $2`,
     [round.id, entryMovementIndex]
    );

    if (!entryResult.rows[0]) {
      await client.query("ROLLBACK");
      return error("The entry market movement is not available yet.", 409);
    }

    const entryDigit = Number(entryResult.rows[0].digit);

    await client.query(
      `INSERT INTO public.real_funds_wallets (user_id)
       VALUES ($1)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );

    const walletResult = await client.query(
      `SELECT id, currency, available_balance, reserved_balance,
              is_frozen, reversal_due
       FROM public.real_funds_wallets
       WHERE user_id = $1
       FOR UPDATE`,
      [userId]
    );

    const wallet = walletResult.rows[0];

    if (!wallet || wallet.currency !== "KES") {
      throw new Error("Genuine wallet is unavailable.");
    }

    if (wallet.is_frozen || Number(wallet.reversal_due) > 0) {
      await client.query("ROLLBACK");
      return error("Your genuine wallet is restricted. Contact support.", 403);
    }

    const totalRequiredKES = Math.round((exposureKES + platformFeeKES) * 100) / 100;
    if (Number(wallet.available_balance) < totalRequiredKES) {
      await client.query("ROLLBACK");
      return error("Insufficient genuine wallet balance for the trade exposure and 1% platform fee.", 409);
    }

    const tradeId = randomUUID();
    const stakeReference = `aurevex-genuine-trade-stake:${tradeId}`;

    const walletUpdate = await client.query(
      `UPDATE public.real_funds_wallets
       SET available_balance = available_balance - $2,
           reserved_balance = reserved_balance + $2,
           updated_at = NOW()
       WHERE id = $1
         AND available_balance >= $2
         AND is_frozen = FALSE
         AND reversal_due = 0
       RETURNING id`,
      [wallet.id, exposureKES.toFixed(2)]
    );

    if (!walletUpdate.rows[0]) {
      throw new Error("Could not reserve genuine wallet funds.");
    }

    const feeDebit = await client.query(
      `UPDATE public.real_funds_wallets
       SET available_balance = available_balance - $2,
           updated_at = NOW()
       WHERE id = $1
         AND available_balance >= $2
         AND is_frozen = FALSE
         AND reversal_due = 0
       RETURNING id`,
      [wallet.id, platformFeeKES.toFixed(2)]
    );
    if (!feeDebit.rows[0]) {
      throw new Error("Could not collect the 1% platform fee.");
    }

    const feeReference = `aurevex-platform-fee:${tradeId}`;
    const feeMetadata = {
      tradeId,
      feeRate: platformFeeRate,
      feeRatePercent: 1,
      stakeUSD: amountUSD,
      stakeKES: amountKES,
      feeUSD: platformFeeUSD,
      feeKES: platformFeeKES,
      riskMultiplier,
      source: "GENUINE_TRADE_OPEN"
    };

    await client.query(
      `INSERT INTO public.real_funds_transactions (
         user_id, wallet_id, transaction_type, status, amount,
         currency, source_reference, idempotency_key, metadata
       )
       VALUES ($1, $2, 'PLATFORM_FEE', 'SUCCEEDED', $3, 'KES', $4, $4, $5::jsonb)`,
      [userId, wallet.id, platformFeeKES.toFixed(2), feeReference, JSON.stringify(feeMetadata)]
    );

    await client.query(
      `INSERT INTO public.platform_fee_events (
         user_id, source_reference, fee_amount, currency, status, metadata
       )
       VALUES ($1, $2, $3, 'KES', 'CONFIRMED', $4::jsonb)
       ON CONFLICT (source_reference) DO NOTHING`,
      [userId, feeReference, platformFeeKES.toFixed(2), JSON.stringify(feeMetadata)]
    );

    const tradeResult = await client.query(
      `INSERT INTO public.real_trades (
         id,
         user_id,
         wallet_id,
         asset,
         provider_symbol,
         contract_type,
         direction,
         contract_prediction,
         amount,
         currency,
         expiry_seconds,
         multiplier,
         entry_digit,
         status,
         idempotency_key,
         usd_per_kes,
         round_id,
         entry_movement_index,
        expiry_movement_index,
selected_digit,
stop_loss_usd,
profit_target_usd,
risk_multiplier,
         settlement_interval_seconds,
metadata
       )
       VALUES (
         $1, $2, $3, $4, $4, $5, $6, $6,
         $7, 'KES', $8, 1.95, $9, 'OPEN',
        $10, $11, $12, $13, $14, $15, $16, $17, $18, 2, $19::jsonb
       )
       RETURNING
         id, asset, contract_type, direction, amount, currency,
         expiry_seconds, multiplier, entry_digit, status,
         round_id, entry_movement_index, expiry_movement_index,
     selected_digit, stop_loss_usd, profit_target_usd, risk_multiplier, created_at`,
      [
        tradeId,
        userId,
        wallet.id,
        asset,
        contractType,
        prediction,
        amountKES.toFixed(2),
        expirySeconds,
        entryDigit,
        idempotencyKey,
        usdPerKes,
        round.id,
       entryMovementIndex,
expiryMovementIndex,
      selectedDigit,
stopLossUSD,
profitTargetUSD,
riskMultiplier,
JSON.stringify({
          fundsMode: "GENUINE",
          amountUSD,
          amountKES,
          exposureUSD,
          exposureKES,
          riskMultiplier,
          payoutMultiplier: 1.95,
          usdPerKes,
          exchangeRateSource: "open.er-api.com",
          platformFeeRate,
          platformFeeKES,
          platformFeeUSD,
          entryDigit,
          selectedDigit,
          expirySeconds,
           autoMode
        })
      ]
    );

    await client.query(
      `INSERT INTO public.real_funds_transactions (
         user_id,
         wallet_id,
         transaction_type,
         status,
         amount,
         currency,
         source_reference,
         idempotency_key,
         metadata
       )
       VALUES (
         $1, $2, 'TRADE_STAKE', 'SUCCEEDED',
         $3, 'KES', $4, $4, $5::jsonb
       )`,
      [
        userId,
        wallet.id,
        exposureKES.toFixed(2),
        stakeReference,
        JSON.stringify({
          tradeId,
          asset,
          contractType,
          prediction,
          expirySeconds,
          riskMultiplier,
          exposureKES,
          roundId: round.id
        })
      ]
    );

    await client.query("COMMIT");

    return NextResponse.json(
      {
        trade: tradeResult.rows[0],
        amountUSD,
        amountKES,
        exposureUSD,
        exposureKES,
        platformFeeRate,
        platformFeeKES,
        platformFeeUSD,
        totalDebitedKES: Number((exposureKES + platformFeeKES).toFixed(2)),
        riskMultiplier,
        usdPerKes,
        genuine: true
      },
      { status: 201 }
    );
  } catch (err: any) {
    await client.query("ROLLBACK");

    if (err?.code === "23505") {
      return error(
        "A trade is already active or this request was already processed.",
        409
      );
    }

    console.error("Genuine trade opening error:", err);

    return error("Could not open the genuine trade.", 500);
  } finally {
    client.release();
  }
}
